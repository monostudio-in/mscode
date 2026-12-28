// src/features/explorer/Explorer.tsx

import React from 'react';
import { useActivityBarStore }  from '@/store/activityBarStore';
import { sidebarRegistry }      from '@/core/extensionAPI/registry/sidebarRegistry';
import { commands }             from '@/core/extensionAPI/registry/commandRegistry';
import { useExplorerStore }     from '@/features/explorer/store/exploreStore';
import { useWorkspaceFoldersStore } from '@/features/workspace/workspaceFoldersStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { contextKeyService }    from '@/core/keybindings/contextKeyService';
import { useTreeViewRegistry }  from '@/core/extensionAPI/registry/treeViewRegistry';
import { onDidChangeLocale, t } from '@/core/l10n';

import { FileTree }             from './components/FileTree/FileTree';
import { SymbolsPanel }         from './components/Symbols/SymbolsPanel';
import { GenericTreeView }      from './components/GenericTreeView/GenericTreeView';
import { ExplorerTimelineView } from './components/Timeline/ExplorerTimelineView';
import {
  RecentOpenedSection,
  BookmarkedFilesSection,
} from './components/RecentAndBookmarks/ExplorerQuickSections';
import type { MenuItem }        from '@/store/menuStore';
import {
  copySelectedRelativePaths,
  copySelectedTree,
  deletePathsWithConfirmation,
  stageSelectedForClipboard,
  toggleSelectAllExplorerItems,
} from './utils/explorerOperations';

const NORMAL_FILES_ACTIONS: MenuItem[] = [
  {
    id:      'explorer-new-file',
    label:   'New File...',
    icon:    'new-file',
    when:    'workspacePath != null',
    onClick: () => commands.executeCommand('explorer.newFile'),
  },
  {
    id:      'explorer-new-folder',
    label:   'New Folder...',
    icon:    'new-folder',
    when:    'workspacePath != null',
    onClick: () => commands.executeCommand('explorer.newFolder'),
  },
  {
    id:      'explorer-refresh',
    label:   'Refresh Explorer',
    icon:    'refresh',
    when:    'workspacePath != null',
    onClick: () => commands.executeCommand('workbench.files.action.refreshFilesExplorer'),
  },
  {
    id:      'explorer-collapse-all',
    label:   'Collapse All',
    icon:    'collapse-all',
    when:    'workspacePath != null',
    onClick: () => commands.executeCommand('explorer.collapseAll'),
  },
  {
    id:      'explorer-copy-full-tree',
    label:   'Copy Full Tree',
    icon:    'list-tree',
    when:    'workspacePath != null',
    onClick: () => {
      const { workspacePath, workspaceName } = useExplorerStore.getState();
      if (!workspacePath) return;
      void copySelectedTree([workspacePath], {
        rootPath: workspacePath,
        rootName: workspaceName,
      });
    },
  },
  {
    id:      'explorer-toggle-hidden',
    label:   'Hide Hidden Files',
    icon:    'eye-closed',
    when:    'workspacePath != null',
    onClick: () => {
      const current = useSettingsStore.getState().settings['explorer.showHiddenFiles'] !== false;
      useSettingsStore.getState().updateSetting('explorer.showHiddenFiles', !current);
    },
  },
  { type: 'separator', id: 'files-sep' },
  {
    id:      'files-open-folder',
    label:   'Open Folder...',
    icon:    'folder-opened',
    onClick: () => commands.executeCommand('workbench.action.files.openFolder'),
  },
  {
    id:      'files-add-root-folder',
    label:   'Add Folder to Workspace…',
    icon:    'new-folder',
    when:    'multiRootWorkspaceEnabled == true',
    onClick: () => commands.executeCommand('workbench.action.addRootFolder'),
  },
  {
    id:      'files-remove-root-folder',
    label:   'Remove Folder from Workspace',
    icon:    'close',
    when:    'multiRootWorkspaceEnabled == true && workspaceFolderCount >= 2',
    onClick: () => commands.executeCommand('workbench.action.removeRootFolder'),
  },
  {
    id:      'files-close-folder',
    label:   'Close Folder',
    icon:    'close',
    when:    'workspacePath != null',
    onClick: () => commands.executeCommand('workbench.action.closeFolder'),
  },
];

function buildSelectionFilesActions(selectedCount: number): MenuItem[] {
  const noneSelected = selectedCount === 0;
  return [
    {
      id:      'explorer-selection-cancel',
      label:   'Cancel Selection',
      icon:    'close',
      onClick: () => useExplorerStore.getState().exitSelectionMode(),
    },
    {
      id:       'explorer-selection-copy',
      label:    'Copy',
      icon:     'copy',
      disabled: noneSelected,
      onClick:  () => stageSelectedForClipboard('copy'),
    },
    {
      id:       'explorer-selection-cut',
      label:    'Cut',
      icon:     'move',
      disabled: noneSelected,
      onClick:  () => stageSelectedForClipboard('cut'),
    },
    {
      id:      'explorer-selection-select-all',
      label:   'Select All',
      icon:    'check-all',
      onClick: () => void toggleSelectAllExplorerItems(),
    },
    {
      id:       'explorer-selection-delete',
      label:    'Delete',
      icon:     'trash',
      disabled: noneSelected,
      onClick:  () => deletePathsWithConfirmation(useExplorerStore.getState().selectedPaths),
    },
    {
      id:       'explorer-selection-copy-paths',
      label:    'Copy Path(s)',
      icon:     'link',
      disabled: noneSelected,
      onClick:  () => void copySelectedRelativePaths(),
    },
    {
      id:       'explorer-selection-copy-tree',
      label:    'Copy Tree',
      icon:     'list-tree',
      disabled: noneSelected,
      onClick:  () => void copySelectedTree(),
    },
  ];
}

export function bootstrapExplorer() {
  
  const { registerItem } = useActivityBarStore.getState();
  
  registerItem({
    id: 'explorer', 
    icon: 'files', 
    label: 'Explorer',
    priority: 10, 
    position: 'top',
    openSidebarContent: true,
  });

  sidebarRegistry.registerPanel({
    activityBarId: 'explorer',
    
    // ─── Main Explorer Header ───
    header: {
      title: 'Explorer',
      maxOverflow: 0, 
      actions: [
        {
          id: 'explorer-views-container',
          label: 'Views', // Label exists, so external extensions can target it!
          flat: 1,        // it flattens itself 
          views: [
            {
              id: 'toggle-explorer-sections',
              packIn: null, // Flat option
              order: 0,     // Toggler options go to the top
              children: [
                {
                  id: 'recent-opened',
                  label: 'Recent Opened',
                  order: 0,
                },
                {
                  id: 'bookmarked',
                  label: 'Bookmarked',
                  order: 1,
                },
                {
                  id: 'files',
                  label: 'Files',
                  disabled: true, // Forcefully disabled/faded
                  order: 2,
                },
                {
                  id: 'symbols',
                  label: 'My Outline', // Enhanced name override
                  order: 3,
                },
                {
                  id: 'timeline',
                  order: 4,
                },
                { type: 'separator', id: 'explorer-toggler-sep-1', order: 6 } 
              ]
            }
          ]
        }
      ],
    },

    // ─── Individual Sections ───
    sections: [
    // Recent Opened (hidden by default)
      {
        id: 'recent-opened',
        title: 'Recent Opened',
        hidden: true,
        content: RecentOpenedSection,
        showGuideLine: false,
        defaultExpanded: true,
        defaultHeight: 'auto',
        maxHeight: 220,
        minHeight: 40,
      },

    // Bookmarked Files (hidden by default)
      {
        id: 'bookmarked',
        title: 'Bookmarked',
        hidden: true,
        content: BookmarkedFilesSection,
        showGuideLine: false,
        defaultExpanded: true,
        defaultHeight: 'auto',
        maxHeight: 220,
        minHeight: 40,
      },

    // File Tree 
      {
        id: 'files',
        title: 'Files',
        permanent: true,
        content: FileTree,
        showGuideLine: false,
        fillHeight: true,
        defaultHeight:300,
        scrollX: true,
        sticky: true,
        stickyTop: 0,
        stickyZIndex: 40,
        defaultExpanded: true,
        maxOverflow: 4,
        // ⋮ sits on the right of the section header → open from top-right
        menuOrigin: 'top-right',
        actions: NORMAL_FILES_ACTIONS,
      },
    
    // Outlines 
      {
        id: 'symbols',
        title: 'Outline',
        content: SymbolsPanel,
        showGuideLine: false,
        defaultExpanded: false,
        defaultHeight: 280,
        minHeight: 50,
        actions: [
          {
            id: 'symbols-collapse-all',
            icon: 'collapse-all',
            label: 'Collapse/Expand All',
            onClick: () => window.dispatchEvent(new CustomEvent('ms-outline-collapse-all')),
          },
          {
            id: 'symbols-refresh',
            icon: 'refresh',
            label: 'Refresh Symbols',
            onClick: () => window.dispatchEvent(new CustomEvent('ms-outline-refresh')),
          },
        ],
      },
      
    // Timeline 
      {
        id: 'timeline',
        title: 'Timeline',
        content: ExplorerTimelineView,
        showGuideLine: false,
        defaultExpanded: false,
        defaultHeight: 160,
        minHeight: 50,
        actions: [
          {
            id: 'timeline-refresh',
            icon: 'refresh',
            label: 'Refresh Timeline',
            onClick: () => window.dispatchEvent(new CustomEvent('ms-timeline-refresh')),
          },
        ],
      },
    ],
  });

  const isMultiRootEnabled = () =>
    Boolean(useSettingsStore.getState().settings['workbench.experimental.multiRootWorkspace']);

  const buildNormalFilesActions = (): MenuItem[] => {
    const folderCount = useWorkspaceFoldersStore.getState().folders.length;
    const multiRootOn = isMultiRootEnabled();
    const showHiddenFiles =
      useSettingsStore.getState().settings['explorer.showHiddenFiles'] !== false;
    return NORMAL_FILES_ACTIONS.map((item) => {
      if (item.id === 'files-close-folder') {
        return {
          ...item,
          label: multiRootOn && folderCount >= 2 ? 'Close Workspace' : 'Close Folder',
        };
      }
      if (item.id === 'explorer-toggle-hidden') {
        return {
          ...item,
          label: showHiddenFiles ? t('Hide Hidden Files') : t('Show Hidden Files'),
          icon: showHiddenFiles ? 'eye-closed' : 'eye',
          checked: showHiddenFiles,
        };
      }
      return item;
    });
  };

  const syncFilesSectionHeader = () => {
    const { selectionMode, selectedPaths } = useExplorerStore.getState();
    const folderCount = useWorkspaceFoldersStore.getState().folders.length;
    const multiRootOn = isMultiRootEnabled();
    contextKeyService.setContext('explorerSelectionMode', selectionMode);
    contextKeyService.setContext('multiRootWorkspaceEnabled', multiRootOn);
    contextKeyService.setContext('workspaceFolderCount', folderCount);
    contextKeyService.setContext(
      'workbenchState',
      folderCount === 0 ? 'empty' : multiRootOn && folderCount >= 2 ? 'workspace' : 'folder',
    );

    if (selectionMode) {
      sidebarRegistry.updateSection('explorer', 'files', {
        title: selectedPaths.length > 0 ? t('{0} Selected', selectedPaths.length) : t('Select'),
        actions: buildSelectionFilesActions(selectedPaths.length),
        maxOverflow: 4,
      });
    } else {
      sidebarRegistry.updateSection('explorer', 'files', {
        title: 'Files',
        actions: buildNormalFilesActions(),
        maxOverflow: 4,
      });
    }
  };

  onDidChangeLocale(() => {
    if (useExplorerStore.getState().selectionMode) {
      syncFilesSectionHeader();
    }
  });

  useExplorerStore.subscribe((state, prevState) => {
    if (state.workspacePath !== prevState.workspacePath) {
      contextKeyService.setContext('workspacePath', state.workspacePath);
      // Trigger section refresh so `when: 'workspacePath != null'` re-evaluates immediately
      syncFilesSectionHeader();
      return;
    }
    if (
      state.selectionMode !== prevState.selectionMode ||
      state.selectedPaths.length !== prevState.selectedPaths.length
    ) {
      syncFilesSectionHeader();
    }
  });

  useWorkspaceFoldersStore.subscribe((state, prevState) => {
    if (
      state.folders.length !== prevState.folders.length ||
      state.id !== prevState.id
    ) {
      syncFilesSectionHeader();
    }
  });

  useSettingsStore.subscribe((state, prevState) => {
    if (
      state.settings['workbench.experimental.multiRootWorkspace'] !==
        prevState.settings['workbench.experimental.multiRootWorkspace'] ||
      state.settings['explorer.showHiddenFiles'] !==
        prevState.settings['explorer.showHiddenFiles']
    ) {
      syncFilesSectionHeader();
    }
  });

  contextKeyService.setContext('workspacePath', useExplorerStore.getState().workspacePath);
  syncFilesSectionHeader();

  useTreeViewRegistry.subscribe((state, prevState) => {
    const addedViews = state.views.filter(v => !prevState.views.some(pv => pv.viewId === v.viewId));
    const removedViews = prevState.views.filter(pv => !state.views.some(v => v.viewId === pv.viewId));

    addedViews.forEach(view => {
      sidebarRegistry.addSection('explorer', {
        id: view.viewId,
        title: view.title,
        content: () => <GenericTreeView provider={view.provider} />,
        defaultExpanded: true,
        defaultHeight: 250,
      });
    });

    removedViews.forEach(view => {
      sidebarRegistry.removeSection('explorer', view.viewId);
    });
  });
}