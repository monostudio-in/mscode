package com.editor.mscode;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.UriPermission;
import android.net.Uri;
import android.provider.DocumentsContract;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.editor.mscode.storage.SafDocumentIo;
import com.editor.mscode.storage.SafUriResolver;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.util.List;

/**
 * Android Storage Access Framework (Document Tree) Capacitor bridge.
 * Delegates URI/path resolution to {@link SafUriResolver} and DocumentsContract I/O
 * to {@link SafDocumentIo}.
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

        JSObject ret = new JSObject();
        ret.put("uri", treeUri.toString());
        ret.put("name", SafUriResolver.extractDisplayName(treeUri));
        String path = SafUriResolver.tryResolvePath(treeUri);
        if (path != null) ret.put("path", path);
        ret.put("useSaf", path == null || SafUriResolver.isForeignAppData(getContext(), path));
        call.resolve(ret);
    }

    @PluginMethod
    public void listPersistedTrees(PluginCall call) {
        JSArray arr = new JSArray();
        List<UriPermission> perms = getContext().getContentResolver().getPersistedUriPermissions();
        for (UriPermission p : perms) {
            if (!p.isReadPermission()) continue;
            Uri u = p.getUri();
            if (u == null || !DocumentsContract.isTreeUri(u)) continue;
            JSObject o = new JSObject();
            o.put("uri", u.toString());
            o.put("name", SafUriResolver.extractDisplayName(u));
            String path = SafUriResolver.tryResolvePath(u);
            if (path != null) o.put("path", path);
            o.put("useSaf", path == null || SafUriResolver.isForeignAppData(getContext(), path));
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
            JSArray files = SafDocumentIo.listChildren(getContext(), uriStr, childUriStr);
            JSObject ret = new JSObject();
            ret.put("files", files);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "list_failed");
        }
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
        try {
            call.resolve(SafDocumentIo.readFile(getContext(), uriStr, isBase64));
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "saf_read_failed");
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
        try {
            call.resolve(SafDocumentIo.writeFile(getContext(), uriStr, data, isBase64));
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "saf_write_failed");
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
            call.resolve(SafDocumentIo.createDirectory(getContext(), uriStr));
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "saf_mkdir_failed");
        }
    }

    /**
     * Delete a SAF document or folder URI (falls back to bottom-up recursive delete for non-empty dirs).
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
            boolean deleted = SafDocumentIo.deleteDocumentRecursive(
                getContext(), resolver, Uri.parse(uriStr)
            );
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
     * Rename a SAF document or folder URI (falls back to raw-byte copy + delete when provider rejects rename).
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
        } catch (Exception renameErr) {
            try {
                call.resolve(SafDocumentIo.moveDocument(getContext(), uriStr, null, newName));
            } catch (Exception ignored) {
                call.reject(renameErr.getMessage() != null ? renameErr.getMessage() : "saf_rename_failed");
            }
        }
    }

    /**
     * Move (or rename) a SAF document or directory URI into destUri.
     * Uses native renameDocument / moveDocument first, then falls back to raw-byte copy + delete.
     */
    @PluginMethod
    public void moveDocument(PluginCall call) {
        String uriStr = call.getString("uri");
        String destUriStr = call.getString("destUri");
        String newName = call.getString("newName");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("uri required");
            return;
        }
        if ((destUriStr == null || destUriStr.isEmpty()) && (newName == null || newName.isEmpty())) {
            call.reject("destUri or newName required");
            return;
        }
        try {
            call.resolve(SafDocumentIo.moveDocument(getContext(), uriStr, destUriStr, newName));
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "saf_move_failed");
        }
    }

    /**
     * Recursively copy a SAF document or directory URI to destUri using raw byte streams.
     */
    @PluginMethod
    public void copyDocument(PluginCall call) {
        String uriStr = call.getString("uri");
        String destUriStr = call.getString("destUri");
        if (uriStr == null || uriStr.isEmpty() || destUriStr == null || destUriStr.isEmpty()) {
            call.reject("uri and destUri required");
            return;
        }
        try {
            call.resolve(SafDocumentIo.copyDocument(getContext(), uriStr, destUriStr));
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "saf_copy_failed");
        }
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
            Uri uri;
            String mime = "*/*";
            if (uriStr != null && uriStr.startsWith("content://")) {
                uri = Uri.parse(uriStr);
            } else if (path != null && !path.isEmpty()) {
                File file = new File(path);
                if (!file.exists()) {
                    call.reject("file_not_found");
                    return;
                }
                String authority = getContext().getPackageName() + ".fileprovider";
                uri = FileProvider.getUriForFile(getContext(), authority, file);
                mime = SafUriResolver.mimeFromName(file.getName());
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
        boolean recursive = Boolean.TRUE.equals(call.getBoolean("recursive", true));
        if (uriStr == null || uriStr.isEmpty() || destPath == null || destPath.isEmpty()) {
            call.reject("uri and destPath required");
            return;
        }
        try {
            Uri input = Uri.parse(uriStr);
            File dest = new File(destPath);
            File parent = dest.getParentFile();
            if (parent != null && !parent.exists()) {
                //noinspection ResultOfMethodCallIgnored
                parent.mkdirs();
            }
            SafDocumentIo.copyUriRecursive(getContext(), input, dest, recursive);
            JSObject ret = new JSObject();
            ret.put("path", dest.getAbsolutePath());
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "copy_failed");
        }
    }
}
