package com.editor.mscode;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;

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
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (safeModeCoordinator != null) {
            safeModeCoordinator.handleNewIntent(intent, currentWebView());
        }
        handleProcessManagerIntent(intent);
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
