// src/App.tsx
import { useCallback, useEffect, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import type { PluginListenerHandle } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';

import { MainLayout } from '@/ui/layouts/MainLayout';
import { FilePickerModal } from '@/ui/components/FilePicker/FilePickerModal';
import { CompareModal } from '@/features/compare/CompareModal';
import { RenameFileModal } from '@/ui/components/Modal/RenameFileModal';
import { GlobalModal } from '@/ui/components/Modal/GlobalModal';
import { StartingAnimation } from '@/starting-animation';

import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useTabStore } from '@/store/tabStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import { CommandPalette } from '@/ui/components/CommandPalette/CommandPalette';
import { GitIdentityModal } from '@/features/git/components/GitIdentityModal';
import { TerminalModeOnboardingModal } from '@/features/termis/components/terminal/onboarding/TerminalModeOnboardingModal';
import { TerminalCommandPermissionModal } from '@/core/security/TerminalCommandPermissionModal';
import { LargeGitImportModal } from '@/features/git/components/LargeGitImportModal';
import { VirtualGitCleanupModal } from '@/features/git/components/VirtualGitCleanupModal';
import { useAppPaletteProviders } from '@/features/editor/hooks/registerAppPaletteProviders';

import { keybindingManager } from '@/core/keybindings/keybindingManager';
import { userKeybindingStore } from '@/core/keybindings/userKeybindingStore';

import { useBackButtonStore } from '@/store/backButtonStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';

import { bootstrapAction } from './core/bootstrap/actionsRegistration';
import { bootstrapActivity } from './core/bootstrap/activityRegistration';
import { bootstrapTab } from './core/bootstrap/tabRegistration';
import { registerPreviewer } from './core/bootstrap/previewerRegistration';
import { installMediaRegistryGlobal } from './core/media/playerRegistry';
import { registerCoreMenus } from './core/bootstrap/menuRegistration';
import { registerGlobalContexts } from './core/bootstrap/contextKeysBootstrap';

import { themeService } from '@/core/theme/service/themeService';
import { iconThemeService } from '@/core/theme/service/iconThemeService';
import { productIconThemeService } from '@/core/theme/service/productIconThemeService';
import { useThemeStore } from '@/core/theme/store/themeStore';
import { userSnippetsService } from '@/core/services/userSnippetsService';
import { setupAuthDeepLinkListener } from '@/core/server/gitLinker';
import {
  drainPendingOpenWithIntent,
  setupOpenWithIntentListener,
} from './core/bootstrap/openWithIntentHandler';
import { ToastContainer } from '@/ui/components/Toast';
import { useRecentStore } from '@/store/recentStore';
import { initNativeStatusBar, watchThemeStatusBar, notifyThemeChanged } from '@/core/native/statusBarSync';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import { initWorkspaceTrust } from '@/core/services/workspaceTrustService';
import { projectAnalyticsService } from '@/core/services/projectAnalyticsService';
import {
  clearBootPendingCount,
  consumeSafeModeFlag,
  detectEarlySafeModeSource,
  setSafeModePendingFlag,
} from '@/core/services/storageService';
import {
  applySafeMode,
  enterSafeModeRuntime,
  markBootSucceeded,
} from '@/core/services/safeModeService';
import { setLocale } from '@/core/l10n';

/**
 * Startup Lifecycle Phase: Preloads user-defined code snippets across all localized languages.
 * Scans the designated storage directory and registers the contents into memory.
 */
const preloadUserSnippets = async () => {
  const BASE_LANG_DIR = 'storage/user/languages';
  console.log(`[App] preloadUserSnippets: scanning '${BASE_LANG_DIR}'...`);

  try {
    const result = await Filesystem.readdir({
      path: BASE_LANG_DIR,
      directory: Directory.Data
    });

    const dirs = result.files.filter(f => f.type === 'directory');
    console.log(`[App] Found ${dirs.length} language snippet folder(s): [${dirs.map(d => d.name).join(', ')}]`);

    for (const entry of dirs) {
      await userSnippetsService.loadSnippetsForLanguage(entry.name);
    }

    console.log(`[App] preloadUserSnippets: done.`);
  } catch (e) {
    // A missing directory on first launch is expected behavioral state. Log and proceed safely.
    console.log(`[App] preloadUserSnippets: no language folder found yet, skipping.`);
  }
};

const App = () => {
  useAppPaletteProviders();
  const initWorkspace = useExplorerStore(state => state.initWorkspace);
  const initTabs = useTabStore(state => state.initTabs);
  const initLayout = useSidebarStore(state => state.initSidebar);
  const initSettings = useSettingsStore(state => state.initSettings);
  const initViewStates = useEditorViewStateStore(state => state.initViewStates);
  const loadRecents = useRecentStore(s => s.loadRecents);
  const activeThemeId = useThemeStore(s => s.activeThemeId);

  const [bootProgress, setBootProgress] = useState(4);
  const [loadingComponent, setLoadingComponent] = useState('Initializing workbench...');
  const [appReady, setAppReady] = useState(false);
  const [splashDone, setSplashDone] = useState(false);

  const handleStartSafeMode = useCallback(() => {
    setBootProgress(100);
    setLoadingComponent('Restarting in Safe Mode...');
    setSafeModePendingFlag(true);
    clearBootPendingCount();
    enterSafeModeRuntime('shortcut');
    try {
      const removeKeys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (/^suger/i.test(k) || /^eruda/i.test(k))) {
          removeKeys.push(k);
        }
      }
      for (const k of removeKeys) {
        localStorage.removeItem(k);
      }
    } catch {
      /* ignore */
    }
    window.location.reload();
  }, []);

  useEffect(() => {
    let alive = true;
    let backButtonListener: PluginListenerHandle | null = null;
    let disposeGlobalContexts: (() => void) | null = null;

    const reportBootStep = (progress: number, label: string) => {
      if (!alive) return;
      setBootProgress(progress);
      setLoadingComponent(label);
    };

    // Extension Lazy-Loader Listener (registered early so startup command/language signals are never dropped)
    const handleExtensionActivation = async (e: any) => {
      const activationEvent = e.detail; // e.g., 'onCommand:coderunner.run'
      await useExtensionStore.getState().wakeUpByEvent(activationEvent);
    };
    window.addEventListener('ms-trigger-activation', handleExtensionActivation);

    const initializeApp = async () => {
      try {
        // 0. Early Safe Mode Check (Android shortcut, crash-loop guard, ErrorBoundary, or ?safeMode=1)
        reportBootStep(8, 'Checking startup configuration...');
        const earlyReason = detectEarlySafeModeSource();
        if (earlyReason) {
          enterSafeModeRuntime(earlyReason);
        }
        const shouldEnterSafeMode = await consumeSafeModeFlag();
        if (shouldEnterSafeMode) {
          enterSafeModeRuntime(earlyReason ?? 'shortcut');
        }

        // 1. Core Configuration & Layout Bootstrapping
        reportBootStep(18, 'Loading settings...');
        try {
          await initSettings();
        } catch (e) {
          console.error('[App] initSettings failed:', e);
        }

        reportBootStep(28, 'Loading sidebar...');
        try {
          await initLayout();
        } catch (e) {
          console.error('[App] initLayout failed:', e);
        }

        // 2. State Restoral: Loads the last active workspace directory & files
        reportBootStep(40, 'Loading workspace...');
        try {
          await initWorkspace();
        } catch (e) {
          console.error('[App] initWorkspace failed:', e);
        }
        try {
          await initWorkspaceTrust();
        } catch (e) {
          console.error('[App] initWorkspaceTrust failed:', e);
        }
        const workspacePath = useExplorerStore.getState().workspacePath;

        // Load layered `.mscode/settings.json` (Workspace > User > Default) before theme & tabs init
        try {
          await useSettingsStore.getState().loadWorkspaceSettings(workspacePath);
        } catch (e) {
          console.error('[App] loadWorkspaceSettings failed:', e);
        }
        disposeGlobalContexts = registerGlobalContexts();
        try {
          await setLocale(String(useSettingsStore.getState().settings['workbench.language'] ?? 'auto'));
        } catch (e) {
          console.error('[App] setLocale failed:', e);
        }
        let lastLanguage = useSettingsStore.getState().settings['workbench.language'];
        const unsubLang = useSettingsStore.subscribe((state) => {
          const nextLang = state.settings['workbench.language'];
          if (nextLang !== lastLanguage) {
            lastLanguage = nextLang;
            void setLocale(String(nextLang ?? 'auto'));
          }
        });
        (window as any).__msL10nUnsub = unsubLang;
        try {
          const cfgFolder = workspaceConfigService.getConfigFolderName(useSettingsStore.getState().settings);
          await workspaceConfigService.loadWorkspaceSnippets(workspacePath, cfgFolder);
        } catch (e) {
          console.warn('[App] loadWorkspaceSnippets failed:', e);
        }
        if (workspacePath && !shouldEnterSafeMode) {
          void projectAnalyticsService.scanAndRecordProjectMetrics(workspacePath);
        }
        loadRecents();

        reportBootStep(52, 'Loading files...');
        if (workspacePath) {
          try {
            await Promise.race([
              useExplorerStore.getState().preloadWorkspaceFiles(workspacePath),
              new Promise<void>((resolve) => setTimeout(resolve, 4500)),
            ]);
          } catch (e) {
            console.warn('[App] preloadWorkspaceFiles failed:', e);
          }
        }

        // Extension manifests & config sync (ExtensionHost startup is skipped automatically in Safe Mode)
        reportBootStep(64, shouldEnterSafeMode ? 'Pausing extensions (Safe Mode)...' : 'Loading extensions...');
        try {
          await useExtensionStore.getState().initExtensions();
        } catch (e) {
          console.error('[App] initExtensions failed:', e);
        }

        // Theme synchronization workflows
        reportBootStep(74, 'Loading themes & icons...');
        try {
          await themeService.init();
          useThemeStore.getState().sync();
          iconThemeService.init();
          productIconThemeService.init();
        } catch (e) {
          console.error('[App] theme init failed:', e);
        }

        // Android system status bar ↔ theme (--ms-statusbar-bg / --ms-bg-side)
        initNativeStatusBar();
        try {
          const disposeWatch = watchThemeStatusBar();
          let lastTheme = useSettingsStore.getState().settings['workbench.theme'];
          const unsubSettings = useSettingsStore.subscribe((state) => {
            const next = state.settings['workbench.theme'];
            if (next !== lastTheme) {
              lastTheme = next;
              setTimeout(() => notifyThemeChanged(), 80);
              setTimeout(() => notifyThemeChanged(), 250);
            }
          });
          (window as any).__msStatusBarDispose = () => {
            disposeWatch();
            unsubSettings();
          };
        } catch (e) {
          console.warn('[App] status bar theme watcher init failed', e);
        }

        // 3. Core Tab & Previewer Registration BEFORE hydrating persisted tabs so restored
        //    tabs (code, settings, diff, etc.) never hit "No view registered" on first paint.
        bootstrapTab();
        installMediaRegistryGlobal();
        registerPreviewer();

        // 4. Workspace Contextual Loading:
        //    In Safe Mode, hydrate viewStates FIRST for dirty-buffer preservation and skip
        //    mounting potentially crashing tabs, then run non-destructive Safe Mode cleanup.
        reportBootStep(86, shouldEnterSafeMode ? 'Recovering unsaved edits...' : 'Loading editor tabs...');
        if (shouldEnterSafeMode) {
          await initViewStates(workspacePath);
          await applySafeMode(workspacePath, earlyReason ?? 'shortcut');
        } else {
          await initViewStates(workspacePath);
          await initTabs(workspacePath);
          // Wake deferred language-scoped extensions (e.g. python-mscode, coderunner_mscode, html-mscode)
          // for any code tabs restored from the previous session.
          void useExtensionStore.getState().wakeUpForOpenTabs();
        }

        // 5. Remaining Core UI Registration
        reportBootStep(94, 'Loading menus & keybindings...');
        registerCoreMenus();

        bootstrapActivity();
        bootstrapAction();

        // 5. Preload all localized custom user-configured extensions or syntax descriptors
        await preloadUserSnippets();

        // 6. Native Back-Button Handling: Implements a Last-In, First-Out (LIFO) execution stack
        backButtonListener = await CapacitorApp.addListener('backButton', async () => {
          const handlers = useBackButtonStore.getState().handlers;

          // Traverse back-navigation listeners sequentially starting from top of stack
          for (let i = handlers.length - 1; i >= 0; i--) {
            const handled = await handlers[i]!.callback();
            if (handled) return;
          }

          // Dismiss open soft keyboard / focused text input first
          const active = document.activeElement as HTMLElement | null;
          const isEditableFocused = Boolean(
            active &&
              (active.tagName === 'TEXTAREA' ||
                active.tagName === 'INPUT' ||
                active.isContentEditable ||
                active.classList.contains('native-edit-context')),
          );
          if (useDeviceStore.getState().keyboard.visible || isEditableFocused) {
            if (isEditableFocused) active?.blur();
            try {
              const { Capacitor } = await import('@capacitor/core');
              if (Capacitor.isNativePlatform()) {
                const { Keyboard } = await import('@capacitor/keyboard');
                await Keyboard.hide().catch(() => {});
              }
            } catch {
              // Ignore outside native Capacitor runtime
            }
            useDeviceStore.getState().setKeyboardState(false, 0);
            return;
          }

          // Close open bottom-floating Termis panel before exiting
          const termisState = useTermisStore.getState();
          if (
            termisState.isOpen &&
            !termisState.isMinimized &&
            termisState.location === 'bottom-floating'
          ) {
            termisState.closePanel();
            return;
          }

          // Default global application exit sequence trigger when interception stack is cleared
          commands.executeCommand('workbench.action.quit');
        });

        // 7. Event Interceptors: Mount subsystem layout keyboard shortcut managers
        keybindingManager.initialize();
        userKeybindingStore.initialize();

        // Live Safe Mode trigger when app is already running and Android shortcut fires onNewIntent
        const handleEnterSafeMode = () => {
          void (async () => {
            enterSafeModeRuntime('shortcut');
            await consumeSafeModeFlag();
            const ws = useExplorerStore.getState().workspacePath;
            await applySafeMode(ws, 'shortcut');
          })();
        };
        type SafeModeWindow = Window & {
          __msHandleNativeSafeMode?: () => void;
          __msSafeModeDispose?: () => void;
        };
        const smWin = window as SafeModeWindow;
        smWin.__msHandleNativeSafeMode = handleEnterSafeMode;
        window.addEventListener('ms-enter-safe-mode', handleEnterSafeMode);
        smWin.__msSafeModeDispose = () => {
          delete smWin.__msHandleNativeSafeMode;
          window.removeEventListener('ms-enter-safe-mode', handleEnterSafeMode);
        };
      } finally {
        markBootSucceeded();
        drainPendingOpenWithIntent();
        if (alive) {
          setBootProgress(100);
          setLoadingComponent('Workspace ready');
          setAppReady(true);
        }
      }
    };

    void initializeApp();

    setupAuthDeepLinkListener();
    const disposeOpenWithListener = setupOpenWithIntentListener();

    return () => {
      alive = false;
      // Memory Management: Dispose of subsystem instances and drop listener hooks on unmount boundaries
      keybindingManager.dispose();
      if (backButtonListener) {
        backButtonListener.remove();
      }
      disposeOpenWithListener();
      window.removeEventListener('ms-trigger-activation', handleExtensionActivation);
      (window as any).__msSafeModeDispose?.();
      (window as any).__msL10nUnsub?.();
      (window as any).__msStatusBarDispose?.();
      disposeGlobalContexts?.();
    };
  }, [initWorkspace, initTabs, initLayout, initSettings, initViewStates, loadRecents]);

  return (
    <>
      {!splashDone && (
        <StartingAnimation
          variant="startup"
          theme="auto"
          activeThemeId={activeThemeId}
          appReady={appReady}
          progress={bootProgress}
          loadingLabel={loadingComponent}
          safeModeDelayMs={7000}
          onStartSafeMode={handleStartSafeMode}
          onFinished={() => setSplashDone(true)}
        />
      )}
      <MainLayout />
      <CommandPalette />
      <GlobalModal />
      <TerminalModeOnboardingModal />
      <TerminalCommandPermissionModal />
      <GitIdentityModal />
      <LargeGitImportModal />
      <VirtualGitCleanupModal />
      <RenameFileModal />
      <FilePickerModal />
      <CompareModal />
      <ToastContainer />
    </>
  );
};

export default App;
