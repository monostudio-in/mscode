package com.editor.monostudio.terminal.native_termux;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Pure-Java post-extract prefix and shebang normalizer for Termux packages installed
 * under com.editor.monostudio ($PREFIX instead of /data/data/com.termux/files/usr).
 *
 * Rules:
 *  - Never modifies ELF binaries (0x7F 'E' 'L' 'F') or binary files containing NUL bytes.
 *  - Rewrites `#!/data/data/com.termux/files/usr/...` shebangs to `#!<prefix>/...`
 *    (preserving arguments, including `#!/.../bin/env <tool>`).
 *  - Rewrites embedded `/data/data/com.termux/files/usr` references inside safe text
 *    scripts and build configs (bin/* scripts, .sh, .pc, .cmake, .la, .py, .js, .cjs,
 *    .mjs, .cfg, .conf, .ini, Makefile, gradle/kotlinc launchers).
 *  - Creates standard compatibility symlinks (`nodejs` -> `node`, `python3` -> `python`)
 *    when the target binary is present.
 */
public final class PrefixShebangNormalizer {

    public static final String TERMUX_PREFIX = "/data/data/com.termux/files/usr";
    public static final String TERMUX_HOME   = "/data/data/com.termux/files/home";

    /** Maximum file size eligible for text prefix scanning (2 MB). */
    private static final long MAX_TEXT_BYTES = 2L * 1024L * 1024L;

    private static final Set<String> TEXT_EXTENSIONS = new HashSet<>(Arrays.asList(
            ".sh", ".bash", ".zsh", ".pc", ".cmake", ".la", ".py", ".js", ".cjs", ".mjs",
            ".pl", ".rb", ".awk", ".sed", ".cfg", ".conf", ".ini", ".properties", ".xml",
            ".json", ".txt", ".mk", ".in", ".m4", ".ac", ".am", ".h", ".hpp", ".tcl"
    ));

    private PrefixShebangNormalizer() {}

    /**
     * Walk an extracted staging directory (representing $PREFIX) and normalize all
     * eligible shebangs and text scripts to targetPrefix.
     *
     * @return number of files rewritten
     */
    public static int normalizeTree(File stagedPrefixRoot, String targetPrefix) throws IOException {
        if (stagedPrefixRoot == null || !stagedPrefixRoot.isDirectory()) return 0;
        String cleanPrefix = stripTrailingSlash(targetPrefix);
        if (TERMUX_PREFIX.equals(cleanPrefix)) return 0;
        return walkAndNormalize(stagedPrefixRoot, stagedPrefixRoot, cleanPrefix);
    }

    private static int walkAndNormalize(File root, File current, String targetPrefix) throws IOException {
        Path path = current.toPath();
        if (Files.isSymbolicLink(path)) {
            return normalizeSymlinkTarget(path, targetPrefix) ? 1 : 0;
        }
        if (current.isDirectory()) {
            File[] kids = current.listFiles();
            if (kids == null) return 0;
            int count = 0;
            for (File kid : kids) {
                count += walkAndNormalize(root, kid, targetPrefix);
            }
            return count;
        }
        if (current.isFile()) {
            return normalizeFile(root, current, targetPrefix) ? 1 : 0;
        }
        return 0;
    }

    /** Rewrite absolute symlinks pointing into /data/data/com.termux/files/usr to targetPrefix. */
    public static boolean normalizeSymlinkTarget(Path linkPath, String targetPrefix) throws IOException {
        Path rawTarget = Files.readSymbolicLink(linkPath);
        String targetStr = rawTarget.toString();
        if (!targetStr.startsWith(TERMUX_PREFIX)) {
            return false;
        }
        String rewritten = targetPrefix + targetStr.substring(TERMUX_PREFIX.length());
        Files.delete(linkPath);
        Files.createSymbolicLink(linkPath, new File(rewritten).toPath());
        return true;
    }

    /**
     * Normalize a single file if it is a text script/config containing TERMUX_PREFIX.
     * Returns true if the file was modified.
     */
    public static boolean normalizeFile(File root, File file, String targetPrefix) throws IOException {
        long len = file.length();
        if (len <= 0 || len > MAX_TEXT_BYTES) return false;

        byte[] bytes = readAllBytes(file);
        if (isElfBinary(bytes) || containsNulByte(bytes)) {
            return false;
        }

        boolean isShebang = bytes.length >= 2 && bytes[0] == '#' && bytes[1] == '!';
        if (!isShebang && !isEligibleTextPath(root, file)) {
            return false;
        }

        String original = new String(bytes, StandardCharsets.UTF_8);
        String rewritten = rewriteTextContent(original, targetPrefix);
        if (rewritten.equals(original)) {
            return false;
        }

        boolean wasExecutable = file.canExecute();
        try (FileOutputStream fos = new FileOutputStream(file)) {
            fos.write(rewritten.getBytes(StandardCharsets.UTF_8));
        }
        if (wasExecutable || isShebang) {
            //noinspection ResultOfMethodCallIgnored
            file.setExecutable(true, false);
        }
        //noinspection ResultOfMethodCallIgnored
        file.setReadable(true, false);
        return true;
    }

    /** Pure string transformation used by both file normalization and JUnit tests. */
    public static String rewriteTextContent(String content, String targetPrefix) {
        if (content == null || content.isEmpty()) return content;
        String cleanPrefix = stripTrailingSlash(targetPrefix);
        String cleanHome = deriveHomeFromPrefix(cleanPrefix);

        if (!content.contains(TERMUX_PREFIX) && !content.contains(TERMUX_HOME)) {
            return content;
        }

        String out = content.replace(TERMUX_PREFIX, cleanPrefix);
        if (cleanHome != null) {
            out = out.replace(TERMUX_HOME, cleanHome);
        }
        return out;
    }

    /**
     * Create helpful compatibility symlinks & W^X-safe launchers inside $PREFIX/bin
     * (e.g. `nodejs` -> `node`, `python3` -> `python`, OpenJDK `java`/`javac`/`jar` from
     * `lib/jvm/java-*-openjdk/bin`, `cc`/`c++` -> `clang`/`clang++`, and linker-safe
     * `dart`/`dartaotruntime` wrappers targeting `lib/dart-sdk/bin/*`).
     */
    public static void ensureCompatibilitySymlinks(File prefixDir) {
        if (prefixDir == null || !prefixDir.isDirectory()) return;
        File binDir = new File(prefixDir, "bin");
        if (!binDir.isDirectory()) {
            //noinspection ResultOfMethodCallIgnored
            binDir.mkdirs();
        }
        if (!binDir.isDirectory()) return;

        ensureSymlinkIfTargetExists(binDir, "nodejs", "node");
        ensureSymlinkIfTargetExists(binDir, "python3", "python");
        ensureSymlinkIfTargetExists(binDir, "pip3", "pip");
        ensureSymlinkIfTargetExists(binDir, "cc", "clang");
        ensureSymlinkIfTargetExists(binDir, "c++", "clang++");
        ensureRelativeSymlinkIfTargetExists(
                prefixDir, binDir, "npm", "lib/node_modules/npm/bin/npm-cli.js", "../lib/node_modules/npm/bin/npm-cli.js");
        ensureRelativeSymlinkIfTargetExists(
                prefixDir, binDir, "npx", "lib/node_modules/npm/bin/npx-cli.js", "../lib/node_modules/npm/bin/npx-cli.js");

        ensureOpenJdkSymlinks(prefixDir, binDir);
        ensureDartSdkWrappers(prefixDir, binDir);
        ensurePythonCertifiSymlinks(prefixDir);
    }

    /**
     * Ensure `$PREFIX/lib/python* /site-packages/{certifi,pip/_vendor/certifi}/cacert.pem`
     * points to `$PREFIX/etc/tls/cert.pem` (fixing dangling `/data/data/com.termux/...` symlinks
     * or missing CA bundle files after dpkg/tar extraction).
     */
    private static void ensurePythonCertifiSymlinks(File prefixDir) {
        File tlsCert = new File(prefixDir, "etc/tls/cert.pem");
        if (!tlsCert.isFile()) return;
        File libDir = new File(prefixDir, "lib");
        File[] pyDirs = libDir.isDirectory() ? libDir.listFiles() : null;
        if (pyDirs == null) return;
        for (File pyDir : pyDirs) {
            if (!pyDir.isDirectory() || !pyDir.getName().startsWith("python")) continue;
            File sitePackages = new File(pyDir, "site-packages");
            if (!sitePackages.isDirectory()) continue;
            File[] certDirs = new File[] {
                    new File(sitePackages, "certifi"),
                    new File(sitePackages, "pip/_vendor/certifi")
            };
            for (File certDir : certDirs) {
                if (!certDir.isDirectory()) continue;
                File ca = new File(certDir, "cacert.pem");
                boolean linkBroken = Files.isSymbolicLink(ca.toPath()) && !ca.isFile();
                if (!ca.isFile() || linkBroken) {
                    try {
                        if (Files.isSymbolicLink(ca.toPath()) || ca.exists()) {
                            Files.delete(ca.toPath());
                        }
                        Files.createSymbolicLink(ca.toPath(), tlsCert.toPath());
                    } catch (Exception ignored) {
                        // Best-effort certifi repair
                    }
                }
            }
        }
    }

    /**
     * Termux openjdk-17/21 extracts binaries into `$PREFIX/lib/jvm/java-*-openjdk/bin`
     * and relies on dpkg update-alternatives postinst to symlink them into `$PREFIX/bin`.
     * Pure-Java extraction skips postinst, so we create the relative symlinks here.
     */
    private static void ensureOpenJdkSymlinks(File prefixDir, File binDir) {
        String relJdkBin = findOpenJdkBinRelPath(prefixDir);
        if (relJdkBin == null) return;
        String[] tools = new String[] {
                "java", "javac", "jar", "javap", "javadoc",
                "jarsigner", "keytool", "jshell", "jlink", "jdeps", "jmod"
        };
        for (String tool : tools) {
            String relTarget = relJdkBin + "/" + tool;
            ensureRelativeSymlinkIfTargetExists(
                    prefixDir, binDir, tool, relTarget, "../" + relTarget);
        }
    }

    /** Locate relative path (from $PREFIX) of installed OpenJDK bin directory, if any. */
    public static String findOpenJdkBinRelPath(File prefixDir) {
        if (prefixDir == null) return null;
        String[] preferred = new String[] {
                "lib/jvm/java-17-openjdk/bin",
                "lib/jvm/java-21-openjdk/bin",
                "opt/openjdk/bin"
        };
        for (String rel : preferred) {
            File dir = new File(prefixDir, rel);
            if (new File(dir, "javac").isFile() || new File(dir, "java").isFile()) {
                return rel;
            }
        }
        File jvmRoot = new File(prefixDir, "lib/jvm");
        File[] kids = jvmRoot.isDirectory() ? jvmRoot.listFiles() : null;
        if (kids != null) {
            Arrays.sort(kids);
            for (File kid : kids) {
                if (!kid.isDirectory()) continue;
                File b = new File(kid, "bin");
                if (new File(b, "javac").isFile() || new File(b, "java").isFile()) {
                    return "lib/jvm/" + kid.getName() + "/bin";
                }
            }
        }
        return null;
    }

    /**
     * Termux `dart` installs real ELF binaries in `$PREFIX/lib/dart-sdk/bin/{dart,dartaotruntime}`
     * and writes a shell wrapper `exec $PREFIX/lib/dart-sdk/bin/dart "$@"` in `$PREFIX/bin/dart`.
     * On Android targetSdk > 28 (W^X), direct `exec` of app-private ELFs fails with EACCES/127.
     * Rewrite those launchers to invoke the real Dart SDK ELF through `$MSCODE_LINKER` while
     * preserving `argv[0]` inside `lib/dart-sdk/bin/` so Dart finds its `snapshots/` directory.
     */
    private static void ensureDartSdkWrappers(File prefixDir, File binDir) {
        File dartSdkBin = new File(prefixDir, "lib/dart-sdk/bin");
        if (!dartSdkBin.isDirectory()) return;
        String cleanPrefix = stripTrailingSlash(prefixDir.getAbsolutePath());
        String[] tools = new String[] { "dart", "dartaotruntime" };
        for (String tool : tools) {
            File realBin = new File(dartSdkBin, tool);
            if (!realBin.isFile()) continue;
            File wrapper = new File(binDir, tool);
            String targetPath = cleanPrefix + "/lib/dart-sdk/bin/" + tool;
            String content = "#!/system/bin/sh\n"
                    + "if [ \"" + tool + "\" = \"dart\" ] && [ -n \"$MSCODE_PROOT\" ] && [ -f \"$MSCODE_PROOT\" ]; then\n"
                    + "  _tmpd=\"${TMPDIR:-" + cleanPrefix + "/tmp}\"\n"
                    + "  mkdir -p \"$_tmpd\" 2>/dev/null || true\n"
                    + "  unset LD_PRELOAD\n"
                    + "  export PROOT_IGNORE_MISSING_BINDINGS=1\n"
                    + "  exec \"$MSCODE_PROOT\" --link2symlink --kill-on-exit -L -0 -r / \\\n"
                    + "    -b /system -b /data -b /dev -b /proc -b /sys -b /storage -b /sdcard -b /apex \\\n"
                    + "    -b \"" + cleanPrefix + "\" -b \"$_tmpd:/tmp\" -w \"$PWD\" \\\n"
                    + "    \"" + targetPath + "\" \"$@\"\n"
                    + "fi\n"
                    + "_L=\"${MSCODE_LINKER:-/system/bin/linker64}\"\n"
                    + "[ -x \"$_L\" ] || _L=/system/bin/linker\n"
                    + "if [ -x \"$_L\" ]; then\n"
                    + "  exec \"$_L\" \"" + targetPath + "\" \"$@\"\n"
                    + "fi\n"
                    + "exec \"" + targetPath + "\" \"$@\"\n";
            try {
                if (Files.isSymbolicLink(wrapper.toPath())) {
                    Files.delete(wrapper.toPath());
                }
                try (FileOutputStream fos = new FileOutputStream(wrapper)) {
                    fos.write(content.getBytes(StandardCharsets.UTF_8));
                }
                //noinspection ResultOfMethodCallIgnored
                wrapper.setReadable(true, false);
                //noinspection ResultOfMethodCallIgnored
                wrapper.setExecutable(true, false);
            } catch (Exception ignored) {
                // Best-effort launcher repair
            }
        }
    }

    private static void ensureRelativeSymlinkIfTargetExists(
            File prefixDir, File binDir, String aliasName, String relFromPrefix, String linkTarget) {
        File target = new File(prefixDir, relFromPrefix);
        File alias = new File(binDir, aliasName);
        if (!target.isFile()) return;
        if (alias.exists() || Files.isSymbolicLink(alias.toPath())) return;
        try {
            Files.createSymbolicLink(alias.toPath(), new File(linkTarget).toPath());
        } catch (Exception ignored) {
            // Non-fatal on filesystems disallowing symlinks
        }
    }

    private static void ensureSymlinkIfTargetExists(File binDir, String aliasName, String targetName) {
        File target = new File(binDir, targetName);
        File alias = new File(binDir, aliasName);
        if (!target.exists() && !Files.isSymbolicLink(target.toPath())) return;
        if (alias.exists() || Files.isSymbolicLink(alias.toPath())) return;
        try {
            Files.createSymbolicLink(alias.toPath(), new File(targetName).toPath());
        } catch (Exception ignored) {
            // Non-fatal on filesystems disallowing symlinks
        }
    }

    public static boolean isElfBinary(byte[] bytes) {
        return bytes != null
                && bytes.length >= 4
                && bytes[0] == 0x7f
                && bytes[1] == 'E'
                && bytes[2] == 'L'
                && bytes[3] == 'F';
    }

    private static boolean containsNulByte(byte[] bytes) {
        int checkLen = Math.min(bytes.length, 8192);
        for (int i = 0; i < checkLen; i++) {
            if (bytes[i] == 0) return true;
        }
        return false;
    }

    private static boolean isEligibleTextPath(File root, File file) {
        String rel = root != null
                ? root.toPath().relativize(file.toPath()).toString().replace('\\', '/')
                : file.getName();
        String lowerName = file.getName().toLowerCase(Locale.ROOT);

        if (rel.startsWith("bin/") || rel.startsWith("libexec/")
                || rel.startsWith("lib/pkgconfig/") || rel.startsWith("share/pkgconfig/")
                || rel.contains("/cmake/") || rel.startsWith("etc/")) {
            return true;
        }
        for (String ext : TEXT_EXTENSIONS) {
            if (lowerName.endsWith(ext)) return true;
        }
        return false;
    }

    private static byte[] readAllBytes(File file) throws IOException {
        int size = (int) file.length();
        byte[] buf = new byte[size];
        int offset = 0;
        try (FileInputStream fis = new FileInputStream(file)) {
            while (offset < size) {
                int r = fis.read(buf, offset, size - offset);
                if (r < 0) break;
                offset += r;
            }
        }
        if (offset == size) return buf;
        return Arrays.copyOf(buf, offset);
    }

    private static String stripTrailingSlash(String s) {
        if (s == null) return "";
        while (s.length() > 1 && s.endsWith("/")) {
            s = s.substring(0, s.length() - 1);
        }
        return s;
    }

    private static String deriveHomeFromPrefix(String cleanPrefix) {
        if (cleanPrefix.endsWith("/usr")) {
            return cleanPrefix.substring(0, cleanPrefix.length() - 4) + "/home";
        }
        return null;
    }
}
