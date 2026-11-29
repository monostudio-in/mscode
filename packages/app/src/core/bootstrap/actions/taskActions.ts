// src/core/bootstrap/actions/taskActions.ts
// Command Palette actions for `.mscode/tasks.json`, workspace settings, and recommended extensions.

import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { usePaletteStore } from '@/store/paletteStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useTabStore } from '@/store/tabStore';
import { toast } from '@/store/toastStore';
import { workspaceTasksService } from '@/core/services/workspaceTasksService';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import type { WorkspaceTaskDefinition } from '@/core/services/workspaceConfigService';

function openTaskPicker(
  placeholder: string,
  tasks: WorkspaceTaskDefinition[],
  allowConfigure = true,
): void {
  const items: Array<{
    id: string;
    label: string;
    description?: string;
    detail?: string;
    leftIcon: string;
    onSelect: () => void;
  }> = tasks.map((task, idx) => {
    const runtimeLabel = task.options?.execType === 'native' ? 'native' : 'alpine';
    const sourceBadge = task.source === 'npm' ? 'package.json' : 'tasks.json';
    return {
      id: `task:${idx}:${task.label}`,
      label: task.label,
      description: `${sourceBadge} · ${runtimeLabel}`,
      detail: task.detail || [task.command, ...(task.args ?? [])].filter(Boolean).join(' '),
      leftIcon: task.source === 'npm' ? 'package' : 'terminal',
      onSelect: () => {
        void workspaceTasksService.runTask(task);
      },
    };
  });

  if (allowConfigure) {
    items.push({
      id: 'task:configure',
      label: 'Configure Tasks (.mscode/tasks.json)...',
      description: 'Edit or create workspace tasks.json',
      leftIcon: 'gear',
      onSelect: () => {
        void workspaceTasksService.configureTasksJson();
      },
    });
  }

  usePaletteStore.getState().openQuickPick(
    placeholder,
    items as any,
    (sel: any) => sel?.onSelect?.(),
  );
}

export function registerTaskActions(): void {
  commands.registerCommand(
    'workbench.action.tasks.runTask',
    async () => {
      const ws = useExplorerStore.getState().workspacePath;
      if (!ws) {
        toast('Open a workspace folder to run tasks.', { icon: 'warning' });
        return;
      }
      const tasks = await workspaceTasksService.listAllTasks(ws);
      openTaskPicker('Select the task to run...', tasks, true);
    },
    { title: 'Tasks: Run Task', category: 'Tasks', icon: 'play' },
  );

  commands.registerCommand(
    'workbench.action.tasks.build',
    async () => {
      const ws = useExplorerStore.getState().workspacePath;
      if (!ws) {
        toast('Open a workspace folder to run a build task.', { icon: 'warning' });
        return;
      }
      const { defaultTask, candidates } = await workspaceTasksService.findDefaultGroupTask('build', ws);
      if (defaultTask) {
        await workspaceTasksService.runTask(defaultTask, ws);
        return;
      }
      if (candidates.length > 0) {
        openTaskPicker('Select the build task to run...', candidates, true);
        return;
      }
      const all = await workspaceTasksService.listAllTasks(ws);
      openTaskPicker('No build task configured. Select a task or configure tasks.json...', all, true);
    },
    { title: 'Tasks: Run Build Task', category: 'Tasks', icon: 'tools', shortcut: 'Ctrl+Shift+B' },
  );

  commands.registerCommand(
    'workbench.action.tasks.test',
    async () => {
      const ws = useExplorerStore.getState().workspacePath;
      if (!ws) {
        toast('Open a workspace folder to run a test task.', { icon: 'warning' });
        return;
      }
      const { defaultTask, candidates } = await workspaceTasksService.findDefaultGroupTask('test', ws);
      if (defaultTask) {
        await workspaceTasksService.runTask(defaultTask, ws);
        return;
      }
      if (candidates.length > 0) {
        openTaskPicker('Select the test task to run...', candidates, true);
        return;
      }
      const all = await workspaceTasksService.listAllTasks(ws);
      openTaskPicker('No test task configured. Select a task or configure tasks.json...', all, true);
    },
    { title: 'Tasks: Run Test Task', category: 'Tasks', icon: 'beaker' },
  );

  commands.registerCommand(
    'workbench.action.tasks.reRunTask',
    async () => {
      const last = workspaceTasksService.getLastTask();
      if (!last) {
        await commands.executeCommand('workbench.action.tasks.runTask');
        return;
      }
      await workspaceTasksService.runTask(last);
    },
    { title: 'Tasks: Re-run Last Task', category: 'Tasks', icon: 'refresh' },
  );

  commands.registerCommand(
    'workbench.action.tasks.terminate',
    () => {
      const running = workspaceTasksService.getRunningTasks();
      if (running.length === 0) {
        toast('No running workspace tasks.', { icon: 'info' });
        return;
      }
      const items = [
        ...running.map((t) => ({
          id: `kill:${t.id}`,
          label: t.label,
          description: `${t.execType} · ${t.runner}`,
          detail: t.command,
          leftIcon: 'debug-stop' as const,
          onSelect: () => workspaceTasksService.terminateTask(t.id),
        })),
        {
          id: 'kill:all',
          label: 'Terminate All Running Tasks',
          description: `${running.length} active`,
          leftIcon: 'trash' as const,
          onSelect: () => {
            const count = workspaceTasksService.terminateAllTasks();
            toast(`Terminated ${count} task(s).`, { icon: 'debug-stop' });
          },
        },
      ];

      usePaletteStore.getState().openQuickPick(
        'Select a running task to terminate...',
        items as any,
        (sel: any) => sel?.onSelect?.(),
      );
    },
    { title: 'Tasks: Terminate Task', category: 'Tasks', icon: 'debug-stop' },
  );

  commands.registerCommand(
    'workbench.action.tasks.configureTaskRunner',
    async () => {
      await workspaceTasksService.configureTasksJson();
    },
    { title: 'Tasks: Configure Task', category: 'Tasks', icon: 'gear' },
  );

  commands.registerCommand(
    'workbench.action.tasks.showTasks',
    () => {
      const running = workspaceTasksService.getRunningTasks();
      if (running.length === 0) {
        toast('No tasks are currently running.', { icon: 'info' });
        return;
      }
      usePaletteStore.getState().openQuickPick(
        `Running Tasks (${running.length})`,
        running.map((t) => ({
          id: `running:${t.id}`,
          label: t.label,
          description: `${t.execType} · ${t.runner}`,
          detail: t.command,
          leftIcon: 'terminal' as const,
          onSelect: () => workspaceTasksService.terminateTask(t.id),
        })) as any,
        (sel: any) => sel?.onSelect?.(),
      );
    },
    { title: 'Tasks: Show Running Tasks', category: 'Tasks', icon: 'list-flat' },
  );

  commands.registerCommand(
    'workbench.action.openWorkspaceSettingsFile',
    async () => {
      const ws = useExplorerStore.getState().workspacePath;
      if (!ws) {
        toast('Open a workspace folder first.', { icon: 'warning' });
        return;
      }
      const { settings, workspaceOverrides } = useSettingsStore.getState();
      const folderName = workspaceConfigService.getConfigFolderName(settings);
      const filePath = await workspaceConfigService.writeWorkspaceSettings(ws, workspaceOverrides, {
        folderName,
        ignoreLocal: settings['workbench.workspace.gitignoreLocal'] !== false,
        ignoreConfigFolder: Boolean(settings['workbench.workspace.gitignoreConfigFolder']),
      });
      useExplorerStore.getState().triggerRefresh();
      useTabStore.getState().addTab({
        id: filePath,
        type: 'code',
        title: 'settings.json',
        filePath,
      });
    },
    { title: 'Preferences: Open Workspace Settings (JSON)', category: 'Preferences', icon: 'json' },
  );

  commands.registerCommand(
    'workbench.extensions.showRecommendedExtensions',
    async () => {
      const ws = useExplorerStore.getState().workspacePath;
      if (!ws) {
        toast('Open a workspace folder first.', { icon: 'warning' });
        return;
      }
      const folderName = workspaceConfigService.getConfigFolderName(useSettingsStore.getState().settings);
      const extCfg = await workspaceConfigService.readWorkspaceExtensions(ws, folderName);
      const recs = extCfg.recommendations ?? [];
      const items = [
        ...recs.map((id) => ({
          id: `rec:${id}`,
          label: id,
          description: 'Recommended in .mscode/extensions.json',
          leftIcon: 'extensions' as const,
          onSelect: () => {
            toast(`Recommended extension: ${id}`, { icon: 'extensions' });
          },
        })),
        {
          id: 'rec:configure',
          label: 'Configure Recommended Extensions (.mscode/extensions.json)...',
          description: 'Edit workspace extension recommendations',
          leftIcon: 'gear' as const,
          onSelect: async () => {
            const settings = useSettingsStore.getState().settings;
            const path = await workspaceConfigService.writeWorkspaceExtensions(
              ws,
              {
                recommendations: recs,
                unwantedRecommendations: extCfg.unwantedRecommendations,
              },
              {
                folderName,
                ignoreLocal: settings['workbench.workspace.gitignoreLocal'] !== false,
                ignoreConfigFolder: Boolean(settings['workbench.workspace.gitignoreConfigFolder']),
              },
            );
            useExplorerStore.getState().triggerRefresh();
            useTabStore.getState().addTab({
              id: path,
              type: 'code',
              title: 'extensions.json',
              filePath: path,
            });
          },
        },
      ];

      usePaletteStore.getState().openQuickPick(
        recs.length > 0
          ? `Workspace Recommended Extensions (${recs.length})`
          : 'No recommended extensions configured yet',
        items as any,
        (sel: any) => sel?.onSelect?.(),
      );
    },
    { title: 'Extensions: Show Workspace Recommended Extensions', category: 'Extensions', icon: 'extensions' },
  );
}
