package com.editor.mscode.storage;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Storage Access Framework (DocumentsContract) file/directory I/O helper extracted from
 * SafStoragePlugin. Keeps all stream, cursor, directory creation, and recursive staging
 * copy operations isolated from Capacitor PluginCall boilerplate.
 */
public final class SafDocumentIo {

    private SafDocumentIo() {}

    public static JSArray listChildren(Context context, String uriStr, String childUriStr) throws Exception {
        Uri input = Uri.parse(
            childUriStr != null && !childUriStr.isEmpty() ? childUriStr : uriStr
        );
        Uri treeUri = SafUriResolver.findTreeUri(context, input);
        if (treeUri == null) {
            treeUri = input;
        }

        String docId;
        String path = input.getPath();
        if (path != null && path.contains("/document/")) {
            docId = SafUriResolver.extractDocumentId(input);
        } else if (DocumentsContract.isTreeUri(input)) {
            docId = DocumentsContract.getTreeDocumentId(input);
        } else {
            docId = SafUriResolver.extractDocumentId(input);
            if (docId == null) {
                docId = DocumentsContract.getTreeDocumentId(treeUri);
            }
        }

        if (docId == null) {
            throw new IllegalStateException("no_doc_id");
        }

        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
        ContentResolver resolver = context.getContentResolver();

        String[] projection = new String[] {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED
        };

        JSArray files = new JSArray();
        Cursor cursor = resolver.query(childrenUri, projection, null, null, null);
        if (cursor != null) {
            try {
                int idIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
                int nameIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
                int mimeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE);
                int sizeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE);
                int modIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
                while (cursor.moveToNext()) {
                    String childDocId = idIdx >= 0 ? cursor.getString(idIdx) : null;
                    String displayName = nameIdx >= 0 ? cursor.getString(nameIdx) : "unnamed";
                    String mime = mimeIdx >= 0 ? cursor.getString(mimeIdx) : null;
                    boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);

                    Uri childUri = childDocId != null
                        ? DocumentsContract.buildDocumentUriUsingTree(treeUri, childDocId)
                        : null;

                    JSObject f = new JSObject();
                    f.put("name", displayName != null ? displayName : "unnamed");
                    f.put("isDirectory", isDir);
                    String u = childUri != null ? childUri.toString() : "";
                    f.put("uri", u);
                    f.put("path", u);
                    if (!isDir && sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        f.put("size", cursor.getLong(sizeIdx));
                    }
                    if (modIdx >= 0 && !cursor.isNull(modIdx)) {
                        long lm = cursor.getLong(modIdx);
                        if (lm > 0) f.put("lastModified", lm);
                    }
                    files.put(f);
                }
            } finally {
                cursor.close();
            }
        }
        return files;
    }

    public static JSObject readFile(Context context, String uriStr, boolean isBase64) throws Exception {
        InputStream in = null;
        try {
            ContentResolver resolver = context.getContentResolver();
            Uri targetUri = Uri.parse(uriStr);

            String[] synthetic = SafUriResolver.splitSyntheticSafChild(uriStr);
            if (synthetic != null) {
                Uri curParent = Uri.parse(synthetic[0]);
                String[] parts = synthetic[1].split("/");
                for (String seg : parts) {
                    if (seg == null || seg.isEmpty()) continue;
                    Uri found = SafUriResolver.findChildByName(context, resolver, curParent, seg);
                    if (found == null) {
                        throw new Exception("file_not_found: " + seg);
                    }
                    curParent = found;
                }
                targetUri = curParent;
            }

            in = resolver.openInputStream(targetUri);
            if (in == null) {
                throw new Exception("openInputStream returned null for " + targetUri);
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[32 * 1024];
            int n;
            while ((n = in.read(buf)) >= 0) {
                baos.write(buf, 0, n);
            }
            byte[] bytes = baos.toByteArray();
            String data = isBase64
                ? Base64.encodeToString(bytes, Base64.NO_WRAP)
                : new String(bytes, StandardCharsets.UTF_8);

            JSObject ret = new JSObject();
            ret.put("data", data);
            ret.put("uri", targetUri.toString());
            return ret;
        } finally {
            try { if (in != null) in.close(); } catch (Exception ignored) {}
        }
    }

    public static JSObject writeFile(Context context, String uriStr, String data, boolean isBase64) throws Exception {
        OutputStream out = null;
        try {
            ContentResolver resolver = context.getContentResolver();
            Uri targetUri = Uri.parse(uriStr);

            String[] synthetic = SafUriResolver.splitSyntheticSafChild(uriStr);
            if (synthetic != null) {
                Uri curParent = SafUriResolver.resolveParentDocumentUri(context, Uri.parse(synthetic[0]));
                if (curParent == null) {
                    throw new Exception("invalid_saf_parent: " + synthetic[0]);
                }
                String[] parts = synthetic[1].split("/");
                for (int i = 0; i < parts.length; i++) {
                    String seg = parts[i];
                    if (seg == null || seg.isEmpty()) continue;
                    boolean isLast = (i == parts.length - 1);
                    Uri existing = SafUriResolver.findChildByName(context, resolver, curParent, seg);
                    if (existing != null) {
                        curParent = existing;
                    } else if (!isLast) {
                        Uri createdDir = DocumentsContract.createDocument(
                            resolver, curParent, DocumentsContract.Document.MIME_TYPE_DIR, seg
                        );
                        if (createdDir == null) {
                            throw new Exception("failed_to_create_dir: " + seg);
                        }
                        curParent = createdDir;
                    } else {
                        String mime = SafUriResolver.mimeFromName(seg);
                        if ("*/*".equals(mime)) mime = "application/octet-stream";
                        Uri createdFile = DocumentsContract.createDocument(resolver, curParent, mime, seg);
                        if (createdFile == null) {
                            throw new Exception("failed_to_create_file: " + seg);
                        }
                        curParent = createdFile;
                    }
                }
                targetUri = curParent;
            }

            // Prefer "wt" (write + truncate) so shorter edits don't leave trailing bytes;
            // fall back to "rwt" or "w" for providers that restrict mode flags.
            Exception lastOpenErr = null;
            for (String mode : new String[]{"wt", "rwt", "w"}) {
                try {
                    out = resolver.openOutputStream(targetUri, mode);
                    if (out != null) break;
                } catch (Exception e) {
                    lastOpenErr = e;
                }
            }
            if (out == null) {
                throw new Exception(
                    lastOpenErr != null && lastOpenErr.getMessage() != null
                        ? lastOpenErr.getMessage()
                        : ("Cannot open output stream for " + targetUri)
                );
            }

            byte[] bytes = isBase64
                ? Base64.decode(data, Base64.DEFAULT)
                : data.getBytes(StandardCharsets.UTF_8);
            out.write(bytes);
            out.flush();

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("uri", targetUri.toString());
            return ret;
        } finally {
            try { if (out != null) out.close(); } catch (Exception ignored) {}
        }
    }

    public static JSObject createDirectory(Context context, String uriStr) throws Exception {
        ContentResolver resolver = context.getContentResolver();
        String[] synthetic = SafUriResolver.splitSyntheticSafChild(uriStr);
        if (synthetic == null) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("uri", uriStr);
            return ret;
        }
        Uri curParent = SafUriResolver.resolveParentDocumentUri(context, Uri.parse(synthetic[0]));
        if (curParent == null) {
            throw new Exception("invalid_saf_parent");
        }
        String[] parts = synthetic[1].split("/");
        for (String seg : parts) {
            if (seg == null || seg.isEmpty()) continue;
            Uri existing = SafUriResolver.findChildByName(context, resolver, curParent, seg);
            if (existing != null) {
                curParent = existing;
            } else {
                Uri created = DocumentsContract.createDocument(
                    resolver, curParent, DocumentsContract.Document.MIME_TYPE_DIR, seg
                );
                if (created == null) {
                    throw new Exception("mkdir_failed: " + seg);
                }
                curParent = created;
            }
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("uri", curParent.toString());
        return ret;
    }

    public static void copyUriRecursive(Context context, Uri input, File dest, boolean recursive)
            throws Exception {
        ContentResolver resolver = context.getContentResolver();
        String mime = null;
        try {
            mime = resolver.getType(input);
        } catch (Exception ignored) {
        }
        boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);

        if (!isDir) {
            // Probe: directories sometimes report null mime
            try {
                Uri treeUri = SafUriResolver.findTreeUri(context, input);
                if (treeUri != null) {
                    String docId = SafUriResolver.extractDocumentId(input);
                    if (docId == null && DocumentsContract.isTreeUri(input)) {
                        docId = DocumentsContract.getTreeDocumentId(input);
                    }
                    if (docId != null) {
                        Uri childrenUri =
                            DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
                        Cursor c = resolver.query(
                            childrenUri,
                            new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID},
                            null, null, null
                        );
                        if (c != null) {
                            try {
                                if (c.getCount() >= 0 && mime == null) {
                                    // Preserve existing probe behavior
                                }
                            } finally {
                                c.close();
                            }
                        }
                    }
                }
            } catch (Exception ignored) {
            }
        }

        if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime) || (isDir && recursive)) {
            //noinspection ResultOfMethodCallIgnored
            dest.mkdirs();
            Uri treeUri = SafUriResolver.findTreeUri(context, input);
            if (treeUri == null) treeUri = input;
            String docId = SafUriResolver.extractDocumentId(input);
            if (docId == null) {
                try {
                    docId = DocumentsContract.getTreeDocumentId(treeUri);
                } catch (Exception ignored) {
                }
            }
            if (docId == null) {
                throw new Exception("cannot list directory: " + input);
            }
            Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
            Cursor cursor = resolver.query(
                childrenUri,
                new String[]{
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE
                },
                null, null, null
            );
            if (cursor != null) {
                try {
                    int idIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
                    int nameIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
                    int mimeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE);
                    while (cursor.moveToNext()) {
                        String childDocId = idIdx >= 0 ? cursor.getString(idIdx) : null;
                        String name = nameIdx >= 0 ? cursor.getString(nameIdx) : "unnamed";
                        String childMime = mimeIdx >= 0 ? cursor.getString(mimeIdx) : null;
                        if (childDocId == null) continue;
                        Uri childUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childDocId);
                        File childDest = new File(dest, name != null ? name : "unnamed");
                        if (DocumentsContract.Document.MIME_TYPE_DIR.equals(childMime)) {
                            if (recursive) copyUriRecursive(context, childUri, childDest, true);
                        } else {
                            copyStream(resolver, childUri, childDest);
                        }
                    }
                } finally {
                    cursor.close();
                }
            }
            return;
        }

        // Single file
        copyStream(resolver, input, dest);
    }

    public static void copyStream(ContentResolver resolver, Uri src, File dest) throws Exception {
        InputStream in = null;
        OutputStream out = null;
        try {
            try {
                in = resolver.openInputStream(src);
            } catch (Exception e) {
                throw new Exception(
                    "SAF read failed for " + src + ": " + e.getMessage()
                        + " (re-grant folder via Add Storage)",
                    e
                );
            }
            if (in == null) {
                throw new Exception(
                    "SAF openInputStream null for " + src
                        + " (re-grant folder via Add Storage)"
                );
            }
            File parent = dest.getParentFile();
            if (parent != null && !parent.exists()) {
                //noinspection ResultOfMethodCallIgnored
                boolean ok = parent.mkdirs();
                if (!ok && !parent.exists()) {
                    throw new Exception(
                        "Cannot create stage dir: " + parent.getAbsolutePath()
                    );
                }
            }
            try {
                out = new FileOutputStream(dest);
            } catch (Exception e) {
                throw new Exception(
                    "Cannot write stage file " + dest.getAbsolutePath()
                        + ": " + e.getMessage(),
                    e
                );
            }
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) >= 0) {
                out.write(buf, 0, n);
            }
            out.flush();
        } finally {
            try { if (in != null) in.close(); } catch (Exception ignored) {}
            try { if (out != null) out.close(); } catch (Exception ignored) {}
        }
    }

    private static final class DestTarget {
        final Uri parentUri;
        final String name;

        DestTarget(Uri parentUri, String name) {
            this.parentUri = parentUri;
            this.name = name;
        }
    }

    private static String normalizeSafUriStr(String uriStr) {
        if (uriStr == null) return "";
        String clean = uriStr.trim().replace('\\', '/');
        if (clean.regionMatches(true, 0, "content:/", 0, "content:/".length())) {
            int i = "content:".length();
            while (i < clean.length() && clean.charAt(i) == '/') {
                i++;
            }
            clean = "content://" + clean.substring(i);
        }
        while (clean.length() > "content://".length() && clean.endsWith("/")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        return clean;
    }

    private static String extractParentDocId(String docId) {
        if (docId == null || docId.isEmpty()) return null;
        String clean = docId;
        while (clean.length() > 1 && clean.endsWith("/")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        int slash = clean.lastIndexOf('/');
        int colon = clean.lastIndexOf(':');
        if (slash > colon) {
            return slash == 0 ? "/" : clean.substring(0, slash);
        }
        if (colon >= 0 && colon < clean.length() - 1) {
            return clean.substring(0, colon + 1);
        }
        return null;
    }

    private static String extractLeafFromDocId(String docId) {
        if (docId == null || docId.isEmpty()) return "";
        String clean = docId;
        while (clean.length() > 1 && clean.endsWith("/")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        int slash = clean.lastIndexOf('/');
        int colon = clean.lastIndexOf(':');
        int sep = Math.max(slash, colon);
        return sep >= 0 && sep < clean.length() - 1 ? clean.substring(sep + 1) : clean;
    }

    private static String stripTrailingSlash(String s) {
        if (s == null) return "";
        String out = s;
        while (out.length() > 1 && out.endsWith("/")) {
            out = out.substring(0, out.length() - 1);
        }
        return out;
    }

    private static boolean sameAuthority(Uri a, Uri b) {
        return a != null && b != null
            && a.getAuthority() != null
            && a.getAuthority().equals(b.getAuthority());
    }

    private static boolean sameDocument(Uri a, Uri b) {
        if (a == null || b == null) return false;
        if (a.equals(b)) return true;
        if (!sameAuthority(a, b)) return false;
        String idA = SafUriResolver.extractDocumentId(a);
        String idB = SafUriResolver.extractDocumentId(b);
        return idA != null && idB != null
            && stripTrailingSlash(idA).equals(stripTrailingSlash(idB));
    }

    private static boolean isDescendantDoc(Uri ancestor, Uri candidate) {
        if (!sameAuthority(ancestor, candidate)) return false;
        String aId = stripTrailingSlash(SafUriResolver.extractDocumentId(ancestor));
        String cId = stripTrailingSlash(SafUriResolver.extractDocumentId(candidate));
        if (aId.isEmpty() || cId.isEmpty()) return false;
        return cId.equals(aId)
            || cId.startsWith(aId + "/")
            || (aId.endsWith(":") && cId.startsWith(aId));
    }

    private static String queryMimeType(ContentResolver resolver, Uri uri) {
        Cursor cursor = null;
        try {
            cursor = resolver.query(
                uri,
                new String[]{DocumentsContract.Document.COLUMN_MIME_TYPE},
                null, null, null
            );
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE);
                if (idx >= 0 && !cursor.isNull(idx)) {
                    String mime = cursor.getString(idx);
                    if (mime != null && !mime.isEmpty()) return mime;
                }
            }
        } catch (Exception ignored) {
        } finally {
            try { if (cursor != null) cursor.close(); } catch (Exception ignored) {}
        }
        try {
            return resolver.getType(uri);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static boolean isDirectoryUri(ContentResolver resolver, Uri uri) {
        String mime = queryMimeType(resolver, uri);
        return DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);
    }

    private static Uri resolveExistingUri(Context context, ContentResolver resolver, String rawUriStr)
            throws Exception {
        String uriStr = normalizeSafUriStr(rawUriStr);
        String[] synthetic = SafUriResolver.splitSyntheticSafChild(uriStr);
        if (synthetic == null) {
            return Uri.parse(uriStr);
        }
        Uri curParent = SafUriResolver.resolveParentDocumentUri(context, Uri.parse(synthetic[0]));
        if (curParent == null) {
            throw new Exception("invalid_saf_parent: " + synthetic[0]);
        }
        String[] parts = synthetic[1].split("/");
        for (String seg : parts) {
            if (seg == null || seg.isEmpty()) continue;
            Uri found = SafUriResolver.findChildByName(context, resolver, curParent, seg);
            if (found == null) {
                throw new Exception("file_not_found: " + seg);
            }
            curParent = found;
        }
        return curParent;
    }

    private static Uri resolveParentOfDocument(Context context, Uri docUri) {
        if (docUri == null) return null;
        String docId = SafUriResolver.extractDocumentId(docUri);
        String parentDocId = extractParentDocId(docId);
        if (parentDocId == null) return null;
        Uri treeUri = SafUriResolver.findTreeUri(context, docUri);
        if (treeUri == null) treeUri = docUri;
        return DocumentsContract.buildDocumentUriUsingTree(treeUri, parentDocId);
    }

    private static DestTarget resolveDestTarget(
        Context context,
        ContentResolver resolver,
        String rawDestUriStr,
        String explicitNewName,
        boolean createIntermediateDirs
    ) throws Exception {
        String destUriStr = normalizeSafUriStr(rawDestUriStr);
        String[] synthetic = SafUriResolver.splitSyntheticSafChild(destUriStr);
        if (synthetic != null) {
            Uri curParent = SafUriResolver.resolveParentDocumentUri(context, Uri.parse(synthetic[0]));
            if (curParent == null) {
                throw new Exception("invalid_saf_dest_parent: " + synthetic[0]);
            }
            String[] parts = synthetic[1].split("/");
            int lastNonEmpty = -1;
            for (int i = parts.length - 1; i >= 0; i--) {
                if (parts[i] != null && !parts[i].isEmpty()) {
                    lastNonEmpty = i;
                    break;
                }
            }
            if (lastNonEmpty < 0) {
                throw new Exception("invalid_saf_dest_name");
            }
            for (int i = 0; i < lastNonEmpty; i++) {
                String seg = parts[i];
                if (seg == null || seg.isEmpty()) continue;
                Uri existing = SafUriResolver.findChildByName(context, resolver, curParent, seg);
                if (existing != null) {
                    curParent = existing;
                } else if (createIntermediateDirs) {
                    Uri created = DocumentsContract.createDocument(
                        resolver, curParent, DocumentsContract.Document.MIME_TYPE_DIR, seg
                    );
                    if (created == null) {
                        throw new Exception("failed_to_create_dir: " + seg);
                    }
                    curParent = created;
                } else {
                    throw new Exception("parent_dir_not_found: " + seg);
                }
            }
            String leaf = (explicitNewName != null && !explicitNewName.isEmpty())
                ? explicitNewName
                : parts[lastNonEmpty];
            return new DestTarget(curParent, leaf);
        }

        Uri destUri = Uri.parse(destUriStr);
        Uri parentUri = resolveParentOfDocument(context, destUri);
        if (parentUri == null) {
            throw new Exception("invalid_saf_dest_parent: " + destUriStr);
        }
        String docId = SafUriResolver.extractDocumentId(destUri);
        String leaf = (explicitNewName != null && !explicitNewName.isEmpty())
            ? explicitNewName
            : extractLeafFromDocId(docId);
        if (leaf == null || leaf.isEmpty()) {
            throw new Exception("invalid_saf_dest_name");
        }
        return new DestTarget(parentUri, leaf);
    }

    private static void copyStreamSafToSaf(ContentResolver resolver, Uri src, Uri dest) throws Exception {
        if (src.equals(dest)) return;
        InputStream in = null;
        OutputStream out = null;
        try {
            in = resolver.openInputStream(src);
            if (in == null) {
                throw new Exception("openInputStream returned null for " + src);
            }
            Exception lastOpenErr = null;
            for (String mode : new String[]{"wt", "rwt", "w"}) {
                try {
                    out = resolver.openOutputStream(dest, mode);
                    if (out != null) break;
                } catch (Exception e) {
                    lastOpenErr = e;
                }
            }
            if (out == null) {
                throw new Exception(
                    lastOpenErr != null && lastOpenErr.getMessage() != null
                        ? lastOpenErr.getMessage()
                        : ("Cannot open output stream for " + dest)
                );
            }
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) >= 0) {
                out.write(buf, 0, n);
            }
            out.flush();
        } finally {
            try { if (in != null) in.close(); } catch (Exception ignored) {}
            try { if (out != null) out.close(); } catch (Exception ignored) {}
        }
    }

    private static Uri copySafToSafRecursive(
        Context context,
        ContentResolver resolver,
        Uri srcUri,
        Uri destParentUri,
        String destName
    ) throws Exception {
        boolean isDir = isDirectoryUri(resolver, srcUri);
        if (isDir) {
            Uri destDir = SafUriResolver.findChildByName(context, resolver, destParentUri, destName);
            if (destDir == null) {
                destDir = DocumentsContract.createDocument(
                    resolver, destParentUri, DocumentsContract.Document.MIME_TYPE_DIR, destName
                );
            }
            if (destDir == null) {
                throw new Exception("failed_to_create_dir: " + destName);
            }

            Uri srcTreeUri = SafUriResolver.findTreeUri(context, srcUri);
            if (srcTreeUri == null) srcTreeUri = srcUri;
            String srcDocId = SafUriResolver.extractDocumentId(srcUri);
            if (srcDocId == null && DocumentsContract.isTreeUri(srcUri)) {
                srcDocId = DocumentsContract.getTreeDocumentId(srcUri);
            }
            if (srcDocId == null) {
                throw new Exception("cannot_list_dir: " + srcUri);
            }
            Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(srcTreeUri, srcDocId);
            Cursor cursor = resolver.query(
                childrenUri,
                new String[]{
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME
                },
                null, null, null
            );
            if (cursor != null) {
                try {
                    int idIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
                    int nameIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
                    while (cursor.moveToNext()) {
                        String childDocId = idIdx >= 0 ? cursor.getString(idIdx) : null;
                        String childName = nameIdx >= 0 ? cursor.getString(nameIdx) : "unnamed";
                        if (childDocId == null) continue;
                        Uri childUri = DocumentsContract.buildDocumentUriUsingTree(srcTreeUri, childDocId);
                        copySafToSafRecursive(
                            context, resolver, childUri, destDir,
                            childName != null ? childName : "unnamed"
                        );
                    }
                } finally {
                    cursor.close();
                }
            }
            return destDir;
        }

        Uri destFile = SafUriResolver.findChildByName(context, resolver, destParentUri, destName);
        if (destFile == null) {
            String mime = queryMimeType(resolver, srcUri);
            if (mime == null || mime.isEmpty() || "*/*".equals(mime)
                || DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                mime = SafUriResolver.mimeFromName(destName);
            }
            if ("*/*".equals(mime)) mime = "application/octet-stream";
            destFile = DocumentsContract.createDocument(resolver, destParentUri, mime, destName);
        }
        if (destFile == null) {
            throw new Exception("failed_to_create_file: " + destName);
        }
        if (!sameDocument(srcUri, destFile)) {
            copyStreamSafToSaf(resolver, srcUri, destFile);
        }
        return destFile;
    }

    public static boolean deleteDocumentRecursive(Context context, ContentResolver resolver, Uri uri) {
        try {
            if (DocumentsContract.deleteDocument(resolver, uri)) {
                return true;
            }
        } catch (Exception ignored) {
        }

        // Fall back to bottom-up deletion for non-empty directories.
        try {
            if (isDirectoryUri(resolver, uri)) {
                Uri treeUri = SafUriResolver.findTreeUri(context, uri);
                if (treeUri == null) treeUri = uri;
                String docId = SafUriResolver.extractDocumentId(uri);
                if (docId == null && DocumentsContract.isTreeUri(uri)) {
                    docId = DocumentsContract.getTreeDocumentId(uri);
                }
                if (docId != null) {
                    Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
                    Cursor cursor = resolver.query(
                        childrenUri,
                        new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID},
                        null, null, null
                    );
                    if (cursor != null) {
                        try {
                            int idIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
                            while (cursor.moveToNext()) {
                                String childDocId = idIdx >= 0 ? cursor.getString(idIdx) : null;
                                if (childDocId == null) continue;
                                Uri childUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childDocId);
                                if (!deleteDocumentRecursive(context, resolver, childUri)) {
                                    return false;
                                }
                            }
                        } finally {
                            cursor.close();
                        }
                    }
                }
            }
            return DocumentsContract.deleteDocument(resolver, uri);
        } catch (Exception ignored) {
            return false;
        }
    }

    public static JSObject copyDocument(Context context, String srcUriStr, String destUriStr)
            throws Exception {
        ContentResolver resolver = context.getContentResolver();
        Uri srcUri = resolveExistingUri(context, resolver, srcUriStr);
        DestTarget target = resolveDestTarget(context, resolver, destUriStr, null, true);

        Uri existing = SafUriResolver.findChildByName(context, resolver, target.parentUri, target.name);
        if (existing != null && sameDocument(existing, srcUri)) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("uri", srcUri.toString());
            return ret;
        }
        if (isDirectoryUri(resolver, srcUri) && isDescendantDoc(srcUri, target.parentUri)) {
            throw new Exception("cannot_copy_folder_into_itself");
        }

        Uri created = copySafToSafRecursive(context, resolver, srcUri, target.parentUri, target.name);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("uri", created.toString());
        return ret;
    }

    public static JSObject moveDocument(
        Context context,
        String srcUriStr,
        String destUriStr,
        String explicitNewName
    ) throws Exception {
        ContentResolver resolver = context.getContentResolver();
        Uri srcUri = resolveExistingUri(context, resolver, srcUriStr);
        Uri srcParentUri = resolveParentOfDocument(context, srcUri);
        String srcDocId = SafUriResolver.extractDocumentId(srcUri);
        String srcLeafName = extractLeafFromDocId(srcDocId);

        DestTarget target;
        if (destUriStr == null || destUriStr.isEmpty()) {
            if (srcParentUri == null) {
                throw new Exception("invalid_saf_parent");
            }
            if (explicitNewName == null || explicitNewName.isEmpty()) {
                throw new Exception("invalid_saf_dest_name");
            }
            target = new DestTarget(srcParentUri, explicitNewName);
        } else {
            target = resolveDestTarget(context, resolver, destUriStr, explicitNewName, true);
        }

        boolean sameParent = srcParentUri != null && sameDocument(srcParentUri, target.parentUri);
        if (sameParent && srcLeafName.equals(target.name)) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("uri", srcUri.toString());
            return ret;
        }

        if (sameParent) {
            try {
                Uri renamed = DocumentsContract.renameDocument(resolver, srcUri, target.name);
                if (renamed != null) {
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("uri", renamed.toString());
                    return ret;
                }
            } catch (Exception ignored) {
                // Provider (e.g. Termux) does not support rename; fall back to copy + delete below.
            }
        } else {
            if (isDirectoryUri(resolver, srcUri) && isDescendantDoc(srcUri, target.parentUri)) {
                throw new Exception("cannot_move_folder_into_itself");
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                && srcParentUri != null
                && sameAuthority(srcUri, target.parentUri)) {
                try {
                    Uri moved = DocumentsContract.moveDocument(
                        resolver, srcUri, srcParentUri, target.parentUri
                    );
                    if (moved != null) {
                        if (!srcLeafName.equals(target.name)) {
                            // If move succeeded, finish renaming the moved URI (with copy+delete fallback if needed).
                            return moveDocument(context, moved.toString(), null, target.name);
                        }
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        ret.put("uri", moved.toString());
                        return ret;
                    }
                } catch (Exception ignored) {
                    // Provider does not support moveDocument; fall back to copy + delete below.
                }
            }
        }

        // Safe raw-byte copy + delete fallback: never delete source until copy finishes cleanly.
        Uri created = copySafToSafRecursive(context, resolver, srcUri, target.parentUri, target.name);
        if (sameDocument(srcUri, created)) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("uri", created.toString());
            return ret;
        }
        boolean deleted = deleteDocumentRecursive(context, resolver, srcUri);
        if (!deleted) {
            throw new Exception("copy_succeeded_but_delete_failed: " + srcUri);
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("uri", created.toString());
        return ret;
    }
}

