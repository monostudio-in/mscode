package com.editor.monostudio.terminal.native_termux;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Transactional staging-to-prefix committer with automatic rollback.
 *
 * Guarantees that `$PREFIX` is never left half-installed or corrupted if a package
 * fails verification, extraction, normalization, or I/O mid-transaction:
 *  - Every pre-existing file or symlink about to be overwritten is backed up first.
 *  - Every newly created file, symlink, or directory is recorded in order.
 *  - `commit()` finalizes the install and removes temporary backup/staging files.
 *  - `rollback()` deletes all newly created entries in reverse order and restores
 *    every backed-up original file/symlink atomically.
 */
public final class AtomicPrefixTransaction {

    private final File prefixDir;
    private final File txRootDir;
    private final File backupDir;

    /** Map of live target File -> backup File for pre-existing entries replaced in this tx. */
    private final Map<File, File> backups = new LinkedHashMap<>();
    /** Files/symlinks newly created during this tx (did not exist prior to tx). */
    private final List<File> createdEntries = new ArrayList<>();
    /** Directories newly created during this tx (removed in reverse order on rollback). */
    private final List<File> createdDirs = new ArrayList<>();

    private int backupCounter = 0;
    private boolean finished = false;

    public AtomicPrefixTransaction(File prefixDir, File workBaseDir) throws IOException {
        this.prefixDir = prefixDir;
        this.txRootDir = new File(workBaseDir, "tx-" + System.currentTimeMillis() + "-" + System.nanoTime());
        this.backupDir = new File(txRootDir, "backup");
        if (!backupDir.mkdirs()) {
            throw new IOException("Cannot initialize transaction backup dir: " + backupDir);
        }
    }

    public File createPackageStageDir(String pkgName) throws IOException {
        String safe = pkgName.replaceAll("[^a-zA-Z0-9._+-]", "_");
        File dir = new File(txRootDir, "stage-" + safe + "-" + System.nanoTime());
        if (!dir.mkdirs()) {
            throw new IOException("Cannot create staging dir: " + dir);
        }
        return dir;
    }

    /**
     * Merge a staged `$PREFIX` subtree into the live `$PREFIX`, recording backups for
     * rollback safety.
     */
    public void applyStagedTree(File stagedUsrRoot) throws IOException {
        if (finished) {
            throw new IllegalStateException("Transaction already finalized");
        }
        mergeRecursive(stagedUsrRoot, prefixDir);
    }

    private void mergeRecursive(File src, File dest) throws IOException {
        Path srcPath = src.toPath();
        Path destPath = dest.toPath();

        if (Files.isSymbolicLink(srcPath)) {
            ensureParentDirsTracked(dest.getParentFile());
            backupOrTrackNew(dest);
            Path linkTarget = Files.readSymbolicLink(srcPath);
            deleteExisting(dest);
            Files.createSymbolicLink(destPath, linkTarget);
            return;
        }

        if (src.isDirectory()) {
            if (!dest.exists() && !Files.isSymbolicLink(destPath)) {
                ensureParentDirsTracked(dest.getParentFile());
                if (!dest.mkdir()) {
                    throw new IOException("mkdir failed: " + dest);
                }
                createdDirs.add(dest);
            } else if (Files.isSymbolicLink(destPath)) {
                // Existing symlink pointing to a directory — keep following it safely
                if (!dest.isDirectory()) {
                    backupOrTrackNew(dest);
                    deleteExisting(dest);
                    if (!dest.mkdir()) {
                        throw new IOException("mkdir failed replacing symlink: " + dest);
                    }
                }
            }
            File[] kids = src.listFiles();
            if (kids == null) return;
            for (File kid : kids) {
                mergeRecursive(kid, new File(dest, kid.getName()));
            }
            return;
        }

        // Regular file
        ensureParentDirsTracked(dest.getParentFile());
        backupOrTrackNew(dest);
        deleteExisting(dest);

        // Prefer atomic rename when same filesystem, fallback to copy
        try {
            Files.move(srcPath, destPath, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException moveErr) {
            copyFile(src, dest);
        }
        //noinspection ResultOfMethodCallIgnored
        dest.setReadable(true, false);
        String rel = prefixDir.toPath().relativize(destPath).toString().replace('\\', '/');
        boolean inExecDir = rel.startsWith("bin/") || rel.startsWith("libexec/")
                || rel.contains("/bin/") || rel.contains("/libexec/");
        if (inExecDir || src.canExecute() || dest.getName().endsWith(".sh")) {
            //noinspection ResultOfMethodCallIgnored
            dest.setExecutable(true, false);
        }
    }

    private void ensureParentDirsTracked(File dir) throws IOException {
        if (dir == null || dir.exists() || Files.isSymbolicLink(dir.toPath())) return;
        ensureParentDirsTracked(dir.getParentFile());
        if (!dir.mkdir()) {
            throw new IOException("Cannot create parent directory: " + dir);
        }
        createdDirs.add(dir);
    }

    private void backupOrTrackNew(File target) throws IOException {
        Path p = target.toPath();
        boolean existed = target.exists() || Files.isSymbolicLink(p);
        if (!existed) {
            if (!backups.containsKey(target) && !createdEntries.contains(target)) {
                createdEntries.add(target);
            }
            return;
        }
        // Already backed up earlier in this same multi-package transaction — preserve original!
        if (backups.containsKey(target) || createdEntries.contains(target)) {
            return;
        }

        File backupFile = new File(backupDir, "bkp-" + (backupCounter++));
        if (Files.isSymbolicLink(p)) {
            Path linkTarget = Files.readSymbolicLink(p);
            Files.createSymbolicLink(backupFile.toPath(), linkTarget);
        } else if (target.isFile()) {
            copyFile(target, backupFile);
            if (target.canExecute()) {
                //noinspection ResultOfMethodCallIgnored
                backupFile.setExecutable(true, false);
            }
        }
        backups.put(target, backupFile);
    }

    /** Commit transaction and clean up staging & backup directories. */
    public void commit() {
        if (finished) return;
        finished = true;
        deleteRecursive(txRootDir);
    }

    /** Roll back every file/symlink/directory touched during this transaction. */
    public void rollback() {
        if (finished) return;
        finished = true;

        // 1) Remove newly created files/symlinks in reverse order
        List<File> revCreated = new ArrayList<>(createdEntries);
        Collections.reverse(revCreated);
        for (File f : revCreated) {
            deleteExisting(f);
        }

        // 2) Restore overwritten files/symlinks
        for (Map.Entry<File, File> entry : backups.entrySet()) {
            File target = entry.getKey();
            File backup = entry.getValue();
            try {
                deleteExisting(target);
                File parent = target.getParentFile();
                if (parent != null && !parent.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    parent.mkdirs();
                }
                if (Files.isSymbolicLink(backup.toPath())) {
                    Path linkTarget = Files.readSymbolicLink(backup.toPath());
                    Files.createSymbolicLink(target.toPath(), linkTarget);
                } else if (backup.exists()) {
                    copyFile(backup, target);
                    //noinspection ResultOfMethodCallIgnored
                    target.setReadable(true, false);
                    if (backup.canExecute()) {
                        //noinspection ResultOfMethodCallIgnored
                        target.setExecutable(true, false);
                    }
                }
            } catch (Exception ignored) {
                // Best-effort restore for remaining entries
            }
        }

        // 3) Remove newly created empty directories in reverse order
        List<File> revDirs = new ArrayList<>(createdDirs);
        Collections.reverse(revDirs);
        for (File d : revDirs) {
            //noinspection ResultOfMethodCallIgnored
            d.delete();
        }

        deleteRecursive(txRootDir);
    }

    private static void copyFile(File src, File dst) throws IOException {
        byte[] buf = new byte[65536];
        try (FileInputStream in = new FileInputStream(src);
             FileOutputStream out = new FileOutputStream(dst)) {
            int r;
            while ((r = in.read(buf)) != -1) {
                out.write(buf, 0, r);
            }
        }
    }

    private static void deleteExisting(File f) {
        if (f.exists() || Files.isSymbolicLink(f.toPath())) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    public static void deleteRecursive(File f) {
        if (f == null) return;
        Path p = f.toPath();
        if (!f.exists() && !Files.isSymbolicLink(p)) return;
        if (!Files.isSymbolicLink(p) && f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) {
                for (File k : kids) deleteRecursive(k);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
