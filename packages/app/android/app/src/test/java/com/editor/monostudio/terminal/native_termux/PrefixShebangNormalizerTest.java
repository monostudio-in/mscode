package com.editor.monostudio.terminal.native_termux;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * Unit tests for {@link PrefixShebangNormalizer}.
 */
public class PrefixShebangNormalizerTest {

    private static final String APP_PREFIX = "/data/data/com.editor.monostudio/files/usr";

    @Rule
    public TemporaryFolder tempFolder = new TemporaryFolder();

    @Test
    public void rewritesShebangAndEmbeddedTermuxPathsInTextScripts() throws Exception {
        File prefix = tempFolder.newFolder("staged_usr");
        File bin = new File(prefix, "bin");
        assertTrue(bin.mkdirs());

        File npmScript = new File(bin, "npm");
        String original =
            "#!/data/data/com.termux/files/usr/bin/env node\n" +
            "const prefix = '/data/data/com.termux/files/usr';\n" +
            "const home = '/data/data/com.termux/files/home';\n";
        Files.write(npmScript.toPath(), original.getBytes(StandardCharsets.UTF_8));

        File pcDir = new File(prefix, "lib/pkgconfig");
        assertTrue(pcDir.mkdirs());
        File pcFile = new File(pcDir, "zlib.pc");
        Files.write(
            pcFile.toPath(),
            "prefix=/data/data/com.termux/files/usr\nincludedir=${prefix}/include\n"
                .getBytes(StandardCharsets.UTF_8)
        );

        int modified = PrefixShebangNormalizer.normalizeTree(prefix, APP_PREFIX);
        assertEquals(2, modified);

        String rewrittenNpm = new String(Files.readAllBytes(npmScript.toPath()), StandardCharsets.UTF_8);
        assertTrue(rewrittenNpm.startsWith("#!" + APP_PREFIX + "/bin/env node\n"));
        assertTrue(rewrittenNpm.contains("const prefix = '" + APP_PREFIX + "';"));
        assertTrue(rewrittenNpm.contains("const home = '/data/data/com.editor.monostudio/files/home';"));
        assertTrue(npmScript.canExecute());

        String rewrittenPc = new String(Files.readAllBytes(pcFile.toPath()), StandardCharsets.UTF_8);
        assertTrue(rewrittenPc.contains("prefix=" + APP_PREFIX));
    }

    @Test
    public void neverModifiesElfOrBinaryFilesContainingTermuxString() throws Exception {
        File prefix = tempFolder.newFolder("staged_bin");
        File bin = new File(prefix, "bin");
        assertTrue(bin.mkdirs());

        // Synthetic ELF binary containing hardcoded /data/data/com.termux/files/usr string
        byte[] elfHeader = new byte[] { 0x7f, 'E', 'L', 'F', 2, 1, 1, 0 };
        byte[] payload = "/data/data/com.termux/files/usr/lib".getBytes(StandardCharsets.UTF_8);
        byte[] elfBytes = new byte[elfHeader.length + payload.length];
        System.arraycopy(elfHeader, 0, elfBytes, 0, elfHeader.length);
        System.arraycopy(payload, 0, elfBytes, elfHeader.length, payload.length);

        File nodeBin = new File(bin, "node");
        try (FileOutputStream fos = new FileOutputStream(nodeBin)) {
            fos.write(elfBytes);
        }

        // Non-ELF binary containing NUL byte
        byte[] nulBytes = ("abc\0/data/data/com.termux/files/usr").getBytes(StandardCharsets.UTF_8);
        File datFile = new File(bin, "blob.dat");
        Files.write(datFile.toPath(), nulBytes);

        assertTrue(PrefixShebangNormalizer.isElfBinary(elfBytes));
        assertFalse(PrefixShebangNormalizer.isElfBinary(nulBytes));

        int modified = PrefixShebangNormalizer.normalizeTree(prefix, APP_PREFIX);
        assertEquals(0, modified);
        assertArrayEquals(elfBytes, Files.readAllBytes(nodeBin.toPath()));
        assertArrayEquals(nulBytes, Files.readAllBytes(datFile.toPath()));
    }

    @Test
    public void rewritesAbsoluteTermuxSymlinksAndCreatesCompatibilitySymlinks() throws Exception {
        File prefix = tempFolder.newFolder("staged_links");
        File bin = new File(prefix, "bin");
        assertTrue(bin.mkdirs());

        // Real node file
        File nodeFile = new File(bin, "node");
        Files.write(nodeFile.toPath(), new byte[] { 0x7f, 'E', 'L', 'F', 0, 0, 0, 0 });

        // Absolute symlink pointing at /data/data/com.termux/files/usr/lib/node_modules/npm/bin/npm-cli.js
        Path npmLink = new File(bin, "npm").toPath();
        Files.createSymbolicLink(
            npmLink,
            new File("/data/data/com.termux/files/usr/lib/node_modules/npm/bin/npm-cli.js").toPath()
        );

        int modified = PrefixShebangNormalizer.normalizeTree(prefix, APP_PREFIX);
        assertEquals(1, modified);
        assertEquals(
            APP_PREFIX + "/lib/node_modules/npm/bin/npm-cli.js",
            Files.readSymbolicLink(npmLink).toString()
        );

        // Compatibility symlink nodejs -> node
        PrefixShebangNormalizer.ensureCompatibilitySymlinks(prefix);
        Path nodejsLink = new File(bin, "nodejs").toPath();
        assertTrue(Files.isSymbolicLink(nodejsLink));
        assertEquals("node", Files.readSymbolicLink(nodejsLink).toString());
    }

    @Test
    public void createsOpenJdkSymlinksAndLinkerSafeDartWrappers() throws Exception {
        File prefix = tempFolder.newFolder("staged_jdk_dart");
        File jdkBin = new File(prefix, "lib/jvm/java-17-openjdk/bin");
        File dartSdkBin = new File(prefix, "lib/dart-sdk/bin");
        File bin = new File(prefix, "bin");
        assertTrue(jdkBin.mkdirs());
        assertTrue(dartSdkBin.mkdirs());
        assertTrue(bin.mkdirs());

        byte[] elf = new byte[] { 0x7f, 'E', 'L', 'F', 0, 0, 0, 0 };
        Files.write(new File(jdkBin, "javac").toPath(), elf);
        Files.write(new File(jdkBin, "java").toPath(), elf);
        Files.write(new File(dartSdkBin, "dart").toPath(), elf);

        // Simulate Termux's original direct-exec Dart wrapper
        File origDart = new File(bin, "dart");
        Files.write(origDart.toPath(), "#!/data/data/com.termux/files/usr/bin/sh\nexec /data/data/com.termux/files/usr/lib/dart-sdk/bin/dart \"$@\"\n".getBytes(StandardCharsets.UTF_8));

        PrefixShebangNormalizer.ensureCompatibilitySymlinks(prefix);

        Path javacLink = new File(bin, "javac").toPath();
        Path javaLink = new File(bin, "java").toPath();
        assertTrue(Files.isSymbolicLink(javacLink));
        assertTrue(Files.isSymbolicLink(javaLink));
        assertEquals("../lib/jvm/java-17-openjdk/bin/javac", Files.readSymbolicLink(javacLink).toString());
        assertEquals("../lib/jvm/java-17-openjdk/bin/java", Files.readSymbolicLink(javaLink).toString());

        String rewrittenDart = new String(Files.readAllBytes(origDart.toPath()), StandardCharsets.UTF_8);
        assertTrue(rewrittenDart.startsWith("#!/system/bin/sh\n"));
        assertTrue(rewrittenDart.contains("MSCODE_LINKER"));
        assertTrue(rewrittenDart.contains("/lib/dart-sdk/bin/dart"));
    }
}
