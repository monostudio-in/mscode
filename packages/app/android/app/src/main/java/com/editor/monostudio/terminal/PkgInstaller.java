package com.editor.monostudio.terminal;

import android.util.Log;

import com.editor.monostudio.terminal.native_termux.AtomicPrefixTransaction;
import com.editor.monostudio.terminal.native_termux.DebianPackageEntry;
import com.editor.monostudio.terminal.native_termux.DependencyResolver;
import com.editor.monostudio.terminal.native_termux.PackagesIndexParser;
import com.editor.monostudio.terminal.native_termux.PrefixShebangNormalizer;
import com.editor.monostudio.terminal.native_termux.PureJavaDebExtractor;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;

/**
 * Transactional, pure-Java Termux package installer for Native bionic mode.
 *
 * Capabilities:
 *  - Fetches and parses one consistent `Packages.gz` snapshot via {@link PackagesIndexParser}
 *  - Resolves full dependency graphs (`Pre-Depends`, `Depends`, `a | b` alternatives,
 *    `Provides`, cycle detection) and automatically schedules upgrades for stale core
 *    shared libraries (`libc++`, `libandroid-support`, `zlib`, `openssl`, `libicu`)
 *  - Verifies every `.deb` SHA256 digest against the `Packages` index before extraction
 *  - Extracts `.deb` (`ar` -> `data.tar.{xz,zst,gz,}`) purely in Java using
 *    `commons-compress`, `xz`, and `aircompressor` (zero `toybox` or `$PREFIX/bin/xz` usage)
 *  - Rewrites `com.termux` shebangs/text scripts and creates compatibility symlinks
 *    (`nodejs` -> `node`, `python3` -> `python`)
 *  - Commits atomically into `$PREFIX` and rolls back completely on any failure
 *  - Propagates classified errors (`[SHA256_MISMATCH]`, `[MISSING_PACKAGE]`,
 *    `[MISSING_DEPENDENCY]`, `[NETWORK_ERROR]`) instead of silently succeeding
 */
public class PkgInstaller {

    private static final String TAG = "PkgInstaller";

    /** Primary & fallback Termux main mirrors. */
    private static final String[] REPO_MIRRORS = new String[] {
            "https://packages-cf.termux.dev/apt/termux-main",
            "https://packages.termux.dev/apt/termux-main"
    };

    private static final long INDEX_TTL_MS = 6L * 3600_000L;

    private final RootfsManager rootfs;
    private final String arch; // Termux arch: aarch64, arm, x86_64, i686

    public interface ProgressListener {
        void onLog(String message);
    }

    public PkgInstaller(RootfsManager rootfs, String deviceArch) {
        this.rootfs = rootfs;
        this.arch = normalizeArch(deviceArch);
    }

    public String getArch() {
        return arch;
    }

    /**
     * Install one or more packages (plus all resolved dependencies & stale core runtime libs)
     * in a single atomic transaction. Throws {@link IOException} with classified failure codes
     * if resolution, SHA256 verification, extraction, or commit fails.
     */
    public String install(List<String> packages, ProgressListener log) throws IOException {
        return install(packages, false, log);
    }

    public String install(List<String> packages, boolean forceReinstall, ProgressListener log)
            throws IOException {
        if (!rootfs.isBootstrapReady()) {
            throw new IOException("[BOOTSTRAP_NOT_READY] Bootstrap not ready — run initSetup first");
        }
        if (packages == null || packages.isEmpty()) {
            throw new IOException("[MISSING_PACKAGE] No packages specified");
        }

        File prefix = new File(rootfs.getPrefixPath());
        File cache = new File(rootfs.getFilesDir(), "pkg-cache");
        if (!cache.exists() && !cache.mkdirs()) {
            throw new IOException("Cannot create pkg-cache");
        }

        File infoDir = new File(prefix, "var/lib/dpkg/info");
        File statusFile = new File(prefix, "var/lib/dpkg/status");
        //noinspection ResultOfMethodCallIgnored
        infoDir.mkdirs();
        if (!statusFile.exists()) {
            try (FileOutputStream fos = new FileOutputStream(statusFile)) {
                fos.write("# MS Code package status\n".getBytes(StandardCharsets.UTF_8));
            }
        }

        // 1) Load single snapshot Packages index
        PackagesIndexParser.PackagesIndex index = loadPackagesIndex(cache, false, log);

        // 2) Read currently installed versions from dpkg metadata
        Map<String, String> installedVersions = readInstalledVersions(infoDir, statusFile);

        // Verify requested roots are genuinely intact (not a legacy versionless .list stub
        // or a half-extracted package missing its entrypoint, e.g. nodejs without npm-cli.js).
        evictIncompleteRequestedRoots(prefix, packages, installedVersions, log);

        // 3) Resolve full dependency plan (Pre-Depends, Depends, OR groups, Provides, cycles, core libs)
        DependencyResolver.ResolutionPlan plan;
        try {
            plan = DependencyResolver.resolve(index, packages, installedVersions, forceReinstall);
        } catch (DependencyResolver.ResolutionException re) {
            // If index cache was stale, refresh once and retry resolution
            logMsg(log, "Refreshing package index and retrying resolution…");
            index = loadPackagesIndex(cache, true, log);
            try {
                plan = DependencyResolver.resolve(index, packages, installedVersions, forceReinstall);
            } catch (DependencyResolver.ResolutionException re2) {
                throw new IOException("[" + re2.failureCode + "] " + re2.getMessage(), re2);
            }
        }

        if (!plan.upgradedCoreLibs.isEmpty()) {
            logMsg(log, "Core runtime libraries scheduled for snapshot sync: "
                    + String.join(", ", plan.upgradedCoreLibs));
        }

        if (plan.installOrder.isEmpty()) {
            PrefixShebangNormalizer.ensureCompatibilitySymlinks(prefix);
            logMsg(log, "All requested packages are already up to date with the active snapshot.");
            return "up-to-date: " + String.join(", ", packages);
        }

        logMsg(log, "Resolved " + plan.installOrder.size() + " package(s) in topological order.");

        // 4) Download & SHA256-verify ALL .deb files BEFORE mutating $PREFIX
        Map<DebianPackageEntry, File> verifiedDebs = new LinkedHashMap<>();
        for (DebianPackageEntry entry : plan.installOrder) {
            File deb = downloadAndVerifyDeb(entry, cache, log);
            verifiedDebs.put(entry, deb);
        }

        // 5) Transactional extract -> normalize -> commit (with full rollback on ANY error)
        AtomicPrefixTransaction tx = new AtomicPrefixTransaction(prefix, cache);
        Map<DebianPackageEntry, List<String>> installedLists = new LinkedHashMap<>();
        StringBuilder summary = new StringBuilder();
        try {
            for (Map.Entry<DebianPackageEntry, File> item : verifiedDebs.entrySet()) {
                DebianPackageEntry entry = item.getKey();
                File debFile = item.getValue();

                logMsg(log, "Extracting " + entry.name + " (" + entry.version + ") via pure-Java decoder…");
                File stageDir = tx.createPackageStageDir(entry.name);
                File stagedUsr = PureJavaDebExtractor.extractDebToStage(debFile, entry.sha256, stageDir);

                int rewritten = PrefixShebangNormalizer.normalizeTree(stagedUsr, rootfs.getPrefixPath());
                if (rewritten > 0) {
                    logMsg(log, "Normalized " + rewritten + " script/symlink prefix path(s) in " + entry.name);
                }

                List<String> relFiles = PureJavaDebExtractor.collectRelativePaths(stagedUsr);
                tx.applyStagedTree(stagedUsr);
                installedLists.put(entry, relFiles);
                summary.append("installed: ").append(entry.name)
                        .append(" (").append(entry.version).append(")\n");
                logMsg(log, "✓ " + entry.name + " " + entry.version);
            }

            tx.commit();
        } catch (Exception e) {
            logMsg(log, "✗ Install failed (" + e.getMessage() + ") — rolling back transaction cleanly…");
            tx.rollback();
            if (e instanceof IOException) {
                throw (IOException) e;
            }
            throw new IOException("Package installation rolled back: " + e.getMessage(), e);
        }

        // 6) Record dpkg metadata & ensure compatibility symlinks (nodejs -> node, etc.)
        for (Map.Entry<DebianPackageEntry, List<String>> rec : installedLists.entrySet()) {
            recordInstalledMetadata(infoDir, statusFile, rec.getKey(), rec.getValue());
        }
        PrefixShebangNormalizer.ensureCompatibilitySymlinks(prefix);

        return summary.toString().trim();
    }

    /** List packages that have a .list file under var/lib/dpkg/info. */
    public List<String> listInstalled() {
        List<String> out = new ArrayList<>();
        File infoDir = new File(rootfs.getPrefixPath(), "var/lib/dpkg/info");
        File[] files = infoDir.listFiles();
        if (files == null) return out;
        for (File f : files) {
            String n = f.getName();
            if (n.endsWith(".list")) {
                out.add(n.substring(0, n.length() - 5));
            }
        }
        Collections.sort(out);
        return out;
    }

    /** Read installed package name -> version map from dpkg info & status files. */
    public Map<String, String> readInstalledVersions(File infoDir, File statusFile) {
        Map<String, String> versions = new LinkedHashMap<>();

        // 1) Parse var/lib/dpkg/status first (bootstrap packages record Version here)
        if (statusFile != null && statusFile.isFile()) {
            try (BufferedReader br = new BufferedReader(
                    new InputStreamReader(new FileInputStream(statusFile), StandardCharsets.UTF_8))) {
                String line;
                String curPkg = null;
                String curVer = "";
                boolean okInstalled = false;
                while ((line = br.readLine()) != null) {
                    if (line.trim().isEmpty()) {
                        if (curPkg != null && okInstalled) {
                            versions.put(curPkg, curVer);
                        }
                        curPkg = null;
                        curVer = "";
                        okInstalled = false;
                    } else if (line.startsWith("Package: ")) {
                        curPkg = line.substring(9).trim();
                    } else if (line.startsWith("Version: ")) {
                        curVer = line.substring(9).trim();
                    } else if (line.startsWith("Status: ") && line.contains("installed")) {
                        okInstalled = true;
                    }
                }
                if (curPkg != null && okInstalled) {
                    versions.put(curPkg, curVer);
                }
            } catch (IOException ignored) {
                // Best-effort status read
            }
        }

        // 2) Overlay .list / .version markers from var/lib/dpkg/info
        File[] files = infoDir != null ? infoDir.listFiles() : null;
        if (files != null) {
            for (File f : files) {
                String name = f.getName();
                if (name.endsWith(".list")) {
                    String pkg = name.substring(0, name.length() - 5);
                    versions.putIfAbsent(pkg, "");
                } else if (name.endsWith(".version")) {
                    String pkg = name.substring(0, name.length() - 8);
                    String v = readTrimmedFile(f);
                    if (!v.isEmpty()) {
                        versions.put(pkg, v);
                    }
                }
            }
        }
        return versions;
    }

    /**
     * Evict any requested root package from `installedVersions` if it was only recorded by a
     * legacy versionless `.list` stub OR is missing its expected core binary/entrypoint
     * (e.g. `nodejs` without `bin/node` or `lib/node_modules/npm/bin/npm-cli.js`), so the
     * transactional installer cleanly repairs it from the active snapshot.
     */
    private void evictIncompleteRequestedRoots(
            File prefix,
            List<String> requestedNames,
            Map<String, String> installedVersions,
            ProgressListener log) {
        if (requestedNames == null) return;
        for (String raw : requestedNames) {
            String pkg = DependencyResolver.normalizePackageAlias(raw);
            if (!installedVersions.containsKey(pkg)) continue;
            String ver = installedVersions.get(pkg);
            boolean missingVersion = (ver == null || ver.trim().isEmpty());
            boolean missingArtifact = !isPackageEntrypointIntact(prefix, pkg);
            if (missingVersion || missingArtifact) {
                installedVersions.remove(pkg);
                logMsg(log, "Scheduling clean reinstall for '" + pkg + "' ("
                        + (missingArtifact ? "missing entrypoint" : "legacy versionless install") + ")");
            }
        }
    }

    private static boolean isPackageEntrypointIntact(File prefix, String pkg) {
        switch (pkg) {
            case "nodejs":
            case "nodejs-lts":
                return new File(prefix, "bin/node").isFile();
            case "npm":
                return new File(prefix, "lib/node_modules/npm/bin/npm-cli.js").isFile()
                        || new File(prefix, "bin/npm").exists();
            case "python":
                return new File(prefix, "bin/python").isFile()
                        || new File(prefix, "bin/python3").isFile();
            case "sqlite":
                return new File(prefix, "bin/sqlite3").isFile();
            case "clang":
                return new File(prefix, "bin/clang").isFile();
            case "openjdk-17":
            case "openjdk-21":
                return (new File(prefix, "bin/javac").isFile() && new File(prefix, "bin/java").isFile())
                        || PrefixShebangNormalizer.findOpenJdkBinRelPath(prefix) != null;
            case "dart":
                return new File(prefix, "lib/dart-sdk/bin/dart").isFile()
                        || new File(prefix, "bin/dart").isFile();
            case "rust":
                return new File(prefix, "bin/rustc").isFile();
            case "git":
                return new File(prefix, "bin/git").isFile();
            default:
                return true;
        }
    }

    // ─── Index & Download ─────────────────────────────────────────────────────

    private PackagesIndexParser.PackagesIndex loadPackagesIndex(
            File cache, boolean forceRefresh, ProgressListener log) throws IOException {
        File indexCache = new File(cache, "Packages-" + arch);
        File indexGz = new File(cache, "Packages-" + arch + ".gz");

        boolean needFetch = forceRefresh
                || !indexCache.exists()
                || indexCache.length() == 0
                || (System.currentTimeMillis() - indexCache.lastModified()) > INDEX_TTL_MS;

        if (needFetch) {
            logMsg(log, "Fetching Termux Packages index (" + arch + ")…");
            String relPath = "/dists/stable/main/binary-" + arch + "/Packages.gz";
            downloadFromMirrors(relPath, indexGz);

            File tmpPlain = new File(cache, "Packages-" + arch + ".tmp");
            try (GZIPInputStream gis = new GZIPInputStream(new FileInputStream(indexGz));
                 FileOutputStream fos = new FileOutputStream(tmpPlain)) {
                RootfsManager.pipe(gis, fos);
            }
            if (indexCache.exists()) {
                //noinspection ResultOfMethodCallIgnored
                indexCache.delete();
            }
            if (!tmpPlain.renameTo(indexCache)) {
                throw new IOException("Failed to finalize Packages index cache");
            }
        }

        try (InputStreamReader reader = new InputStreamReader(
                new FileInputStream(indexCache), StandardCharsets.UTF_8)) {
            return PackagesIndexParser.parse(reader);
        }
    }

    private File downloadAndVerifyDeb(
            DebianPackageEntry entry, File cache, ProgressListener log) throws IOException {
        File dest = new File(cache, new File(entry.filename).getName());

        if (dest.exists() && dest.length() > 0) {
            try {
                PureJavaDebExtractor.verifySha256(dest, entry.sha256);
                logMsg(log, "Verified cached " + dest.getName());
                return dest;
            } catch (PureJavaDebExtractor.Sha256MismatchException mismatch) {
                logMsg(log, "Cached " + dest.getName() + " failed SHA256 — re-downloading…");
                //noinspection ResultOfMethodCallIgnored
                dest.delete();
            }
        }

        logMsg(log, "Downloading " + entry.name + " (" + entry.version + ")…");
        File tmpDeb = new File(cache, dest.getName() + ".part");
        try {
            downloadFromMirrors("/" + entry.filename, tmpDeb);
            PureJavaDebExtractor.verifySha256(tmpDeb, entry.sha256);
            if (dest.exists()) {
                //noinspection ResultOfMethodCallIgnored
                dest.delete();
            }
            if (!tmpDeb.renameTo(dest)) {
                throw new IOException("Failed to commit cached deb: " + dest.getName());
            }
            return dest;
        } catch (IOException e) {
            //noinspection ResultOfMethodCallIgnored
            tmpDeb.delete();
            throw e;
        }
    }

    private void downloadFromMirrors(String relPath, File dest) throws IOException {
        IOException lastErr = null;
        for (String base : REPO_MIRRORS) {
            String url = base + relPath;
            try {
                downloadFile(url, dest);
                return;
            } catch (IOException e) {
                lastErr = e;
                Log.w(TAG, "Mirror failed (" + url + "): " + e.getMessage());
            }
        }
        throw new IOException("[NETWORK_ERROR] Failed to download " + relPath
                + (lastErr != null ? ": " + lastErr.getMessage() : ""), lastErr);
    }

    private static void recordInstalledMetadata(
            File infoDir, File statusFile, DebianPackageEntry entry, List<String> relPaths)
            throws IOException {
        File listFile = new File(infoDir, entry.name + ".list");
        try (FileOutputStream fos = new FileOutputStream(listFile)) {
            StringBuilder sb = new StringBuilder();
            for (String rel : relPaths) {
                sb.append(rel).append('\n');
            }
            fos.write(sb.toString().getBytes(StandardCharsets.UTF_8));
        }

        File verFile = new File(infoDir, entry.name + ".version");
        try (FileOutputStream fos = new FileOutputStream(verFile)) {
            fos.write((entry.version + "\n").getBytes(StandardCharsets.UTF_8));
        }

        try (FileOutputStream fos = new FileOutputStream(statusFile, true)) {
            String block = "\nPackage: " + entry.name
                    + "\nStatus: install ok installed"
                    + "\nVersion: " + entry.version
                    + "\nArchitecture: " + entry.architecture + "\n";
            fos.write(block.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static String readTrimmedFile(File f) {
        try (BufferedReader br = new BufferedReader(
                new InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8))) {
            String line = br.readLine();
            return line != null ? line.trim() : "";
        } catch (IOException e) {
            return "";
        }
    }

    private static String normalizeArch(String deviceArch) {
        if (deviceArch == null) return "aarch64";
        if (deviceArch.contains("arm64") || deviceArch.contains("aarch64")) return "aarch64";
        if (deviceArch.contains("x86_64") || deviceArch.contains("amd64")) return "x86_64";
        if (deviceArch.contains("x86") || deviceArch.contains("i686")) return "i686";
        if (deviceArch.contains("arm")) return "arm";
        return "aarch64";
    }

    private static void downloadFile(String urlStr, File dest) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(30_000);
        conn.setReadTimeout(300_000);
        conn.setInstanceFollowRedirects(true);
        conn.connect();
        int code = conn.getResponseCode();
        if (code >= 400) {
            throw new IOException("HTTP " + code + " for " + urlStr);
        }
        File parent = dest.getParentFile();
        if (parent != null) {
            //noinspection ResultOfMethodCallIgnored
            parent.mkdirs();
        }
        try (InputStream in = conn.getInputStream();
             FileOutputStream out = new FileOutputStream(dest)) {
            RootfsManager.pipe(in, out);
        }
    }

    private static void logMsg(ProgressListener log, String msg) {
        Log.i(TAG, msg);
        if (log != null) log.onLog(msg);
    }
}
