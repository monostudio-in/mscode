// src/core/bootstrap/actions/explorerActions.ts
// New file/folder, refresh, open/close folder (with tab retention policy, unsaved guard,
// and `.mscode/` workspace configuration reload), remote
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useTabStore } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useFilePickerStore } from '@/store/filePickerStore';
import { usePaletteStore } from '@/store/paletteStore';
import { useModalStore } from '@/store/modalStore';
import { toast } from '@/store/toastStore';
import { confirmUnsavedBeforeClosing } from '@/core/services/tabCloseGuard';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import { projectAnalyticsService } from '@/core/services/projectAnalyticsService';
import { resolveExplorerTargetParentPath } from '@/features/explorer/utils/explorerTargetPath';
import { useWorkspaceFoldersStore } from '@/features/workspace/workspaceFoldersStore';
import {
  detectFolderOverlap,
  isBroadRootPath,
  normalizeWorkspaceUri,
  resolveFolderForPath,
  type WorkspaceFolder,
} from '@/features/workspace/workspacePathResolver';

type FolderChangeTabMode = 'keepAll' | 'workspaceOnly' | 'closeAll';

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '');
}

function isTabInsideFolder(filePath: string | undefined, folderPath: string | null): boolean {
  if (!filePath || !folderPath) return false;
  const normFile = normalizePath(filePath);
  const normFolder = normalizePath(folderPath);
  return normFile === normFolder || normFile.startsWith(`${normFolder}/`);
}

function resolveFolderChangeMode(): FolderChangeTabMode {
  const settings = useSettingsStore.getState().settings;
  const explicit = settings['workbench.explorer.openFilesOnFolderChange'];
  if (explicit === 'keepAll' || explicit === 'workspaceOnly' || explicit === 'closeAll') {
    return explicit;
  }
  const legacyPreserve = settings['workbench.explorer.preserveOpenFilesOnWorkspaceChange'];
  if (legacyPreserve === false) return 'closeAll';
  return 'keepAll';
}

async function syncWorkspaceContext(nextWorkspacePath: string | null): Promise<void> {
  await useSettingsStore.getState().loadWorkspaceSettings(nextWorkspacePath);
  const folderName = workspaceConfigService.getConfigFolderName(useSettingsStore.getState().settings);
  await workspaceConfigService.loadWorkspaceSnippets(nextWorkspacePath, folderName);
  if (nextWorkspacePath) {
    // Non-blocking project metrics snapshot (only runs if user enabled analytics)
    void projectAnalyticsService.scanAndRecordProjectMetrics(nextWorkspacePath);
  }
}

async function applyFolderChangeTabs(
  nextWorkspacePath: string | null,
  actionContext: string,
): Promise<boolean> {
  const mode = resolveFolderChangeMode();
  const tabStore = useTabStore.getState();
  const currentTabs = tabStore.tabs;

  // 1. Keep All Open Tabs (Default): never close existing tabs on openFolder or closeFolder
  if (mode === 'keepAll') {
    await tabStore.saveTabsToStorage();
    await useEditorViewStateStore.getState().saveToStorage();

    if (currentTabs.length > 0) {
      useTabStore.setState({ currentWorkspacePath: nextWorkspacePath });
      await useTabStore.getState().saveTabsToStorage();
      useEditorViewStateStore.setState({ currentWorkspacePath: nextWorkspacePath });
      await useEditorViewStateStore.getState().saveToStorage();
    } else if (nextWorkspacePath) {
      await useTabStore.getState().initTabs(nextWorkspacePath);
      await useEditorViewStateStore.getState().initViewStates(nextWorkspacePath);
    } else {
      useTabStore.setState({ currentWorkspacePath: null });
      useEditorViewStateStore.setState({ currentWorkspacePath: null });
    }
    return true;
  }

  // 2. Keep Only Files in New Folder (`workspaceOnly`)
  if (mode === 'workspaceOnly') {
    const closingIds = currentTabs
      .filter((t) => {
        if (t.type !== 'code') return false;
        if (!nextWorkspacePath) return true;
        return !isTabInsideFolder(t.filePath, nextWorkspacePath);
      })
      .map((t) => t.id);

    if (closingIds.length > 0) {
      const proceed = await confirmUnsavedBeforeClosing(closingIds, {
        actionContext,
        closeAfterConfirm: false,
      });
      if (!proceed) return false;
    }

    await useTabStore.getState().saveTabsToStorage();
    await useEditorViewStateStore.getState().saveToStorage();

    const keptTabs = useTabStore.getState().tabs.filter((t) => !closingIds.includes(t.id));
    const keptIds = new Set(keptTabs.map((t) => t.id));

    await useTabStore.getState().initTabs(nextWorkspacePath);
    await useEditorViewStateStore.getState().initViewStates(nextWorkspacePath);

    if (keptTabs.length > 0) {
      const restoredTabs = useTabStore.getState().tabs;
      const merged = [
        ...keptTabs,
        ...restoredTabs.filter((t) => !keptIds.has(t.id)),
      ];
      const nextActive = useTabStore.getState().activeTabId ?? merged[0]?.id ?? null;
      useTabStore.setState({
        tabs: merged,
        activeTabId: nextActive,
        currentWorkspacePath: nextWorkspacePath,
      });
      await useTabStore.getState().saveTabsToStorage();
    }
    return true;
  }

  // 3. Close All & Restore Folder Tabs (`closeAll`)
  const allIds = currentTabs.map((t) => t.id);
  if (allIds.length > 0) {
    const proceed = await confirmUnsavedBeforeClosing(allIds, {
      actionContext,
      closeAfterConfirm: false,
    });
    if (!proceed) return false;
  }

  await useTabStore.getState().saveTabsToStorage();
  await useEditorViewStateStore.getState().saveToStorage();

  if (nextWorkspacePath) {
    await useTabStore.getState().initTabs(nextWorkspacePath);
    await useEditorViewStateStore.getState().initViewStates(nextWorkspacePath);
  } else {
    useTabStore.getState().clearTabs();
    useTabStore.setState({ currentWorkspacePath: null });
    useEditorViewStateStore.setState({ currentWorkspacePath: null });
  }
  return true;
}

const resolveCreateTarget = (type: 'newFile' | 'newFolder'): void => {
  const {
    workspacePath,
    selectedItem,
    expandedFolders,
    setInlineAction,
    toggleFolder,
  } = useExplorerStore.getState();

  const targetParentPath = resolveExplorerTargetParentPath(selectedItem, workspacePath);

  setInlineAction({ type, parentPath: targetParentPath, initialValue: '' });

  if (
    workspacePath &&
    targetParentPath !== workspacePath &&
    !expandedFolders.includes(targetParentPath)
  ) {
    toggleFolder(targetParentPath, true);
  }
};

async function addFoldersWithValidation(rawPaths: string[]): Promise<WorkspaceFolder[]> {
  const store = useWorkspaceFoldersStore.getState();
  const accepted: string[] = [];

  for (const rawPath of rawPaths) {
    const normalized = normalizeWorkspaceUri(rawPath);
    if (!normalized) continue;

    // Include already accepted paths from this batch when detecting overlaps
    const existingWithBatch = [
      ...store.folders,
      ...accepted.map((uri, i) => ({
        id: `batch_${i}`,
        uri,
        path: uri.startsWith('content://') ? null : uri,
        name: uri.split('/').filter(Boolean).pop() || 'Folder',
        index: store.folders.length + i,
        kind: (uri.startsWith('content://') ? 'saf' : 'fs') as 'saf' | 'fs',
        capabilities: store.folders[0]?.capabilities ?? {
          fs: true,
          shell: true,
          git: true,
          lsp: true,
          debug: true,
          watch: true,
        },
      })),
    ];

    const overlap = detectFolderOverlap(existingWithBatch, normalized);
    if (overlap.kind === 'duplicate') {
      toast.info(`"${normalized.split('/').filter(Boolean).pop() || normalized}" is already in the workspace.`);
      continue;
    }

    if (overlap.kind === 'parent-of-existing') {
      const conflictNames = overlap.conflicts.map((f) => f.name).join(', ');
      const choice = await useModalStore.getState().showModal({
        title: 'Folder Contains Existing Root',
        message: `"${normalized}" contains folder(s) already in the workspace (${conflictNames}). Add it anyway?`,
        iconName: 'warning',
        buttons: ['Add Anyway', 'Skip'],
      });
      if (choice !== 'Add Anyway') continue;
    } else if (overlap.kind === 'child-of-existing') {
      const conflictNames = overlap.conflicts.map((f) => f.name).join(', ');
      const choice = await useModalStore.getState().showModal({
        title: 'Folder Inside Existing Root',
        message: `"${normalized}" is already inside workspace folder (${conflictNames}). Add it separately?`,
        iconName: 'warning',
        buttons: ['Add Anyway', 'Skip'],
      });
      if (choice !== 'Add Anyway') continue;
    }

    if (isBroadRootPath(normalized)) {
      const choice = await useModalStore.getState().showModal({
        title: 'Large Folder Warning',
        message: `"${normalized}" is a broad storage root and may slow down search and file scanning. Add it anyway?`,
        iconName: 'warning',
        buttons: ['Add Anyway', 'Skip'],
      });
      if (choice !== 'Add Anyway') continue;
    }

    accepted.push(normalized);
  }

  if (accepted.length === 0) return [];

  const { added } = useWorkspaceFoldersStore.getState().addFolders(
    accepted.map((uri) => ({ uri })),
    { activateFirstAdded: store.folders.length === 0 },
  );

  if (added.length > 0) {
    const active = useWorkspaceFoldersStore.getState().getActiveFolder();
    await syncWorkspaceContext(active?.uri ?? added[0]!.uri);
    useExplorerStore.getState().triggerRefresh();
    toast.info(
      added.length === 1
        ? `Added "${added[0]!.name}" to workspace.`
        : `Added ${added.length} folders to workspace.`,
    );
  }
  return added;
}

async function removeFolderWithConfirmation(folderIdOrUri: string): Promise<void> {
  const store = useWorkspaceFoldersStore.getState();
  const target =
    store.getFolderById(folderIdOrUri) ??
    store.folders.find((f) => f.uri === normalizeWorkspaceUri(folderIdOrUri)) ??
    null;
  if (!target) return;

  const allFolders = store.folders;
  const tabStore = useTabStore.getState();
  const closingIds = tabStore.tabs
    .filter((t) => {
      if (t.type !== 'code' || !t.filePath) return false;
      const owner = resolveFolderForPath(allFolders, t.filePath);
      return owner?.folder.id === target.id;
    })
    .map((t) => t.id);

  if (closingIds.length > 0) {
    const proceed = await confirmUnsavedBeforeClosing(closingIds, {
      actionContext: `removing "${target.name}" from the workspace`,
      closeAfterConfirm: false,
    });
    if (!proceed) return;
    const remaining = useTabStore.getState().tabs.filter((t) => !closingIds.includes(t.id));
    const currentActive = useTabStore.getState().activeTabId;
    const nextActive =
      currentActive && remaining.some((t) => t.id === currentActive)
        ? currentActive
        : remaining[0]?.id ?? null;
    useTabStore.setState({ tabs: remaining, activeTabId: nextActive });
    await useTabStore.getState().saveTabsToStorage();
  }

  useWorkspaceFoldersStore.getState().removeFolder(target.id);
  const nextActiveFolder = useWorkspaceFoldersStore.getState().getActiveFolder();
  await syncWorkspaceContext(nextActiveFolder?.uri ?? null);
  useExplorerStore.getState().triggerRefresh();
  toast.info(`Removed "${target.name}" from workspace.`);
}

export function registerExplorerActions(): void {
  commands.registerCommand(
    'explorer.newFile',
    () => resolveCreateTarget('newFile'),
    { title: 'Explorer: New File', category: 'File', icon: 'new-file' },
  );

  commands.registerCommand(
    'explorer.newFolder',
    () => resolveCreateTarget('newFolder'),
    { title: 'Explorer: New Folder', category: 'File', icon: 'new-folder' },
  );

  commands.registerCommand(
    'workbench.files.action.refreshFilesExplorer',
    () => useExplorerStore.getState().triggerRefresh(),
    { title: 'Explorer: Refresh', category: 'File', icon: 'refresh' },
  );

  commands.registerCommand(
    'explorer.collapseAll',
    () => useExplorerStore.getState().collapseAllFolders(),
    { title: 'Explorer: Collapse Folders in Explorer', category: 'File', icon: 'collapse-all' },
  );

  commands.registerCommand(
    'workbench.action.files.openFolder',
    async () => {
      const selectedPath = await useFilePickerStore.getState().showPicker({
        mode: 'folder',
        title: 'Select Workspace Folder',
        icon: 'folder',
        buttonText: 'Open Workspace',
      });
      if (!selectedPath) return;

      const multiRootEnabled = Boolean(
        useSettingsStore.getState().settings['workbench.experimental.multiRootWorkspace'],
      );
      const existingCount = useWorkspaceFoldersStore.getState().folders.length;
      if (multiRootEnabled && existingCount >= 2) {
        const choice = await useModalStore.getState().showModal({
          title: 'Multi-Root Workspace Open',
          message: `You currently have ${existingCount} folders open. Do you want to replace the workspace or add this folder to it?`,
          iconName: 'folder',
          buttons: ['Replace Workspace', 'Add to Workspace', 'Cancel'],
        });
        if (!choice || choice === 'Cancel') return;
        if (choice === 'Add to Workspace') {
          await addFoldersWithValidation([selectedPath]);
          return;
        }
      }

      const proceed = await applyFolderChangeTabs(selectedPath, 'opening a new folder');
      if (!proceed) return;

      const folderName = selectedPath.split('/').pop() || 'PROJECT';
      useExplorerStore.getState().setWorkspace(folderName, selectedPath);
      await syncWorkspaceContext(selectedPath);
      useExplorerStore.getState().triggerRefresh();
    },
    {
      title: 'File: Open Folder...',
      category: 'File',
      icon: 'folder',
      shortcut: 'Ctrl+K Ctrl+O',
    },
  );

  commands.registerCommand(
    'workbench.action.addRootFolder',
    async (explicitPaths?: string | string[]) => {
      const multiRootEnabled = Boolean(
        useSettingsStore.getState().settings['workbench.experimental.multiRootWorkspace'],
      );
      if (!multiRootEnabled) {
        toast.info('Enable "Multiple Workspace Support" (Experimental) in Settings to add multiple folders.');
        return;
      }
      let picked: string[] | null = null;
      if (typeof explicitPaths === 'string') {
        picked = [explicitPaths];
      } else if (Array.isArray(explicitPaths)) {
        picked = explicitPaths;
      } else {
        const disabledPaths = useWorkspaceFoldersStore.getState().folders.map((f) => f.uri);
        picked = await useFilePickerStore.getState().showMultiFolderPicker({
          title: 'Add Folder to Workspace',
          icon: 'new-folder',
          disabledPaths,
          disabledBadge: 'In workspace',
        });
      }
      if (!picked || picked.length === 0) return;
      await addFoldersWithValidation(picked);
    },
    {
      title: 'File: Add Folder to Workspace...',
      category: 'File',
      icon: 'new-folder',
    },
  );

  commands.registerCommand(
    'workbench.action.removeRootFolder',
    async (folderIdOrUri?: string) => {
      const folders = useWorkspaceFoldersStore.getState().folders;
      if (folders.length === 0) return;

      if (folderIdOrUri) {
        await removeFolderWithConfirmation(folderIdOrUri);
        return;
      }

      if (folders.length === 1) {
        await commands.executeCommand('workbench.action.closeFolder');
        return;
      }

      usePaletteStore.getState().openQuickPick(
        'Select folder to remove from workspace',
        folders.map((f) => ({
          id: f.id,
          label: f.name,
          description: f.uri,
          leftIcon: 'folder',
        })),
        (selected) => {
          void removeFolderWithConfirmation(selected.id);
        },
      );
    },
    {
      title: 'File: Remove Folder from Workspace',
      category: 'File',
      icon: 'close',
    },
  );

  commands.registerCommand(
    'workbench.action.closeFolder',
    async () => {
      const proceed = await applyFolderChangeTabs(null, 'closing the workspace folder');
      if (!proceed) return;

      useExplorerStore.getState().setWorkspace(null, null);
      await syncWorkspaceContext(null);
      useExplorerStore.getState().triggerRefresh();
    },
    { title: 'File: Close Folder', category: 'File', icon: 'close', shortcut: 'Ctrl+K F' },
  );

  commands.registerCommand(
    'workbench.action.connectRemote',
    async () => {
      const [{ useGithubAuthStore }, { useNotificationStore }, { createTerminalAPI }, { GitBackend }, { Capacitor }] = await Promise.all([
        import('@/store/githubAuthStore'),
        import('@/store/notificationStore'),
        import('@/core/extensionAPI/modules/window/terminalAPI'),
        import('@/features/git/core/GitBackend'),
        import('@capacitor/core'),
      ]);

      const SSH_HISTORY_KEY = 'mscode.remote.recentSshHosts';
      const readSshHistory = (): string[] => {
        try {
          const raw = localStorage.getItem(SSH_HISTORY_KEY);
          const parsed = raw ? JSON.parse(raw) : [];
          return Array.isArray(parsed) ? parsed.filter((h): h is string => typeof h === 'string' && h.trim().length > 0).slice(0, 5) : [];
        } catch {
          return [];
        }
      };
      const saveSshHistory = (host: string) => {
        try {
          const next = [host, ...readSshHistory().filter(h => h !== host)].slice(0, 5);
          localStorage.setItem(SSH_HISTORY_KEY, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
      };

      const launchSshSession = (rawTarget: string) => {
        const target = rawTarget.trim().replace(/^ssh\s+/i, '');
        if (!target) return;
        saveSshHistory(target);
        const terminalApi = createTerminalAPI();
        const term = terminalApi.createTerminal({
          name: `SSH: ${target.split(/\s+/)[0]}`,
          show: true,
        });
        term.sendText(`ssh ${target}`, true);
      };

      const cloneFromDirectUrl = async (rawUrl: string) => {
        const url = rawUrl.trim();
        if (!url) return;
        if (!Capacitor.isNativePlatform()) {
          useNotificationStore.getState().addNotification({
            type: 'info',
            title: 'Clone Repository',
            source: 'Remote',
            message: 'Git cloning is available on the native Android build.',
          });
          return;
        }
        const parentDir = await useFilePickerStore.getState().showPicker({
          mode: 'folder',
          title: 'Select Destination Folder',
          buttonText: 'Clone Here',
        });
        if (!parentDir) return;

        const notif = useNotificationStore.getState();
        const loadingId = notif.addNotification({
          type: 'loading',
          title: 'Remote',
          source: 'Git',
          message: `Cloning ${url}…`,
        });
        try {
          await GitBackend.clone(url, parentDir);
          notif.removeNotification(loadingId);
          let targetName = url.split('/').pop() || 'repo';
          if (targetName.endsWith('.git')) targetName = targetName.slice(0, -4);
          const finalPath = `${parentDir}/${targetName}`.replace(/\/+/g, '/');

          const proceed = await applyFolderChangeTabs(finalPath, 'opening the cloned repository');
          if (!proceed) return;
          useExplorerStore.getState().setWorkspace(targetName, finalPath);
          await syncWorkspaceContext(finalPath);
          useExplorerStore.getState().triggerRefresh();
          notif.addNotification({
            type: 'success',
            title: 'Remote',
            source: 'Git',
            message: `Repository cloned into ${targetName}.`,
          });
        } catch (err: any) {
          notif.removeNotification(loadingId);
          notif.addNotification({
            type: 'error',
            title: 'Clone Failed',
            source: 'Git',
            message: err?.message ?? 'Could not clone remote repository.',
          });
        }
      };

      const { isAuthenticated, user } = useGithubAuthStore.getState();
      const recentSsh = readSshHistory();
      const palette = usePaletteStore.getState();

      const items: Array<{
        id: string;
        label: string;
        description?: string;
        leftIcon?: any;
        kind?: 'separator';
        onSelect?: () => void;
      }> = [
        { id: 'sep-cloud', label: 'Cloud Repositories', kind: 'separator' },
        {
          id: 'remote-github-repos',
          label: 'Open / Clone GitHub Repository...',
          description: isAuthenticated && user
            ? `Signed in as @${user.login} — browse and clone repositories`
            : 'Sign in to GitHub to browse and clone your repositories',
          leftIcon: 'github',
          onSelect: () => {
            void commands.executeCommand('git.clone');
          },
        },
        {
          id: 'remote-clone-url',
          label: 'Clone Repository from Git URL...',
          description: 'Clone any HTTPS or SSH repository directly into a workspace',
          leftIcon: 'repo-clone',
          onSelect: () => {
            palette.openInputBox('Enter Git repository URL (HTTPS or SSH)...', (url) => {
              void cloneFromDirectUrl(url);
            });
          },
        },
        { id: 'sep-ssh', label: 'Remote SSH', kind: 'separator' },
        {
          id: 'remote-ssh-connect',
          label: 'Connect to Host via SSH...',
          description: 'Open an interactive SSH terminal session (e.g. user@host)',
          leftIcon: 'terminal',
          onSelect: () => {
            palette.openInputBox('Enter SSH target (e.g. user@hostname or user@host -p 2222)', (target) => {
              launchSshSession(target);
            });
          },
        },
        ...recentSsh.map((host) => ({
          id: `remote-ssh-recent-${host}`,
          label: `SSH: ${host}`,
          description: 'Reconnect to recent SSH host',
          leftIcon: 'remote' as const,
          onSelect: () => launchSshSession(host),
        })),
        { id: 'sep-workspace', label: 'Workspace & Account', kind: 'separator' },
        {
          id: 'remote-open-recent',
          label: 'Open Recent Workspace...',
          description: 'Switch to a recently opened project folder',
          leftIcon: 'history',
          onSelect: () => {
            void commands.executeCommand('workbench.action.openRecent');
          },
        },
        {
          id: 'remote-open-folder',
          label: 'Open Local Folder...',
          description: 'Browse device storage for a workspace folder',
          leftIcon: 'folder',
          onSelect: () => {
            void commands.executeCommand('workbench.action.files.openFolder');
          },
        },
        {
          id: 'remote-github-account',
          label: isAuthenticated && user ? `Manage GitHub Account (@${user.login})` : 'Sign In to GitHub...',
          description: isAuthenticated ? 'Switch account or update credentials' : 'Connect GitHub for private repos and sync',
          leftIcon: isAuthenticated ? 'account' : 'key',
          onSelect: () => {
            void commands.executeCommand('github.signIn');
          },
        },
      ];

      palette.openQuickPick(
        'Connect to Cloud or Remote Workspace...',
        items,
        (sel) => sel.onSelect?.(),
      );
    },
    { title: 'Remote: Connect to Cloud...', category: 'Remote', icon: 'remote' },
  );
}
