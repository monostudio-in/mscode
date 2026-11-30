package com.editor.mscode;

import android.Manifest;
import android.app.Dialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import androidx.core.splashscreen.SplashScreen;

import com.getcapacitor.BridgeActivity;

import java.io.File;

public class MainActivity extends BridgeActivity {

    private static final int IDE_BG = Color.parseColor("#1E1E1E");
    private static final int REQ_POST_NOTIFICATIONS = 4201;
    private int lastStatusBarColor = IDE_BG;
    private boolean lastLightIcons = false;
    private View statusBarScrimView;
    private View navBarScrimView;
    private boolean systemBarInsetsHooked = false;
    // Last insets seen by the content listener — re-used by the layout pass that follows a window resize.
    private int lastBarsLeft, lastBarsTop, lastBarsRight, lastBarsBottom;
    private boolean lastImeVisible = false;
    private View imeContentView;
    private boolean insetsPassPending = false;
    private int lastContentHeight = -1;
    private View pendingContent;
    private Boolean decorFitsApplied = null;
    private final Runnable commitZeroBars = () -> commitBarInsets(0, 0, 0, 0, pendingContent);
    private Dialog splashDialog;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private boolean splashDismissed = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Must run before super.onCreate — keeps system splash until our dialog is up
        final boolean[] dialogReady = { false };
        SplashScreen systemSplash = SplashScreen.installSplashScreen(this);
        systemSplash.setKeepOnScreenCondition(() -> !dialogReady[0]);

        // Native plugins before super (Capacitor requirement)
        registerPlugin(NativeSearchPlugin.class);
        registerPlugin(NativeTerminalPlugin.class);
        registerPlugin(SafStoragePlugin.class);
        registerPlugin(MsStatusBarPlugin.class);
        registerPlugin(com.editor.mscode.media.MediaNotificationPlugin.class);

        super.onCreate(savedInstanceState);

        // Status bar ↔ IDE dark theme (white icons on #1E1E1E)
        applyStatusBarColor(IDE_BG, /* lightIcons */ false);

        // Android 13+ requires runtime permission to actually show
        // notifications (incl. the media "Now Playing" one). Without this
        // the foreground service can still run, but no visible notification
        // will appear — request it up front so playback UX works fully.
        requestNotificationPermissionIfNeeded();

        // ─── EMERGENCY RESET LOGIC ───
        Intent intent = getIntent();
        if (intent != null && "com.editor.mscode.RESET_IDE".equals(intent.getAction())) {
            clearIDEState();
            Toast.makeText(this, "IDE State & Filesystem Reset Successful", Toast.LENGTH_LONG).show();
        }
        // ─────────────────────────────

        // Phase 5: WebView shell — GPU layer + parent must not steal editor touches
        configureEditorWebViewShell();

        // Custom splash (logo + shimmer) — no prior launcher icon flash
        showSplashDialog();
        dialogReady[0] = true; // drop system splash; dialog already on screen

        // Dismiss when WebView finishes first load, with a safety timeout
        attachSplashDismissHooks();

        // Android 11+ All Files Access
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (!Environment.isExternalStorageManager()) {
                try {
                    Intent accessIntent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                    accessIntent.addCategory("android.intent.category.DEFAULT");
                    accessIntent.setData(Uri.parse(String.format("package:%s", getApplicationContext().getPackageName())));
                    startActivity(accessIntent);
                } catch (Exception e) {
                    Intent fallbackIntent = new Intent();
                    fallbackIntent.setAction(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                    startActivity(fallbackIntent);
                }
            }
        }
    }

    // ─── Phase 5: WebView shell (SPCK-feel native) ────────────────────────────

    /**
     * - hardware layer on WebView (compositor-friendly scroll / teardrop)
     * - requestDisallowInterceptTouchEvent while finger is down on WebView
     *   so Drawer / NestedScroll / swipe-back cannot steal Monaco gestures
     * - mixed content (existing)
     */
    private void configureEditorWebViewShell() {
        if (this.bridge == null || this.bridge.getWebView() == null) {
            // Bridge may finish slightly later on some devices
            mainHandler.postDelayed(this::configureEditorWebViewShell, 200);
            return;
        }

        final WebView webView = this.bridge.getWebView();

        try {
            webView.getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        } catch (Exception e) {
            android.util.Log.w("MsWebViewShell", "mixedContent", e);
        }

        // GPU layer for smoother CSS transform scroll / handles
        try {
            webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            android.util.Log.i("MsWebViewShell", "WebView LAYER_TYPE_HARDWARE");
        } catch (Exception e) {
            android.util.Log.w("MsWebViewShell", "setLayerType", e);
        }

        // Full-screen IDE WebView: while touching the WebView, parents must not intercept.
        // return false → WebView still receives the event (scroll, teardrop, etc.).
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

        android.util.Log.i("MsWebViewShell", "touch disallow-intercept installed");
    }

    private void disallowInterceptUp(View child, boolean disallow) {
        android.view.ViewParent p = child.getParent();
        int guard = 0;
        while (p != null && guard++ < 8) {
            try {
                p.requestDisallowInterceptTouchEvent(disallow);
            } catch (Exception ignored) {
            }
            p = p.getParent();
        }
    }

    // ─── Notifications ───────────────────────────────────────────────────────

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < 33) return; // not needed pre-Android 13
        try {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                    this,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_POST_NOTIFICATIONS
                );
            }
        } catch (Exception e) {
            android.util.Log.w("MainActivity", "notification permission request failed", e);
        }
    }

    // ─── Status bar ──────────────────────────────────────────────────────────

    /**
     * Ensures Android 15/16 (API 35+, enforced edge-to-edge where setStatusBarColor is a no-op)
     * paints a real inset-sized status bar and navigation bar scrim behind the system icons.
     */
    private void ensureSystemBarScrims(Window window, int opaqueColor) {
        if (window == null) return;
        View decor = window.getDecorView();
        if (!(decor instanceof ViewGroup)) return;
        ViewGroup decorGroup = (ViewGroup) decor;

        if (statusBarScrimView == null) {
            statusBarScrimView = new View(this);
            statusBarScrimView.setClickable(false);
            statusBarScrimView.setFocusable(false);
            FrameLayout.LayoutParams topLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                Gravity.TOP
            );
            statusBarScrimView.setLayoutParams(topLp);
            decorGroup.addView(statusBarScrimView);
        }
        statusBarScrimView.setBackgroundColor(opaqueColor);

        if (navBarScrimView == null) {
            navBarScrimView = new View(this);
            navBarScrimView.setClickable(false);
            navBarScrimView.setFocusable(false);
            FrameLayout.LayoutParams botLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                Gravity.BOTTOM
            );
            navBarScrimView.setLayoutParams(botLp);
            decorGroup.addView(navBarScrimView);
        }
        navBarScrimView.setBackgroundColor(opaqueColor);

        if (!systemBarInsetsHooked) {
            systemBarInsetsHooked = true;
            View content = findViewById(android.R.id.content);
            View target = content != null ? content : decor;
            ViewCompat.setOnApplyWindowInsetsListener(target, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
                lastImeVisible = windowInsets.isVisible(WindowInsetsCompat.Type.ime());

                // Re-applying window flags (resume, theme sync, splash hand-over) briefly dispatches
                // all-zero bar insets. Committing them makes the content jump under the status/nav bar
                // for a few frames, so a sudden "no bars at all" is only believed if it persists.
                boolean allZero = bars.left == 0 && bars.top == 0 && bars.right == 0 && bars.bottom == 0;
                boolean hadBars = lastBarsLeft != 0 || lastBarsTop != 0 || lastBarsRight != 0 || lastBarsBottom != 0;
                mainHandler.removeCallbacks(commitZeroBars);
                if (allZero && hadBars) {
                    pendingContent = content;
                    mainHandler.postDelayed(commitZeroBars, 250);
                } else {
                    commitBarInsets(bars.left, bars.top, bars.right, bars.bottom, content);
                }
                if (Build.VERSION.SDK_INT >= 35 && content != null) {
                    return WindowInsetsCompat.CONSUMED;
                }
                return windowInsets;
            });
            ViewCompat.requestApplyInsets(target);
        } else {
            if (statusBarScrimView != null) statusBarScrimView.bringToFront();
            if (navBarScrimView != null) navBarScrimView.bringToFront();
        }
    }

    /** Single place that applies (stable) system-bar insets to the scrims and the content padding. */
    private void commitBarInsets(int left, int top, int right, int bottom, View content) {
        lastBarsLeft = left;
        lastBarsTop = top;
        lastBarsRight = right;
        lastBarsBottom = bottom;
        if (statusBarScrimView != null) {
            ViewGroup.LayoutParams lp = statusBarScrimView.getLayoutParams();
            if (lp != null && lp.height != top) {
                lp.height = top;
                statusBarScrimView.setLayoutParams(lp);
            }
            statusBarScrimView.setVisibility(top > 0 ? View.VISIBLE : View.GONE);
            statusBarScrimView.bringToFront();
        }
        if (navBarScrimView != null) {
            ViewGroup.LayoutParams lp = navBarScrimView.getLayoutParams();
            if (lp != null && lp.height != bottom) {
                lp.height = bottom;
                navBarScrimView.setLayoutParams(lp);
            }
            navBarScrimView.setVisibility(bottom > 0 ? View.VISIBLE : View.GONE);
            navBarScrimView.bringToFront();
        }
        // Edge-to-edge on Android 15+: pad content beneath the scrims (geometry based, see applyContentInsets).
        if (Build.VERSION.SDK_INT >= 35 && content != null) scheduleContentInsets(content);
    }

    /**
     * Pads the content view for system bars and the soft keyboard — geometry based, so nothing is
     * ever counted twice: every pad is only the part of the inset that the content bounds do not
     * already avoid (the framework may have fitted the system bars / resized the window itself).
     *
     * @return true when the padding changed (a new layout pass is required)
     */
    private boolean applyContentInsets(View content) {
        View root = content.getRootView();
        int[] rl = new int[2];
        int[] cl = new int[2];
        root.getLocationOnScreen(rl);
        content.getLocationOnScreen(cl);
        int gapLeft = cl[0] - rl[0];
        int gapTop = cl[1] - rl[1];
        int gapRight = (rl[0] + root.getWidth()) - (cl[0] + content.getWidth());
        int gapBottom = (rl[1] + root.getHeight()) - (cl[1] + content.getHeight());

        int left = Math.max(0, lastBarsLeft - gapLeft);
        int top = Math.max(0, lastBarsTop - gapTop);
        int right = Math.max(0, lastBarsRight - gapRight);
        int bottom = Math.max(0, lastBarsBottom - gapBottom);
        if (lastImeVisible) {
            Rect visible = new Rect();
            root.getWindowVisibleDisplayFrame(visible);
            // content extends below the keyboard top by exactly this much (0 once the window is resized)
            bottom = Math.max(0, (cl[1] + content.getHeight()) - visible.bottom);
        }
        if (content.getPaddingLeft() == left && content.getPaddingTop() == top
            && content.getPaddingRight() == right && content.getPaddingBottom() == bottom) {
            return false;
        }
        content.setPadding(left, top, right, bottom);
        android.util.Log.d("MsIme", "imeVisible=" + lastImeVisible + " pad=" + left + "," + top + "," + right + "," + bottom
            + " gap=" + gapLeft + "," + gapTop + "," + gapRight + "," + gapBottom + " contentH=" + content.getHeight());
        return true;
    }

    /**
     * Evaluate the padding after layout but before the frame is drawn, so the user never sees a
     * stale frame (status-bar jump on launch/resume, keyboard-sized blank flash while opening).
     */
    private void scheduleContentInsets(View content) {
        if (imeContentView != content) {
            imeContentView = content;
            content.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
                int h = content.getHeight();
                if (h != lastContentHeight) {
                    lastContentHeight = h;
                    scheduleContentInsets(content);
                }
            });
        }
        if (insetsPassPending) return;
        insetsPassPending = true;
        final android.view.ViewTreeObserver vto = content.getViewTreeObserver();
        vto.addOnPreDrawListener(new android.view.ViewTreeObserver.OnPreDrawListener() {
            @Override
            public boolean onPreDraw() {
                android.view.ViewTreeObserver cur = content.getViewTreeObserver();
                if (cur.isAlive()) cur.removeOnPreDrawListener(this);
                insetsPassPending = false;
                // changed → drop this frame; the layout request from setPadding draws the corrected one
                return !applyContentInsets(content);
            }
        });
    }

    /**
     * Sync system status bar with IDE theme (Android 8–16 / API 26–36).
     * @param colorArgb background color
     * @param lightIcons true → dark icons (light bar); false → light/white icons (dark bar)
     */
    public void applyStatusBarColor(int colorArgb, boolean lightIcons) {
        lastStatusBarColor = colorArgb;
        lastLightIcons = lightIcons;

        runOnUiThread(() -> {
            Window window = getWindow();
            if (window == null) return;

            int opaque = colorArgb | 0xFF000000;

            // Only on change: every call re-dispatches window insets (visible as a flash on resume).
            final boolean decorFits = Build.VERSION.SDK_INT < 35;
            if (decorFitsApplied == null || decorFitsApplied != decorFits) {
                WindowCompat.setDecorFitsSystemWindows(window, decorFits);
                decorFitsApplied = decorFits;
            }

            window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                window.setStatusBarContrastEnforced(false);
                window.setNavigationBarContrastEnforced(false);
            }

            window.setBackgroundDrawable(new ColorDrawable(opaque));
            window.setStatusBarColor(opaque);
            window.setNavigationBarColor(opaque);
            ensureSystemBarScrims(window, opaque);

            View decor = window.getDecorView();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && Build.VERSION.SDK_INT < 35) {
                int flags = decor.getSystemUiVisibility();
                if (lightIcons) {
                    flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                } else {
                    flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    if (lightIcons) {
                        flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    } else {
                        flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                }
                decor.setSystemUiVisibility(flags);
            }

            WindowInsetsControllerCompat insets =
                WindowCompat.getInsetsController(window, decor);
            if (insets != null) {
                insets.setAppearanceLightStatusBars(lightIcons);
                insets.setAppearanceLightNavigationBars(lightIcons);
            }

            // Re-apply after layout — BridgeActivity/WebView often resets bars on first layout
            decor.post(() -> forceStatusBar(opaque, lightIcons));
            decor.postDelayed(() -> forceStatusBar(opaque, lightIcons), 50);
            decor.postDelayed(() -> forceStatusBar(opaque, lightIcons), 200);
            decor.postDelayed(() -> forceStatusBar(opaque, lightIcons), 500);

            android.util.Log.i("MsStatusBar",
                "apply color=#" + Integer.toHexString(opaque)
                    + " lightIcons=" + lightIcons
                    + " sdk=" + Build.VERSION.SDK_INT);
        });
    }

    private void forceStatusBar(int opaque, boolean lightIcons) {
        Window window = getWindow();
        if (window == null) return;
        window.setBackgroundDrawable(new ColorDrawable(opaque));
        window.setStatusBarColor(opaque);
        window.setNavigationBarColor(opaque);
        ensureSystemBarScrims(window, opaque);

        View decor = window.getDecorView();
        WindowInsetsControllerCompat insets =
            WindowCompat.getInsetsController(window, decor);
        if (insets != null) {
            insets.setAppearanceLightStatusBars(lightIcons);
            insets.setAppearanceLightNavigationBars(lightIcons);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && Build.VERSION.SDK_INT < 35) {
            int flags = decor.getSystemUiVisibility();
            if (lightIcons) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            decor.setSystemUiVisibility(flags);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        // System / WebView may reset bar after pause — re-apply last theme colors
        applyStatusBarColor(lastStatusBarColor, lastLightIcons);
    }

    /** Called from Capacitor/JS bridge when the active color theme changes. */
    public void setStatusBarFromHex(String hex, boolean lightIcons) {
        try {
            int color = Color.parseColor(hex.startsWith("#") ? hex : "#" + hex);
            runOnUiThread(() -> applyStatusBarColor(color, lightIcons));
        } catch (Exception ignored) {
            runOnUiThread(() -> applyStatusBarColor(IDE_BG, false));
        }
    }

    // ─── Splash dialog ───────────────────────────────────────────────────────

    private void showSplashDialog() {
        if (isFinishing()) return;
        try {
            splashDialog = new Dialog(this, R.style.MsSplashDialog);
            splashDialog.setContentView(R.layout.dialog_splash);
            splashDialog.setCancelable(false);
            splashDialog.setCanceledOnTouchOutside(false);
            if (splashDialog.getWindow() != null) {
                splashDialog.getWindow().setLayout(
                    WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.MATCH_PARENT
                );
                splashDialog.getWindow().setBackgroundDrawableResource(android.R.color.transparent);
            }
            TextView versionText = splashDialog.findViewById(R.id.splash_version);
            if (versionText != null) {
                versionText.setText(buildVersionLabel());
            }
            splashDialog.show();
        } catch (Exception e) {
            e.printStackTrace();
            splashDialog = null;
        }
    }

    private String buildVersionLabel() {
        String appVersion = "1.0.0";
        try {
            appVersion = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            if (appVersion == null || appVersion.isEmpty()) appVersion = "1.0.0";
        } catch (Exception ignored) {
        }
        return "v" + appVersion + "  •  Android " + Build.VERSION.RELEASE;
    }

    private void dismissSplashDialog() {
        if (splashDismissed) return;
        splashDismissed = true;
        mainHandler.post(() -> {
            try {
                if (splashDialog != null && splashDialog.isShowing()) {
                    splashDialog.dismiss();
                }
            } catch (Exception ignored) {
            }
            splashDialog = null;
        });
    }

    private void attachSplashDismissHooks() {
        // Safety: never leave splash stuck
        mainHandler.postDelayed(this::dismissSplashDialog, 12_000);

        if (this.bridge == null || this.bridge.getWebView() == null) {
            mainHandler.postDelayed(this::dismissSplashDialog, 2500);
            return;
        }

        WebView webView = this.bridge.getWebView();

        // Poll readiness: when page has progress ~100 or title set
        mainHandler.postDelayed(new Runnable() {
            int tries = 0;
            @Override
            public void run() {
                if (splashDismissed || isFinishing()) return;
                tries++;
                try {
                    if (webView.getProgress() >= 100 && webView.getUrl() != null) {
                        // Small grace so first paint of React root can land
                        mainHandler.postDelayed(() -> dismissSplashDialog(), 350);
                        return;
                    }
                } catch (Exception ignored) {
                }
                if (tries < 40) {
                    mainHandler.postDelayed(this, 200);
                } else {
                    dismissSplashDialog();
                }
            }
        }, 400);
    }

    // ─── Reset helpers ───────────────────────────────────────────────────────

    private void clearIDEState() {
        try {
            WebStorage.getInstance().deleteAllData();
            getSharedPreferences("CapacitorStorage", MODE_PRIVATE).edit().clear().apply();

            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().clearCache(true);
                this.bridge.getWebView().clearHistory();
            }

            File filesDir = getFilesDir();
            File storageDir = new File(filesDir, "storage");
            if (storageDir.exists()) {
                deleteRecursive(storageDir);
            }
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    private void deleteRecursive(File fileOrDirectory) {
        if (fileOrDirectory.isDirectory()) {
            File[] children = fileOrDirectory.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        fileOrDirectory.delete();
    }
}
