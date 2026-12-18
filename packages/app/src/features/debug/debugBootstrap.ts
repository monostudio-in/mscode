// src/features/debug/debugBootstrap.ts
// Registers the Run & Debug Activity Bar view, Sidebar sections, Status Bar indicator,
// DebugSessionManager host hooks, and workspace launch.json loader.

import { useActivityBarStore } from '@/store/activityBarStore';
import { sidebarRegistry } from '@/core/extensionAPI/registry/sidebarRegistry';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useTabStore } from '@/store/tabStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import { BUILTIN_EXTENSIONS, isBuiltinStoreDir } from '@/features/extensions/builtin/builtinExtensions';
import { resolveExtensionStoragePath } from '@/features/extensions/services/extensionLoader';
import { usePaletteStore } from '@/store/paletteStore';
import { isWorkspaceTrusted } from '@/core/security/workspaceTrustStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { getLocale, t } from '@/core/l10n';
import { Capacitor } from '@capacitor/core';
import {
  bindDebugStore,
  debugSessionManager,
  useDebugStore,
  type ConfirmAdapterLaunchPolicy,
} from '@/core/debug';
import { ensureDebugAdapterRuntime } from './debugRuntimeInstaller';
import { bindDebugLifecycleSync } from './debugLifecycleSync';
import { revealDebugLocation } from './revealDebugLocation';
export { revealDebugLocation };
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

    revealLocation: (source, line, column, session) =>
      revealDebugLocation(source, line, column, session),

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

  bindDebugLifecycleSync(debugSessionManager);
}
