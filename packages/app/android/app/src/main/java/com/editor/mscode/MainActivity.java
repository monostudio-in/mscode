package com.editor.mscode;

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

import com.editor.mscode.activity.EditorWebViewConfigurator;
import com.editor.mscode.activity.SafeModeResetCoordinator;
import com.editor.mscode.activity.SystemBarsInsetController;
import com.editor.mscode.processes.ProcessSupervisorPlugin;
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
        registerPlugin(com.editor.mscode.media.MediaNotificationPlugin.class);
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
        if (uri == null) return;
        String scheme = uri.getScheme();
        if (!"content".equalsIgnoreCase(scheme) && !"file".equalsIgnoreCase(scheme)) return;

        if ((intent.getFlags() & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) {
            try {
                int permFlags = intent.getFlags()
                    & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                if (permFlags == 0) permFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION;
                getContentResolver().takePersistableUriPermission(uri, permFlags);
            } catch (Throwable ignored) {
                // Not all providers allow persistable grants; transient access still works.
            }
        }

        final String mimeType = intent.getType() != null
            ? intent.getType()
            : getContentResolver().getType(uri);
        final String displayName = resolveIntentDisplayName(uri);

        new Thread(() -> {
            String resolvedPath = resolveReadableFilePath(uri, displayName);
            try {
                JSONObject payload = new JSONObject();
                payload.put("uri", uri.toString());
                payload.put("path", resolvedPath != null ? resolvedPath : "");
                payload.put("name", displayName != null ? displayName : "");
                payload.put("mimeType", mimeType != null ? mimeType : "");
                payload.put("action", action);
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
        }, "mscode-open-with").start();
    }

    private String resolveIntentDisplayName(Uri uri) {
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
        return slash >= 0 && slash + 1 < last.length() ? last.substring(slash + 1) : last;
    }

    private String resolveReadableFilePath(Uri uri, String displayName) {
        String scheme = uri.getScheme();
        if ("file".equalsIgnoreCase(scheme)) {
            String rawPath = uri.getPath();
            if (rawPath != null && new File(rawPath).canRead()) {
                return rawPath;
            }
        }

        if ("content".equalsIgnoreCase(scheme)) {
            if ("com.android.externalstorage.documents".equals(uri.getAuthority())) {
                try {
                    String docId = DocumentsContract.getDocumentId(uri);
                    if (docId != null && docId.startsWith("primary:")) {
                        String candidate = "/storage/emulated/0/" + docId.substring("primary:".length());
                        if (new File(candidate).canRead()) {
                            return candidate;
                        }
                    }
                } catch (Throwable ignored) {
                    // Fall through to cache copy below.
                }
            }

            // Copy non-direct content:// URIs to an app cache folder preserving the file extension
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

        return "";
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
