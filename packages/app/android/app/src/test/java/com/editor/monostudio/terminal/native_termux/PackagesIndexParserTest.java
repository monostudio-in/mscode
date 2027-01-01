package com.editor.monostudio.terminal.native_termux;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * Unit tests for {@link PackagesIndexParser}.
 */
public class PackagesIndexParserTest {

    @Test
    public void parsesFoldedFieldsSha256PreDependsOrGroupsAndProvides() throws Exception {
        String indexText =
            "Package: nodejs\n" +
            "Version: 22.12.0-1\n" +
            "Architecture: aarch64\n" +
            "Pre-Depends: libc++ (>= 27b),\n" +
            " libandroid-support\n" +
            "Depends: zlib | libz (>= 1.2), openssl:any (>= 3.2.0),\n" +
            " libicu (>= 74.1)\n" +
            "Provides: node (= 22.12.0), javascript-runtime\n" +
            "Filename: pool/main/n/nodejs/nodejs_22.12.0-1_aarch64.deb\n" +
            "SHA256: abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789\n" +
            "\n" +
            "Package: libc++\n" +
            "Version: 27c\n" +
            "Architecture: aarch64\n" +
            "Filename: pool/main/l/libc++/libc++_27c_aarch64.deb\n" +
            "SHA256: 1111111111111111111111111111111111111111111111111111111111111111\n";

        PackagesIndexParser.PackagesIndex index = PackagesIndexParser.parse(indexText);
        assertEquals(2, index.size());

        DebianPackageEntry node = index.get("nodejs");
        assertNotNull(node);
        assertEquals("22.12.0-1", node.version);
        assertEquals("aarch64", node.architecture);
        assertEquals("pool/main/n/nodejs/nodejs_22.12.0-1_aarch64.deb", node.filename);
        assertEquals("abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789", node.sha256);

        // Pre-Depends with folded continuation line
        assertEquals(2, node.preDepends.size());
        assertEquals(Arrays.asList("libc++"), node.preDepends.get(0));
        assertEquals(Arrays.asList("libandroid-support"), node.preDepends.get(1));

        // Depends with OR-alternative, :any multiarch qualifier, and folded continuation
        assertEquals(3, node.depends.size());
        assertEquals(Arrays.asList("zlib", "libz"), node.depends.get(0));
        assertEquals(Arrays.asList("openssl"), node.depends.get(1));
        assertEquals(Arrays.asList("libicu"), node.depends.get(2));

        // Provides indexed cleanly
        assertEquals(Arrays.asList("node", "javascript-runtime"), node.provides);
        assertEquals(Arrays.asList("nodejs"), index.getProviders("javascript-runtime"));
        assertEquals(Arrays.asList("nodejs"), index.getProviders("node"));
    }

    @Test
    public void duplicateStanzaPrefersHigherDebianVersion() throws Exception {
        String indexText =
            "Package: libc++\n" +
            "Version: 27b\n" +
            "Filename: pool/libc++_27b.deb\n" +
            "SHA256: aaaa\n" +
            "\n" +
            "Package: libc++\n" +
            "Version: 27c\n" +
            "Filename: pool/libc++_27c.deb\n" +
            "SHA256: bbbb\n" +
            "\n" +
            "Package: libc++\n" +
            "Version: 26d\n" +
            "Filename: pool/libc++_26d.deb\n" +
            "SHA256: cccc\n";

        PackagesIndexParser.PackagesIndex index = PackagesIndexParser.parse(indexText);
        DebianPackageEntry entry = index.get("libc++");
        assertNotNull(entry);
        assertEquals("27c", entry.version);
        assertEquals("bbbb", entry.sha256);
    }

    @Test
    public void comparesDebianVersionsWithEpochsNumericRunsAndTilde() {
        // Epoch dominates
        assertTrue(PackagesIndexParser.compareDebianVersion("1:1.0", "2.99.9") > 0);
        // Numeric runs compare numerically, not lexicographically
        assertTrue(PackagesIndexParser.compareDebianVersion("22.10.0", "22.2.0") > 0);
        // Tilde sorts earlier than everything, even empty string
        assertTrue(PackagesIndexParser.compareDebianVersion("1.0~rc1", "1.0") < 0);
        assertTrue(PackagesIndexParser.compareDebianVersion("1.0~beta", "1.0~rc1") < 0);
        // Leading zeros normalize
        assertEquals(0, PackagesIndexParser.compareDebianVersion("1.02", "1.2"));
    }

    @Test
    public void stripsVersionAndMultiarchQualifiersInOrGroups() {
        List<List<String>> groups = PackagesIndexParser.parseDependencyGroups(
            "foo:any (>= 1.0) | bar:aarch64 (= 2.0), baz (<< 3.0)"
        );
        assertEquals(2, groups.size());
        assertEquals(Arrays.asList("foo", "bar"), groups.get(0));
        assertEquals(Arrays.asList("baz"), groups.get(1));
    }
}
