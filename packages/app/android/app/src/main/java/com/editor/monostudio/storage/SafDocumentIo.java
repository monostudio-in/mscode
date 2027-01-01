package com.editor.monostudio.storage;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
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
}
