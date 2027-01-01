package com.editor.monostudio.activity;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Coordinates emergency IDE reset (`com.editor.monostudio.RESET_IDE`) and Safe Mode launch
 * (`com.editor.monostudio.SAFE_MODE`), including `safe_mode.flag` persistence, the
 * `MsSafeModeNative` WebView JS bridge, and live WebView notification/recreation.
 */
public final class SafeModeResetCoordinator {

    private static final String TAG = "SafeModeReset";
    public static final String ACTION_RESET_IDE = "com.editor.monostudio.RESET_IDE";
    public static final String ACTION_SAFE_MODE = "com.editor.monostudio.SAFE_MODE";

    private final Activity activity;
    private final Handler mainHandler;

    private volatile boolean launchedInSafeMode = false;
    private boolean safeModeJsInterfaceAttached = false;

    public SafeModeResetCoordinator(Activity activity, Handler mainHandler) {
        this.activity = activity;
        this.mainHandler = mainHandler;
    }

    /**
     * Must run BEFORE super.onCreate so safe_mode.flag & launchedInSafeMode are ready
     * the instant Capacitor WebView loads index.html.
     */
    public void handleLaunchIntentPreWebView(Intent intent, WebView existingWebView) {
        if (intent == null) return;
        String action = intent.getAction();
        if (ACTION_RESET_IDE.equals(action)) {
            clearIDEState(existingWebView);
            Toast.makeText(activity, "IDE State & Filesystem Reset Successful", Toast.LENGTH_LONG).show();
        } else if (ACTION_SAFE_MODE.equals(action)) {
            launchedInSafeMode = true;
            writeSafeModeFlag();
            Toast.makeText(activity, "Opening in Safe Mode…", Toast.LENGTH_SHORT).show();
        }
    }

    /** Handles Safe Mode / Reset intents arriving via Activity.onNewIntent(). */
    public void handleNewIntent(Intent intent, WebView webView) {
        if (intent == null) return;
        String action = intent.getAction();
        if (ACTION_SAFE_MODE.equals(action)) {
            launchedInSafeMode = true;
            writeSafeModeFlag();
            Toast.makeText(activity, "Entering Safe Mode…", Toast.LENGTH_SHORT).show();
            notifyWebViewSafeModeOrRecreate(webView);
        } else if (ACTION_RESET_IDE.equals(action)) {
            clearIDEState(webView);
            Toast.makeText(activity, "IDE State & Filesystem Reset Successful", Toast.LENGTH_LONG).show();
            activity.recreate();
        }
    }

    public void attachSafeModeJsInterface(WebView webView) {
        if (safeModeJsInterfaceAttached || webView == null) {
            return;
        }
        try {
            webView.addJavascriptInterface(new Object() {
                @JavascriptInterface
                public boolean isSafeMode() {
                    return launchedInSafeMode || hasSafeModeFlagFile();
                }

                @JavascriptInterface
                public boolean consumeSafeMode() {
                    boolean active = launchedInSafeMode || hasSafeModeFlagFile();
                    launchedInSafeMode = false;
                    deleteSafeModeFlagFile();
                    return active;
                }
            }, "MsSafeModeNative");
            safeModeJsInterfaceAttached = true;
        } catch (Exception e) {
            Log.w(TAG, "Failed to attach MsSafeModeNative", e);
        }
    }

    public void clearIDEState(WebView webView) {
        try {
            WebStorage.getInstance().deleteAllData();
            activity.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE).edit().clear().apply();

            if (webView != null) {
                webView.clearCache(true);
                webView.clearHistory();
            }

            File filesDir = activity.getFilesDir();
            File storageDir = new File(filesDir, "storage");
            if (storageDir.exists()) {
                deleteRecursive(storageDir);
            }
        } catch (Exception e) {
            Log.w(TAG, "clearIDEState failed", e);
        }
    }

    public boolean hasSafeModeFlagFile() {
        try {
            File flagFile = new File(new File(activity.getFilesDir(), "storage"), "safe_mode.flag");
            return flagFile.exists();
        } catch (Exception ignored) {
            return false;
        }
    }

    public void deleteSafeModeFlagFile() {
        try {
            File flagFile = new File(new File(activity.getFilesDir(), "storage"), "safe_mode.flag");
            if (flagFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                flagFile.delete();
            }
        } catch (Exception ignored) {
        }
    }

    public void writeSafeModeFlag() {
        try {
            File storageDir = new File(activity.getFilesDir(), "storage");
            if (!storageDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                storageDir.mkdirs();
            }
            File flagFile = new File(storageDir, "safe_mode.flag");
            try (FileOutputStream fos = new FileOutputStream(flagFile, false)) {
                fos.write(String.valueOf(System.currentTimeMillis()).getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed to write safe_mode.flag", e);
        }
    }

    private void notifyWebViewSafeModeOrRecreate(final WebView webView) {
        activity.runOnUiThread(() -> {
            if (webView == null) {
                activity.recreate();
                return;
            }
            final boolean[] resolved = { false };
            final Runnable fallbackRecreate = () -> {
                if (!resolved[0] && !activity.isFinishing()) {
                    resolved[0] = true;
                    activity.recreate();
                }
            };
            // If WebView JS is frozen or on a black screen, recreate cleanly in Safe Mode without erasing user data
            mainHandler.postDelayed(fallbackRecreate, 450);

            try {
                webView.evaluateJavascript(
                    "(function(){try{" +
                    "if(typeof window.__msHandleNativeSafeMode==='function'){window.__msHandleNativeSafeMode();return 'handled';}" +
                    "}catch(e){}return 'unmounted';})();",
                    value -> {
                        if (resolved[0]) return;
                        resolved[0] = true;
                        mainHandler.removeCallbacks(fallbackRecreate);
                        if (value == null || !value.contains("handled")) {
                            // Reload / recreate in Safe Mode when React app crashed before listener mounted
                            try {
                                webView.clearCache(false);
                            } catch (Exception ignored) {}
                            activity.recreate();
                        }
                    }
                );
            } catch (Exception e) {
                Log.w(TAG, "Failed to dispatch Safe Mode to WebView, recreating", e);
                if (!resolved[0]) {
                    resolved[0] = true;
                    mainHandler.removeCallbacks(fallbackRecreate);
                    activity.recreate();
                }
            }
        });
    }

    private static void deleteRecursive(File fileOrDirectory) {
        if (fileOrDirectory.isDirectory()) {
            File[] children = fileOrDirectory.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        //noinspection ResultOfMethodCallIgnored
        fileOrDirectory.delete();
    }
}
