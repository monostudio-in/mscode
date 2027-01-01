package com.editor.monostudio.terminal.native_termux;

import io.airlift.compress.zstd.ZstdInputStream;

import org.apache.commons.compress.archivers.ar.ArArchiveEntry;
import org.apache.commons.compress.archivers.ar.ArArchiveInputStream;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.apache.commons.compress.compressors.gzip.GzipCompressorInputStream;
import org.apache.commons.compress.compressors.xz.XZCompressorInputStream;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Pure-Java Debian `.deb` verifier and extractor.
 *
 * Uses Apache Commons Compress (`ar`, `tar`, `gzip`), Tukaani `xz`, and Airlift `aircompressor`
 * (`zstd`) — zero dependency on Android `toybox` or `$PREFIX/bin/{xz,zstd}`.
 *
 * Security & Integrity:
 *  - Verifies SHA256 digest against the `Packages` index before opening the archive.
 *  - Rejects path traversal (`..`) entries.
 *  - Preserves symlinks, hardlinks, and POSIX executable bits.
 */
public final class PureJavaDebExtractor {

    public static final class Sha256MismatchException extends IOException {
        public final String expected;
        public final String actual;

        public Sha256MismatchException(String fileName, String expected, String actual) {
            super("[SHA256_MISMATCH] " + fileName + " expected=" + expected + " actual=" + actual);
            this.expected = expected;
            this.actual = actual;
        }
    }

    private PureJavaDebExtractor() {}

    /** Compute lowercase hex SHA-256 digest of a file. */
    public static String computeSha256(File file) throws IOException {
        MessageDigest md;
        try {
            md = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException("SHA-256 algorithm unavailable", e);
        }
        byte[] buf = new byte[65536];
        try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
            int r;
            while ((r = in.read(buf)) != -1) {
                md.update(buf, 0, r);
            }
        }
        byte[] digest = md.digest();
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            sb.append(Character.forDigit((b >>> 4) & 0xF, 16));
            sb.append(Character.forDigit(b & 0xF, 16));
        }
        return sb.toString();
    }

    /** Verify file SHA-256 against expected hex digest (if expected is non-empty). */
    public static void verifySha256(File debFile, String expectedSha256) throws IOException {
        if (expectedSha256 == null || expectedSha256.trim().isEmpty()) {
            return;
        }
        String expected = expectedSha256.trim().toLowerCase(Locale.ROOT);
        String actual = computeSha256(debFile);
        if (!expected.equals(actual)) {
            throw new Sha256MismatchException(debFile.getName(), expected, actual);
        }
    }

    /**
     * Extract a `.deb` package's `data.tar.{xz,zst,gz,}` payload into `stageDir`.
     *
     * @param debFile        local `.deb` file
     * @param expectedSha256 SHA256 from Packages index (verified before extraction)
     * @param stageDir       clean staging directory
     * @return extracted `$PREFIX`-equivalent directory inside `stageDir`
     */
    public static File extractDebToStage(File debFile, String expectedSha256, File stageDir)
            throws IOException {
        verifySha256(debFile, expectedSha256);

        if (!stageDir.exists() && !stageDir.mkdirs()) {
            throw new IOException("Cannot create staging directory: " + stageDir);
        }

        boolean foundDataTar = false;
        try (InputStream rawIn = new BufferedInputStream(new FileInputStream(debFile));
             ArArchiveInputStream arIn = new ArArchiveInputStream(rawIn)) {
            ArArchiveEntry arEntry;
            while ((arEntry = arIn.getNextEntry()) != null) {
                String memberName = arEntry.getName();
                if (memberName == null) continue;
                memberName = memberName.trim();
                if (memberName.endsWith("/")) {
                    memberName = memberName.substring(0, memberName.length() - 1);
                }
                if (memberName.startsWith("data.tar")) {
                    foundDataTar = true;
                    extractTarStream(arIn, memberName, stageDir);
                    break;
                }
            }
        }

        if (!foundDataTar) {
            throw new IOException("No data.tar.* member found inside " + debFile.getName());
        }

        File usrRoot = resolveTermuxUsr(stageDir);
        if (usrRoot == null) {
            throw new IOException("Could not locate Termux prefix root inside " + debFile.getName());
        }
        return usrRoot;
    }

    private static void extractTarStream(InputStream arMemberStream, String memberName, File stageDir)
            throws IOException {
        // Wrap with non-closing adapter so closing compressor doesn't prematurely break outer stream
        InputStream shielded = new NonClosingInputStream(arMemberStream);
        InputStream decompressed = wrapDecompressor(shielded, memberName);

        String canonicalStage = stageDir.getCanonicalPath();
        Map<File, File> pendingHardLinks = new LinkedHashMap<>();

        try (TarArchiveInputStream tarIn = new TarArchiveInputStream(decompressed)) {
            TarArchiveEntry entry;
            byte[] buf = new byte[65536];
            while ((entry = tarIn.getNextEntry()) != null) {
                String relName = normalizeTarPath(entry.getName());
                if (relName.isEmpty()) continue;

                File dest = new File(stageDir, relName);
                String canonicalDest = dest.getCanonicalPath();
                if (!canonicalDest.equals(canonicalStage)
                        && !canonicalDest.startsWith(canonicalStage + File.separator)) {
                    throw new IOException("Blocked path traversal entry in tar: " + entry.getName());
                }

                if (entry.isDirectory()) {
                    if (!dest.exists() && !dest.mkdirs()) {
                        throw new IOException("Failed to create directory: " + dest);
                    }
                    continue;
                }

                File parent = dest.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) {
                    throw new IOException("Failed to create parent directory: " + parent);
                }

                if (entry.isSymbolicLink()) {
                    deleteIfExistsOrSymlink(dest);
                    Path linkTarget = new File(entry.getLinkName()).toPath();
                    Files.createSymbolicLink(dest.toPath(), linkTarget);
                } else if (entry.isLink()) {
                    String linkTargetRel = normalizeTarPath(entry.getLinkName());
                    File targetFile = new File(stageDir, linkTargetRel);
                    pendingHardLinks.put(dest, targetFile);
                } else if (entry.isFile()) {
                    deleteIfExistsOrSymlink(dest);
                    try (FileOutputStream fos = new FileOutputStream(dest)) {
                        int r;
                        while ((r = tarIn.read(buf)) != -1) {
                            fos.write(buf, 0, r);
                        }
                    }
                    applyPosixMode(dest, entry.getMode());
                }
            }
        }

        // Resolve hard links after all regular files are extracted
        for (Map.Entry<File, File> hl : pendingHardLinks.entrySet()) {
            File linkDest = hl.getKey();
            File linkTarget = hl.getValue();
            deleteIfExistsOrSymlink(linkDest);
            if (linkTarget.exists()) {
                try {
                    Files.createLink(linkDest.toPath(), linkTarget.toPath());
                } catch (Exception e) {
                    // Fallback copy if filesystem blocks hard links
                    Files.copy(linkTarget.toPath(), linkDest.toPath());
                    if (linkTarget.canExecute()) {
                        //noinspection ResultOfMethodCallIgnored
                        linkDest.setExecutable(true, false);
                    }
                }
            }
        }
    }

    private static InputStream wrapDecompressor(InputStream raw, String memberName) throws IOException {
        String lower = memberName.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".xz")) {
            return new XZCompressorInputStream(raw);
        }
        if (lower.endsWith(".zst") || lower.endsWith(".zstd")) {
            return new ZstdInputStream(raw);
        }
        if (lower.endsWith(".gz") || lower.endsWith(".tgz")) {
            return new GzipCompressorInputStream(raw);
        }
        if (lower.endsWith(".tar")) {
            return raw;
        }
        throw new IOException("Unsupported data.tar compression format: " + memberName);
    }

    /** List all relative paths under an extracted usr root (used for dpkg `.list` metadata). */
    public static List<String> collectRelativePaths(File usrRoot) {
        List<String> out = new ArrayList<>();
        collectRecursive(usrRoot, usrRoot, out);
        return out;
    }

    private static void collectRecursive(File root, File cur, List<String> out) {
        Path p = cur.toPath();
        if (!cur.equals(root)) {
            String rel = root.toPath().relativize(p).toString().replace('\\', '/');
            out.add(rel);
        }
        if (Files.isSymbolicLink(p) || !cur.isDirectory()) return;
        File[] kids = cur.listFiles();
        if (kids == null) return;
        for (File k : kids) {
            collectRecursive(root, k, out);
        }
    }

    public static File resolveTermuxUsr(File stage) {
        File nested = new File(stage, "data/data/com.termux/files/usr");
        if (nested.isDirectory()) return nested;
        File usr = new File(stage, "usr");
        if (usr.isDirectory()) return usr;
        if (new File(stage, "bin").isDirectory()
                || new File(stage, "lib").isDirectory()
                || new File(stage, "share").isDirectory()
                || new File(stage, "include").isDirectory()
                || new File(stage, "etc").isDirectory()) {
            return stage;
        }
        return findDirNamed(stage, "usr", 8);
    }

    private static File findDirNamed(File root, String name, int maxDepth) {
        if (maxDepth < 0 || root == null || !root.isDirectory()) return null;
        if (name.equals(root.getName())
                && (new File(root, "bin").exists() || new File(root, "lib").exists())) {
            return root;
        }
        File[] kids = root.listFiles();
        if (kids == null) return null;
        for (File k : kids) {
            if (!Files.isSymbolicLink(k.toPath())) {
                File found = findDirNamed(k, name, maxDepth - 1);
                if (found != null) return found;
            }
        }
        return null;
    }

    private static String normalizeTarPath(String raw) {
        if (raw == null) return "";
        String p = raw.replace('\\', '/').trim();
        while (p.startsWith("./")) p = p.substring(2);
        while (p.startsWith("/")) p = p.substring(1);
        if (".".equals(p)) return "";
        return p;
    }

    private static void applyPosixMode(File file, int mode) {
        //noinspection ResultOfMethodCallIgnored
        file.setReadable(true, false);
        //noinspection ResultOfMethodCallIgnored
        file.setWritable(true, true);
        if ((mode & 0111) != 0) {
            //noinspection ResultOfMethodCallIgnored
            file.setExecutable(true, false);
        }
    }

    private static void deleteIfExistsOrSymlink(File f) {
        if (f.exists() || Files.isSymbolicLink(f.toPath())) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    private static final class NonClosingInputStream extends InputStream {
        private final InputStream delegate;

        NonClosingInputStream(InputStream delegate) {
            this.delegate = delegate;
        }

        @Override
        public int read() throws IOException {
            return delegate.read();
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            return delegate.read(b, off, len);
        }

        @Override
        public void close() {
            // Intentionally do not close underlying ArArchiveInputStream
        }
    }
}
