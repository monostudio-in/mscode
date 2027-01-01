package com.editor.monostudio.terminal.native_termux;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * Unit tests for {@link DependencyResolver}.
 */
public class DependencyResolverTest {

    private static List<String> namesOf(List<DebianPackageEntry> entries) {
        List<String> out = new ArrayList<>();
        for (DebianPackageEntry e : entries) {
            out.add(e.name);
        }
        return out;
    }

    @Test
    public void ordersPreDependsBeforeDependsAndResolvesOrAlternativesAndProvides() throws Exception {
        String rawIndex =
            "Package: libc++\n" +
            "Version: 27c\n" +
            "Filename: pool/libc++_27c.deb\n" +
            "SHA256: 01\n\n" +
            "Package: openssl\n" +
            "Version: 3.3.2\n" +
            "Pre-Depends: libc++\n" +
            "Provides: tls-provider\n" +
            "Filename: pool/openssl_3.3.2.deb\n" +
            "SHA256: 02\n\n" +
            "Package: zlib\n" +
            "Version: 1.3.1\n" +
            "Filename: pool/zlib_1.3.1.deb\n" +
            "SHA256: 03\n\n" +
            "Package: nodejs\n" +
            "Version: 22.12.0\n" +
            "Pre-Depends: libc++\n" +
            "Depends: missing-alt | zlib, tls-provider\n" +
            "Filename: pool/nodejs_22.12.0.deb\n" +
            "SHA256: 04\n";

        PackagesIndexParser.PackagesIndex index = PackagesIndexParser.parse(rawIndex);

        // Request via alias "node" -> normalized to "nodejs"
        DependencyResolver.ResolutionPlan plan = DependencyResolver.resolve(
            index,
            Collections.singletonList("node"),
            Collections.emptyMap(),
            false
        );

        List<String> order = namesOf(plan.installOrder);
        assertEquals(Arrays.asList("libc++", "zlib", "openssl", "nodejs"), order);
        assertTrue(plan.brokenCycles.isEmpty());
    }

    @Test
    public void realNpmPackageInIndexIsInstalledAlongsideNodejs() throws Exception {
        String rawIndex =
            "Package: nodejs\n" +
            "Version: 26.14.0\n" +
            "Filename: pool/nodejs_26.14.0.deb\n" +
            "SHA256: 01\n\n" +
            "Package: npm\n" +
            "Version: 12.2.3\n" +
            "Depends: nodejs | nodejs-lts\n" +
            "Filename: pool/npm_12.2.3_all.deb\n" +
            "SHA256: 02\n";

        PackagesIndexParser.PackagesIndex index = PackagesIndexParser.parse(rawIndex);

        DependencyResolver.ResolutionPlan plan = DependencyResolver.resolve(
            index,
            Arrays.asList("nodejs", "npm"),
            Collections.emptyMap(),
            false
        );

        assertEquals(Arrays.asList("nodejs", "npm"), namesOf(plan.installOrder));
    }

    @Test
    public void orAlternativePrefersAlreadyInstalledCandidate() throws Exception {
        String rawIndex =
            "Package: alt-a\n" +
            "Version: 1.0\n" +
            "Filename: pool/alt-a.deb\n" +
            "SHA256: 01\n\n" +
            "Package: alt-b\n" +
            "Version: 1.0\n" +
            "Filename: pool/alt-b.deb\n" +
            "SHA256: 02\n\n" +
            "Package: app\n" +
            "Version: 1.0\n" +
            "Depends: alt-a | alt-b\n" +
            "Filename: pool/app.deb\n" +
            "SHA256: 03\n";

        PackagesIndexParser.PackagesIndex index = PackagesIndexParser.parse(rawIndex);
        Map<String, String> installed = new HashMap<>();
        installed.put("alt-b", "1.0");

        DependencyResolver.ResolutionPlan plan = DependencyResolver.resolve(
            index,
            Collections.singletonList("app"),
            installed,
            false
        );

        // alt-b is already satisfied, so alt-a must NOT be redundantly installed
        assertEquals(Collections.singletonList("app"), namesOf(plan.installOrder));
    }

    @Test
    public void upgradesStaleCoreRuntimeLibrariesAheadOfRequestedPackage() throws Exception {
        String rawIndex =
            "Package: libc++\n" +
            "Version: 27c\n" +
            "Filename: pool/libc++_27c.deb\n" +
            "SHA256: 01\n\n" +
            "Package: nodejs\n" +
            "Version: 22.12.0\n" +
            "Depends: libc++\n" +
            "Filename: pool/nodejs_22.12.0.deb\n" +
            "SHA256: 02\n";

        PackagesIndexParser.PackagesIndex index = PackagesIndexParser.parse(rawIndex);

        // Bootstrap shipped an older libc++ (26d) — must be upgraded before nodejs
        Map<String, String> installed = new HashMap<>();
        installed.put("libc++", "26d");

        DependencyResolver.ResolutionPlan plan = DependencyResolver.resolve(
            index,
            Collections.singletonList("nodejs"),
            installed,
            false
        );

        assertEquals(Collections.singletonList("libc++"), plan.upgradedCoreLibs);
        assertEquals(Arrays.asList("libc++", "nodejs"), namesOf(plan.installOrder));
    }

    @Test
    public void breaksDependencyCyclesSafelyWithoutStackOverflow() throws Exception {
        String rawIndex =
            "Package: pkg-a\n" +
            "Version: 1.0\n" +
            "Depends: pkg-b\n" +
            "Filename: pool/pkg-a.deb\n" +
            "SHA256: 01\n\n" +
            "Package: pkg-b\n" +
            "Version: 1.0\n" +
            "Depends: pkg-a\n" +
            "Filename: pool/pkg-b.deb\n" +
            "SHA256: 02\n";

        PackagesIndexParser.PackagesIndex index = PackagesIndexParser.parse(rawIndex);

        DependencyResolver.ResolutionPlan plan = DependencyResolver.resolve(
            index,
            Collections.singletonList("pkg-a"),
            Collections.emptyMap(),
            false
        );

        List<String> order = namesOf(plan.installOrder);
        assertEquals(2, order.size());
        assertTrue(order.contains("pkg-a"));
        assertTrue(order.contains("pkg-b"));
        assertFalse(plan.brokenCycles.isEmpty());
    }

    @Test
    public void throwsClassifiedExceptionOnMissingPackageOrDependency() throws Exception {
        String rawIndex =
            "Package: broken-app\n" +
            "Version: 1.0\n" +
            "Depends: nonexistent-lib\n" +
            "Filename: pool/broken-app.deb\n" +
            "SHA256: 01\n";

        PackagesIndexParser.PackagesIndex index = PackagesIndexParser.parse(rawIndex);

        try {
            DependencyResolver.resolve(index, Collections.singletonList("does-not-exist"), Collections.emptyMap(), false);
            fail("Expected MISSING_PACKAGE");
        } catch (DependencyResolver.ResolutionException e) {
            assertEquals("MISSING_PACKAGE", e.failureCode);
            assertEquals("does-not-exist", e.packageName);
        }

        try {
            DependencyResolver.resolve(index, Collections.singletonList("broken-app"), Collections.emptyMap(), false);
            fail("Expected MISSING_DEPENDENCY");
        } catch (DependencyResolver.ResolutionException e) {
            assertEquals("MISSING_DEPENDENCY", e.failureCode);
            assertEquals("nonexistent-lib", e.packageName);
        }
    }

    @Test
    public void aliasesCargoAndRustcToTermuxRustPackage() throws Exception {
        String rawIndex =
            "Package: rust\n" +
            "Version: 1.100.1\n" +
            "Filename: pool/main/r/rust/rust_1.100.1_aarch64.deb\n" +
            "SHA256: aa\n\n" +
            "Package: rust-analyzer\n" +
            "Version: 20261207\n" +
            "Filename: pool/main/r/rust-analyzer/rust-analyzer_20261207_aarch64.deb\n" +
            "SHA256: bb\n";

        PackagesIndexParser.PackagesIndex index = PackagesIndexParser.parse(rawIndex);
        DependencyResolver.ResolutionPlan plan = DependencyResolver.resolve(
            index,
            Arrays.asList("rust", "cargo", "rust-analyzer"),
            Collections.emptyMap(),
            false
        );

        List<String> order = namesOf(plan.installOrder);
        assertEquals(Arrays.asList("rust", "rust-analyzer"), order);
    }
}
