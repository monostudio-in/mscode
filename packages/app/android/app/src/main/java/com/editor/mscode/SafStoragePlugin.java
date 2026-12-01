package com.editor.mscode;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;

/**
 * Android Storage Access Framework (Document Tree) bridge.
 * Uses DocumentsContract only (no androidx.documentfile dependency).
 */
@CapacitorPlugin(name = "SafStorage")
public class SafStoragePlugin extends Plugin {

    @PluginMethod
    public void openDocumentTree(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        startActivityForResult(call, intent, "documentTreeResult");
    }

    @ActivityCallback
    private void documentTreeResult(PluginCall call, ActivityResult result) {
        if (call == null) return;

        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("cancelled");
            return;
        }

        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("no_uri");
            return;
        }

        final int takeFlags =
            (result.getData().getFlags()
                & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION));

        try {
            getContext().getContentResolver().takePersistableUriPermission(treeUri, takeFlags);
        } catch (SecurityException ignored) {
        }

        String name = treeUri.getLastPathSegment();
        if (name == null || name.isEmpty()) name = "Storage";
        int colon = name.lastIndexOf(':');
        if (colon >= 0 && colon < name.length() - 1) {
            name = name.substring(colon + 1);
        }
        if (name.isEmpty()) name = "Storage";

        JSObject ret = new JSObject();
        ret.put("uri", treeUri.toString());
        ret.put("name", name);
        String path = tryResolvePath(treeUri);
        if (path != null) ret.put("path", path);
        ret.put("useSaf", path == null || isForeignAppData(path));
        call.resolve(ret);
    }

    @PluginMethod
    public void listPersistedTrees(PluginCall call) {
        JSArray arr = new JSArray();
        List<UriPermission> perms = getContext().getContentResolver().getPersistedUriPermissions();
        for (UriPermission p : perms) {
            if (!p.isReadPermission()) continue;
            Uri u = p.getUri();
            JSObject o = new JSObject();
            o.put("uri", u.toString());
            String name = u.getLastPathSegment();
            if (name == null) name = "Storage";
            int colon = name.lastIndexOf(':');
            if (colon >= 0 && colon < name.length() - 1) name = name.substring(colon + 1);
            o.put("name", name);
            String path = tryResolvePath(u);
            if (path != null) o.put("path", path);
            o.put("useSaf", path == null || isForeignAppData(path));
            arr.put(o);
        }
        JSObject ret = new JSObject();
        ret.put("trees", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void releaseTree(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null) {
            call.reject("uri required");
            return;
        }
        try {
            Uri uri = Uri.parse(uriStr);
            getContext().getContentResolver().releasePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            );
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /**
     * List children via DocumentsContract (works for Termux / SD / USB trees).
     */
    @PluginMethod
    public void listChildren(PluginCall call) {
        String uriStr = call.getString("uri");
        String childUriStr = call.getString("childUri");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("uri required");
            return;
        }
        try {
            Uri input = Uri.parse(
                childUriStr != null && !childUriStr.isEmpty() ? childUriStr : uriStr
            );
            Uri treeUri = findTreeUri(input);
            if (treeUri == null) {
                treeUri = input;
            }

            String docId;
            String path = input.getPath();
            if (path != null && path.contains("/document/")) {
                docId = extractDocumentId(input);
            } else if (DocumentsContract.isTreeUri(input)) {
                docId = DocumentsContract.getTreeDocumentId(input);
            } else {
                docId = extractDocumentId(input);
                if (docId == null) {
                    docId = DocumentsContract.getTreeDocumentId(treeUri);
                }
            }

            if (docId == null) {
                call.reject("no_doc_id");
                return;
            }

            Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
            ContentResolver resolver = getContext().getContentResolver();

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

            JSObject ret = new JSObject();
            ret.put("files", files);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "list_failed");
        }
    }

    private Uri findTreeUri(Uri input) {
        if (input == null) return null;
        try {
            if (DocumentsContract.isTreeUri(input)) {
                String treeId = DocumentsContract.getTreeDocumentId(input);
                return DocumentsContract.buildTreeDocumentUri(input.getAuthority(), treeId);
            }
        } catch (Exception ignored) {
        }
        List<UriPermission> perms = getContext().getContentResolver().getPersistedUriPermissions();
        for (UriPermission p : perms) {
            if (!p.isReadPermission()) continue;
            Uri tree = p.getUri();
            if (tree == null) continue;
            if (tree.getAuthority() != null && tree.getAuthority().equals(input.getAuthority())) {
                return tree;
            }
        }
        return null;
    }

    /**
     * Resolve or create a SAF child document when caller passes `<parentContentUri>/<childName>`
     * (e.g., New File, Save As, or mkdir inside a Termux/SAF directory).
     */
    private Uri resolveParentDocumentUri(Uri input) {
        Uri treeUri = findTreeUri(input);
        if (treeUri == null) treeUri = input;
        String docId = extractDocumentId(input);
        if (docId == null && DocumentsContract.isTreeUri(input)) {
            docId = DocumentsContract.getTreeDocumentId(input);
        }
        if (docId == null) return null;
        return DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
    }

    private Uri findChildByName(ContentResolver resolver, Uri parentUri, String targetName) {
        try {
            Uri treeUri = findTreeUri(parentUri);
            if (treeUri == null) treeUri = parentUri;
            String parentDocId = extractDocumentId(parentUri);
            if (parentDocId == null && DocumentsContract.isTreeUri(parentUri)) {
                parentDocId = DocumentsContract.getTreeDocumentId(parentUri);
            }
            if (parentDocId == null) return null;

            Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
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
                        String n = nameIdx >= 0 ? cursor.getString(nameIdx) : null;
                        if (targetName.equals(n)) {
                            String cid = idIdx >= 0 ? cursor.getString(idIdx) : null;
                            if (cid != null) {
                                return DocumentsContract.buildDocumentUriUsingTree(treeUri, cid);
                            }
                        }
                    }
                } finally {
                    cursor.close();
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    /**
     * Split a synthetic `<parentContentUri>/<relativePath>` into `{ parentUriStr, childName }`.
     * Returns null if `uriStr` is already a canonical SAF document URI.
     */
    private String[] splitSyntheticSafChild(String uriStr) {
        if (uriStr == null) return null;
        int docMarker = uriStr.indexOf("/document/");
        if (docMarker >= 0) {
            int afterDoc = docMarker + "/document/".length();
            int extraSlash = uriStr.indexOf('/', afterDoc);
            if (extraSlash > afterDoc && extraSlash < uriStr.length() - 1) {
                return new String[]{
                    uriStr.substring(0, extraSlash),
                    uriStr.substring(extraSlash + 1)
                };
            }
            return null;
        }
        int treeMarker = uriStr.indexOf("/tree/");
        if (treeMarker >= 0) {
            int afterTree = treeMarker + "/tree/".length();
            int extraSlash = uriStr.indexOf('/', afterTree);
            if (extraSlash > afterTree && extraSlash < uriStr.length() - 1) {
                return new String[]{
                    uriStr.substring(0, extraSlash),
                    uriStr.substring(extraSlash + 1)
                };
            }
        }
        return null;
    }

    /**
     * Read text or base64 content directly from a content:// document URI.
     */
    @PluginMethod
    public void readFile(PluginCall call) {
        String uriStr = call.getString("uri");
        boolean isBase64 = Boolean.TRUE.equals(call.getBoolean("isBase64", false));
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("uri required");
            return;
        }
        java.io.InputStream in = null;
        try {
            ContentResolver resolver = getContext().getContentResolver();
            Uri targetUri = Uri.parse(uriStr);

            String[] synthetic = splitSyntheticSafChild(uriStr);
            if (synthetic != null) {
                Uri curParent = Uri.parse(synthetic[0]);
                String[] parts = synthetic[1].split("/");
                for (String seg : parts) {
                    if (seg == null || seg.isEmpty()) continue;
                    Uri found = findChildByName(resolver, curParent, seg);
                    if (found == null) {
                        call.reject("file_not_found: " + seg);
                        return;
                    }
                    curParent = found;
                }
                targetUri = curParent;
            }

            in = resolver.openInputStream(targetUri);
            if (in == null) {
                call.reject("openInputStream returned null for " + targetUri);
                return;
            }
            java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[32 * 1024];
            int n;
            while ((n = in.read(buf)) >= 0) {
                baos.write(buf, 0, n);
            }
            byte[] bytes = baos.toByteArray();
            String data = isBase64
                ? android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
                : new String(bytes, java.nio.charset.StandardCharsets.UTF_8);

            JSObject ret = new JSObject();
            ret.put("data", data);
            ret.put("uri", targetUri.toString());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "saf_read_failed");
        } finally {
            try { if (in != null) in.close(); } catch (Exception ignored) {}
        }
    }

    /**
     * Write UTF-8 text or base64 bytes directly to a content:// document URI (Termux / SAF).
     * Supports both existing document URIs and synthetic `<parentContentUri>/<childName>` paths.
     */
    @PluginMethod
    public void writeFile(PluginCall call) {
        String uriStr = call.getString("uri");
        String data = call.getString("data");
        boolean isBase64 = Boolean.TRUE.equals(call.getBoolean("isBase64", false));
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("uri required");
            return;
        }
        if (data == null) data = "";

        java.io.OutputStream out = null;
        try {
            ContentResolver resolver = getContext().getContentResolver();
            Uri targetUri = Uri.parse(uriStr);

            // Handle `<parentContentUri>/<nested/file.ext>` by ensuring intermediate dirs & creating doc
            String[] synthetic = splitSyntheticSafChild(uriStr);
            if (synthetic != null) {
                Uri curParent = resolveParentDocumentUri(Uri.parse(synthetic[0]));
                if (curParent == null) {
                    call.reject("invalid_saf_parent: " + synthetic[0]);
                    return;
                }
                String[] parts = synthetic[1].split("/");
                for (int i = 0; i < parts.length; i++) {
                    String seg = parts[i];
                    if (seg == null || seg.isEmpty()) continue;
                    boolean isLast = (i == parts.length - 1);
                    Uri existing = findChildByName(resolver, curParent, seg);
                    if (existing != null) {
                        curParent = existing;
                    } else if (!isLast) {
                        Uri createdDir = DocumentsContract.createDocument(
                            resolver, curParent, DocumentsContract.Document.MIME_TYPE_DIR, seg
                        );
                        if (createdDir == null) {
                            call.reject("failed_to_create_dir: " + seg);
                            return;
                        }
                        curParent = createdDir;
                    } else {
                        String mime = mimeFromName(seg);
                        if ("*/*".equals(mime)) mime = "application/octet-stream";
                        Uri createdFile = DocumentsContract.createDocument(resolver, curParent, mime, seg);
                        if (createdFile == null) {
                            call.reject("failed_to_create_file: " + seg);
                            return;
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
                ? android.util.Base64.decode(data, android.util.Base64.DEFAULT)
                : data.getBytes(java.nio.charset.StandardCharsets.UTF_8);
            out.write(bytes);
            out.flush();

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("uri", targetUri.toString());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "saf_write_failed");
        } finally {
            try { if (out != null) out.close(); } catch (Exception ignored) {}
        }
    }

    /**
     * Create a directory (recursively) inside a SAF tree/document URI.
     */
    @PluginMethod
    public void createDirectory(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("uri required");
            return;
        }
        try {
            ContentResolver resolver = getContext().getContentResolver();
            String[] synthetic = splitSyntheticSafChild(uriStr);
            if (synthetic == null) {
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("uri", uriStr);
                call.resolve(ret);
                return;
            }
            Uri curParent = resolveParentDocumentUri(Uri.parse(synthetic[0]));
            if (curParent == null) {
                call.reject("invalid_saf_parent");
                return;
            }
            String[] parts = synthetic[1].split("/");
            for (String seg : parts) {
                if (seg == null || seg.isEmpty()) continue;
                Uri existing = findChildByName(resolver, curParent, seg);
                if (existing != null) {
                    curParent = existing;
                } else {
                    Uri created = DocumentsContract.createDocument(
                        resolver, curParent, DocumentsContract.Document.MIME_TYPE_DIR, seg
                    );
                    if (created == null) {
                        call.reject("mkdir_failed: " + seg);
                        return;
                    }
                    curParent = created;
                }
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("uri", curParent.toString());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "saf_mkdir_failed");
        }
    }

    /**
     * Delete a SAF document or folder URI.
     */
    @PluginMethod
    public void deleteDocument(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("uri required");
            return;
        }
        try {
            ContentResolver resolver = getContext().getContentResolver();
            boolean deleted = DocumentsContract.deleteDocument(resolver, Uri.parse(uriStr));
            if (!deleted) {
                call.reject("delete_returned_false");
                return;
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "saf_delete_failed");
        }
    }

    /**
     * Rename a SAF document or folder URI.
     */
    @PluginMethod
    public void renameDocument(PluginCall call) {
        String uriStr = call.getString("uri");
        String newName = call.getString("newName");
        if (uriStr == null || uriStr.isEmpty() || newName == null || newName.isEmpty()) {
            call.reject("uri and newName required");
            return;
        }
        try {
            ContentResolver resolver = getContext().getContentResolver();
            Uri renamed = DocumentsContract.renameDocument(resolver, Uri.parse(uriStr), newName);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("uri", renamed != null ? renamed.toString() : uriStr);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "saf_rename_failed");
        }
    }

    private String extractDocumentId(Uri uri) {
        try {
            return DocumentsContract.getDocumentId(uri);
        } catch (Exception ignored) {
        }
        try {
            List<String> segs = uri.getPathSegments();
            for (int i = 0; i < segs.size() - 1; i++) {
                if ("document".equals(segs.get(i))) {
                    return segs.get(i + 1);
                }
            }
            if (DocumentsContract.isTreeUri(uri)) {
                return DocumentsContract.getTreeDocumentId(uri);
            }
        } catch (Exception ignored) {
        }
        return null;
    }


    /**
     * Open a file with the system "Open with" chooser (ACTION_VIEW).
     * Accepts either a filesystem path (via FileProvider) or a content:// URI.
     */
    @PluginMethod
    public void openWith(PluginCall call) {
        String path = call.getString("path");
        String uriStr = call.getString("uri");
        try {
            android.net.Uri uri;
            String mime = "*/*";
            if (uriStr != null && uriStr.startsWith("content://")) {
                uri = android.net.Uri.parse(uriStr);
            } else if (path != null && !path.isEmpty()) {
                java.io.File file = new java.io.File(path);
                if (!file.exists()) {
                    call.reject("file_not_found");
                    return;
                }
                String authority = getContext().getPackageName() + ".fileprovider";
                uri = androidx.core.content.FileProvider.getUriForFile(getContext(), authority, file);
                mime = mimeFromName(file.getName());
            } else {
                call.reject("path or uri required");
                return;
            }

            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, mime);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(intent, "Open with");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "open_with_failed");
        }
    }

    /**
     * Copy a content:// document (or tree child) to a real filesystem path.
     * Used by compress staging for Termux / SAF sources the shell cannot read.
     *
     * Args: uri (content://), destPath (absolute file path), recursive (bool, dirs).
     */
    @PluginMethod
    public void copyUriToPath(PluginCall call) {
        String uriStr = call.getString("uri");
        String destPath = call.getString("destPath");
        boolean recursive = call.getBoolean("recursive", true);
        if (uriStr == null || uriStr.isEmpty() || destPath == null || destPath.isEmpty()) {
            call.reject("uri and destPath required");
            return;
        }
        try {
            Uri input = Uri.parse(uriStr);
            java.io.File dest = new java.io.File(destPath);
            java.io.File parent = dest.getParentFile();
            if (parent != null && !parent.exists()) {
                //noinspection ResultOfMethodCallIgnored
                parent.mkdirs();
            }
            copyUriRecursive(input, dest, recursive);
            JSObject ret = new JSObject();
            ret.put("path", dest.getAbsolutePath());
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "copy_failed");
        }
    }

    private void copyUriRecursive(Uri input, java.io.File dest, boolean recursive)
            throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        String mime = null;
        try {
            mime = resolver.getType(input);
        } catch (Exception ignored) {
        }
        boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);

        if (!isDir) {
            // Probe: directories sometimes report null mime
            try {
                Uri treeUri = findTreeUri(input);
                if (treeUri != null) {
                    String docId = extractDocumentId(input);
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
                                    // has children query success with null mime → treat as dir if count works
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
            Uri treeUri = findTreeUri(input);
            if (treeUri == null) treeUri = input;
            String docId = extractDocumentId(input);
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
                        java.io.File childDest = new java.io.File(dest, name != null ? name : "unnamed");
                        if (DocumentsContract.Document.MIME_TYPE_DIR.equals(childMime)) {
                            if (recursive) copyUriRecursive(childUri, childDest, true);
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

    private void copyStream(ContentResolver resolver, Uri src, java.io.File dest) throws Exception {
        java.io.InputStream in = null;
        java.io.OutputStream out = null;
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
            java.io.File parent = dest.getParentFile();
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
                out = new java.io.FileOutputStream(dest);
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

    private String mimeFromName(String name) {
        String lower = name != null ? name.toLowerCase() : "";
        if (lower.endsWith(".pdf")) return "application/pdf";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".mp4")) return "video/mp4";
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".txt") || lower.endsWith(".md") || lower.endsWith(".log")) return "text/plain";
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".xml")) return "text/xml";
        if (lower.endsWith(".zip")) return "application/zip";
        if (lower.endsWith(".apk")) return "application/vnd.android.package-archive";
        return "*/*";
    }

    private boolean isForeignAppData(String path) {
        if (path == null) return true;
        if (path.startsWith("/data/data/") || path.startsWith("/data/user/")) {
            String pkg = getContext().getPackageName();
            return !path.contains("/" + pkg + "/");
        }
        return false;
    }

    private String tryResolvePath(Uri treeUri) {
        try {
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            if (docId == null) return null;
            try {
                docId = java.net.URLDecoder.decode(docId, "UTF-8");
            } catch (Exception ignored) {
            }

            if (docId.startsWith("/")) {
                return docId;
            }
            if (docId.startsWith("primary:")) {
                String rel = docId.substring("primary:".length());
                if (rel.isEmpty()) return "/storage/emulated/0";
                return "/storage/emulated/0/" + rel.replace(":", "/");
            }
            if (docId.startsWith("raw:")) {
                return docId.substring(4);
            }
            int colon = docId.indexOf(':');
            if (colon > 0) {
                String vol = docId.substring(0, colon);
                String rel = docId.substring(colon + 1);
                if (vol.matches("[A-Fa-f0-9-]+")) {
                    if (rel.isEmpty()) return "/storage/" + vol;
                    return "/storage/" + vol + "/" + rel.replace(":", "/");
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }
}
