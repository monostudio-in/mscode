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
import { confirmUnsavedBeforeClosing } from '@/core/services/tabCloseGuard';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import { projectAnalyticsService } from '@/core/services/projectAnalyticsService';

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

  let targetParentPath = workspacePath || '/';

  if (selectedItem) {
    targetParentPath = selectedItem.isDirectory
      ? selectedItem.path
      : selectedItem.path.substring(0, selectedItem.path.lastIndexOf('/')) ||
        workspacePath ||
        '/';
  }

  setInlineAction({ type, parentPath: targetParentPath, initialValue: '' });

  if (
    targetParentPath !== workspacePath &&
    !expandedFolders.includes(targetParentPath)
  ) {
    toggleFolder(targetParentPath, true);
  }
};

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
    () => {
      usePaletteStore.getState().openQuickPick(
        'Connect to Cloud Workspace...',
        [
          {
            id: 'gh',
            label: 'GitHub',
            description: 'Open a remote GitHub repository',
            leftIcon: 'extensions' as const,
            onSelect: () => console.log('GitHub Connected'),
          },
        ],
        sel => sel.onSelect?.(),
      );
    },
    { title: 'Remote: Connect to Cloud...', category: 'Remote' },
  );
}
