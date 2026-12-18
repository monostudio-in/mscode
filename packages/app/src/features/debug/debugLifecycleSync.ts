// src/features/debug/debugLifecycleSync.ts
// Wires reactive debug store/session subscriptions (status bar sync, auto-open on start/break,
// workspace launch.json sync, and panel location sync) without importing CSS or virtual modules.

import { useStatusBarStore } from '@/features/statusbar/store/statusBarStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { t } from '@/core/l10n';
import {
  debugSessionManager,
  useDebugStore,
  type DebugSessionManager,
} from '@/core/debug';
import { reloadWorkspaceLaunchConfigs } from './launchConfigSync';

function handleDebugStatusBarClick(): void {
  if (useDeviceStore.getState().viewportSizeClass === 'compact') {
    useDebugStore.getState().togglePhoneSheet();
  } else {
    void commands.executeCommand('workbench.view.debug');
    useDebugStore.getState().togglePhoneSheet();
  }
}

export function syncDebugStatusBar(): void {
  const { inDebugMode, debugState, sessions, activeSessionId } = useDebugStore.getState();
  const statusBar = useStatusBarStore.getState();

  if (!inDebugMode) {
    statusBar.removeItem('debug.status');
    return;
  }

  const active = sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  const label = active
    ? `${active.name}${debugState === 'stopped' ? ` (${t('Paused')})` : ''}`
    : t('Debugging');

  const item = {
    id: 'debug.status',
    alignment: 'left' as const,
    priority: 10100,
    icon: debugState === 'stopped' ? 'debug-pause' : 'debug-alt',
    label,
    tooltip: t('Focus Run and Debug view'),
    onClick: handleDebugStatusBarClick,
  };

  if (!statusBar.items['debug.status']) {
    statusBar.registerItem(item);
  } else {
    statusBar.updateItem('debug.status', item);
  }
}

export function bindDebugLifecycleSync(
  manager: DebugSessionManager = debugSessionManager,
  options?: { loadInitialLaunchConfigs?: boolean },
): () => void {
  // Auto-open Debug view / console on session start according to settings
  const unsubStart = manager.onDidStartDebugSession(() => {
    const settings = useSettingsStore.getState().settings;
    const openDebugMode = settings['debug.openDebug'] ?? 'openOnDebugBreak';
    const openConsoleMode = settings['debug.internalConsoleOptions'] ?? 'openOnFirstSessionStart';
    const mobileSheetMode = String(settings['debug.mobile.sheet'] ?? 'never');
    const isCompact = useDeviceStore.getState().viewportSizeClass === 'compact';

    const shouldOpenSheetForStart =
      mobileSheetMode === 'always' ||
      (isCompact &&
        mobileSheetMode === 'auto' &&
        (openDebugMode === 'openOnSessionStart' || openDebugMode === 'openOnFirstSessionStart'));

    if (shouldOpenSheetForStart) {
      useDebugStore.getState().setPhoneSheetSnap('half');
    } else if (
      !isCompact &&
      (openDebugMode === 'openOnSessionStart' || openDebugMode === 'openOnFirstSessionStart')
    ) {
      const sb = useSidebarStore.getState();
      if (sb.activePanel !== 'debug' || sb.state === 'collapsed') {
        sb.clickActivityIcon('debug');
        if (useSidebarStore.getState().state === 'collapsed') sb.setState('expanded');
      }
    }

    if (openConsoleMode === 'openOnSessionStart' || openConsoleMode === 'openOnFirstSessionStart') {
      if (!isCompact && mobileSheetMode !== 'always') {
        useTermisStore.getState().openTermis('debug-console', 'auto');
      }
    }
  });

  // Sync status bar + auto-open on break (update prevDebugState BEFORE side effects to prevent re-entrant recursion)
  const initialState = useDebugStore.getState();
  let prevDebugState = initialState.debugState;
  const getActiveName = (s: ReturnType<typeof useDebugStore.getState>) =>
    (s.sessions.find((sess) => sess.id === s.activeSessionId) ?? s.sessions[0])?.name ?? '';
  let prevSbKey = `${initialState.inDebugMode}|${initialState.debugState}|${initialState.activeSessionId ?? ''}|${getActiveName(initialState)}`;

  const unsubDebug = useDebugStore.subscribe((state, prevState) => {
    const nextSbKey = `${state.inDebugMode}|${state.debugState}|${state.activeSessionId ?? ''}|${getActiveName(state)}`;
    if (nextSbKey !== prevSbKey) {
      prevSbKey = nextSbKey;
      syncDebugStatusBar();
    }

    const didTransitionToStopped =
      prevDebugState !== 'stopped' &&
      prevState.debugState !== 'stopped' &&
      state.debugState === 'stopped';
    prevDebugState = state.debugState;

    if (didTransitionToStopped) {
      const settings = useSettingsStore.getState().settings;
      const openDebugMode = settings['debug.openDebug'] ?? 'openOnDebugBreak';
      const mobileSheetMode = String(settings['debug.mobile.sheet'] ?? 'never');
      const isCompact = useDeviceStore.getState().viewportSizeClass === 'compact';
      const shouldOpenOnBreak =
        mobileSheetMode === 'always' ||
        (isCompact && mobileSheetMode === 'auto' && openDebugMode === 'openOnDebugBreak');
      if (shouldOpenOnBreak) {
        useDebugStore.getState().setPhoneSheetSnap('half');
      } else if (!isCompact && openDebugMode === 'openOnDebugBreak') {
        const sb = useSidebarStore.getState();
        if (sb.activePanel !== 'debug' || sb.state === 'collapsed') {
          sb.clickActivityIcon('debug');
          if (useSidebarStore.getState().state === 'collapsed') sb.setState('expanded');
        }
      }
    }
  });

  // Load workspace launch.json & breakpoints initially and whenever workspace changes
  if (options?.loadInitialLaunchConfigs !== false) {
    void reloadWorkspaceLaunchConfigs();
  }
  let lastWs = useExplorerStore.getState().workspacePath;
  const unsubExplorer = useExplorerStore.subscribe((s) => {
    if (s.workspacePath !== lastWs) {
      lastWs = s.workspacePath;
      void reloadWorkspaceLaunchConfigs();
    }
  });

  // Keep Debug panel dock location & launch file sources synced when changed from Settings
  let lastDebugPanelDefaultLoc = useSettingsStore.getState().settings['debug.panel.defaultLocation'];
  let lastLaunchFileSources = useSettingsStore.getState().settings['debug.launchFileSources'];
  const unsubSettings = useSettingsStore.subscribe((s) => {
    const nextLoc = s.settings['debug.panel.defaultLocation'];
    if (nextLoc !== lastDebugPanelDefaultLoc) {
      lastDebugPanelDefaultLoc = nextLoc;
      if (
        nextLoc === 'bottom' ||
        nextLoc === 'bottom-floating' ||
        nextLoc === 'top' ||
        nextLoc === 'left' ||
        nextLoc === 'right'
      ) {
        useDebugStore.getState().setPanelLocation(nextLoc);
      }
    }
    const nextLaunchSources = s.settings['debug.launchFileSources'];
    if (nextLaunchSources !== lastLaunchFileSources) {
      lastLaunchFileSources = nextLaunchSources;
      void reloadWorkspaceLaunchConfigs();
    }
  });

  return () => {
    unsubStart();
    unsubDebug();
    unsubExplorer();
    unsubSettings();
  };
}
