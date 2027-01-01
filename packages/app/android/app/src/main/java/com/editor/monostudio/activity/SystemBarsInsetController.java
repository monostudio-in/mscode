package com.editor.monostudio.activity;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Handler;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/**
 * Manages system status/navigation bar colors, icon polarity, Android 15/16 (API 35+)
 * edge-to-edge decorView scrims, and geometry-based content inset padding (system bars +
 * display cutout + IME) without conflicting with Capacitor KeyboardPlugin.
 */
public final class SystemBarsInsetController {

    public static final int IDE_BG = Color.parseColor("#1E1E1E");

    private final Activity activity;
    private final Handler mainHandler;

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

    public SystemBarsInsetController(Activity activity, Handler mainHandler) {
        this.activity = activity;
        this.mainHandler = mainHandler;
    }

    public int getLastStatusBarColor() {
        return lastStatusBarColor;
    }

    /**
     * Sync system status bar with IDE theme (Android 8–16 / API 26–36).
     *
     * @param colorArgb  background color
     * @param lightIcons true -> dark icons (light bar); false -> light/white icons (dark bar)
     */
    public void applyStatusBarColor(int colorArgb, boolean lightIcons) {
        lastStatusBarColor = colorArgb;
        lastLightIcons = lightIcons;

        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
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
                decor.post(() -> applyBarIconAppearance(activity.getWindow(), lastLightIcons));
            }
        });
    }

    /** Called from Capacitor/JS bridge when the active color theme changes. */
    public void setStatusBarFromHex(String hex, boolean lightIcons) {
        try {
            int color = Color.parseColor(hex.startsWith("#") ? hex : "#" + hex);
            activity.runOnUiThread(() -> applyStatusBarColor(color, lightIcons));
        } catch (Exception ignored) {
            activity.runOnUiThread(() -> applyStatusBarColor(IDE_BG, false));
        }
    }

    /** Re-sync bars on Activity.onResume(). */
    public void onResumeSync() {
        Window window = activity.getWindow();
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
            statusBarScrimView = new View(activity);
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
            navBarScrimView = new View(activity);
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
            final View content = activity.findViewById(android.R.id.content);

            // Seed initial top inset immediately so frame 0 never draws behind the status bar
            WindowInsetsCompat rootInsets = ViewCompat.getRootWindowInsets(decor);
            if (rootInsets != null) {
                Insets initialBars = rootInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                lastImeVisible = rootInsets.isVisible(WindowInsetsCompat.Type.ime());
                lastImeBottom = rootInsets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
                commitBarInsets(initialBars.left, initialBars.top, initialBars.right, initialBars.bottom, content);
            } else if (!activity.isInMultiWindowMode()) {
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
                if (barsTop == 0 && lastBarsTop > 0 && statusBarVisible && !activity.isInMultiWindowMode()) {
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
            int resId = activity.getResources().getIdentifier("status_bar_height", "dimen", "android");
            return resId > 0 ? activity.getResources().getDimensionPixelSize(resId) : 0;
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

    private void commitBarInsets(int left, int top, int right, int bottom, View content) {
        lastBarsLeft = left;
        lastBarsTop = top;
        lastBarsRight = right;
        lastBarsBottom = bottom;
        View decor = activity.getWindow() != null ? activity.getWindow().getDecorView() : null;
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
        final ViewTreeObserver vto = content.getViewTreeObserver();
        vto.addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
            @Override
            public boolean onPreDraw() {
                ViewTreeObserver cur = content.getViewTreeObserver();
                if (cur.isAlive()) cur.removeOnPreDrawListener(this);
                insetsPassPending = false;
                // changed -> drop this frame; the layout request from setPadding draws the corrected one
                return !applyContentInsets(content);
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
}
