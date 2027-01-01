package com.editor.monostudio;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

import androidx.core.splashscreen.SplashScreen;

import com.editor.monostudio.activity.EditorWebViewConfigurator;
import com.editor.monostudio.activity.SafeModeResetCoordinator;
import com.editor.monostudio.activity.SystemBarsInsetController;
import com.editor.monostudio.processes.ProcessSupervisorPlugin;
import com.getcapacitor.BridgeActivity;

/**
 * Primary Capacitor BridgeActivity for MS Code.
 * Delegates system bar/inset management to {@link SystemBarsInsetController},
 * Safe Mode & emergency reset to {@link SafeModeResetCoordinator}, and
 * WebView shell / splash / permissions to {@link EditorWebViewConfigurator}.
 */
public class MainActivity extends BridgeActivity {

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private SystemBarsInsetController systemBars;
    private SafeModeResetCoordinator safeModeCoordinator;
    private EditorWebViewConfigurator webViewConfigurator;

    private WebView currentWebView() {
        return this.bridge != null ? this.bridge.getWebView() : null;
    }

    public int getLastStatusBarColor() {
        return systemBars != null ? systemBars.getLastStatusBarColor() : SystemBarsInsetController.IDE_BG;
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        systemBars = new SystemBarsInsetController(this, mainHandler);
        safeModeCoordinator = new SafeModeResetCoordinator(this, mainHandler);
        webViewConfigurator = new EditorWebViewConfigurator(this, mainHandler);

        // Keep brief system launch icon only until WebView renders the custom StartingAnimation
        SplashScreen systemSplash = SplashScreen.installSplashScreen(this);
        systemSplash.setKeepOnScreenCondition(() -> !webViewConfigurator.isWebViewReady());

        // Must run BEFORE super.onCreate so safe_mode.flag & launchedInSafeMode are ready
        // the instant Capacitor WebView loads index.html.
        safeModeCoordinator.handleLaunchIntentPreWebView(getIntent(), currentWebView());

        // Native plugins before super (Capacitor requirement)
        registerPlugin(NativeSearchPlugin.class);
        registerPlugin(NativeTerminalPlugin.class);
        registerPlugin(SafStoragePlugin.class);
        registerPlugin(MsStatusBarPlugin.class);
        registerPlugin(com.editor.monostudio.media.MediaNotificationPlugin.class);
        registerPlugin(ProcessSupervisorPlugin.class);

        super.onCreate(savedInstanceState);

        // Status bar <-> IDE dark theme (white icons on #1E1E1E)
        applyStatusBarColor(SystemBarsInsetController.IDE_BG, /* lightIcons */ false);

        // Android 13+ requires runtime permission to show foreground/media notifications
        webViewConfigurator.requestNotificationPermissionIfNeeded();

        // WebView shell — GPU layer + Safe Mode bridge + parent must not steal editor touches
        safeModeCoordinator.attachSafeModeJsInterface(currentWebView());
        webViewConfigurator.configureEditorWebViewShell(this::currentWebView, safeModeCoordinator);

        // Hand off cleanly from system splash straight into the WebView StartingAnimation
        webViewConfigurator.attachSplashDismissHooks(this::currentWebView);

        // Android 11+ All Files Access
        webViewConfigurator.requestAllFilesAccessIfNeeded();
        handleProcessManagerIntent(getIntent());
        handleOpenFileIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (safeModeCoordinator != null) {
            safeModeCoordinator.handleNewIntent(intent, currentWebView());
        }
        handleProcessManagerIntent(intent);
        handleOpenFileIntent(intent);
    }

    private void handleProcessManagerIntent(Intent intent) {
        if (intent == null) return;
        String extraAction = intent.getStringExtra("mscode_action");
        if ("openProcessManager".equals(extraAction)) {
            mainHandler.postDelayed(() -> {
                WebView wv = currentWebView();
                if (wv != null) {
                    wv.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('mscode:openProcessManager'));",
                        null
                    );
                }
            }, 350);
        }
    }

    private void handleOpenFileIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_VIEW.equals(action) && !Intent.ACTION_EDIT.equals(action)) return;
        if (intent.getStringExtra("mscode_action") != null) return;

        Uri uri = intent.getData();
        if (uri == null) {
            dispatchOpenFilePayload(null, "", "", "", action, false, false, "No file URI was provided by the launching app.", "missing_uri");
            return;
        }
        String scheme = uri.getScheme();
        if ("mscode".equalsIgnoreCase(scheme)) {
            return; // OAuth / internal deep links handled separately
        }
        if (!"content".equalsIgnoreCase(scheme) && !"file".equalsIgnoreCase(scheme)) {
            dispatchOpenFilePayload(uri, "", resolveIntentDisplayName(uri), intent.getType() != null ? intent.getType() : "", action, false, false, "Unsupported URI scheme: " + scheme, "unsupported_scheme");
            return;
        }

        final int intentFlags = intent.getFlags();
        final boolean hasWriteGrant = "file".equalsIgnoreCase(scheme)
            || (intentFlags & Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != 0
            || Intent.ACTION_EDIT.equals(action);

        if ((intentFlags & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) {
            try {
                int permFlags = intentFlags
                    & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                if (permFlags == 0) permFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION;
                getContentResolver().takePersistableUriPermission(uri, permFlags);
            } catch (Throwable ignored) {
                // Not all providers allow persistable grants; transient access still works.
            }
        }

        String detectedMime = intent.getType();
        if (detectedMime == null && "content".equalsIgnoreCase(scheme)) {
            try {
                detectedMime = getContentResolver().getType(uri);
            } catch (Throwable ignored) {
                detectedMime = null;
            }
        }
        final String mimeType = detectedMime != null ? detectedMime : "";
        final String displayName = resolveIntentDisplayName(uri);

        new Thread(() -> {
            String directPath = resolveDirectDiskPath(uri);
            if (directPath != null && !directPath.isEmpty()) {
                File f = new File(directPath);
                if (f.exists() && f.canRead()) {
                    dispatchOpenFilePayload(uri, f.getAbsolutePath(), displayName, mimeType, action, f.canWrite(), false, null, null);
                    return;
                }
            }

            if ("file".equalsIgnoreCase(scheme)) {
                String rawPath = uri.getPath() != null ? uri.getPath() : uri.toString();
                File f = new File(rawPath);
                String reason = !f.exists()
                    ? "File does not exist or was moved."
                    : "Permission denied while reading this file.";
                dispatchOpenFilePayload(uri, "", displayName, mimeType, action, false, false, reason, !f.exists() ? "not_found" : "permission_denied");
                return;
            }

            // Probe readability of content:// URI so inaccessible/revoked files fail loudly
            try (InputStream probe = getContentResolver().openInputStream(uri)) {
                if (probe == null) {
                    dispatchOpenFilePayload(uri, "", displayName, mimeType, action, false, false, "The source app returned an empty or inaccessible file stream.", "unreadable");
                    return;
                }
            } catch (SecurityException se) {
                dispatchOpenFilePayload(uri, "", displayName, mimeType, action, false, false, "Permission denied to access this file. Try opening its folder inside MS Code or granting storage access.", "permission_denied");
                return;
            } catch (java.io.FileNotFoundException fnf) {
                dispatchOpenFilePayload(uri, "", displayName, mimeType, action, false, false, "File not found or was deleted by the source app.", "not_found");
                return;
            } catch (Throwable err) {
                String msg = err.getMessage() != null ? err.getMessage() : "Unable to read this file.";
                dispatchOpenFilePayload(uri, "", displayName, mimeType, action, false, false, msg, "unreadable");
                return;
            }

            // For image/binary previewers that require a local file path, stage a cache copy
            // while still passing sourceUri + canWrite so callers know the original URI.
            boolean needsLocalPreviewCopy = isImageLike(mimeType, displayName);
            if (needsLocalPreviewCopy) {
                String cachedPath = copyContentUriToCache(uri, displayName);
                if (cachedPath == null || cachedPath.isEmpty()) {
                    dispatchOpenFilePayload(uri, "", displayName, mimeType, action, false, false, "Failed to prepare a preview copy of this file.", "copy_failed");
                    return;
                }
                dispatchOpenFilePayload(uri, cachedPath, displayName, mimeType, action, hasWriteGrant, true, null, null);
                return;
            }

            // For code/text files from opaque content:// providers, keep path empty so JS
            // opens and saves directly against the real content:// URI via SafStoragePlugin.
            dispatchOpenFilePayload(uri, "", displayName, mimeType, action, hasWriteGrant, false, null, null);
        }, "mscode-open-with").start();
    }

    private void dispatchOpenFilePayload(
        Uri uri,
        String resolvedPath,
        String displayName,
        String mimeType,
        String action,
        boolean canWrite,
        boolean isTempCopy,
        String error,
        String errorCode
    ) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("uri", uri != null ? uri.toString() : "");
            payload.put("path", resolvedPath != null ? resolvedPath : "");
            payload.put("name", displayName != null ? displayName : "");
            payload.put("mimeType", mimeType != null ? mimeType : "");
            payload.put("action", action != null ? action : "");
            payload.put("canWrite", canWrite);
            payload.put("isTempCopy", isTempCopy);
            if (error != null && !error.isEmpty()) {
                payload.put("error", error);
            }
            if (errorCode != null && !errorCode.isEmpty()) {
                payload.put("errorCode", errorCode);
            }
            final String json = payload.toString();
            final String js = "(function(){var p=" + json + ";"
                + "window.__mscodePendingOpenFile=p;"
                + "window.dispatchEvent(new CustomEvent('mscode:openFileIntent',{detail:p}));"
                + "})();";
            mainHandler.post(() -> {
                WebView wv = currentWebView();
                if (wv != null) {
                    wv.evaluateJavascript(js, null);
                }
            });
        } catch (Throwable ignored) {
            // Ignore malformed intent payload.
        }
    }

    private boolean isImageLike(String mimeType, String displayName) {
        if (mimeType != null && mimeType.toLowerCase().startsWith("image/") && !mimeType.equalsIgnoreCase("image/svg+xml")) {
            return true;
        }
        String lower = displayName != null ? displayName.toLowerCase() : "";
        return lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
            || lower.endsWith(".gif") || lower.endsWith(".webp") || lower.endsWith(".bmp")
            || lower.endsWith(".ico");
    }

    private String resolveIntentDisplayName(Uri uri) {
        if (uri == null) return "untitled";
        if ("content".equalsIgnoreCase(uri.getScheme())) {
            try (Cursor cursor = getContentResolver().query(
                uri,
                new String[]{OpenableColumns.DISPLAY_NAME},
                null,
                null,
                null
            )) {
                if (cursor != null && cursor.moveToFirst()) {
                    int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (idx >= 0) {
                        String val = cursor.getString(idx);
                        if (val != null && !val.trim().isEmpty()) {
                            return val.trim();
                        }
                    }
                }
            } catch (Throwable ignored) {
                // Fall back to last path segment below.
            }
        }
        String last = uri.getLastPathSegment();
        if (last == null) return "untitled";
        int slash = last.lastIndexOf('/');
        String candidate = slash >= 0 && slash + 1 < last.length() ? last.substring(slash + 1) : last;
        int colon = candidate.lastIndexOf(':');
        if (colon >= 0 && colon + 1 < candidate.length()) {
            candidate = candidate.substring(colon + 1);
        }
        return candidate;
    }

    private String resolveDirectDiskPath(Uri uri) {
        String scheme = uri.getScheme();
        if ("file".equalsIgnoreCase(scheme)) {
            String rawPath = uri.getPath();
            if (rawPath != null && !rawPath.isEmpty()) {
                return rawPath;
            }
        }

        if ("content".equalsIgnoreCase(scheme)) {
            String authority = uri.getAuthority();
            if ("com.android.externalstorage.documents".equals(authority)) {
                try {
                    String docId = DocumentsContract.getDocumentId(uri);
                    if (docId != null) {
                        docId = java.net.URLDecoder.decode(docId, "UTF-8");
                        if (docId.startsWith("primary:")) {
                            String rel = docId.substring("primary:".length());
                            return rel.isEmpty() ? "/storage/emulated/0" : "/storage/emulated/0/" + rel;
                        }
                        if (docId.startsWith("raw:")) {
                            return docId.substring(4);
                        }
                        int colon = docId.indexOf(':');
                        if (colon > 0) {
                            String vol = docId.substring(0, colon);
                            String rel = docId.substring(colon + 1);
                            if (vol.matches("[A-Fa-f0-9-]+")) {
                                return rel.isEmpty() ? "/storage/" + vol : "/storage/" + vol + "/" + rel;
                            }
                        }
                    }
                } catch (Throwable ignored) {
                    // Fall through to other resolvers.
                }
            }

            if ("com.android.providers.downloads.documents".equals(authority)) {
                try {
                    String docId = DocumentsContract.getDocumentId(uri);
                    if (docId != null && docId.startsWith("raw:")) {
                        return docId.substring(4);
                    }
                } catch (Throwable ignored) {
                    // Fall through to MediaStore _data query.
                }
            }

            // Try MediaStore / FileProvider _data column when exposed
            try (Cursor cursor = getContentResolver().query(
                uri,
                new String[]{"_data"},
                null,
                null,
                null
            )) {
                if (cursor != null && cursor.moveToFirst()) {
                    int idx = cursor.getColumnIndex("_data");
                    if (idx >= 0) {
                        String dataPath = cursor.getString(idx);
                        if (dataPath != null && dataPath.startsWith("/") && new File(dataPath).exists()) {
                            return dataPath;
                        }
                    }
                }
            } catch (Throwable ignored) {
                // Provider does not expose _data.
            }
        }

        return null;
    }

    private String copyContentUriToCache(Uri uri, String displayName) {
        String safeName = (displayName != null ? displayName : "file")
            .replaceAll("[^a-zA-Z0-9._-]", "_");
        if (safeName.isEmpty() || ".".equals(safeName) || "..".equals(safeName)) {
            safeName = "opened_file";
        }
        File bucketDir = new File(
            new File(getCacheDir(), "open_with"),
            Integer.toHexString(uri.toString().hashCode())
        );
        if (!bucketDir.exists() && !bucketDir.mkdirs()) {
            return "";
        }
        File outFile = new File(bucketDir, safeName);
        try (InputStream in = getContentResolver().openInputStream(uri);
             OutputStream out = new FileOutputStream(outFile)) {
            if (in == null) return "";
            byte[] buf = new byte[8192];
            int read;
            while ((read = in.read(buf)) != -1) {
                out.write(buf, 0, read);
            }
            out.flush();
            return outFile.getAbsolutePath();
        } catch (Throwable ignored) {
            return "";
        }
    }

    /**
     * Sync system status bar with IDE theme (Android 8–16 / API 26–36).
     *
     * @param colorArgb  background color
     * @param lightIcons true -> dark icons (light bar); false -> light/white icons (dark bar)
     */
    public void applyStatusBarColor(int colorArgb, boolean lightIcons) {
        if (systemBars != null) {
            systemBars.applyStatusBarColor(colorArgb, lightIcons);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        if (systemBars != null) {
            systemBars.onResumeSync();
        }
    }

    /** Called from Capacitor/JS bridge when the active color theme changes. */
    public void setStatusBarFromHex(String hex, boolean lightIcons) {
        if (systemBars != null) {
            systemBars.setStatusBarFromHex(hex, lightIcons);
        }
    }
}
