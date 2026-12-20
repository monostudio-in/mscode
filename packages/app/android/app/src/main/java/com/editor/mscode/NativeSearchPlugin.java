package com.editor.mscode;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;

import com.editor.mscode.storage.SafUriResolver;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@CapacitorPlugin(name = "NativeSearch")
public class NativeSearchPlugin extends Plugin {

    private static final int DEFAULT_MAX_MATCHES = 500;
    private static final int HARD_MAX_MATCHES = 2000;
    private static final long MAX_FILE_BYTES = 2L * 1024L * 1024L; // 2 MB
    private static final List<String> DEFAULT_IGNORE_DIRS = Arrays.asList(
            "node_modules", ".git", ".next", ".nuxt", ".cache", "dist", "build",
            "coverage", ".turbo", ".vite", "__pycache__", ".gradle", ".idea", "out"
    );

    private final AtomicLong activeSearchId = new AtomicLong(0);

    @PluginMethod
    public void cancelSearch(PluginCall call) {
        activeSearchId.incrementAndGet();
        call.resolve();
    }

    @PluginMethod
    public void search(PluginCall call) {
        final long myRunId = activeSearchId.incrementAndGet();

        String basePath = call.getString("basePath");
        String query = call.getString("query");
        boolean isRegex = Boolean.TRUE.equals(call.getBoolean("isRegex"));
        boolean matchCase = Boolean.TRUE.equals(call.getBoolean("matchCase"));
        boolean wholeWord = Boolean.TRUE.equals(call.getBoolean("wholeWord"));
        int requestedMax = call.getInt("maxResults", DEFAULT_MAX_MATCHES);
        final int maxMatches = Math.max(50, Math.min(HARD_MAX_MATCHES, requestedMax));

        if (basePath == null || query == null || query.trim().isEmpty()) {
            JSObject empty = new JSObject();
            empty.put("results", new JSArray());
            empty.put("truncated", false);
            empty.put("totalMatches", 0);
            call.resolve(empty);
            return;
        }

        JSArray ignoreDirsArray = call.getArray("ignoreDirs", new JSArray());
        JSArray ignoreExtsArray = call.getArray("ignoreExtensions", new JSArray());
        JSArray includesArray = call.getArray("includes", new JSArray());
        JSArray excludesArray = call.getArray("excludes", new JSArray());

        final Set<String> ignoreDirs = new HashSet<>();
        boolean ignoreDotNames = false;
        try {
            if (ignoreDirsArray.length() == 0) {
                ignoreDirs.addAll(DEFAULT_IGNORE_DIRS);
            } else {
                for (int i = 0; i < ignoreDirsArray.length(); i++) {
                    String dir = ignoreDirsArray.getString(i);
                    if (".*".equals(dir)) {
                        ignoreDotNames = true;
                    } else if (dir != null && !dir.isEmpty()) {
                        ignoreDirs.add(dir);
                    }
                }
            }
        } catch (Exception ignored) {
            ignoreDirs.addAll(DEFAULT_IGNORE_DIRS);
        }

        final List<String> ignoreExts = new ArrayList<>();
        try {
            for (int i = 0; i < ignoreExtsArray.length(); i++) {
                String ext = ignoreExtsArray.getString(i);
                if (ext != null && !ext.isEmpty()) {
                    ignoreExts.add(ext.toLowerCase());
                }
            }
        } catch (Exception ignored) {}

        final List<GlobFilter> includeGlobs = compileGlobs(includesArray);
        final List<GlobFilter> excludeGlobs = compileGlobs(excludesArray);
        final boolean skipDotNames = ignoreDotNames;

        new Thread(() -> {
            try {
                if (activeSearchId.get() != myRunId) {
                    resolveCancelled(call);
                    return;
                }

                String regexPattern = isRegex ? query : Pattern.quote(query);
                if (wholeWord) {
                    regexPattern = "\\b" + regexPattern + "\\b";
                }

                int flags = matchCase ? 0 : Pattern.CASE_INSENSITIVE;
                Pattern pattern;
                try {
                    pattern = Pattern.compile(regexPattern, flags);
                } catch (Exception badPattern) {
                    JSObject invalid = new JSObject();
                    invalid.put("results", new JSArray());
                    invalid.put("truncated", false);
                    invalid.put("totalMatches", 0);
                    call.resolve(invalid);
                    return;
                }

                JSArray results = new JSArray();
                int[] totalMatches = new int[]{0};
                boolean[] truncated = new boolean[]{false};

                if (basePath.startsWith("content://")) {
                    Context ctx = getContext();
                    if (ctx != null) {
                        Uri rootUri = Uri.parse(basePath);
                        Uri treeUri = SafUriResolver.findTreeUri(ctx, rootUri);
                        if (treeUri == null) {
                            treeUri = rootUri;
                        }
                        String rootDocId = null;
                        String uriPath = rootUri.getPath();
                        if (uriPath != null && uriPath.contains("/document/")) {
                            rootDocId = SafUriResolver.extractDocumentId(rootUri);
                        } else if (DocumentsContract.isTreeUri(rootUri)) {
                            rootDocId = DocumentsContract.getTreeDocumentId(rootUri);
                        } else {
                            rootDocId = SafUriResolver.extractDocumentId(rootUri);
                            if (rootDocId == null && DocumentsContract.isTreeUri(treeUri)) {
                                rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
                            }
                        }
                        if (rootDocId != null) {
                            searchSafRecursive(
                                    ctx.getContentResolver(),
                                    treeUri,
                                    rootDocId,
                                    "",
                                    pattern,
                                    results,
                                    ignoreDirs,
                                    ignoreExts,
                                    includeGlobs,
                                    excludeGlobs,
                                    skipDotNames,
                                    maxMatches,
                                    totalMatches,
                                    truncated,
                                    myRunId
                            );
                        }
                    }
                } else {
                    File rootDir = new File(basePath);
                    String normalizedBase = rootDir.getAbsolutePath().replace('\\', '/');
                    if (normalizedBase.endsWith("/") && normalizedBase.length() > 1) {
                        normalizedBase = normalizedBase.substring(0, normalizedBase.length() - 1);
                    }

                    if (rootDir.exists() && rootDir.isDirectory()) {
                        searchRecursive(
                                rootDir,
                                basePath,
                                normalizedBase,
                                pattern,
                                results,
                                ignoreDirs,
                                ignoreExts,
                                includeGlobs,
                                excludeGlobs,
                                skipDotNames,
                                maxMatches,
                                totalMatches,
                                truncated,
                                myRunId
                        );
                    }
                }

                if (activeSearchId.get() != myRunId) {
                    resolveCancelled(call);
                    return;
                }

                JSObject ret = new JSObject();
                ret.put("results", results);
                ret.put("truncated", truncated[0]);
                ret.put("totalMatches", totalMatches[0]);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Search failed", e);
            }
        }).start();
    }

    private void resolveCancelled(PluginCall call) {
        JSObject cancelled = new JSObject();
        cancelled.put("results", new JSArray());
        cancelled.put("truncated", false);
        cancelled.put("totalMatches", 0);
        cancelled.put("cancelled", true);
        call.resolve(cancelled);
    }

    private void searchSafRecursive(
            ContentResolver resolver,
            Uri treeUri,
            String dirDocId,
            String relDir,
            Pattern pattern,
            JSArray results,
            Set<String> ignoreDirs,
            List<String> ignoreExts,
            List<GlobFilter> includeGlobs,
            List<GlobFilter> excludeGlobs,
            boolean skipDotNames,
            int maxMatches,
            int[] totalMatches,
            boolean[] truncated,
            long myRunId
    ) {
        if (activeSearchId.get() != myRunId) return;
        if (totalMatches[0] >= maxMatches) {
            truncated[0] = true;
            return;
        }

        Uri childrenUri;
        try {
            childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, dirDocId);
        } catch (Exception ignored) {
            return;
        }

        String[] projection = new String[] {
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE
        };

        List<String[]> childDirs = new ArrayList<>();
        List<Object[]> childFiles = new ArrayList<>();

        Cursor cursor = null;
        try {
            cursor = resolver.query(childrenUri, projection, null, null, null);
            if (cursor == null) return;
            int idIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
            int nameIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
            int mimeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE);
            int sizeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE);

            while (cursor.moveToNext()) {
                if (activeSearchId.get() != myRunId) return;
                String childDocId = idIdx >= 0 ? cursor.getString(idIdx) : null;
                String displayName = nameIdx >= 0 ? cursor.getString(nameIdx) : null;
                if (childDocId == null || displayName == null || displayName.isEmpty()) continue;

                if (skipDotNames && displayName.startsWith(".")) continue;

                String mime = mimeIdx >= 0 ? cursor.getString(mimeIdx) : null;
                boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);
                String childRel = relDir.isEmpty() ? displayName : (relDir + "/" + displayName);

                if (isDir) {
                    if (ignoreDirs.contains(displayName)) continue;
                    if (matchesAnyGlob(childRel, displayName, excludeGlobs)) continue;
                    childDirs.add(new String[] { childDocId, childRel });
                } else {
                    long size = (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) ? cursor.getLong(sizeIdx) : -1L;
                    if (size > MAX_FILE_BYTES) continue;
                    childFiles.add(new Object[] { childDocId, displayName, childRel });
                }
            }
        } catch (Exception ignored) {
            return;
        } finally {
            if (cursor != null) {
                try {
                    cursor.close();
                } catch (Exception ignored) {}
            }
        }

        // Process files in this directory before recursing deeper
        for (Object[] entry : childFiles) {
            if (activeSearchId.get() != myRunId) return;
            if (totalMatches[0] >= maxMatches) {
                truncated[0] = true;
                return;
            }
            String childDocId = (String) entry[0];
            String fileName = (String) entry[1];
            String relPath = (String) entry[2];
            Uri childUri;
            try {
                childUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childDocId);
            } catch (Exception ignored) {
                continue;
            }
            searchInSafFile(
                    resolver,
                    childUri,
                    fileName,
                    relDir,
                    relPath,
                    pattern,
                    results,
                    ignoreExts,
                    includeGlobs,
                    excludeGlobs,
                    maxMatches,
                    totalMatches,
                    truncated,
                    myRunId
            );
        }

        for (String[] dirEntry : childDirs) {
            if (activeSearchId.get() != myRunId) return;
            if (totalMatches[0] >= maxMatches) {
                truncated[0] = true;
                return;
            }
            searchSafRecursive(
                    resolver,
                    treeUri,
                    dirEntry[0],
                    dirEntry[1],
                    pattern,
                    results,
                    ignoreDirs,
                    ignoreExts,
                    includeGlobs,
                    excludeGlobs,
                    skipDotNames,
                    maxMatches,
                    totalMatches,
                    truncated,
                    myRunId
            );
        }
    }

    private void searchInSafFile(
            ContentResolver resolver,
            Uri fileUri,
            String fileName,
            String relDir,
            String relPath,
            Pattern pattern,
            JSArray results,
            List<String> ignoreExts,
            List<GlobFilter> includeGlobs,
            List<GlobFilter> excludeGlobs,
            int maxMatches,
            int[] totalMatches,
            boolean[] truncated,
            long myRunId
    ) {
        if (activeSearchId.get() != myRunId) return;

        String lowerName = fileName.toLowerCase();
        for (String ext : ignoreExts) {
            if (lowerName.endsWith(ext)) return;
        }
        if (matchesAnyGlob(relPath, fileName, excludeGlobs)) return;
        if (!includeGlobs.isEmpty() && !matchesAnyGlob(relPath, fileName, includeGlobs)) return;

        try (InputStream rawIn = resolver.openInputStream(fileUri)) {
            if (rawIn == null) return;
            BufferedInputStream bis = new BufferedInputStream(rawIn, 8192);
            bis.mark(512);
            byte[] probe = new byte[512];
            int read = bis.read(probe);
            for (int i = 0; i < read; i++) {
                if (probe[i] == 0) return;
            }
            bis.reset();

            try (BufferedReader reader = new BufferedReader(new InputStreamReader(bis, StandardCharsets.UTF_8))) {
                String line;
                int lineNumber = 1;
                JSArray fileMatches = new JSArray();

                while ((line = reader.readLine()) != null) {
                    if (activeSearchId.get() != myRunId) return;

                    Matcher matcher = pattern.matcher(line);
                    while (matcher.find()) {
                        JSObject match = new JSObject();
                        match.put("id", UUID.randomUUID().toString());
                        match.put("line", lineNumber);
                        match.put("column", matcher.start() + 1);
                        match.put("matchStart", matcher.start());
                        match.put("matchLength", matcher.end() - matcher.start());

                        String preview = line.length() > 150 ? line.substring(0, 150) + "..." : line;
                        match.put("preview", preview);

                        fileMatches.put(match);
                        totalMatches[0]++;
                        if (totalMatches[0] >= maxMatches) {
                            truncated[0] = true;
                            break;
                        }
                    }
                    if (totalMatches[0] >= maxMatches) break;
                    lineNumber++;
                }

                if (activeSearchId.get() != myRunId) return;

                if (fileMatches.length() > 0) {
                    JSObject fileResult = new JSObject();
                    fileResult.put("filePath", fileUri.toString());
                    fileResult.put("fileName", fileName);
                    fileResult.put("dirPath", relDir.isEmpty() ? "~" : ("~/" + relDir));
                    fileResult.put("expanded", true);
                    fileResult.put("matches", fileMatches);

                    results.put(fileResult);
                }
            }
        } catch (Exception ignored) {}
    }

    private void searchRecursive(
            File dir,
            String rootPath,
            String normalizedBase,
            Pattern pattern,
            JSArray results,
            Set<String> ignoreDirs,
            List<String> ignoreExts,
            List<GlobFilter> includeGlobs,
            List<GlobFilter> excludeGlobs,
            boolean skipDotNames,
            int maxMatches,
            int[] totalMatches,
            boolean[] truncated,
            long myRunId
    ) {
        if (activeSearchId.get() != myRunId) return;
        if (totalMatches[0] >= maxMatches) {
            truncated[0] = true;
            return;
        }

        File[] files = dir.listFiles();
        if (files == null) return;

        for (File file : files) {
            if (activeSearchId.get() != myRunId) return;
            if (totalMatches[0] >= maxMatches) {
                truncated[0] = true;
                return;
            }

            String fileName = file.getName();
            if (skipDotNames && fileName.startsWith(".")) {
                continue;
            }

            if (file.isDirectory()) {
                if (ignoreDirs.contains(fileName)) {
                    continue;
                }
                String relDir = toRelativePath(file.getAbsolutePath(), normalizedBase);
                if (matchesAnyGlob(relDir, fileName, excludeGlobs)) {
                    continue;
                }
                searchRecursive(
                        file,
                        rootPath,
                        normalizedBase,
                        pattern,
                        results,
                        ignoreDirs,
                        ignoreExts,
                        includeGlobs,
                        excludeGlobs,
                        skipDotNames,
                        maxMatches,
                        totalMatches,
                        truncated,
                        myRunId
                );
            } else {
                searchInFile(
                        file,
                        rootPath,
                        normalizedBase,
                        pattern,
                        results,
                        ignoreExts,
                        includeGlobs,
                        excludeGlobs,
                        maxMatches,
                        totalMatches,
                        truncated,
                        myRunId
                );
            }
        }
    }

    private void searchInFile(
            File file,
            String rootPath,
            String normalizedBase,
            Pattern pattern,
            JSArray results,
            List<String> ignoreExts,
            List<GlobFilter> includeGlobs,
            List<GlobFilter> excludeGlobs,
            int maxMatches,
            int[] totalMatches,
            boolean[] truncated,
            long myRunId
    ) {
        if (activeSearchId.get() != myRunId) return;
        if (file.length() > MAX_FILE_BYTES) return;

        String fileName = file.getName();
        String lowerName = fileName.toLowerCase();
        for (String ext : ignoreExts) {
            if (lowerName.endsWith(ext)) return;
        }

        String relPath = toRelativePath(file.getAbsolutePath(), normalizedBase);
        if (matchesAnyGlob(relPath, fileName, excludeGlobs)) return;
        if (!includeGlobs.isEmpty() && !matchesAnyGlob(relPath, fileName, includeGlobs)) return;

        if (isBinaryFile(file)) return;

        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            String line;
            int lineNumber = 1;
            JSArray fileMatches = new JSArray();

            while ((line = reader.readLine()) != null) {
                if (activeSearchId.get() != myRunId) return;

                Matcher matcher = pattern.matcher(line);
                while (matcher.find()) {
                    JSObject match = new JSObject();
                    match.put("id", UUID.randomUUID().toString());
                    match.put("line", lineNumber);
                    match.put("column", matcher.start() + 1);
                    match.put("matchStart", matcher.start());
                    match.put("matchLength", matcher.end() - matcher.start());

                    String preview = line.length() > 150 ? line.substring(0, 150) + "..." : line;
                    match.put("preview", preview);

                    fileMatches.put(match);
                    totalMatches[0]++;
                    if (totalMatches[0] >= maxMatches) {
                        truncated[0] = true;
                        break;
                    }
                }
                if (totalMatches[0] >= maxMatches) break;
                lineNumber++;
            }

            if (activeSearchId.get() != myRunId) return;

            if (fileMatches.length() > 0) {
                JSObject fileResult = new JSObject();
                fileResult.put("filePath", file.getAbsolutePath());
                fileResult.put("fileName", file.getName());

                File parent = file.getParentFile();
                String dirPath = parent != null ? parent.getAbsolutePath().replace(rootPath, "~") : "~";
                if (dirPath.equals(rootPath) || dirPath.isEmpty()) dirPath = "~";

                fileResult.put("dirPath", dirPath);
                fileResult.put("expanded", true);
                fileResult.put("matches", fileMatches);

                results.put(fileResult);
            }
        } catch (Exception ignored) {}
    }

    private static boolean isBinaryFile(File file) {
        byte[] buf = new byte[512];
        try (FileInputStream fis = new FileInputStream(file)) {
            int read = fis.read(buf);
            for (int i = 0; i < read; i++) {
                if (buf[i] == 0) return true;
            }
        } catch (Exception ignored) {
            return true;
        }
        return false;
    }

    private static String toRelativePath(String fullPath, String normalizedBase) {
        String norm = fullPath.replace('\\', '/');
        String prefix = normalizedBase.endsWith("/") ? normalizedBase : normalizedBase + "/";
        if (norm.startsWith(prefix)) {
            return norm.substring(prefix.length());
        }
        return norm;
    }

    private static final class GlobFilter {
        final Pattern pattern;
        final boolean basenameOnly;

        GlobFilter(Pattern pattern, boolean basenameOnly) {
            this.pattern = pattern;
            this.basenameOnly = basenameOnly;
        }
    }

    private static List<GlobFilter> compileGlobs(JSArray array) {
        List<GlobFilter> out = new ArrayList<>();
        if (array == null) return out;
        try {
            for (int i = 0; i < array.length(); i++) {
                String raw = array.getString(i);
                if (raw == null) continue;
                String clean = raw.trim().replace('\\', '/');
                if (clean.startsWith("./")) clean = clean.substring(2);
                if (clean.isEmpty()) continue;

                boolean basenameOnly = !clean.contains("/");
                StringBuilder regex = new StringBuilder("^");
                for (int idx = 0; idx < clean.length(); idx++) {
                    char ch = clean.charAt(idx);
                    if (ch == '*') {
                        if (idx + 1 < clean.length() && clean.charAt(idx + 1) == '*') {
                            if (idx + 2 < clean.length() && clean.charAt(idx + 2) == '/') {
                                regex.append("(?:.*/)?");
                                idx += 2;
                                continue;
                            }
                            regex.append(".*");
                            idx += 1;
                            continue;
                        }
                        regex.append("[^/]*");
                    } else if (ch == '?') {
                        regex.append("[^/]");
                    } else if ("\\^$.|+()[]{}".indexOf(ch) >= 0) {
                        regex.append('\\').append(ch);
                    } else {
                        regex.append(ch);
                    }
                }
                regex.append('$');
                out.add(new GlobFilter(Pattern.compile(regex.toString(), Pattern.CASE_INSENSITIVE), basenameOnly));
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static boolean matchesAnyGlob(String relPath, String fileName, List<GlobFilter> globs) {
        if (globs.isEmpty()) return false;
        String cleanRel = relPath.startsWith("/") ? relPath.substring(1) : relPath;
        String[] segments = cleanRel.split("/");
        for (GlobFilter gf : globs) {
            if (gf.basenameOnly) {
                if (gf.pattern.matcher(fileName).matches()) return true;
                for (String seg : segments) {
                    if (gf.pattern.matcher(seg).matches()) return true;
                }
            }
            if (gf.pattern.matcher(cleanRel).matches() || gf.pattern.matcher(fileName).matches()) {
                return true;
            }
        }
        return false;
    }
}