// src/features/debug/debugBootstrap.ts
// Registers the Run & Debug Activity Bar view, Sidebar sections, Status Bar indicator,
// DebugSessionManager host hooks, and workspace launch.json loader.

import { useActivityBarStore } from '@/store/activityBarStore';
import { sidebarRegistry } from '@/core/extensionAPI/registry/sidebarRegistry';
import { useStatusBarStore } from '@/features/statusbar/store/statusBarStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useTabStore } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import { BUILTIN_EXTENSIONS, isBuiltinStoreDir } from '@/features/extensions/builtin/builtinExtensions';
import { resolveExtensionStoragePath } from '@/features/extensions/services/extensionLoader';
import { usePaletteStore } from '@/store/paletteStore';
import { isWorkspaceTrusted } from '@/core/security/workspaceTrustStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { fs } from '@/core/fileSystem';
import { getLocale, t } from '@/core/l10n';
import { Capacitor } from '@capacitor/core';
import {
  bindDebugStore,
  debugPathsEqual,
  debugSessionManager,
  useDebugStore,
  type ConfirmAdapterLaunchPolicy,
  type LaunchFileSourceMode,
} from '@/core/debug';
import { ensureDebugAdapterRuntime } from './debugRuntimeInstaller';
import { DebugLauncherHeader } from './components/DebugLauncherHeader';
import { VariablesSection } from './components/VariablesSection';
import { WatchSection } from './components/WatchSection';
import { CallStackSection } from './components/CallStackSection';
import { BreakpointsSection } from './components/BreakpointsSection';
import './Debug.css';

let cachedNativeDataDir: string | undefined;

async function getAndroidNativeDataDir(): Promise<string | undefined> {
  if (cachedNativeDataDir) return cachedNativeDataDir;
  if (!Capacitor.isNativePlatform()) return undefined;
  try {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { uri } = await Filesystem.getUri({ directory: Directory.Data, path: '' });
    if (uri) {
      cachedNativeDataDir = uri.replace(/^file:\/\//, '').replace(/\/+$/, '');
      return cachedNativeDataDir;
    }
  } catch {
    /* fallback to default Android data dir */
  }
  return undefined;
}

let debugBootstrapped = false;

async function reloadWorkspaceLaunchConfigs(): Promise<void> {
  const workspacePath = useExplorerStore.getState().workspacePath;
  if (workspacePath) {
    debugSessionManager.breakpoints.setWorkspace(workspacePath);
  }
  const modeRaw = useSettingsStore.getState().settings['debug.launchFileSources'];
  const mode: LaunchFileSourceMode =
    modeRaw === 'mscode' || modeRaw === 'vscode' ? modeRaw : 'both';

  const data = await debugSessionManager.configurations.loadWorkspaceLaunchFiles(
    workspacePath || undefined,
    async (p) => {
      try {
        return await fs.readFile(p);
      } catch {
        return null;
      }
    },
    mode,
  );
  useDebugStore.getState().setLaunchData(data);
}

function handleDebugStatusBarClick(): void {
  if (useDeviceStore.getState().viewportSizeClass === 'compact') {
    useDebugStore.getState().togglePhoneSheet();
  } else {
    void commands.executeCommand('workbench.view.debug');
    useDebugStore.getState().togglePhoneSheet();
  }
}

function syncDebugStatusBar(): void {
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

export function bootstrapDebug(): void {
  if (debugBootstrapped) return;
  debugBootstrapped = true;

  debugSessionManager.adapterTrust.enableStoragePersistence(true);
  bindDebugStore();

  // Register Activity Bar icon & Sidebar Panel
  useActivityBarStore.getState().registerItem({
    id: 'debug',
    icon: 'debug-alt',
    label: t('Run and Debug'),
    priority: 35,
    position: 'top',
    openSidebarContent: true,
  });

  sidebarRegistry.registerPanel({
    activityBarId: 'debug',
    header: {
      title: t('Run and Debug'),
      maxOverflow: 2,
      actions: () => [
        {
          id: 'debug-open-launch',
          icon: 'gear',
          label: t('Open launch.json'),
          onClick: () => void commands.executeCommand('workbench.action.debug.configure'),
        },
        {
          id: 'debug-open-console',
          icon: 'debug-console',
          label: t('Toggle Debug Console'),
          onClick: () => void commands.executeCommand('workbench.debug.action.toggleRepl'),
        },
      ],
    },
    sections: [
      {
        id: 'debug-launcher',
        title: t('Run and Debug'),
        content: DebugLauncherHeader,
        defaultExpanded: true,
        fillHeight: false,
        defaultHeight: 'auto',
        showGuideLine: false,
      },
      {
        id: 'debug-variables',
        title: t('Variables'),
        content: VariablesSection,
        defaultExpanded: true,
        fillHeight: true,
        defaultHeight: 200,
        showGuideLine: false,
      },
      {
        id: 'debug-watch',
        title: t('Watch'),
        content: WatchSection,
        defaultExpanded: false,
        fillHeight: false,
        defaultHeight: 140,
        showGuideLine: false,
      },
      {
        id: 'debug-callstack',
        title: t('Call Stack'),
        content: CallStackSection,
        defaultExpanded: true,
        fillHeight: true,
        defaultHeight: 180,
        showGuideLine: false,
      },
      {
        id: 'debug-breakpoints',
        title: t('Breakpoints'),
        content: BreakpointsSection,
        defaultExpanded: true,
        fillHeight: false,
        defaultHeight: 180,
        showGuideLine: false,
      },
    ],
  });

  // Wire host hooks into DebugSessionManager
  debugSessionManager.setHostHooks({
    confirmCommand: async (req) => useDebugStore.getState().requestCommandConfirm(req),

    getConfirmAdapterLaunchPolicy: (): ConfirmAdapterLaunchPolicy => {
      const raw = useSettingsStore.getState().settings['debug.confirmAdapterLaunch'];
      if (raw === 'never' || raw === 'always' || raw === 'untrustedOnly') {
        return raw;
      }
      return 'untrustedOnly';
    },

    getExtensionTrustMetadata: (extensionId) => {
      const extState = useExtensionStore.getState();
      const record = extState.records[extensionId];
      const extModel = extState.allExtensions.find((e) => e.id === extensionId);
      const builtinEntry = BUILTIN_EXTENSIONS.find((b) => b.id === extensionId);
      const rawDir = record?.installedFrom || extModel?.storeDir || builtinEntry?.storeDir;
      const isBuiltIn =
        Boolean(extModel?.isBuiltIn) ||
        Boolean(builtinEntry) ||
        Boolean(rawDir && isBuiltinStoreDir(rawDir)) ||
        extensionId.startsWith('language-support.');
      const extensionDir =
        rawDir && !isBuiltinStoreDir(rawDir)
          ? resolveExtensionStoragePath(rawDir)
          : undefined;
      return {
        isBuiltIn,
        extensionDir,
        version: record?.version || extModel?.version || builtinEntry?.manifest.version,
      };
    },

    isWorkspaceTrusted: (ws) => isWorkspaceTrusted(ws),

    formatUnresolvedVariable: (info) => {
      if (info.reason === 'no-active-editor') {
        return t('Variable {0} can not be resolved. Please open an editor.', info.variable);
      }
      if (info.reason === 'no-workspace-folder') {
        return t('Variable {0} can not be resolved. Please open a folder.', info.variable);
      }
      return info.message;
    },

    saveBeforeStart: async () => {
      const mode = useSettingsStore.getState().settings['debug.saveBeforeStart'] ?? 'allEditorsInActiveGroup';
      if (mode === 'none') return;
      try {
        await commands.executeCommand('workbench.action.files.save');
      } catch {
        /* ignore save errors */
      }
    },

    activateDebugExtension: async (debugType, phase) => {
      const store = useExtensionStore.getState();
      if (phase === 'initial') {
        await store.wakeUpByEvent('onDebugInitialConfigurations');
      } else if (phase === 'resolve') {
        await store.wakeUpByEvent(`onDebugResolve:${debugType}`);
      } else {
        await store.wakeUpByEvent(`onDebug:${debugType}`);
      }
    },

    getVariableContext: (workspaceFolder) => {
      const { tabs, activeTabId } = useTabStore.getState();
      const activeTab = tabs.find((tab) => tab.id === activeTabId);
      const activeFile = activeTab?.type === 'code' ? activeTab.filePath : undefined;
      const editor = (window as any).__monoEditor;
      const pos = editor?.getPosition?.();
      const sel = editor?.getSelection?.();
      const model = editor?.getModel?.();
      const selectedText = sel && model ? model.getValueInRange?.(sel) : '';

      return {
        workspaceFolder: workspaceFolder || useExplorerStore.getState().workspacePath || undefined,
        activeFile,
        lineNumber: pos?.lineNumber ?? 1,
        selectedText,
        getSetting: (key) => useSettingsStore.getState().settings[key],
        executeCommand: (cmdId, args) => commands.executeCommand(cmdId, args),
        promptInput: (inputDef) =>
          new Promise<string | undefined>((resolve) => {
            let settled = false;
            const finish = (val: string | undefined) => {
              if (settled) return;
              settled = true;
              unsub();
              resolve(val);
            };
            const unsub = usePaletteStore.subscribe((state, prev) => {
              if (prev.isOpen && !state.isOpen && !settled) {
                finish(undefined);
              }
            });
            if (inputDef.type === 'pickString' && Array.isArray(inputDef.options)) {
              const items = inputDef.options.map((opt) =>
                typeof opt === 'string'
                  ? { id: opt, label: opt }
                  : { id: opt.value, label: opt.label },
              );
              usePaletteStore.getState().openQuickPick(
                inputDef.description || inputDef.id,
                items,
                (selected) => finish(selected?.id),
              );
            } else {
              usePaletteStore.getState().openInputBox(
                inputDef.description || inputDef.default || inputDef.id,
                (val) => finish(val),
              );
            }
          }),
        inputs: useDebugStore.getState().launchInputs,
      };
    },

    isTraceEnabled: () => Boolean(useSettingsStore.getState().settings['debug.trace']),

    logTrace: (adapterType, line) => {
      const channel = `DAP (${adapterType})`;
      const out = useOutputStore.getState();
      out.createChannel(channel);
      out.appendLog(channel, `${line}\n`);
    },

    getLocale: () => getLocale() || 'en',

    revealLocation: async (source, line, column, session) => {
      if (source.path) {
        const title = source.name || source.path.split('/').pop() || source.path;
        const tabStore = useTabStore.getState();
        const existingTab = tabStore.tabs.find(
          (tab) => tab.id === source.path || debugPathsEqual(tab.filePath, source.path),
        );
        tabStore.addTab({
          id: existingTab?.id ?? source.path,
          type: 'code',
          title: existingTab?.title ?? title,
          filePath: existingTab?.filePath ?? source.path,
        });
      } else if (source.sourceReference && source.sourceReference > 0 && session) {
        const fetched = await session.fetchSource(source).catch(() => null);
        if (fetched?.content !== undefined) {
          const virtualPath = `debug-source://${session.id}/${source.sourceReference}/${source.name || 'source.txt'}`;
          useEditorViewStateStore.getState().updateViewState(virtualPath, {
            content: fetched.content,
            isDirty: false,
          });
          useTabStore.getState().addTab({
            id: virtualPath,
            type: 'code',
            title: source.name || 'Debug Source',
            filePath: virtualPath,
            readOnly: true,
          });
        }
      }
      if (line > 0) {
        setTimeout(() => {
          const ed = (window as any).__monoEditor;
          ed?.revealLineInCenter?.(line);
          ed?.setPosition?.({ lineNumber: line, column: column ?? 1 });
        }, 60);
      }
    },

    runInTerminal: async (args) => {
      useTermisStore.getState().openTermis('terminal', 'auto');
      const cmdLine = (args.args || []).join(' ');
      if (cmdLine) {
        debugSessionManager.repl.append({
          kind: 'output',
          text: `[Terminal] ${cmdLine}`,
        });
      }
      return {};
    },

    notify: (level, title, message) => {
      useNotificationStore.getState().addNotification({
        type: level,
        title,
        message,
        source: t('Debug'),
      });
    },

    getNativeDataDir: getAndroidNativeDataDir,

    ensureAdapterRuntime: (descriptor) => ensureDebugAdapterRuntime(descriptor),
  });

  // Auto-open Debug view / console on session start according to settings
  debugSessionManager.onDidStartDebugSession(() => {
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
    } else if (!isCompact && (openDebugMode === 'openOnSessionStart' || openDebugMode === 'openOnFirstSessionStart')) {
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

  // Sync status bar + auto-open on break (guard against unrelated tab/sheet changes)
  const initialState = useDebugStore.getState();
  let prevDebugState = initialState.debugState;
  const getActiveName = (s: ReturnType<typeof useDebugStore.getState>) =>
    (s.sessions.find((sess) => sess.id === s.activeSessionId) ?? s.sessions[0])?.name ?? '';
  let prevSbKey = `${initialState.inDebugMode}|${initialState.debugState}|${initialState.activeSessionId ?? ''}|${getActiveName(initialState)}`;

  useDebugStore.subscribe((state) => {
    const nextSbKey = `${state.inDebugMode}|${state.debugState}|${state.activeSessionId ?? ''}|${getActiveName(state)}`;
    if (nextSbKey !== prevSbKey) {
      prevSbKey = nextSbKey;
      syncDebugStatusBar();
    }
    if (prevDebugState !== 'stopped' && state.debugState === 'stopped') {
      const settings = useSettingsStore.getState().settings;
      const openDebugMode = settings['debug.openDebug'] ?? 'openOnDebugBreak';
      const mobileSheetMode = String(settings['debug.mobile.sheet'] ?? 'never');
      const isCompact = useDeviceStore.getState().viewportSizeClass === 'compact';
      const shouldOpenOnBreak =
        mobileSheetMode === 'always' ||
        (isCompact && mobileSheetMode === 'auto' && openDebugMode === 'openOnDebugBreak');
      if (shouldOpenOnBreak) {
        useDebugStore.getState().setPhoneSheetSnap('half');
      }
    }
    prevDebugState = state.debugState;
  });

  // Load workspace launch.json & breakpoints initially and whenever workspace changes
  void reloadWorkspaceLaunchConfigs();
  let lastWs = useExplorerStore.getState().workspacePath;
  useExplorerStore.subscribe((s) => {
    if (s.workspacePath !== lastWs) {
      lastWs = s.workspacePath;
      void reloadWorkspaceLaunchConfigs();
    }
  });

  // Keep Debug panel dock location synced when changed from Settings
  let lastDebugPanelDefaultLoc = useSettingsStore.getState().settings['debug.panel.defaultLocation'];
  useSettingsStore.subscribe((s) => {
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
  });
}
