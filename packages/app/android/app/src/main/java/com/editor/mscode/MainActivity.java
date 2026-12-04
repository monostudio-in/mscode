package com.editor.mscode;

import android.Manifest;
import android.app.Dialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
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
import android.webkit.JavascriptInterface;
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
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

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
    private int lastImeBottom = 0;
    private boolean lastImeVisible = false;
    private View imeContentView;
    private boolean insetsPassPending = false;
    private int lastContentHeight = -1;
    private View pendingContent;
    private int pendingLeft, pendingTop, pendingRight, pendingBottom;
    private Boolean decorFitsApplied = null;
    private Integer appliedWindowBgColor = null;
    private Integer appliedScrimColor = null;
    private boolean barFlagsConfigured = false;
    private boolean initialBarSyncPosted = false;
    private final Runnable commitPendingBars = () ->
        commitBarInsets(pendingLeft, pendingTop, pendingRight, pendingBottom, pendingContent);
    private Dialog splashDialog;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private boolean splashDismissed = false;
    private volatile boolean launchedInSafeMode = false;
    private boolean safeModeJsInterfaceAttached = false;

    public int getLastStatusBarColor() {
        return lastStatusBarColor;
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Must run before super.onCreate — keeps system splash until our dialog is up
        final boolean[] dialogReady = { false };
        SplashScreen systemSplash = SplashScreen.installSplashScreen(this);
        systemSplash.setKeepOnScreenCondition(() -> !dialogReady[0]);

        // ─── PRE-WEBVIEW EMERGENCY RESET & SAFE MODE LOGIC ───
        // Must run BEFORE super.onCreate so safe_mode.flag & launchedInSafeMode are ready
        // the instant Capacitor WebView loads index.html.
        Intent intent = getIntent();
        if (intent != null && "com.editor.mscode.RESET_IDE".equals(intent.getAction())) {
            clearIDEState();
            Toast.makeText(this, "IDE State & Filesystem Reset Successful", Toast.LENGTH_LONG).show();
        } else if (intent != null && "com.editor.mscode.SAFE_MODE".equals(intent.getAction())) {
            launchedInSafeMode = true;
            writeSafeModeFlag();
            Toast.makeText(this, "Opening in Safe Mode…", Toast.LENGTH_SHORT).show();
        }
        // ─────────────────────────────────────────────────────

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

        // Phase 5: WebView shell — GPU layer + Safe Mode bridge + parent must not steal editor touches
        attachSafeModeJsInterface();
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

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent == null) return;
        String action = intent.getAction();
        if ("com.editor.mscode.SAFE_MODE".equals(action)) {
            launchedInSafeMode = true;
            writeSafeModeFlag();
            Toast.makeText(this, "Entering Safe Mode…", Toast.LENGTH_SHORT).show();
            notifyWebViewSafeModeOrRecreate();
        } else if ("com.editor.mscode.RESET_IDE".equals(action)) {
            clearIDEState();
            Toast.makeText(this, "IDE State & Filesystem Reset Successful", Toast.LENGTH_LONG).show();
            recreate();
        }
    }

    // ─── Phase 5: WebView shell (SPCK-feel native) ────────────────────────────

    private void attachSafeModeJsInterface() {
        if (safeModeJsInterfaceAttached || this.bridge == null || this.bridge.getWebView() == null) {
            return;
        }
        try {
            this.bridge.getWebView().addJavascriptInterface(new Object() {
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
            android.util.Log.w("MainActivity", "Failed to attach MsSafeModeNative", e);
        }
    }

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

        attachSafeModeJsInterface();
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
        if (window == null || Build.VERSION.SDK_INT < 35) return;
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
            statusBarScrimView.setVisibility(View.GONE);
            decorGroup.addView(statusBarScrimView);
        }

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
            navBarScrimView.setVisibility(View.GONE);
            decorGroup.addView(navBarScrimView);
        }

        if (appliedScrimColor == null || appliedScrimColor != opaqueColor) {
            statusBarScrimView.setBackgroundColor(opaqueColor);
            navBarScrimView.setBackgroundColor(opaqueColor);
            appliedScrimColor = opaqueColor;
        }

        bringScrimToFrontIfNeeded(decorGroup, statusBarScrimView);
        bringScrimToFrontIfNeeded(decorGroup, navBarScrimView);

        if (!systemBarInsetsHooked) {
            systemBarInsetsHooked = true;
            final View content = findViewById(android.R.id.content);

            // Seed initial top inset immediately so frame 0 never draws behind the status bar
            WindowInsetsCompat rootInsets = ViewCompat.getRootWindowInsets(decor);
            if (rootInsets != null) {
                Insets initialBars = rootInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                lastImeVisible = rootInsets.isVisible(WindowInsetsCompat.Type.ime());
                lastImeBottom = rootInsets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
                commitBarInsets(initialBars.left, initialBars.top, initialBars.right, initialBars.bottom, content);
            } else if (!isInMultiWindowMode()) {
                int seededTop = getSystemStatusBarHeightFallback();
                if (seededTop > 0) {
                    commitBarInsets(0, seededTop, 0, 0, content);
                }
            }

            // Attach on decorView (NOT content) so Capacitor KeyboardPlugin's listener on content never overwrites us.
            ViewCompat.setOnApplyWindowInsetsListener(decor, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                boolean statusBarVisible = windowInsets.isVisible(WindowInsetsCompat.Type.statusBars());
                lastImeVisible = windowInsets.isVisible(WindowInsetsCompat.Type.ime());
                lastImeBottom = windowInsets.getInsets(WindowInsetsCompat.Type.ime()).bottom;

                int barsTop = bars.top;
                if (barsTop == 0 && lastBarsTop > 0 && statusBarVisible && !isInMultiWindowMode()) {
                    barsTop = lastBarsTop;
                }

                // Re-applying window state (resume, splash hand-over, focus gain) can briefly dispatch
                // zeroed bar insets. Debounce collapsing so content never jumps under the status bar.
                boolean allZero = bars.left == 0 && barsTop == 0 && bars.right == 0 && bars.bottom == 0;
                boolean collapsingTop = barsTop == 0 && lastBarsTop > 0;
                boolean hadBars = lastBarsLeft != 0 || lastBarsTop != 0 || lastBarsRight != 0 || lastBarsBottom != 0;
                mainHandler.removeCallbacks(commitPendingBars);
                if ((allZero && hadBars) || collapsingTop) {
                    pendingLeft = bars.left;
                    pendingTop = barsTop;
                    pendingRight = bars.right;
                    pendingBottom = bars.bottom;
                    pendingContent = content;
                    mainHandler.postDelayed(commitPendingBars, 350);
                } else {
                    commitBarInsets(bars.left, barsTop, bars.right, bars.bottom, content);
                }

                // Strip systemBars/displayCutout/ime so WebView does not double-pad, while leaving insets
                // unconsumed so child dispatch (and Capacitor Keyboard on content) still runs normally.
                return new WindowInsetsCompat.Builder(windowInsets)
                    .setInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                        Insets.NONE
                    )
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                    .build();
            });
            ViewCompat.requestApplyInsets(decor);
        }
    }

    private int getSystemStatusBarHeightFallback() {
        try {
            int resId = getResources().getIdentifier("status_bar_height", "dimen", "android");
            return resId > 0 ? getResources().getDimensionPixelSize(resId) : 0;
        } catch (Exception ignored) {
            return 0;
        }
    }

    private void bringScrimToFrontIfNeeded(ViewGroup parent, View child) {
        if (parent == null || child == null) return;
        int count = parent.getChildCount();
        if (count > 0 && parent.indexOfChild(child) != count - 1) {
            child.bringToFront();
        }
    }

    /** Single place that applies (stable) system-bar insets to the scrims and the content padding. */
    private void commitBarInsets(int left, int top, int right, int bottom, View content) {
        lastBarsLeft = left;
        lastBarsTop = top;
        lastBarsRight = right;
        lastBarsBottom = bottom;
        View decor = getWindow() != null ? getWindow().getDecorView() : null;
        ViewGroup decorGroup = decor instanceof ViewGroup ? (ViewGroup) decor : null;

        if (statusBarScrimView != null) {
            ViewGroup.LayoutParams lp = statusBarScrimView.getLayoutParams();
            if (lp != null && lp.height != top) {
                lp.height = top;
                statusBarScrimView.setLayoutParams(lp);
            }
            int vis = top > 0 ? View.VISIBLE : View.GONE;
            if (statusBarScrimView.getVisibility() != vis) {
                statusBarScrimView.setVisibility(vis);
            }
            bringScrimToFrontIfNeeded(decorGroup, statusBarScrimView);
        }
        if (navBarScrimView != null) {
            ViewGroup.LayoutParams lp = navBarScrimView.getLayoutParams();
            if (lp != null && lp.height != bottom) {
                lp.height = bottom;
                navBarScrimView.setLayoutParams(lp);
            }
            int vis = bottom > 0 ? View.VISIBLE : View.GONE;
            if (navBarScrimView.getVisibility() != vis) {
                navBarScrimView.setVisibility(vis);
            }
            bringScrimToFrontIfNeeded(decorGroup, navBarScrimView);
        }
        if (Build.VERSION.SDK_INT >= 35 && content != null) {
            applyContentInsets(content);
            scheduleContentInsets(content);
        }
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
            bottom = Math.max(bottom, Math.max(0, lastImeBottom - gapBottom));
        }
        if (content.getPaddingLeft() == left && content.getPaddingTop() == top
            && content.getPaddingRight() == right && content.getPaddingBottom() == bottom) {
            return false;
        }
        content.setPadding(left, top, right, bottom);
        return true;
    }

    /**
     * Re-evaluates padding if layout bounds change (e.g. IME animation / window resize)
     * before the frame is drawn.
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

            final boolean decorFits = Build.VERSION.SDK_INT < 35;
            if (decorFitsApplied == null || decorFitsApplied != decorFits) {
                WindowCompat.setDecorFitsSystemWindows(window, decorFits);
                decorFitsApplied = decorFits;
            }

            if (!barFlagsConfigured) {
                barFlagsConfigured = true;
                window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    window.setStatusBarContrastEnforced(false);
                    window.setNavigationBarContrastEnforced(false);
                }
            }

            if (appliedWindowBgColor == null || appliedWindowBgColor != opaque) {
                appliedWindowBgColor = opaque;
                window.setBackgroundDrawable(new ColorDrawable(opaque));
            }

            if (Build.VERSION.SDK_INT < 35) {
                window.setStatusBarColor(opaque);
                window.setNavigationBarColor(opaque);
            } else {
                ensureSystemBarScrims(window, opaque);
            }

            applyBarIconAppearance(window, lightIcons);

            if (!initialBarSyncPosted) {
                initialBarSyncPosted = true;
                View decor = window.getDecorView();
                decor.post(() -> applyBarIconAppearance(getWindow(), lastLightIcons));
            }
        });
    }

    private void applyBarIconAppearance(Window window, boolean lightIcons) {
        if (window == null) return;
        View decor = window.getDecorView();
        WindowInsetsControllerCompat insets = WindowCompat.getInsetsController(window, decor);
        if (insets != null) {
            insets.setAppearanceLightStatusBars(lightIcons);
            insets.setAppearanceLightNavigationBars(lightIcons);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        Window window = getWindow();
        if (window == null) return;
        int opaque = lastStatusBarColor | 0xFF000000;
        if (Build.VERSION.SDK_INT < 35) {
            window.setStatusBarColor(opaque);
            window.setNavigationBarColor(opaque);
        } else {
            ensureSystemBarScrims(window, opaque);
        }
        applyBarIconAppearance(window, lastLightIcons);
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

    // ─── Safe Mode helpers ───────────────────────────────────────────────────

    private boolean hasSafeModeFlagFile() {
        try {
            File flagFile = new File(new File(getFilesDir(), "storage"), "safe_mode.flag");
            return flagFile.exists();
        } catch (Exception ignored) {
            return false;
        }
    }

    private void deleteSafeModeFlagFile() {
        try {
            File flagFile = new File(new File(getFilesDir(), "storage"), "safe_mode.flag");
            if (flagFile.exists()) {
                flagFile.delete();
            }
        } catch (Exception ignored) {
        }
    }

    private void writeSafeModeFlag() {
        try {
            File storageDir = new File(getFilesDir(), "storage");
            if (!storageDir.exists()) {
                storageDir.mkdirs();
            }
            File flagFile = new File(storageDir, "safe_mode.flag");
            try (FileOutputStream fos = new FileOutputStream(flagFile, false)) {
                fos.write(String.valueOf(System.currentTimeMillis()).getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception e) {
            android.util.Log.w("MainActivity", "Failed to write safe_mode.flag", e);
        }
    }

    private void notifyWebViewSafeModeOrRecreate() {
        runOnUiThread(() -> {
            if (this.bridge == null || this.bridge.getWebView() == null) {
                recreate();
                return;
            }
            final WebView webView = this.bridge.getWebView();
            final boolean[] resolved = { false };
            final Runnable fallbackRecreate = () -> {
                if (!resolved[0] && !isFinishing()) {
                    resolved[0] = true;
                    recreate();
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
                            recreate();
                        }
                    }
                );
            } catch (Exception e) {
                android.util.Log.w("MainActivity", "Failed to dispatch Safe Mode to WebView, recreating", e);
                if (!resolved[0]) {
                    resolved[0] = true;
                    mainHandler.removeCallbacks(fallbackRecreate);
                    recreate();
                }
            }
        });
    }
}
