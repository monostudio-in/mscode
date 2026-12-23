// src/App.tsx
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import type { PluginListenerHandle } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';

import { MainLayout } from '@/ui/layouts/MainLayout';
import { GlobalModal } from '@/ui/components/Modal/GlobalModal';
import { StartingAnimation } from '@/starting-animation';
import { CommandPalette } from '@/ui/components/CommandPalette/CommandPalette';
import { GitIdentityModal } from '@/features/git/components/GitIdentityModal';
import { GitP0Modals } from '@/features/git/ui/sheets/GitP0Modals';
import { ToastContainer } from '@/ui/components/Toast';

import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useTabStore } from '@/store/tabStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import { useFilePickerStore } from '@/store/filePickerStore';
import { useCompareModalStore } from '@/features/compare/compareModalStore';
import { useVirtualGitPromptStore } from '@/features/git/store/virtualGitPromptStore';
import { useTerminalOnboardingStore } from '@/features/termis/components/terminal/onboarding/terminalOnboardingStore';
import { useTerminalSetupModalStore } from '@/features/termis/components/terminal/core/terminalSetupModalStore';
import { useExplorerFileOpStore } from '@/features/explorer/store/explorerFileOpStore';
import { useCommandPermissionStore } from '@/core/security/terminalCommandPermissionStore';
import { useTemplateStore } from '@/features/templates/templateStore';
import { useAboutModalStore } from '@/features/about/aboutModalStore';
import { APP_INFO } from '@/features/about/aboutLinks';
import { APP_VERSION } from '@/core/constants/paths';
import { useAppPaletteProviders } from '@/features/editor/hooks/registerAppPaletteProviders';

import { keybindingManager } from '@/core/keybindings/keybindingManager';
import { userKeybindingStore } from '@/core/keybindings/userKeybindingStore';

import { useBackButtonStore } from '@/store/backButtonStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';

import { bootstrapAction } from './core/bootstrap/actionsRegistration';
import { bootstrapActivity } from './core/bootstrap/activityRegistration';
import { bootstrapTab, prefetchSecondaryTabsIdle } from './core/bootstrap/tabRegistration';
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
import { recordBootMark } from '@/core/diagnostics/bootTrace';

// Lazy root modals — zero boot parse cost; stay mounted after first open to preserve exit animations
const LazyFilePickerModal = lazy(() =>
  import('@/ui/components/FilePicker/FilePickerModal').then((m) => ({ default: m.FilePickerModal })),
);
const LazyTemplatePageModal = lazy(() =>
  import('@/features/templates/components/TemplatePageModal').then((m) => ({ default: m.TemplatePageModal })),
);
const LazyTemplateStartupModal = lazy(() =>
  import('@/features/templates/components/TemplateStartupModal').then((m) => ({ default: m.TemplateStartupModal })),
);
const LazyTemplatePreferencesModal = lazy(() =>
  import('@/features/templates/components/TemplatePreferencesModal').then((m) => ({ default: m.TemplatePreferencesModal })),
);
const LazyCompareModal = lazy(() =>
  import('@/features/compare/CompareModal').then((m) => ({ default: m.CompareModal })),
);
const LazyRenameFileModal = lazy(() =>
  import('@/ui/components/Modal/RenameFileModal').then((m) => ({ default: m.RenameFileModal })),
);
const LazyTerminalModeOnboardingModal = lazy(() =>
  import('@/features/termis/components/terminal/onboarding/TerminalModeOnboardingModal').then((m) => ({
    default: m.TerminalModeOnboardingModal,
  })),
);
const LazyTerminalSetupModal = lazy(() =>
  import('@/features/termis/components/terminal/components/TerminalSetupModal').then((m) => ({
    default: m.TerminalSetupModal,
  })),
);
const LazyExplorerFileOpModal = lazy(() =>
  import('@/features/explorer/components/ExplorerFileOpModal').then((m) => ({
    default: m.ExplorerFileOpModal,
  })),
);
const LazyTerminalCommandPermissionModal = lazy(() =>
  import('@/core/security/TerminalCommandPermissionModal').then((m) => ({
    default: m.TerminalCommandPermissionModal,
  })),
);
const LazyLargeGitImportModal = lazy(() =>
  import('@/features/git/components/LargeGitImportModal').then((m) => ({
    default: m.LargeGitImportModal,
  })),
);
const LazyVirtualGitCleanupModal = lazy(() =>
  import('@/features/git/components/VirtualGitCleanupModal').then((m) => ({
    default: m.VirtualGitCleanupModal,
  })),
);
const LazyAboutModal = lazy(() =>
  import('@/features/about/AboutModal').then((m) => ({
    default: m.AboutModal,
  })),
);

function useStickyOpen(isOpen: boolean): boolean {
  const [mounted, setMounted] = useState(isOpen);
  useEffect(() => {
    if (isOpen && !mounted) setMounted(true);
  }, [isOpen, mounted]);
  return mounted || isOpen;
}

const PRELOAD_FILES_TIMEOUT_MS = 220;

/**
 * Startup Lifecycle Phase: Preloads user-defined code snippets across all localized languages.
 * Scans the designated storage directory and registers the contents into memory.
 */
const preloadUserSnippets = async () => {
  const BASE_LANG_DIR = 'storage/user/languages';
  try {
    const result = await Filesystem.readdir({
      path: BASE_LANG_DIR,
      directory: Directory.Data,
    });
    const dirs = result.files.filter((f) => f.type === 'directory');
    await Promise.all(dirs.map((entry) => userSnippetsService.loadSnippetsForLanguage(entry.name)));
  } catch {
    // Missing directory on first launch is expected
  }
};

const App = () => {
  useAppPaletteProviders();
  const initWorkspace = useExplorerStore((state) => state.initWorkspace);
  const initTabs = useTabStore((state) => state.initTabs);
  const initLayout = useSidebarStore((state) => state.initSidebar);
  const initSettings = useSettingsStore((state) => state.initSettings);
  const initViewStates = useEditorViewStateStore((state) => state.initViewStates);
  const loadRecents = useRecentStore((s) => s.loadRecents);
  const activeThemeId = useThemeStore((s) => s.activeThemeId);

  const filePickerMounted = useStickyOpen(useFilePickerStore((s) => s.isOpen));
  const compareMounted = useStickyOpen(useCompareModalStore((s) => s.isOpen));
  const largeGitMounted = useStickyOpen(useVirtualGitPromptStore((s) => Boolean(s.activeLargeGitPrompt)));
  const virtualGitCleanupMounted = useStickyOpen(useVirtualGitPromptStore((s) => s.cleanupModalOpen));
  const termOnboardingMounted = useStickyOpen(useTerminalOnboardingStore((s) => s.isOpen));
  const termSetupMounted = useStickyOpen(useTerminalSetupModalStore((s) => s.isOpen));
  const explorerFileOpMounted = useStickyOpen(useExplorerFileOpStore((s) => s.isOpen));
  const termPermMounted = useStickyOpen(useCommandPermissionStore((s) => Boolean(s.activePrompt)));
  const templatePageMounted = useStickyOpen(useTemplateStore((s) => s.isOpen));
  const templateStartupMounted = useStickyOpen(useTemplateStore((s) => s.startupPromptOpen));
  const templatePrefsMounted = useStickyOpen(useTemplateStore((s) => s.preferencesOpen));
  const aboutModalMounted = useStickyOpen(useAboutModalStore((s) => s.isOpen));

  const [bootProgress, setBootProgress] = useState(4);
  const [loadingComponent, setLoadingComponent] = useState('Initializing workbench...');
  const [appReady, setAppReady] = useState(false);
  const [splashDone, setSplashDone] = useState(false);

  // Open Release Notes once per new APP_VERSION, else trigger Starter Templates on first/empty launch
  useEffect(() => {
    if (!appReady || !splashDone) return;

    let shouldShowChangelog = false;
    try {
      shouldShowChangelog = localStorage.getItem(APP_INFO.CHANGELOG_STORAGE_KEY) !== APP_VERSION;
      if (shouldShowChangelog) {
        localStorage.setItem(APP_INFO.CHANGELOG_STORAGE_KEY, APP_VERSION);
      }
    } catch {
      shouldShowChangelog = false;
    }

    if (shouldShowChangelog) {
      void import('@/ui/components/Modal/AboutDialog').then((m) => m.openChangelogTab());
      return;
    }

    const tplStore = useTemplateStore.getState();
    const hasWorkspace = Boolean(useExplorerStore.getState().workspacePath);
    const hasOpenTabs = useTabStore.getState().tabs.length > 0;
    const promptSetting = String(useSettingsStore.getState().settings['templates.startupPrompt'] ?? 'prompt');

    if (!tplStore.firstRunShown) {
      if (!hasOpenTabs) {
        tplStore.markFirstRunShown();
        tplStore.openTemplates({ tab: 'templates' });
      }
      return;
    }

    if (promptSetting === 'prompt' && !hasWorkspace && !hasOpenTabs && !tplStore.isOpen) {
      tplStore.setStartupPromptOpen(true);
    }
  }, [appReady, splashDone]);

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
    let postReadyTimer: ReturnType<typeof setTimeout> | null = null;

    recordBootMark('app-mounted');

    const reportBootStep = (progress: number, label: string, markName?: string) => {
      if (markName) recordBootMark(markName);
      if (!alive) return;
      setBootProgress(progress);
      setLoadingComponent(label);
    };

    // Extension Lazy-Loader Listener (registered early so startup command/language signals are never dropped)
    const handleExtensionActivation = async (e: any) => {
      const activationEvent = e.detail;
      await useExtensionStore.getState().wakeUpByEvent(activationEvent);
    };
    window.addEventListener('ms-trigger-activation', handleExtensionActivation);

    const initializeApp = async () => {
      let shouldEnterSafeMode = false;
      let workspacePath: string | null = null;
      let earlyReason: ReturnType<typeof detectEarlySafeModeSource> = null;

      try {
        // Phase A: Early Safe Mode Check + Core Settings
        reportBootStep(8, 'Checking startup configuration...', 'safe-mode-check');
        earlyReason = detectEarlySafeModeSource();
        if (earlyReason) {
          enterSafeModeRuntime(earlyReason);
        }
        shouldEnterSafeMode = await consumeSafeModeFlag();
        if (shouldEnterSafeMode) {
          enterSafeModeRuntime(earlyReason ?? 'shortcut');
        }

        reportBootStep(18, 'Loading settings...', 'settings-start');
        const trustTask = initWorkspaceTrust().catch((e) => {
          console.error('[App] initWorkspaceTrust failed:', e);
        });
        try {
          await initSettings();
        } catch (e) {
          console.error('[App] initSettings failed:', e);
        }
        recordBootMark('settings-ready');

        // Phase B: Workspace + Layered `.mscode/settings.json` (trust already running in parallel)
        reportBootStep(32, 'Loading workspace...', 'workspace-start');
        try {
          await initWorkspace();
        } catch (e) {
          console.error('[App] initWorkspace failed:', e);
        }
        await trustTask;
        workspacePath = useExplorerStore.getState().workspacePath;

        try {
          await useSettingsStore.getState().loadWorkspaceSettings(workspacePath);
        } catch (e) {
          console.error('[App] loadWorkspaceSettings failed:', e);
        }
        disposeGlobalContexts = registerGlobalContexts();
        recordBootMark('workspace-ready');

        // Phase C: Parallel independent startup tasks (locale, sidebar layout, recents, manifests, bounded file preload)
        reportBootStep(52, shouldEnterSafeMode ? 'Pausing extensions (Safe Mode)...' : 'Loading workspace assets...', 'parallel-start');

        const localeTask = (async () => {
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
        })();

        const layoutTask = (async () => {
          try {
            await initLayout();
          } catch (e) {
            console.error('[App] initLayout failed:', e);
          }
        })();

        const manifestsTask = (async () => {
          try {
            await useExtensionStore.getState().loadExtensionManifests();
          } catch (e) {
            console.error('[App] loadExtensionManifests failed:', e);
          }
        })();

        const preloadFilesTask = workspacePath
          ? Promise.race([
              useExplorerStore.getState().preloadWorkspaceFiles(workspacePath).catch((e) => {
                console.warn('[App] preloadWorkspaceFiles failed:', e);
              }),
              new Promise<void>((resolve) => setTimeout(resolve, PRELOAD_FILES_TIMEOUT_MS)),
            ])
          : Promise.resolve();

        loadRecents();

        await Promise.all([localeTask, layoutTask, manifestsTask, preloadFilesTask]);
        recordBootMark('parallel-ready');

        // Phase D: Theme & Icon synchronization (depends on manifests for extension-contributed themes)
        reportBootStep(72, 'Loading themes & icons...', 'theme-start');
        try {
          await themeService.init();
          useThemeStore.getState().sync();
          iconThemeService.init();
          productIconThemeService.init();
        } catch (e) {
          console.error('[App] theme init failed:', e);
        }
        recordBootMark('theme-ready');

        // Android system status bar <-> theme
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

        // Phase E: Sync cheap core UI registrations BEFORE hydrating persisted tabs
        bootstrapTab();
        installMediaRegistryGlobal();
        registerPreviewer();
        registerCoreMenus();
        bootstrapActivity();
        bootstrapAction();

        // Phase F: Hydrate view states & tabs (parallelized in normal boot; Safe Mode keeps original ordering/recovery)
        reportBootStep(86, shouldEnterSafeMode ? 'Recovering unsaved edits...' : 'Loading editor tabs...', 'tabs-start');
        if (shouldEnterSafeMode) {
          await initViewStates(workspacePath);
          await applySafeMode(workspacePath, earlyReason ?? 'shortcut');
        } else {
          await Promise.all([initViewStates(workspacePath), initTabs(workspacePath)]);
        }
        recordBootMark('tabs-ready');

        // Non-blocking native back-button listener registration
        void CapacitorApp.addListener('backButton', async () => {
          const handlers = useBackButtonStore.getState().handlers;
          for (let i = handlers.length - 1; i >= 0; i--) {
            const handled = await handlers[i]!.callback();
            if (handled) return;
          }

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

          const termisState = useTermisStore.getState();
          if (
            termisState.isOpen &&
            !termisState.isMinimized &&
            termisState.location === 'bottom-floating'
          ) {
            termisState.closePanel();
            return;
          }

          commands.executeCommand('workbench.action.quit');
        })
          .then((handle) => {
            if (alive) {
              backButtonListener = handle;
            } else {
              void handle.remove();
            }
          })
          .catch(() => {});

        // Keyboard shortcut managers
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
        recordBootMark('app-ready');
        if (alive) {
          setBootProgress(100);
          setLoadingComponent('Workspace ready');
          setAppReady(true);
        }

        // Phase G: Post-ready background/idle work (non-blocking for first interactive frame)
        postReadyTimer = setTimeout(() => {
          if (!alive) return;
          if (!shouldEnterSafeMode) {
            void useExtensionStore
              .getState()
              .activateEnabledExtensions()
              .then(() => useExtensionStore.getState().wakeUpForOpenTabs())
              .catch((e) => console.error('[App] post-ready extension activation failed:', e));

            if (workspacePath) {
              void projectAnalyticsService.scanAndRecordProjectMetrics(workspacePath);
            }
          }

          void preloadUserSnippets();
          try {
            const cfgFolder = workspaceConfigService.getConfigFolderName(
              useSettingsStore.getState().settings,
            );
            void workspaceConfigService.loadWorkspaceSnippets(workspacePath, cfgFolder).catch((e) => {
              console.warn('[App] loadWorkspaceSnippets failed:', e);
            });
          } catch (e) {
            console.warn('[App] loadWorkspaceSnippets failed:', e);
          }
          prefetchSecondaryTabsIdle();
        }, 0);
      }
    };

    void initializeApp();

    setupAuthDeepLinkListener();
    const disposeOpenWithListener = setupOpenWithIntentListener();

    return () => {
      alive = false;
      if (postReadyTimer) clearTimeout(postReadyTimer);
      keybindingManager.dispose();
      if (backButtonListener) {
        void backButtonListener.remove();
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
      <GitIdentityModal />
      <GitP0Modals />
      <Suspense fallback={null}>
        {termOnboardingMounted && <LazyTerminalModeOnboardingModal />}
        {termSetupMounted && <LazyTerminalSetupModal />}
        {explorerFileOpMounted && <LazyExplorerFileOpModal />}
        {termPermMounted && <LazyTerminalCommandPermissionModal />}
        {largeGitMounted && <LazyLargeGitImportModal />}
        {virtualGitCleanupMounted && <LazyVirtualGitCleanupModal />}
        {filePickerMounted && <LazyFilePickerModal />}
        {templatePageMounted && <LazyTemplatePageModal />}
        {templateStartupMounted && <LazyTemplateStartupModal />}
        {templatePrefsMounted && <LazyTemplatePreferencesModal />}
        {compareMounted && <LazyCompareModal />}
        {aboutModalMounted && <LazyAboutModal />}
        <LazyRenameFileModal />
      </Suspense>
      <ToastContainer />
    </>
  );
};

export default App;
