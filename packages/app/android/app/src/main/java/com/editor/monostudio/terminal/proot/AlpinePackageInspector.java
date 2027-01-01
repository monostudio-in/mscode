package com.editor.monostudio.terminal.proot;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Alpine Linux (proot) package database inspector.
 * Parses `/lib/apk/db/installed` inside the Alpine rootfs without spawning proot.
 */
public final class AlpinePackageInspector {

    private AlpinePackageInspector() {}

    public static List<String> listInstalledPackages(String alpineRootfsPath) {
        List<String> out = new ArrayList<>();
        if (alpineRootfsPath == null || alpineRootfsPath.isEmpty()) return out;
        File db = new File(alpineRootfsPath, "lib/apk/db/installed");
        if (!db.isFile()) return out;

        try (BufferedReader br = new BufferedReader(
                new InputStreamReader(new FileInputStream(db), StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                if (line.startsWith("P:") && line.length() > 2) {
                    out.add(line.substring(2).trim());
                }
            }
        } catch (Exception ignored) {
            // Return partial/empty list safely
        }
        Collections.sort(out);
        return out;
    }
}
