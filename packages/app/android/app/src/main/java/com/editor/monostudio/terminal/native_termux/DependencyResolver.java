package com.editor.monostudio.terminal.native_termux;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Pure-Java Debian / Termux dependency resolver.
 *
 * Handles:
 *  - Package alias normalization (npm -> nodejs, python3 -> python, java/javac -> openjdk-17, etc.)
 *  - `Pre-Depends` ordered strictly ahead of `Depends` and the depending package
 *  - OR-alternatives (`a | b | c`): prefers already-installed candidate, then concrete index entry,
 *    then virtual `Provides` provider
 *  - Virtual `Provides` resolution
 *  - Cycle detection & safe breaking via 3-color DFS (no infinite recursion)
 *  - Core ABI runtime library upgrade enforcement (`libc++`, `libandroid-support`, `zlib`,
 *    `openssl`, `libicu`) whenever installed version lags behind the active Packages snapshot
 */
public final class DependencyResolver {

    /**
     * Core shared runtime libraries whose ABI must stay synchronized with the active
     * Termux Packages snapshot to avoid stale-library symbol mismatches (e.g. libc++_shared.so).
     */
    public static final List<String> CORE_RUNTIME_LIBS = Collections.unmodifiableList(Arrays.asList(
            "libc++",
            "libandroid-support",
            "zlib",
            "openssl",
            "libicu"
    ));

    /** Standard Termux package aliases so user/LSP requests resolve cleanly. */
    private static final Map<String, String> PACKAGE_ALIASES;
    static {
        Map<String, String> m = new HashMap<>();
        m.put("npx", "npm");
        m.put("node", "nodejs");
        m.put("nodejs-npm", "npm");
        m.put("python3", "python");
        m.put("pip", "python-pip");
        m.put("pip3", "python-pip");
        m.put("python-matplotlib", "matplotlib");
        m.put("py3-matplotlib", "matplotlib");
        m.put("py3-numpy", "python-numpy");
        m.put("py3-pillow", "python-pillow");
        m.put("py3-pip", "python-pip");
        m.put("py3-cryptography", "python-cryptography");
        m.put("py3-lxml", "python-lxml");
        m.put("sqlite3", "sqlite");
        m.put("g++", "clang");
        m.put("gcc", "clang");
        m.put("clang++", "clang");
        m.put("c++", "clang");
        m.put("java", "openjdk-17");
        m.put("javac", "openjdk-17");
        m.put("jdk", "openjdk-17");
        m.put("kotlinc", "kotlin");
        m.put("aapt2", "aapt2");
        m.put("apksigner", "apksigner");
        m.put("d8", "d8");
        m.put("zipalign", "aapt");
        m.put("cargo", "rust");
        m.put("rustc", "rust");
        m.put("rustfmt", "rust");
        m.put("clippy", "rust");
        PACKAGE_ALIASES = Collections.unmodifiableMap(m);
    }

    /** Classified failure exception thrown when a package or dependency cannot be resolved. */
    public static final class ResolutionException extends Exception {
        public final String failureCode; // MISSING_PACKAGE or MISSING_DEPENDENCY
        public final String packageName;

        public ResolutionException(String failureCode, String packageName, String message) {
            super(message);
            this.failureCode = failureCode;
            this.packageName = packageName;
        }
    }

    /** Resolution result containing ordered packages to install/upgrade and cycle diagnostics. */
    public static final class ResolutionPlan {
        public final List<DebianPackageEntry> installOrder;
        public final List<String> upgradedCoreLibs;
        public final List<String> brokenCycles;

        public ResolutionPlan(
                List<DebianPackageEntry> installOrder,
                List<String> upgradedCoreLibs,
                List<String> brokenCycles) {
            this.installOrder = Collections.unmodifiableList(installOrder);
            this.upgradedCoreLibs = Collections.unmodifiableList(upgradedCoreLibs);
            this.brokenCycles = Collections.unmodifiableList(brokenCycles);
        }
    }

    private enum VisitState { UNVISITED, VISITING, VISITED }

    private DependencyResolver() {}

    /** Normalize common CLI/tool aliases to their real Termux package name. */
    public static String normalizePackageAlias(String name) {
        if (name == null) return "";
        String trimmed = name.trim();
        String mapped = PACKAGE_ALIASES.get(trimmed);
        return mapped != null ? mapped : trimmed;
    }

    /**
     * Resolve requested packages against the given snapshot index and installed version map.
     *
     * @param index             parsed Packages index snapshot
     * @param requestedNames    requested package or alias names
     * @param installedVersions map of installed package name -> installed version string ("" if unknown)
     * @param forceReinstall    if true, include requested roots even if matching version is installed
     */
    public static ResolutionPlan resolve(
            PackagesIndexParser.PackagesIndex index,
            List<String> requestedNames,
            Map<String, String> installedVersions,
            boolean forceReinstall) throws ResolutionException {

        Map<String, String> installed = installedVersions != null
                ? installedVersions
                : Collections.emptyMap();

        Set<String> roots = new LinkedHashSet<>();
        for (String raw : requestedNames) {
            if (raw == null) continue;
            String trimmed = raw.trim();
            if (trimmed.isEmpty()) continue;
            // Never alias a name that already exists as a concrete package in the active index
            String normalized = index.contains(trimmed) ? trimmed : normalizePackageAlias(trimmed);
            if (!normalized.isEmpty()) {
                roots.add(normalized);
            }
        }
        if (roots.isEmpty()) {
            throw new ResolutionException("MISSING_PACKAGE", "", "No packages specified");
        }

        // 1) Check if any core ABI runtime library is installed at an older/unknown version
        //    than the current Packages snapshot — schedule them first so libc++/libicu/etc.
        //    never lag behind newly installed binaries like node/python/clang.
        List<String> upgradedCoreLibs = new ArrayList<>();
        Set<String> forcedUpgrades = new HashSet<>();
        for (String coreLib : CORE_RUNTIME_LIBS) {
            DebianPackageEntry snapEntry = index.get(coreLib);
            if (snapEntry == null) continue;
            if (installed.containsKey(coreLib)) {
                String instVer = installed.get(coreLib);
                if (needsUpgrade(instVer, snapEntry.version)) {
                    upgradedCoreLibs.add(coreLib);
                    forcedUpgrades.add(coreLib);
                }
            }
        }

        Map<String, VisitState> state = new HashMap<>();
        List<DebianPackageEntry> ordered = new ArrayList<>();
        Set<String> emitted = new HashSet<>();
        List<String> brokenCycles = new ArrayList<>();

        // Visit stale core runtime libraries first
        for (String coreLib : upgradedCoreLibs) {
            visit(coreLib, true, true, index, installed, forcedUpgrades,
                    state, ordered, emitted, brokenCycles);
        }

        // Visit requested roots
        for (String root : roots) {
            String concreteRoot = resolveConcreteOrProvider(root, index, installed);
            if (concreteRoot == null) {
                throw new ResolutionException(
                        "MISSING_PACKAGE",
                        root,
                        "Package '" + root + "' not found in Termux Packages index");
            }
            visit(concreteRoot, true, forceReinstall, index, installed, forcedUpgrades,
                    state, ordered, emitted, brokenCycles);
        }

        return new ResolutionPlan(ordered, upgradedCoreLibs, brokenCycles);
    }

    private static void visit(
            String pkgName,
            boolean isRoot,
            boolean forceInstall,
            PackagesIndexParser.PackagesIndex index,
            Map<String, String> installed,
            Set<String> forcedUpgrades,
            Map<String, VisitState> state,
            List<DebianPackageEntry> ordered,
            Set<String> emitted,
            List<String> brokenCycles) throws ResolutionException {

        VisitState current = state.get(pkgName);
        if (current == VisitState.VISITED) {
            return;
        }
        if (current == VisitState.VISITING) {
            // Safe cycle break: record diagnostic and unwind without infinite recursion
            brokenCycles.add(pkgName);
            return;
        }

        DebianPackageEntry entry = index.get(pkgName);
        if (entry == null) {
            throw new ResolutionException(
                    isRoot ? "MISSING_PACKAGE" : "MISSING_DEPENDENCY",
                    pkgName,
                    "Required package '" + pkgName + "' missing from Packages index");
        }

        boolean shouldInstall = forceInstall
                || forcedUpgrades.contains(pkgName)
                || !isSatisfiedAtSnapshot(pkgName, entry.version, installed);

        // If already up-to-date AND not a core-lib/forced root, still check its dependencies
        // only when it is being installed or upgraded; skip re-installing the package itself.
        state.put(pkgName, VisitState.VISITING);

        if (shouldInstall || isRoot) {
            // Pre-Depends MUST be visited and emitted strictly before regular Depends
            for (List<String> group : entry.preDepends) {
                String chosen = selectAlternative(group, index, installed, emitted);
                if (chosen == null) {
                    throw new ResolutionException(
                            "MISSING_DEPENDENCY",
                            String.join(" | ", group),
                            "Unresolvable Pre-Depends '" + String.join(" | ", group)
                                    + "' required by '" + pkgName + "'");
                }
                if (!chosen.equals(pkgName)) {
                    visit(chosen, false, false, index, installed, forcedUpgrades,
                            state, ordered, emitted, brokenCycles);
                }
            }

            // Regular Depends
            for (List<String> group : entry.depends) {
                String chosen = selectAlternative(group, index, installed, emitted);
                if (chosen == null) {
                    throw new ResolutionException(
                            "MISSING_DEPENDENCY",
                            String.join(" | ", group),
                            "Unresolvable Depends '" + String.join(" | ", group)
                                    + "' required by '" + pkgName + "'");
                }
                if (!chosen.equals(pkgName)) {
                    visit(chosen, false, false, index, installed, forcedUpgrades,
                            state, ordered, emitted, brokenCycles);
                }
            }
        }

        state.put(pkgName, VisitState.VISITED);

        if (shouldInstall && !emitted.contains(pkgName)) {
            emitted.add(pkgName);
            ordered.add(entry);
        }
    }

    /**
     * Resolves an OR-alternative group `a | b | c`:
     *  1. If any candidate (or one of its virtual providers) is already planned or installed
     *     at the current snapshot version, pick it to avoid redundant installs.
     *  2. Otherwise pick the first concrete package present in the index.
     *  3. Otherwise pick the first concrete package via `Provides`.
     */
    private static String selectAlternative(
            List<String> group,
            PackagesIndexParser.PackagesIndex index,
            Map<String, String> installed,
            Set<String> emitted) {

        // Pass 1: already emitted or already installed
        for (String alt : group) {
            if (emitted.contains(alt) && index.contains(alt)) return alt;
            if (installed.containsKey(alt) && index.contains(alt)) return alt;
            for (String provider : index.getProviders(alt)) {
                if (emitted.contains(provider) || installed.containsKey(provider)) {
                    return provider;
                }
            }
        }
        // Pass 2: first concrete package in index
        for (String alt : group) {
            if (index.contains(alt)) return alt;
        }
        // Pass 3: first virtual provider in index
        for (String alt : group) {
            List<String> providers = index.getProviders(alt);
            for (String provider : providers) {
                if (index.contains(provider)) return provider;
            }
        }
        return null;
    }

    private static String resolveConcreteOrProvider(
            String name,
            PackagesIndexParser.PackagesIndex index,
            Map<String, String> installed) {
        if (index.contains(name)) return name;
        List<String> providers = index.getProviders(name);
        for (String p : providers) {
            if (installed.containsKey(p) && index.contains(p)) return p;
        }
        for (String p : providers) {
            if (index.contains(p)) return p;
        }
        return null;
    }

    private static boolean isSatisfiedAtSnapshot(
            String pkgName, String snapshotVersion, Map<String, String> installed) {
        if (!installed.containsKey(pkgName)) return false;
        String instVer = installed.get(pkgName);
        // For core runtime libraries, require matching or newer version (empty version = stale)
        if (CORE_RUNTIME_LIBS.contains(pkgName)) {
            return !needsUpgrade(instVer, snapshotVersion);
        }
        // For non-core packages, if version is recorded and older, upgrade; if bootstrap-tracked
        // with matching version (or no version mismatch), treat as satisfied.
        if (instVer != null && !instVer.isEmpty() && snapshotVersion != null && !snapshotVersion.isEmpty()) {
            return PackagesIndexParser.compareDebianVersion(instVer, snapshotVersion) >= 0;
        }
        return true;
    }

    public static boolean needsUpgrade(String installedVersion, String snapshotVersion) {
        if (snapshotVersion == null || snapshotVersion.isEmpty()) return false;
        if (installedVersion == null || installedVersion.trim().isEmpty()) return true;
        return PackagesIndexParser.compareDebianVersion(installedVersion.trim(), snapshotVersion.trim()) < 0;
    }
}
