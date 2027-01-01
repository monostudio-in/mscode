package com.editor.monostudio.storage;

import android.content.ContentResolver;
import android.content.Context;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;

import java.net.URLDecoder;
import java.util.List;

/**
 * Pure helper for Android Storage Access Framework (SAF) URI resolution, synthetic
 * `<parentContentUri>/<relativePath>` parsing, tree-permission lookup, path mapping,
 * and MIME-type detection.
 */
public final class SafUriResolver {

    private SafUriResolver() {}

    public static String extractDisplayName(Uri treeUri) {
        String name = treeUri != null ? treeUri.getLastPathSegment() : null;
        if (name == null || name.isEmpty()) return "Storage";
        for (int i = 0; i < 3; i++) {
            try {
                String next = URLDecoder.decode(name, "UTF-8");
                if (next.equals(name)) break;
                name = next;
            } catch (Exception ignored) {
                break;
            }
        }
        int colon = name.lastIndexOf(':');
        if (colon >= 0 && colon < name.length() - 1) {
            name = name.substring(colon + 1);
        }
        while (name.length() > 1 && name.endsWith("/")) {
            name = name.substring(0, name.length() - 1);
        }
        int slash = name.lastIndexOf('/');
        if (slash >= 0 && slash < name.length() - 1) {
            name = name.substring(slash + 1);
        }
        return name.isEmpty() ? "Storage" : name;
    }

    public static Uri findTreeUri(Context context, Uri input) {
        if (input == null) return null;
        try {
            if (DocumentsContract.isTreeUri(input)) {
                String treeId = DocumentsContract.getTreeDocumentId(input);
                return DocumentsContract.buildTreeDocumentUri(input.getAuthority(), treeId);
            }
        } catch (Exception ignored) {
        }
        List<UriPermission> perms = context.getContentResolver().getPersistedUriPermissions();
        for (UriPermission p : perms) {
            if (!p.isReadPermission()) continue;
            Uri tree = p.getUri();
            if (tree == null || !DocumentsContract.isTreeUri(tree)) continue;
            if (tree.getAuthority() != null && tree.getAuthority().equals(input.getAuthority())) {
                return tree;
            }
        }
        return null;
    }

    /**
     * Resolve or normalize a SAF parent document URI using persisted tree grants.
     */
    public static Uri resolveParentDocumentUri(Context context, Uri input) {
        Uri treeUri = findTreeUri(context, input);
        if (treeUri == null) treeUri = input;
        String docId = extractDocumentId(input);
        if (docId == null && DocumentsContract.isTreeUri(input)) {
            docId = DocumentsContract.getTreeDocumentId(input);
        }
        if (docId == null) return null;
        return DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
    }

    public static Uri findChildByName(Context context, ContentResolver resolver, Uri parentUri, String targetName) {
        try {
            Uri treeUri = findTreeUri(context, parentUri);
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
    public static String[] splitSyntheticSafChild(String uriStr) {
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

    public static String extractDocumentId(Uri uri) {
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

    public static String mimeFromName(String name) {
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

    public static boolean isForeignAppData(Context context, String path) {
        if (path == null) return true;
        if (path.startsWith("/data/data/") || path.startsWith("/data/user/")) {
            String pkg = context.getPackageName();
            return !path.contains("/" + pkg + "/");
        }
        return false;
    }

    public static String tryResolvePath(Uri treeUri) {
        try {
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            if (docId == null) return null;
            try {
                docId = URLDecoder.decode(docId, "UTF-8");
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
