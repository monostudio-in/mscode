package com.editor.monostudio.activity;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.provider.Settings;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewParent;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

/**
 * Configures the IDE WebView shell (GPU hardware layer, mixed content, touch-intercept
 * protection for Monaco gestures), system splash-screen handoff polling, and runtime
 * storage/notification permission requests.
 */
public final class EditorWebViewConfigurator {

    private static final int REQ_POST_NOTIFICATIONS = 4201;

    @FunctionalInterface
    public interface WebViewSupplier {
        WebView get();
    }

    private final Activity activity;
    private final Handler mainHandler;
    private volatile boolean webViewReady = false;

    public EditorWebViewConfigurator(Activity activity, Handler mainHandler) {
        this.activity = activity;
        this.mainHandler = mainHandler;
    }

    public boolean isWebViewReady() {
        return webViewReady;
    }

    /**
     * - hardware layer on WebView (compositor-friendly scroll / teardrop)
     * - requestDisallowInterceptTouchEvent while finger is down on WebView
     *   so Drawer / NestedScroll / swipe-back cannot steal Monaco gestures
     * - mixed content (existing)
     */
    public void configureEditorWebViewShell(
            WebViewSupplier webViewSupplier,
            SafeModeResetCoordinator safeModeCoordinator) {
        final WebView webView = webViewSupplier.get();
        if (webView == null) {
            // Bridge may finish slightly later on some devices
            mainHandler.postDelayed(
                () -> configureEditorWebViewShell(webViewSupplier, safeModeCoordinator),
                200
            );
            return;
        }

        safeModeCoordinator.attachSafeModeJsInterface(webView);

        try {
            webView.setBackgroundColor(SystemBarsInsetController.IDE_BG);
        } catch (Exception ignored) {
        }

        try {
            WebSettings ws = webView.getSettings();
            ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            ws.setSupportZoom(false);
            ws.setBuiltInZoomControls(false);
            ws.setDisplayZoomControls(false);
        } catch (Exception e) {
            Log.w("MsWebViewShell", "webSettings", e);
        }

        // GPU layer for smoother CSS transform scroll / handles
        try {
            webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            Log.i("MsWebViewShell", "WebView LAYER_TYPE_HARDWARE");
        } catch (Exception e) {
            Log.w("MsWebViewShell", "setLayerType", e);
        }

        // Full-screen IDE WebView: while touching the WebView, parents must not intercept.
        // return false -> WebView still receives the event (scroll, teardrop, etc.).
        webView.setOnTouchListener((v, event) -> {
            final ViewParent parent = v.getParent();
            if (parent == null) return false;
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                case MotionEvent.ACTION_MOVE:
                    parent.requestDisallowInterceptTouchEvent(true);
                    // Walk up a few levels (Capacitor may nest FrameLayouts)
                    disallowInterceptUp(v, true);
                    break;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    parent.requestDisallowInterceptTouchEvent(false);
                    disallowInterceptUp(v, false);
                    break;
                default:
                    break;
            }
            return false;
        });

        Log.i("MsWebViewShell", "touch disallow-intercept installed");
    }

    public void attachSplashDismissHooks(WebViewSupplier webViewSupplier) {
        // Release system launch screen quickly once WebView begins rendering StartingAnimation
        mainHandler.postDelayed(this::releaseSystemSplash, 1400);

        final WebView webView = webViewSupplier.get();
        if (webView == null) {
            mainHandler.postDelayed(this::releaseSystemSplash, 600);
            return;
        }

        mainHandler.postDelayed(new Runnable() {
            int tries = 0;

            @Override
            public void run() {
                if (webViewReady || activity.isFinishing()) return;
                tries++;
                try {
                    if (webView.getProgress() >= 100 && webView.getUrl() != null) {
                        mainHandler.postDelayed(EditorWebViewConfigurator.this::releaseSystemSplash, 120);
                        return;
                    }
                } catch (Exception ignored) {
                }
                if (tries < 15) {
                    mainHandler.postDelayed(this, 80);
                } else {
                    releaseSystemSplash();
                }
            }
        }, 80);
    }

    public void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < 33) return; // not needed pre-Android 13
        try {
            if (ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                    activity,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_POST_NOTIFICATIONS
                );
            }
        } catch (Exception e) {
            Log.w("MainActivity", "notification permission request failed", e);
        }
    }

    public void requestAllFilesAccessIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (!Environment.isExternalStorageManager()) {
                try {
                    Intent accessIntent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                    accessIntent.addCategory("android.intent.category.DEFAULT");
                    accessIntent.setData(Uri.parse(String.format("package:%s", activity.getApplicationContext().getPackageName())));
                    activity.startActivity(accessIntent);
                } catch (Exception e) {
                    Intent fallbackIntent = new Intent();
                    fallbackIntent.setAction(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                    activity.startActivity(fallbackIntent);
                }
            }
        }
    }

    private void releaseSystemSplash() {
        if (webViewReady) return;
        webViewReady = true;
    }

    private static void disallowInterceptUp(View child, boolean disallow) {
        ViewParent p = child.getParent();
        int guard = 0;
        while (p != null && guard++ < 8) {
            try {
                p.requestDisallowInterceptTouchEvent(disallow);
            } catch (Exception ignored) {
            }
            p = p.getParent();
        }
    }
}
