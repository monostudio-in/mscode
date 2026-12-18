// src/core/bootstrap/actions/debugActions.ts
// Registers all workbench & editor commands for the Debug Adapter Protocol (DAP) system.

import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import {
  debugSessionManager,
  selectBestDefaultLaunchConfig,
  useDebugStore,
} from '@/core/debug';
import type { DebugConfiguration } from '@/core/debug';
import {
  isWorkspaceTrusted,
  setWorkspaceTrusted,
} from '@/core/security/workspaceTrustStore';
import { useTabStore } from '@/store/tabStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { usePaletteStore, type QuickPickItem } from '@/store/paletteStore';
import { detectLanguageIdFromFilePath } from '@/features/extensions/services/extensionHost';
import { canToggleSourceBreakpoint } from '@/features/debug/editor/breakpointPolicy';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import { fs } from '@/core/fileSystem';
import { t } from '@/core/l10n';
import { reloadWorkspaceLaunchConfigs } from '@/features/debug/launchConfigSync';
import { getActiveMonoEditor } from './getActiveMonoEditor';

function pickFromPalette(placeholder: string, items: QuickPickItem[]): Promise<QuickPickItem | undefined> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: QuickPickItem | undefined) => {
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
    usePaletteStore.getState().openQuickPick(placeholder, items, (selected) => {
      finish(selected);
    });
  });
}

function promptInputFromPalette(placeholder: string): Promise<string | undefined> {
  return new Promise((resolve) => {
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
    usePaletteStore.getState().openInputBox(placeholder, (val) => {
      finish(val);
    });
  });
}

function getActiveFileContext(): { filePath?: string; line: number; column: number } {
  const { tabs, activeTabId } = useTabStore.getState();
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const filePath = activeTab?.type === 'code' ? activeTab.filePath : undefined;
  const editor = getActiveMonoEditor();
  const pos = editor?.getPosition?.();
  return {
    filePath,
    line: pos?.lineNumber ?? 1,
    column: pos?.column ?? 1,
  };
}

function openDebugSidebar(): void {
  const sb = useSidebarStore.getState();
  if (sb.activePanel !== 'debug' || sb.state === 'collapsed') {
    sb.clickActivityIcon('debug');
    if (useSidebarStore.getState().state === 'collapsed') {
      sb.setState('expanded');
    }
  }
}

function warnIfDebuggerLanguageMismatch(debugType: string, filePath?: string): void {
  if (!filePath) return;
  const langId = detectLanguageIdFromFilePath(filePath);
  if (!langId) return;
  const dbg = debugSessionManager.configurations.getContributedDebugger(debugType);
  if (!dbg?.languages || dbg.languages.length === 0) return;
  if (dbg.languages.includes(langId)) return;

  const base = filePath.split('/').pop() || filePath;
  const dotIdx = base.lastIndexOf('.');
  const extOrLang = dotIdx >= 0 ? base.slice(dotIdx) : langId;
  useNotificationStore.getState().addNotification({
    type: 'warning',
    title: t('Debugger Language Mismatch'),
    message: t('{0} debugger does not support {1} files.', dbg.label || dbg.type, extOrLang),
    source: t('Debug'),
  });
}

async function detectWorkspaceEntryPoint(root: string): Promise<string | undefined> {
  try {
    const pkgRaw = await fs.readFile(`${root}/package.json`);
    if (pkgRaw) {
      const parsed = JSON.parse(pkgRaw) as { main?: unknown };
      if (typeof parsed.main === 'string' && parsed.main.trim()) {
        return parsed.main.trim().replace(/^\.\//, '').replace(/^\/+/, '');
      }
    }
  } catch {
    /* ignore missing or invalid package.json */
  }

  const candidates = [
    'index.js',
    'src/main.ts',
    'src/index.ts',
    'main.js',
    'app.js',
    'main.py',
    'app.py',
  ];
  for (const candidate of candidates) {
    try {
      await fs.readFile(`${root}/${candidate}`);
      return candidate;
    } catch {
      /* try next candidate */
    }
  }
  return undefined;
}

async function resolveDefaultStartConfig(noDebug: boolean): Promise<{
  workspaceFolder?: string;
  target: string | DebugConfiguration;
} | null> {
  const workspaceFolder = useExplorerStore.getState().workspacePath || undefined;
  const store = useDebugStore.getState();
  const { filePath } = getActiveFileContext();
  const hasActiveCodeFile = Boolean(filePath);

  if (
    store.selectedConfigName &&
    store.launchCompounds.some((c) => c.name === store.selectedConfigName)
  ) {
    return { workspaceFolder, target: store.selectedConfigName };
  }

  if (store.launchConfigurations.length > 0) {
    const chosen = selectBestDefaultLaunchConfig(
      store.launchConfigurations,
      store.selectedConfigName,
      hasActiveCodeFile,
      store.selectedConfigIsExplicit,
    );
    if (chosen) {
      warnIfDebuggerLanguageMismatch(chosen.type, filePath);
      return { workspaceFolder, target: chosen.name };
    }
  }

  // Zero-config fallback: require an active code editor file
  if (!filePath) {
    useNotificationStore.getState().addNotification({
      type: 'info',
      title: t('No Active File'),
      message: t('Open a file to debug, or create a launch.json.'),
      source: t('Debug'),
    });
    return null;
  }

  const langId = detectLanguageIdFromFilePath(filePath);
  if (langId) {
    const dbg = debugSessionManager.configurations.getDebuggerForLanguage(langId);
    if (dbg) {
      return {
        workspaceFolder,
        target: {
          type: dbg.type,
          request: 'launch',
          name: `Debug ${filePath.split('/').pop() || 'Active File'}`,
          program: filePath,
          noDebug: noDebug || undefined,
        },
      };
    }
  }

  // Fallback to picking from contributed debuggers
  const contributed = debugSessionManager.configurations.getContributedDebuggers();
  if (contributed.length === 1) {
    const only = contributed[0]!;
    warnIfDebuggerLanguageMismatch(only.type, filePath);
    const initials = await debugSessionManager.configurations.provideInitialConfigurations(
      only.type,
      workspaceFolder,
    );
    const cfg = initials[0] ?? {
      type: only.type,
      request: 'launch',
      name: `Debug (${only.label || only.type})`,
      program: '${file}',
    };
    return { workspaceFolder, target: cfg };
  }

  if (contributed.length > 1) {
    const picked = await pickFromPalette(
      t('Select a debugger'),
      contributed.map((d) => ({
        id: d.type,
        label: d.label || d.type,
        description: d.languages?.join(', '),
        leftIcon: 'debug-alt',
      })),
    );
    if (!picked) return null;
    warnIfDebuggerLanguageMismatch(picked.id, filePath);
    const initials = await debugSessionManager.configurations.provideInitialConfigurations(
      picked.id,
      workspaceFolder,
    );
    const cfg = initials[0] ?? {
      type: picked.id,
      request: 'launch',
      name: `Debug (${picked.label})`,
      program: '${file}',
    };
    return { workspaceFolder, target: cfg };
  }

  useNotificationStore.getState().addNotification({
    type: 'warning',
    title: t('No Debugger Available'),
    message: t('Install a language extension with debugging support or configure .mscode/launch.json.'),
    source: t('Debug'),
  });
  return null;
}

async function startOrContinue(noDebug: boolean): Promise<void> {
  const active = debugSessionManager.getActiveSession();
  if (!noDebug && active && active.state === 'stopped') {
    await active.continue();
    return;
  }

  const resolved = await resolveDefaultStartConfig(noDebug);
  if (!resolved) return;

  const store = useDebugStore.getState();
  await debugSessionManager.startDebugging(resolved.workspaceFolder, resolved.target, {
    noDebug,
    allConfigs: store.launchConfigurations,
    compounds: store.launchCompounds,
  });
}

async function openOrCreateLaunchJson(): Promise<void> {
  const workspaceFolder = useExplorerStore.getState().workspacePath;
  if (!workspaceFolder) {
    useNotificationStore.getState().addNotification({
      type: 'warning',
      title: t('Open a Folder First'),
      message: t('Open a workspace folder to create or edit launch.json.'),
      source: t('Debug'),
    });
    return;
  }

  const root = workspaceFolder.replace(/\/+$/, '');
  const mscodeLaunch = `${root}/.mscode/launch.json`;
  const vscodeLaunch = `${root}/.vscode/launch.json`;

  const hasMscode = await fs
    .readFile(mscodeLaunch)
    .then(() => true)
    .catch(() => false);
  const hasVscode =
    !hasMscode &&
    (await fs
      .readFile(vscodeLaunch)
      .then(() => true)
      .catch(() => false));
  const targetPath = hasVscode ? vscodeLaunch : mscodeLaunch;
  let createdContent: string | undefined;

  if (!hasMscode && !hasVscode) {
    let initialConfigs: DebugConfiguration[] = [];
    const contributed = debugSessionManager.configurations.getContributedDebuggers();
    if (contributed.length === 1) {
      initialConfigs = await debugSessionManager.configurations.provideInitialConfigurations(
        contributed[0]!.type,
        workspaceFolder,
      );
    } else if (contributed.length > 1) {
      const picked = await pickFromPalette(
        t('Select debugger for launch.json'),
        contributed.map((d) => ({
          id: d.type,
          label: d.label || d.type,
          description: d.languages?.join(', '),
          leftIcon: 'debug-alt',
        })),
      );
      if (picked) {
        initialConfigs = await debugSessionManager.configurations.provideInitialConfigurations(
          picked.id,
          workspaceFolder,
        );
      }
    }
    const detectedEntry = await detectWorkspaceEntryPoint(root);
    createdContent = debugSessionManager.configurations.buildStarterLaunchJson(
      initialConfigs,
      detectedEntry,
    );
    await workspaceConfigService.ensureConfigDir(root, '.mscode');
    await fs.writeFile(mscodeLaunch, createdContent);
    useExplorerStore.getState().triggerRefresh?.();
  }

  await reloadWorkspaceLaunchConfigs();

  const tabStore = useTabStore.getState();
  const existing = tabStore.tabs.find(
    (tab) => tab.id === targetPath || tab.filePath === targetPath || tab.id === `code-${targetPath}`,
  );
  const resolvedTabId = existing?.id ?? targetPath;

  if (createdContent !== undefined) {
    useEditorViewStateStore.getState().updateViewState(resolvedTabId, {
      content: createdContent,
      isDirty: false,
    });
  } else {
    const stale = useEditorViewStateStore.getState().viewStates[resolvedTabId];
    if (stale && !stale.isDirty && stale.content === '// File not found.') {
      useEditorViewStateStore.getState().updateViewState(resolvedTabId, { content: undefined });
    }
  }

  tabStore.addTab({
    id: resolvedTabId,
    type: 'code',
    title: 'launch.json',
    filePath: targetPath,
  });
}

export function registerDebugActions(): void {
  commands.registerCommand(
    'workbench.action.debug.start',
    async () => startOrContinue(false),
    { title: t('Start Debugging'), category: t('Debug'), icon: 'debug-start' },
  );

  commands.registerCommand(
    'workbench.action.debug.run',
    async () => startOrContinue(true),
    { title: t('Start Without Debugging'), category: t('Debug'), icon: 'run' },
  );

  commands.registerCommand(
    'workbench.action.debug.selectandstart',
    async () => {
      const store = useDebugStore.getState();
      const workspaceFolder = useExplorerStore.getState().workspacePath || undefined;
      const items: QuickPickItem[] = [
        ...store.launchConfigurations.map((c) => ({
          id: c.name,
          label: c.name,
          description: `${c.type} (${c.request})`,
          leftIcon: 'debug-alt',
        })),
        ...store.launchCompounds.map((c) => ({
          id: c.name,
          label: c.name,
          description: t('Compound'),
          leftIcon: 'layers',
        })),
      ];
      if (items.length === 0) {
        await startOrContinue(false);
        return;
      }
      const picked = await pickFromPalette(t('Select launch configuration to debug'), items);
      if (!picked) return;
      store.setSelectedConfigName(picked.id);
      await debugSessionManager.startDebugging(workspaceFolder, picked.id, {
        allConfigs: store.launchConfigurations,
        compounds: store.launchCompounds,
      });
    },
    { title: t('Select and Start Debugging'), category: t('Debug'), icon: 'debug-alt' },
  );

  commands.registerCommand(
    'workbench.action.debug.continue',
    async () => {
      await debugSessionManager.getActiveSession()?.continue();
    },
    { title: t('Continue'), category: t('Debug'), icon: 'debug-continue' },
  );

  commands.registerCommand(
    'workbench.action.debug.pause',
    async () => {
      await debugSessionManager.getActiveSession()?.pause();
    },
    { title: t('Pause'), category: t('Debug'), icon: 'debug-pause' },
  );

  commands.registerCommand(
    'workbench.action.debug.stepOver',
    async () => {
      await debugSessionManager.getActiveSession()?.stepOver();
    },
    { title: t('Step Over'), category: t('Debug'), icon: 'debug-step-over' },
  );

  commands.registerCommand(
    'workbench.action.debug.stepInto',
    async () => {
      await debugSessionManager.getActiveSession()?.stepInto();
    },
    { title: t('Step Into'), category: t('Debug'), icon: 'debug-step-into' },
  );

  commands.registerCommand(
    'workbench.action.debug.stepOut',
    async () => {
      await debugSessionManager.getActiveSession()?.stepOut();
    },
    { title: t('Step Out'), category: t('Debug'), icon: 'debug-step-out' },
  );

  commands.registerCommand(
    'workbench.action.debug.stepBack',
    async () => {
      await debugSessionManager.getActiveSession()?.stepBack();
    },
    { title: t('Step Back'), category: t('Debug'), icon: 'debug-step-back' },
  );

  commands.registerCommand(
    'workbench.action.debug.reverseContinue',
    async () => {
      await debugSessionManager.getActiveSession()?.reverseContinue();
    },
    { title: t('Reverse Continue'), category: t('Debug'), icon: 'debug-reverse-continue' },
  );

  commands.registerCommand(
    'workbench.action.debug.restart',
    async () => {
      await debugSessionManager.restartSession();
    },
    { title: t('Restart'), category: t('Debug'), icon: 'debug-restart' },
  );

  commands.registerCommand(
    'workbench.action.debug.stop',
    async () => {
      await debugSessionManager.stopDebugging();
    },
    { title: t('Stop'), category: t('Debug'), icon: 'debug-stop' },
  );

  commands.registerCommand(
    'workbench.action.debug.disconnect',
    async () => {
      await debugSessionManager.stopDebugging();
    },
    { title: t('Disconnect'), category: t('Debug'), icon: 'debug-disconnect' },
  );

  commands.registerCommand(
    'workbench.action.debug.configure',
    async () => openOrCreateLaunchJson(),
    { title: t('Open launch.json'), category: t('Debug'), icon: 'gear' },
  );

  commands.registerCommand(
    'workbench.view.debug',
    () => openDebugSidebar(),
    { title: t('Focus on Run and Debug View'), category: t('View'), icon: 'debug-alt' },
  );

  commands.registerCommand(
    'workbench.debug.action.toggleRepl',
    () => {
      const termis = useTermisStore.getState();
      if (termis.isOpen && !termis.isMinimized && termis.activeView === 'debug-console') {
        termis.closePanel();
      } else {
        termis.openTermis('debug-console', 'auto');
      }
    },
    { title: t('Toggle Debug Console'), category: t('Debug'), icon: 'debug-console' },
  );

  commands.registerCommand(
    'editor.debug.action.toggleBreakpoint',
    () => {
      const { filePath, line } = getActiveFileContext();
      if (!filePath) return;
      const lineText = getActiveMonoEditor()?.getModel?.()?.getLineContent?.(line);
      const allowEverywhere = Boolean(
        useSettingsStore.getState().settings['debug.allowBreakpointsEverywhere'],
      );
      const hasExisting = debugSessionManager.breakpoints
        .getSourceBreakpoints(filePath)
        .some((b) => b.line === line);
      if (
        !hasExisting &&
        !canToggleSourceBreakpoint(filePath, line, lineText, allowEverywhere)
      ) {
        return;
      }
      debugSessionManager.breakpoints.toggleSourceBreakpoint(filePath, line);
    },
    { title: t('Toggle Breakpoint'), category: t('Debug'), icon: 'debug-breakpoint' },
  );

  commands.registerCommand(
    'editor.debug.action.toggleInlineBreakpoint',
    () => {
      const { filePath, line, column } = getActiveFileContext();
      if (!filePath) return;
      const lineText = getActiveMonoEditor()?.getModel?.()?.getLineContent?.(line);
      const allowEverywhere = Boolean(
        useSettingsStore.getState().settings['debug.allowBreakpointsEverywhere'],
      );
      const hasExisting = debugSessionManager.breakpoints
        .getSourceBreakpoints(filePath)
        .some((b) => b.line === line && b.column === column);
      if (
        !hasExisting &&
        !canToggleSourceBreakpoint(filePath, line, lineText, allowEverywhere)
      ) {
        return;
      }
      debugSessionManager.breakpoints.toggleSourceBreakpoint(filePath, line, column);
    },
    { title: t('Inline Breakpoint'), category: t('Debug'), icon: 'debug-breakpoint' },
  );

  commands.registerCommand(
    'editor.debug.action.conditionalBreakpoint',
    async () => {
      const { filePath, line } = getActiveFileContext();
      if (!filePath) return;
      const lineText = getActiveMonoEditor()?.getModel?.()?.getLineContent?.(line);
      const allowEverywhere = Boolean(
        useSettingsStore.getState().settings['debug.allowBreakpointsEverywhere'],
      );
      if (!canToggleSourceBreakpoint(filePath, line, lineText, allowEverywhere)) {
        return;
      }
      const cond = await promptInputFromPalette(
        t('Break when expression evaluates to true (e.g. i > 10)'),
      );
      if (cond === undefined) return;
      debugSessionManager.breakpoints.addSourceBreakpoint({ filePath, line, condition: cond });
    },
    { title: t('Add Conditional Breakpoint...'), category: t('Debug'), icon: 'debug-breakpoint-conditional' },
  );

  commands.registerCommand(
    'editor.debug.action.addLogPoint',
    async () => {
      const { filePath, line } = getActiveFileContext();
      if (!filePath) return;
      const lineText = getActiveMonoEditor()?.getModel?.()?.getLineContent?.(line);
      const allowEverywhere = Boolean(
        useSettingsStore.getState().settings['debug.allowBreakpointsEverywhere'],
      );
      if (!canToggleSourceBreakpoint(filePath, line, lineText, allowEverywhere)) {
        return;
      }
      const msg = await promptInputFromPalette(
        t('Message to log when hit, expressions in {curly braces}'),
      );
      if (msg === undefined) return;
      debugSessionManager.breakpoints.addSourceBreakpoint({ filePath, line, logMessage: msg });
    },
    { title: t('Add Logpoint...'), category: t('Debug'), icon: 'debug-breakpoint-log' },
  );

  commands.registerCommand(
    'editor.debug.action.runToCursor',
    async () => {
      const session = debugSessionManager.getActiveSession();
      const { filePath, line } = getActiveFileContext();
      if (!session || !filePath) return;
      await session.runToCursor(filePath, line);
    },
    { title: t('Run to Cursor'), category: t('Debug'), icon: 'debug-continue' },
  );

  commands.registerCommand(
    'editor.debug.action.selectionToWatch',
    () => {
      const editor = getActiveMonoEditor();
      const sel = editor?.getSelection?.();
      const model = editor?.getModel?.();
      const text = sel && model ? model.getValueInRange?.(sel)?.trim() : '';
      if (!text) return;
      debugSessionManager.watches.add(text);
      void debugSessionManager.evaluateAllWatches();
    },
    { title: t('Add to Watch'), category: t('Debug'), icon: 'eye' },
  );

  commands.registerCommand(
    'editor.debug.action.selectionToRepl',
    async () => {
      const editor = getActiveMonoEditor();
      const sel = editor?.getSelection?.();
      const model = editor?.getModel?.();
      const text = sel && model ? model.getValueInRange?.(sel)?.trim() : '';
      if (!text) return;
      useTermisStore.getState().openTermis('debug-console', 'auto');
      await debugSessionManager.evaluateRepl(text);
    },
    { title: t('Evaluate in Debug Console'), category: t('Debug'), icon: 'debug-console' },
  );

  commands.registerCommand(
    'workbench.debug.viewlet.action.removeAllBreakpoints',
    () => {
      debugSessionManager.breakpoints.removeAllBreakpoints();
    },
    { title: t('Remove All Breakpoints'), category: t('Debug'), icon: 'close-all' },
  );

  commands.registerCommand(
    'workbench.debug.viewlet.action.toggleBreakpointsActivatedAction',
    () => {
      const bm = debugSessionManager.breakpoints;
      bm.setAllMuted(!bm.isAllMuted());
    },
    { title: t('Toggle Activate Breakpoints'), category: t('Debug'), icon: 'activate-breakpoints' },
  );

  commands.registerCommand(
    'workbench.action.debug.openResolvedConfig',
    async () => {
      const store = useDebugStore.getState();
      const workspaceFolder = useExplorerStore.getState().workspacePath || undefined;
      const { filePath, line } = getActiveFileContext();
      const activeSession = debugSessionManager.getActiveSession();

      let rawConfig: DebugConfiguration | undefined = selectBestDefaultLaunchConfig(
        store.launchConfigurations,
        store.selectedConfigName,
        Boolean(filePath),
        store.selectedConfigIsExplicit,
      );

      if (!rawConfig && activeSession) {
        rawConfig = activeSession.configuration;
      }

      if (!rawConfig) {
        useNotificationStore.getState().addNotification({
          type: 'info',
          title: t('No Launch Configuration'),
          message: t('Open a launch.json or start debugging to inspect a resolved configuration.'),
          source: t('Debug'),
        });
        return;
      }

      const subResult = await debugSessionManager.configurations.substituteVariablesWithResult(
        rawConfig,
        {
          workspaceFolder,
          activeFile: filePath,
          lineNumber: line,
          getSetting: (k) => useSettingsStore.getState().settings[k],
          inputs: store.launchInputs,
        },
      );

      const payload = JSON.stringify(
        {
          configuration: subResult.config,
          unresolved: subResult.unresolved,
          cancelled: Boolean(subResult.cancelled),
        },
        null,
        2,
      );
      const virtualPath = 'debug-resolved://launch.resolved.json';
      useEditorViewStateStore.getState().updateViewState(virtualPath, {
        content: `${payload}\n`,
        isDirty: false,
      });
      useTabStore.getState().addTab({
        id: virtualPath,
        type: 'code',
        title: 'launch.resolved.json',
        filePath: virtualPath,
        readOnly: true,
      });
    },
    { title: t('Debug: Open Resolved Configuration'), category: t('Debug'), icon: 'debug-alt' },
  );

  commands.registerCommand(
    'workbench.action.manageWorkspaceTrust',
    async () => {
      const workspaceFolder = useExplorerStore.getState().workspacePath || undefined;
      const currentlyTrusted = isWorkspaceTrusted(workspaceFolder);
      const items: QuickPickItem[] = [
        {
          id: 'trust',
          label: t('Trust Folder'),
          description: currentlyTrusted ? t('Current') : undefined,
          inlineDetail: workspaceFolder || t('Workspace'),
          leftIcon: 'shield',
        },
        {
          id: 'restrict',
          label: t('Restrict Folder (Restricted Mode)'),
          description: !currentlyTrusted ? t('Current') : undefined,
          inlineDetail: t('Require confirmation before running debuggers or terminal commands.'),
          leftIcon: 'lock',
        },
      ];
      const picked = await pickFromPalette(
        workspaceFolder
          ? t('Manage Workspace Trust ({0})', workspaceFolder.split('/').pop() || workspaceFolder)
          : t('Manage Workspace Trust'),
        items,
      );
      if (!picked) return;
      const trusted = picked.id === 'trust';
      setWorkspaceTrusted(workspaceFolder, trusted);
      useNotificationStore.getState().addNotification({
        type: 'info',
        title: t('Workspace Trust Updated'),
        message: trusted
          ? t('Workspace is now trusted.')
          : t('Workspace is now in Restricted Mode.'),
        source: t('Security'),
      });
    },
    { title: t('Manage Workspace Trust'), category: t('Workspaces'), icon: 'shield' },
  );
}
