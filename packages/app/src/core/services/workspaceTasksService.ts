// src/core/services/workspaceTasksService.ts
// Full VS Code-style `tasks.json` execution engine wired to MS Code's Alpine (`proot`) &
// Native terminal backends, TaskManager / TasksPanel, OutputPanel, and Command Palette.

import { fs } from '@/core/fileSystem';
import {
  workspaceConfigService,
  type WorkspaceTaskDefinition,
  type WorkspaceTasksConfig,
} from '@/core/services/workspaceConfigService';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useTabStore } from '@/store/tabStore';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useTerminalStore } from '@/features/termis/components/terminal/store/terminalStore';
import { terminalProcessRegistry } from '@/features/termis/components/terminal/core/TerminalRegistry';
import { TERMINAL_CONFIG } from '@/features/termis/components/terminal';
import { taskManager } from '@/core/extensionAPI/tasks/taskManager';
import { ensureTerminalEnvironmentReady } from '@/features/termis/components/terminal/core/terminalSetupManager';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import { toast } from '@/store/toastStore';
import { projectAnalyticsService } from '@/core/services/projectAnalyticsService';

export interface RunningWorkspaceTask {
  id: string;
  label: string;
  command: string;
  execType: 'proot' | 'native';
  runner: 'terminal' | 'background';
  startedAt: number;
  terminalId?: string;
  kill: () => void;
}

const runningTasks = new Map<string, RunningWorkspaceTask>();
let lastExecutedTask: WorkspaceTaskDefinition | null = null;
const dedicatedTerminalByLabel = new Map<string, string>();
let sharedTaskTerminalId: string | null = null;

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '');
}

function getDefaultExecType(): 'proot' | 'native' {
  const s = useSettingsStore.getState().settings;
  const configured = s['terminal.integrated.defaultRuntime'] ?? s['terminal.integrated.execMode'];
  if (configured === 'native') return 'native';
  if (configured === 'proot' || configured === 'alpine') return 'proot';
  return TERMINAL_CONFIG.DEFAULT_EXEC_MODE === 'native' ? 'native' : 'proot';
}

function isBuildGroup(group?: WorkspaceTaskDefinition['group']): { match: boolean; isDefault: boolean } {
  if (group === 'build') return { match: true, isDefault: false };
  if (group && typeof group === 'object' && group.kind === 'build') {
    return { match: true, isDefault: Boolean(group.isDefault) };
  }
  return { match: false, isDefault: false };
}

function isTestGroup(group?: WorkspaceTaskDefinition['group']): { match: boolean; isDefault: boolean } {
  if (group === 'test') return { match: true, isDefault: false };
  if (group && typeof group === 'object' && group.kind === 'test') {
    return { match: true, isDefault: Boolean(group.isDefault) };
  }
  return { match: false, isDefault: false };
}

/**
 * Resolves VS Code task variables (`${workspaceFolder}`, `${file}`, `${fileBasename}`, etc.).
 */
export function resolveTaskVariables(input: string, workspacePath: string | null): string {
  if (!input || !input.includes('${')) return input;

  const ws = workspacePath ? normalizePath(workspacePath) : '';
  const wsBase = ws ? ws.split('/').pop() || '' : '';

  const { tabs, activeTabId } = useTabStore.getState();
  const activeTab = tabs.find((t) => t.id === activeTabId);
  const filePath =
    activeTab?.filePath && !activeTab.filePath.startsWith('untitled') && !activeTab.filePath.startsWith('mscode://')
      ? normalizePath(activeTab.filePath)
      : '';
  const fileBasename = filePath ? filePath.split('/').pop() || '' : '';
  const dotIdx = fileBasename.lastIndexOf('.');
  const fileExtname = dotIdx > 0 ? fileBasename.slice(dotIdx) : '';
  const fileBasenameNoExtension = dotIdx > 0 ? fileBasename.slice(0, dotIdx) : fileBasename;
  const fileDirname = filePath && filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '';
  const relativeFile =
    ws && filePath && filePath.startsWith(`${ws}/`) ? filePath.slice(ws.length + 1) : fileBasename;

  const editor = useActiveEditorStore.getState().activeEditor;
  let lineNumber = '1';
  let selectedText = '';
  try {
    const pos = editor?.getPosition?.();
    if (pos?.lineNumber) lineNumber = String(pos.lineNumber);
    const sel = editor?.getSelection?.();
    if (sel && editor?.getModel?.()) {
      selectedText = editor.getModel()!.getValueInRange(sel) || '';
    }
  } catch {
    /* ignore */
  }

  const vars: Record<string, string> = {
    workspaceFolder: ws,
    workspaceFolderBasename: wsBase,
    file: filePath,
    fileBasename,
    fileBasenameNoExtension,
    fileDirname,
    fileExtname,
    relativeFile,
    lineNumber,
    selectedText,
    pathSeparator: '/',
  };

  return input.replace(/\$\{([^}]+)\}/g, (full, key: string) => {
    if (key in vars) return vars[key]!;
    if (key.startsWith('config:')) {
      const settingKey = key.slice('config:'.length);
      const val = useSettingsStore.getState().settings[settingKey];
      return val !== undefined ? String(val) : '';
    }
    return full;
  });
}

function shellQuoteIfNeeded(arg: string): string {
  if (/^[a-zA-Z0-9_./:=+-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

function buildShellCommand(task: WorkspaceTaskDefinition, workspacePath: string | null): string {
  let cmd = task.command ? resolveTaskVariables(task.command, workspacePath) : '';
  if (task.type === 'npm' && cmd && !cmd.startsWith('npm ')) {
    cmd = `npm run ${cmd}`;
  }
  const args = (task.args ?? []).map((a) =>
    shellQuoteIfNeeded(resolveTaskVariables(String(a), workspacePath)),
  );

  const envPrefix = task.options?.env
    ? Object.entries(task.options.env)
        .map(([k, v]) => `${k}=${shellQuoteIfNeeded(resolveTaskVariables(String(v), workspacePath))}`)
        .join(' ')
    : '';

  const fullCmd = [envPrefix, cmd, ...args].filter(Boolean).join(' ').trim();
  return fullCmd;
}

async function waitForTerminalProcess(terminalId: string, timeoutMs = 4500): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (terminalProcessRegistry.get(terminalId)) {
      const inst = useTerminalStore.getState().instances.find((i) => i.id === terminalId);
      if (inst && inst.status === 'ready') return true;
      // Even if still initializing, wait a brief grace period once registered
      if (Date.now() - start > 650) return true;
    }
    await new Promise((r) => setTimeout(r, 90));
  }
  return Boolean(terminalProcessRegistry.get(terminalId));
}

export const workspaceTasksService = {
  /**
   * Reads `.mscode/tasks.json` AND auto-detects scripts from `<workspace>/package.json`.
   */
  async listAllTasks(workspacePath?: string | null): Promise<WorkspaceTaskDefinition[]> {
    const ws = workspacePath ?? useExplorerStore.getState().workspacePath;
    if (!ws) return [];

    const folderName = workspaceConfigService.getConfigFolderName(useSettingsStore.getState().settings);
    const config = await workspaceConfigService.readWorkspaceTasks(ws, folderName);
    const defined: WorkspaceTaskDefinition[] = (config?.tasks ?? []).map((t) => ({
      ...t,
      source: 'workspace' as const,
    }));

    // Auto-detect npm scripts from package.json
    const autoDetected: WorkspaceTaskDefinition[] = [];
    try {
      const pkgRaw = await fs.readFile(`${normalizePath(ws)}/package.json`);
      const pkg = JSON.parse(pkgRaw) as { scripts?: Record<string, string> };
      if (pkg?.scripts && typeof pkg.scripts === 'object') {
        const existingLabels = new Set(defined.map((t) => t.label.toLowerCase()));
        for (const [scriptName, scriptCmd] of Object.entries(pkg.scripts)) {
          const label = `npm: ${scriptName}`;
          if (existingLabels.has(label.toLowerCase())) continue;
          const lower = scriptName.toLowerCase();
          autoDetected.push({
            label,
            type: 'shell',
            command: `npm run ${scriptName}`,
            detail: scriptCmd,
            group:
              lower === 'build'
                ? { kind: 'build', isDefault: false }
                : lower === 'test'
                  ? { kind: 'test', isDefault: false }
                  : undefined,
            options: { execType: getDefaultExecType(), runner: 'terminal' },
            source: 'npm',
          });
        }
      }
    } catch {
      // No package.json — totally fine
    }

    return [...defined, ...autoDetected];
  },

  async findDefaultGroupTask(
    kind: 'build' | 'test',
    workspacePath?: string | null,
  ): Promise<{ defaultTask: WorkspaceTaskDefinition | null; candidates: WorkspaceTaskDefinition[] }> {
    const all = await this.listAllTasks(workspacePath);
    const checker = kind === 'build' ? isBuildGroup : isTestGroup;
    const candidates: WorkspaceTaskDefinition[] = [];
    let defaultTask: WorkspaceTaskDefinition | null = null;

    for (const task of all) {
      const res = checker(task.group);
      if (res.match) {
        candidates.push(task);
        if (res.isDefault && !defaultTask) defaultTask = task;
      }
    }
    if (!defaultTask && candidates.length === 1) {
      defaultTask = candidates[0]!;
    }
    return { defaultTask, candidates };
  },

  getLastTask(): WorkspaceTaskDefinition | null {
    return lastExecutedTask;
  },

  getRunningTasks(): RunningWorkspaceTask[] {
    return Array.from(runningTasks.values());
  },

  terminateTask(taskId: string): boolean {
    const t = runningTasks.get(taskId);
    if (!t) return false;
    try {
      t.kill();
    } catch {
      /* ignore */
    }
    runningTasks.delete(taskId);
    toast(`Terminated task: ${t.label}`, { icon: 'debug-stop' });
    return true;
  },

  terminateAllTasks(): number {
    const list = Array.from(runningTasks.values());
    for (const t of list) {
      try {
        t.kill();
      } catch {
        /* ignore */
      }
      runningTasks.delete(t.id);
    }
    return list.length;
  },

  /**
   * Runs a workspace task (including recursive `dependsOn` in sequence or parallel).
   */
  async runTask(
    task: WorkspaceTaskDefinition,
    workspacePath?: string | null,
    visited = new Set<string>(),
  ): Promise<{ exitCode: number }> {
    const ws = workspacePath ?? useExplorerStore.getState().workspacePath;
    if (visited.has(task.label)) {
      return { exitCode: 0 }; // Cycle guard
    }
    visited.add(task.label);

    // 1. Execute dependencies first (`dependsOn`)
    if (task.dependsOn) {
      const depLabels = Array.isArray(task.dependsOn) ? task.dependsOn : [task.dependsOn];
      const allTasks = await this.listAllTasks(ws);
      const depTasks = depLabels
        .map((lbl) => allTasks.find((t) => t.label === lbl))
        .filter((t): t is WorkspaceTaskDefinition => Boolean(t));

      if (task.dependsOrder === 'parallel') {
        await Promise.all(depTasks.map((dt) => this.runTask(dt, ws, new Set(visited))));
      } else {
        for (const dt of depTasks) {
          const res = await this.runTask(dt, ws, new Set(visited));
          if (res.exitCode !== 0) {
            return res;
          }
        }
      }
    }

    lastExecutedTask = task;

    const fullCommand = buildShellCommand(task, ws);
    if (!fullCommand) {
      // Compound task with dependsOn only
      return { exitCode: 0 };
    }

    const cwd = task.options?.cwd
      ? resolveTaskVariables(task.options.cwd, ws)
      : ws || '/storage/emulated/0';
    const execType: 'proot' | 'native' = task.options?.execType ?? getDefaultExecType();
    const runner: 'terminal' | 'background' = task.options?.runner ?? 'terminal';
    const presentation = task.presentation ?? {};

    // Record privacy-sanitized command analytics (only active if user opted in)
    void projectAnalyticsService.recordTerminalCommand(fullCommand, execType, ws);

    const { hasCompletedTerminalOnboarding, waitForTerminalOnboarding } = await import(
      '@/features/termis/components/terminal/onboarding/terminalOnboardingStore'
    );
    if (!hasCompletedTerminalOnboarding()) {
      await waitForTerminalOnboarding();
    }

    const { requestCommandPermission } = await import('@/core/security/terminalCommandPermissionStore');
    const permitted = await requestCommandPermission(fullCommand, {
      source: 'task',
      sourceLabel: task.label,
      execType,
    });
    if (!permitted) {
      const outputStore = useOutputStore.getState();
      const channelName = `Task: ${task.label}`;
      outputStore.createChannel(channelName);
      outputStore.appendLog(channelName, `\n[EACCES] Task "${task.label}" cancelled by user permission policy.\n`);
      return { exitCode: 126 };
    }

    // 2. Background execution via taskManager (streams to OutputPanel & TasksPanel)
    if (runner === 'background') {
      const channelName = `Task: ${task.label}`;
      const outputStore = useOutputStore.getState();
      outputStore.createChannel(channelName);
      if (presentation.clear) {
        outputStore.clearChannel?.(channelName);
      }
      outputStore.appendLog(channelName, `> Executing task (${execType}): ${fullCommand}\n\n`);

      if (presentation.reveal !== 'never') {
        const termis = useTermisStore.getState();
        if (!termis.isOpen) termis.openPanel();
        termis.setActiveView('output');
        outputStore.setActiveChannel?.(channelName);
      }

      const setupRes = await ensureTerminalEnvironmentReady({
        runtime: execType,
        onLog: (line) => outputStore.appendLog(channelName, `[Setup] ${line}\n`),
      });
      if (!setupRes.ok) {
        outputStore.appendLog(
          channelName,
          `\n[Terminal Setup Failed] ${setupRes.error || 'Environment is not ready.'}\n`,
        );
        return { exitCode: 1 };
      }

      const taskRunId = `bg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const { result, kill } = taskManager.execute(fullCommand, cwd, () => {}, channelName, execType);

      runningTasks.set(taskRunId, {
        id: taskRunId,
        label: task.label,
        command: fullCommand,
        execType,
        runner: 'background',
        startedAt: Date.now(),
        kill,
      });

      const res = await result;
      runningTasks.delete(taskRunId);
      outputStore.appendLog(channelName, `\n> Task "${task.label}" exited with code ${res.exitCode}.\n`);
      return res;
    }

    // 3. Interactive Terminal execution (Alpine proot or Native terminal tab)
    const termisStore = useTermisStore.getState();
    if (presentation.reveal !== 'never') {
      if (!termisStore.isOpen) termisStore.openPanel();
      termisStore.setActiveView('terminal');
    }

    const terminalStore = useTerminalStore.getState();
    const panelMode = presentation.panel ?? 'shared';
    let targetTerminalId: string | null = null;

    if (panelMode === 'shared' && sharedTaskTerminalId) {
      const existing = terminalStore.instances.find(
        (i) => i.id === sharedTaskTerminalId && i.status !== 'exited' && i.status !== 'error' && i.execMode === execType,
      );
      if (existing) targetTerminalId = existing.id;
    } else if (panelMode === 'dedicated') {
      const prevId = dedicatedTerminalByLabel.get(task.label);
      const existing = prevId
        ? terminalStore.instances.find(
            (i) => i.id === prevId && i.status !== 'exited' && i.status !== 'error' && i.execMode === execType,
          )
        : undefined;
      if (existing) targetTerminalId = existing.id;
    }

    if (!targetTerminalId) {
      const spawnTitle = panelMode === 'shared' ? `Tasks (${execType === 'proot' ? 'Alpine' : 'Native'})` : `Task: ${task.label}`;
      const attempt = terminalStore.requestSpawn(execType, {
        title: spawnTitle,
        workingDir: cwd,
      });

      if (attempt.ok && attempt.id) {
        targetTerminalId = attempt.id;
      } else if (attempt.plan?.toKill && attempt.plan.toKill.length > 0) {
        // Respect exclusive runtime lock by switching gracefully
        const switched = await terminalStore.confirmExclusiveSpawn(execType, {
          title: spawnTitle,
          workingDir: cwd,
        });
        if (switched.ok && switched.id) {
          targetTerminalId = switched.id;
        }
      }

      if (!targetTerminalId) {
        // Fallback: reuse any matching alive terminal or direct createInstance
        const fallback = useTerminalStore
          .getState()
          .instances.find((i) => i.status !== 'exited' && i.status !== 'error');
        targetTerminalId =
          fallback?.id ??
          useTerminalStore.getState().createInstance({
            title: spawnTitle,
            workingDir: cwd,
            execMode: execType,
          });
      }

      if (panelMode === 'shared') sharedTaskTerminalId = targetTerminalId;
      if (panelMode === 'dedicated') dedicatedTerminalByLabel.set(task.label, targetTerminalId);
    }

    useTerminalStore.getState().setActive(targetTerminalId);

    const ready = await waitForTerminalProcess(targetTerminalId);
    const procApi = terminalProcessRegistry.get(targetTerminalId);
    if (!ready || !procApi) {
      toast(`Could not start terminal for task "${task.label}"`, {
        icon: 'error',
      });
      return { exitCode: 1 };
    }

    if (presentation.clear) {
      procApi.clear();
    }

    const cdPrefix =
      cwd && cwd.startsWith('/') && !cwd.startsWith('content:')
        ? `cd ${shellQuoteIfNeeded(cwd)} && `
        : '';
    procApi.write(`${cdPrefix}${fullCommand}\r`);

    const taskRunId = `term_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const capturedTerminalId = targetTerminalId;
    runningTasks.set(taskRunId, {
      id: taskRunId,
      label: task.label,
      command: fullCommand,
      execType,
      runner: 'terminal',
      startedAt: Date.now(),
      terminalId: capturedTerminalId,
      kill: () => {
        try {
          // Send Ctrl+C to interrupt foreground task inside Alpine/Native shell
          terminalProcessRegistry.get(capturedTerminalId)?.write('\x03');
        } catch {
          /* ignore */
        }
      },
    });

    // Auto-prune non-background terminal task marker after 2 minutes so list stays tidy
    if (!task.isBackground) {
      setTimeout(() => {
        runningTasks.delete(taskRunId);
      }, 120_000);
    }

    toast(`Running task: ${task.label}`, { icon: 'play' });
    return { exitCode: 0 };
  },

  /**
   * Lazily creates `.mscode/tasks.json` with a clean Alpine-ready starter template (if missing)
   * and opens it in an editor tab.
   */
  async configureTasksJson(workspacePath?: string | null): Promise<string | null> {
    const ws = workspacePath ?? useExplorerStore.getState().workspacePath;
    if (!ws) {
      toast('Open a workspace folder first to configure tasks.', {
        icon: 'warning',
      });
      return null;
    }

    const settings = useSettingsStore.getState().settings;
    const folderName = workspaceConfigService.getConfigFolderName(settings);
    const tasksPath = workspaceConfigService.getFilePath(ws, 'tasks.json', folderName);

    const existing = await workspaceConfigService.readWorkspaceTasks(ws, folderName);
    if (!existing) {
      const starter: WorkspaceTasksConfig = {
        version: '2.0.0',
        tasks: [
          {
            label: 'Build Project',
            type: 'shell',
            command: 'npm run build',
            group: { kind: 'build', isDefault: true },
            options: {
              execType: getDefaultExecType(),
              runner: 'terminal',
            },
            presentation: {
              reveal: 'always',
              panel: 'shared',
              clear: false,
            },
          },
          {
            label: 'Run Current File (Node)',
            type: 'shell',
            command: 'node',
            args: ['${file}'],
            options: {
              execType: getDefaultExecType(),
              runner: 'terminal',
            },
          },
        ],
      };

      await workspaceConfigService.writeWorkspaceTasks(ws, starter, {
        folderName,
        ignoreLocal: settings['workbench.workspace.gitignoreLocal'] !== false,
        ignoreConfigFolder: Boolean(settings['workbench.workspace.gitignoreConfigFolder']),
      });
      useExplorerStore.getState().triggerRefresh();
    }

    useTabStore.getState().addTab({
      id: tasksPath,
      type: 'code',
      title: 'tasks.json',
      filePath: tasksPath,
    });
    return tasksPath;
  },
};
