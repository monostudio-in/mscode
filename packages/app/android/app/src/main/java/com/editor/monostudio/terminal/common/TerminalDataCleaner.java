package com.editor.monostudio.terminal.common;

import com.editor.monostudio.terminal.PkgInstaller;
import com.editor.monostudio.terminal.RootfsManager;
import com.editor.monostudio.terminal.native_termux.AtomicPrefixTransaction;
import com.editor.monostudio.terminal.proot.AlpinePackageInspector;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Coordinates package listing and full/selective data clearing across both
 * Native Termux ($PREFIX) and Alpine Linux (proot) backends.
 */
public final class TerminalDataCleaner {

    public interface LogSink {
        void log(String message);
    }

    private TerminalDataCleaner() {}

    public static List<String> listPackages(RootfsManager rootfs, String execType) {
        if ("native".equals(execType)) {
            PkgInstaller installer = new PkgInstaller(rootfs, "aarch64");
            return new ArrayList<>(installer.listInstalled());
        }
        return AlpinePackageInspector.listInstalledPackages(rootfs.getRootfsPath());
    }

    public static String clearData(
            RootfsManager rootfs,
            String execType,
            List<String> packages,
            Runnable killSessionsOfType,
            LogSink logger) throws Exception {

        if (packages == null || packages.isEmpty()) {
            if (killSessionsOfType != null) {
                try { killSessionsOfType.run(); } catch (Exception ignored) {}
            }
            if ("native".equals(execType)) {
                File prefix = new File(rootfs.getPrefixPath());
                AtomicPrefixTransaction.deleteRecursive(prefix);
                //noinspection ResultOfMethodCallIgnored
                prefix.mkdirs();
                if (logger != null) logger.log("Wiped native $PREFIX");
                return "Native terminal data cleared. Re-open a terminal to reinstall bootstrap.";
            } else {
                File alpine = new File(rootfs.getRootfsPath());
                AtomicPrefixTransaction.deleteRecursive(alpine);
                if (logger != null) logger.log("Wiped Alpine rootfs");
                return "Linux (Alpine) data cleared. Re-open a proot terminal to download rootfs again.";
            }
        }

        if ("native".equals(execType)) {
            int removed = 0;
            File infoDir = new File(rootfs.getPrefixPath(), "var/lib/dpkg/info");
            for (String pkg : packages) {
                File list = new File(infoDir, pkg + ".list");
                File ver = new File(infoDir, pkg + ".version");
                if (list.isFile()) {
                    try (BufferedReader br = new BufferedReader(
                            new InputStreamReader(new FileInputStream(list), StandardCharsets.UTF_8))) {
                        String path;
                        while ((path = br.readLine()) != null) {
                            path = path.trim();
                            if (path.isEmpty() || path.startsWith("#")) continue;
                            File f = path.startsWith("/")
                                    ? new File(path)
                                    : new File(rootfs.getPrefixPath(), path);
                            if (f.isFile()) {
                                //noinspection ResultOfMethodCallIgnored
                                f.delete();
                            }
                        }
                    } catch (Exception e) {
                        if (logger != null) logger.log("remove " + pkg + ": " + e.getMessage());
                    }
                    //noinspection ResultOfMethodCallIgnored
                    list.delete();
                    if (ver.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        ver.delete();
                    }
                    removed++;
                }
            }
            return "Removed " + removed + " native package(s). If something remains, remove it from the terminal with pkg.";
        }

        throw new Exception(
            "Selective Alpine package removal failed from UI. Open the Linux terminal and run: apk del "
                + String.join(" ", packages));
    }
}
