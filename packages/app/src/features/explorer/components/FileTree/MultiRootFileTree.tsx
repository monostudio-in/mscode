// packages/app/src/features/explorer/components/FileTree/MultiRootFileTree.tsx
// Collapsible per-root sections rendered when a workspace has 2 or more folders.

import React, { useCallback, useEffect, useState } from 'react';
import { fs } from '@/core/fileSystem';
import type { FileStat } from '@/core/fileSystem/IFileSystem';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useWorkspaceFoldersStore } from '@/features/workspace/workspaceFoldersStore';
import {
  formatFriendlyPath,
  getFolderSubtitle,
  WORKSPACE_FOLDER_COLORS,
  type WorkspaceFolder,
} from '@/features/workspace/workspacePathResolver';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useMenuStore, type MenuItem } from '@/store/menuStore';
import { usePaletteStore } from '@/store/paletteStore';
import { useTabStore } from '@/store/tabStore';
import { toast } from '@/store/toastStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import { resolveWorkspaceVirtualGit } from '@/features/git/core/modules/virtualGitBridge';
import { Collapsible } from '@/ui/components/Collapsible/Collapsible';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { TreeNode } from './components/TreeNode';
import { InlineInput } from './components/InlineInput';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import {
  copyTextToClipboard,
  getParentDirPath,
  isDescendantPath,
  normalizePath,
} from '../../utils/explorerTreeCopy';
import { copySelectedTree, copySelectedTreeAsMarkdown } from '../../utils/explorerOperations';
import { filterHiddenEntries } from '../../services/explorerSyncHelpers';
import { t } from '@/core/l10n';

interface MultiRootFileTreeProps {
  folders: WorkspaceFolder[];
  openFilePaths: Set<string>;
  openDirAncestors: Set<string>;
  filterQuery: string;
  normalizedQuery: string;
  matchesFilter: (item: FileStat) => boolean;
  virtualExpandedDirs?: ReadonlySet<string>;
  nowMs: number;
  metrics: { fontSize: number; folderScale: number };
  showFolderIcon: boolean;
  explorerInputMode: 'inline' | 'modal';
  onFileClick: (file: FileStat) => void;
  onContextMenu: (e: React.MouseEvent, file: FileStat | undefined, parentPath: string) => void;
  onInlineSubmit: (val: string) => void;
  onLongPress: (x: number, y: number, file: FileStat, parentPath: string) => void;
  onDropMoveOrCopy: (sourcePaths: string[], targetDirPath: string, mode: 'move' | 'copy') => void;
}

function parseDraggedPaths(e: React.DragEvent, fallbackPaths: string[]): string[] {
  if (fallbackPaths.length > 0) return fallbackPaths;
  try {
    const raw = e.dataTransfer.getData('application/x-mscode-paths');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((p): p is string => typeof p === 'string');
    }
  } catch {
    // ignore malformed dataTransfer
  }
  return [];
}

function canDropIntoTarget(
  sourcePaths: string[],
  targetDir: string,
  mode: 'move' | 'copy',
): boolean {
  if (sourcePaths.length === 0) return false;
  const normTarget = normalizePath(targetDir);
  return sourcePaths.some((src) => {
    const normSrc = normalizePath(src);
    if (normSrc === normTarget) return false;
    if (isDescendantPath(normSrc, normTarget)) return false;
    if (mode === 'move' && getParentDirPath(normSrc) === normTarget) return false;
    return true;
  });
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

async function openFolderSettingsFile(folder: WorkspaceFolder): Promise<void> {
  const settings = useSettingsStore.getState().settings;
  const configDirName = workspaceConfigService.getConfigFolderName(settings);
  const configDir = `${folder.uri}/${configDirName}`;
  const settingsPath = `${configDir}/settings.json`;
  try {
    const exists = await pathExists(settingsPath);
    if (!exists) {
      const dirExists = await pathExists(configDir);
      if (!dirExists) {
        await fs.mkdir(configDir);
      }
      await fs.writeFile(settingsPath, '{\n  \n}\n');
    }
    useTabStore.getState().addTab({
      id: settingsPath,
      type: 'code',
      title: `${folder.name} — settings.json`,
      filePath: settingsPath,
    });
  } catch (err) {
    toast.error(`Failed to open settings for "${folder.name}": ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function openFolderInTerminal(folder: WorkspaceFolder): Promise<void> {
  if (!folder.capabilities.shell || !folder.path) {
    toast.info('Terminal is unavailable for SAF folders.');
    return;
  }
  try {
    const { createTerminalAPI } = await import('@/core/extensionAPI/modules/window/terminalAPI');
    const api = createTerminalAPI();
    const term = api.createTerminal({ name: folder.name, cwd: folder.path });
    term.show();
  } catch {
    void commands.executeCommand('termis.open.terminal');
  }
}

interface RootSectionProps {
  folder: WorkspaceFolder;
  allFolders: WorkspaceFolder[];
  index: number;
  isActive: boolean;
  openFilePaths: Set<string>;
  openDirAncestors: Set<string>;
  filterQuery: string;
  normalizedQuery: string;
  matchesFilter: (item: FileStat) => boolean;
  virtualExpandedDirs?: ReadonlySet<string>;
  nowMs: number;
  metrics: { fontSize: number; folderScale: number };
  showFolderIcon: boolean;
  explorerInputMode: 'inline' | 'modal';
  onFileClick: (file: FileStat) => void;
  onContextMenu: (e: React.MouseEvent, file: FileStat | undefined, parentPath: string) => void;
  onInlineSubmit: (val: string) => void;
  onLongPress: (x: number, y: number, file: FileStat, parentPath: string) => void;
  onDropMoveOrCopy: (sourcePaths: string[], targetDirPath: string, mode: 'move' | 'copy') => void;
}

const MultiRootFolderSection: React.FC<RootSectionProps> = ({
  folder,
  allFolders,
  index,
  isActive,
  openFilePaths,
  openDirAncestors,
  filterQuery,
  normalizedQuery,
  matchesFilter,
  virtualExpandedDirs,
  nowMs,
  metrics,
  showFolderIcon,
  explorerInputMode,
  onFileClick,
  onContextMenu,
  onInlineSubmit,
  onLongPress,
  onDropMoveOrCopy,
}) => {
  const {
    expandedFolders,
    toggleFolder,
    refreshId,
    inlineAction,
    setInlineAction,
    setSelectedItem,
    registerLoadedDirStats,
    loadedDirStats,
    draggingPaths,
    dragOverPath,
    dragMode,
    setDragState,
    clearDragState,
    triggerRefresh,
  } = useExplorerStore();

  const rootPatchVersion = useExplorerStore((s) => s.dirVersionByPath[folder.uri] ?? 0);
  const isExpanded = expandedFolders.includes(folder.uri);
  const effectiveExpanded =
    isExpanded || Boolean(normalizedQuery && virtualExpandedDirs?.has(normalizePath(folder.uri)));
  const [entries, setEntries] = useState<FileStat[]>(() => loadedDirStats[folder.uri] || []);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (rootPatchVersion === 0) return;
    const patched = useExplorerStore.getState().loadedDirStats[folder.uri];
    if (patched) {
      setEntries(patched);
    }
  }, [rootPatchVersion, folder.uri]);

  useEffect(() => {
    if (!effectiveExpanded) return;
    let alive = true;
    const configFolder = workspaceConfigService.getConfigFolderName(
      useSettingsStore.getState().settings,
    );

    Promise.all([
      fs.readDir(folder.uri),
      folder.capabilities.git
        ? resolveWorkspaceVirtualGit(folder.uri, configFolder).catch(() => null)
        : Promise.resolve(null),
    ])
      .then(([data, virtualGit]) => {
        if (!alive) return;
        let nextEntries = data;
        if (virtualGit?.targetGitDir) {
          nextEntries = nextEntries.filter((e) => !(e.name === '.git' && !e.isDirectory));
          if (!nextEntries.some((e) => e.name === '.git' && e.isDirectory)) {
            nextEntries = [
              {
                name: '.git',
                path: virtualGit.targetGitDir,
                isDirectory: true,
                isVirtualGit: true,
              },
              ...nextEntries,
            ];
          }
        }
        setLoadError(null);
        setEntries(nextEntries);
        registerLoadedDirStats(folder.uri, nextEntries);
        useWorkspaceFoldersStore.getState().setFolderUnavailable(folder.id, false);
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError(err instanceof Error ? err.message : t('Unable to read folder'));
        useWorkspaceFoldersStore.getState().setFolderUnavailable(folder.id, true);
      });

    return () => {
      alive = false;
    };
  }, [effectiveExpanded, folder.uri, folder.id, folder.capabilities.git, refreshId, registerLoadedDirStats]);

  const showHiddenFiles = useSettingsStore((s) => s.settings['explorer.showHiddenFiles'] !== false);
  const subtitle = getFolderSubtitle(folder, allFolders);
  const isDropTarget = dragOverPath === folder.uri;
  const hasOpenFile = openDirAncestors.has(normalizePath(folder.uri));
  const unfilteredEntries = filterHiddenEntries(entries, showHiddenFiles);
  const visibleEntries = normalizedQuery ? unfilteredEntries.filter(matchesFilter) : unfilteredEntries;

  const handleDragOver = (e: React.DragEvent) => {
    const sources = parseDraggedPaths(e, draggingPaths);
    const mode: 'move' | 'copy' = e.altKey || e.ctrlKey ? 'copy' : 'move';
    if (!canDropIntoTarget(sources, folder.uri, mode)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = mode;
    if (dragOverPath !== folder.uri || dragMode !== mode) {
      setDragState({ dragOverPath: folder.uri, dragMode: mode });
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    if (dragOverPath === folder.uri) {
      setDragState({ dragOverPath: null });
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const sources = parseDraggedPaths(e, draggingPaths);
    const mode: 'move' | 'copy' = e.altKey || e.ctrlKey ? 'copy' : 'move';
    clearDragState();
    if (canDropIntoTarget(sources, folder.uri, mode)) {
      void onDropMoveOrCopy(sources, folder.uri, mode);
    }
  };

  const openRootContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setSelectedItem({ path: folder.uri, isDirectory: true });

      const moveFolder = (delta: -1 | 1) => {
        const current = useWorkspaceFoldersStore.getState().folders;
        const fromIdx = current.findIndex((f) => f.id === folder.id);
        const toIdx = fromIdx + delta;
        if (fromIdx < 0 || toIdx < 0 || toIdx >= current.length) return;
        const ids = current.map((f) => f.id);
        const [moved] = ids.splice(fromIdx, 1);
        ids.splice(toIdx, 0, moved!);
        useWorkspaceFoldersStore.getState().reorderFolders(ids);
      };

      const colorItems: MenuItem[] = [
        ...WORKSPACE_FOLDER_COLORS.map((hex, idx) => ({
          id: `wf-color-${idx}`,
          label: ['Blue', 'Green', 'Amber', 'Purple', 'Red', 'Teal', 'Orange', 'Slate'][idx] ?? hex,
          checked: folder.color === hex,
          onClick: () => useWorkspaceFoldersStore.getState().setFolderColor(folder.id, hex),
        })),
        { id: 'wf-color-sep', type: 'separator' as const },
        {
          id: 'wf-color-clear',
          label: 'Clear Color',
          checked: !folder.color,
          onClick: () => useWorkspaceFoldersStore.getState().setFolderColor(folder.id, undefined),
        },
      ];

      const items: MenuItem[] = [
        {
          id: 'wf-set-active',
          label: 'Active Workspace',
          icon: 'check',
          checked: isActive,
          onClick: () => {
            useWorkspaceFoldersStore.getState().setActiveFolder(folder.id);
            setSelectedItem({ path: folder.uri, isDirectory: true });
          },
        },
        { id: 'wf-sep-0', type: 'separator' },
        {
          id: 'wf-new-file',
          label: 'New File…',
          icon: 'new-file',
          onClick: () => {
            if (!expandedFolders.includes(folder.uri)) toggleFolder(folder.uri, true);
            setInlineAction({ type: 'newFile', parentPath: folder.uri, initialValue: '' });
          },
        },
        {
          id: 'wf-new-folder',
          label: 'New Folder…',
          icon: 'new-folder',
          onClick: () => {
            if (!expandedFolders.includes(folder.uri)) toggleFolder(folder.uri, true);
            setInlineAction({ type: 'newFolder', parentPath: folder.uri, initialValue: '' });
          },
        },
        {
          id: 'wf-refresh',
          label: 'Refresh',
          icon: 'refresh',
          onClick: () => triggerRefresh(),
        },
        { id: 'wf-sep-1', type: 'separator' },
        {
          id: 'wf-terminal',
          label: 'Open in Terminal',
          icon: 'terminal',
          disabled: !folder.capabilities.shell,
          onClick: () => void openFolderInTerminal(folder),
        },
        {
          id: 'wf-copy-menu',
          label: t('Copy'),
          icon: 'copy',
          children: [
            {
              id: 'wf-copy-path',
              label: t('Copy Path'),
              icon: 'link',
              onClick: () => {
                void copyTextToClipboard(formatFriendlyPath(folder.uri)).then(() => {
                  toast.info(t('Copied folder path'));
                });
              },
            },
            {
              id: 'wf-copy-tree',
              label: t('Copy Full Tree'),
              icon: 'list-tree',
              onClick: () =>
                void copySelectedTree([folder.uri], {
                  rootPath: folder.uri,
                  rootName: folder.name,
                }),
            },
            {
              id: 'wf-copy-tree-md',
              label: t('Copy Tree as Markdown'),
              icon: 'markdown',
              onClick: () =>
                void copySelectedTreeAsMarkdown([folder.uri], {
                  rootPath: folder.uri,
                  rootName: folder.name,
                }),
            },
          ],
        },
        {
          id: 'wf-toggle-hidden',
          label: showHiddenFiles ? t('Hide Hidden Files') : t('Show Hidden Files'),
          icon: showHiddenFiles ? 'eye-closed' : 'eye',
          checked: showHiddenFiles,
          onClick: () => {
            const current = useSettingsStore.getState().settings['explorer.showHiddenFiles'] !== false;
            useSettingsStore.getState().updateSetting('explorer.showHiddenFiles', !current);
          },
        },
        { id: 'wf-sep-2', type: 'separator' },
        {
          id: 'wf-rename',
          label: 'Rename Display Name…',
          icon: 'edit',
          onClick: () => {
            usePaletteStore.getState().openInputBox(`Rename "${folder.name}"`, (nextName) => {
              const trimmed = nextName.trim();
              if (trimmed) {
                useWorkspaceFoldersStore.getState().renameFolder(folder.id, trimmed);
              }
            });
          },
        },
        {
          id: 'wf-set-color',
          label: 'Set Color',
          icon: 'symbol-color',
          children: colorItems,
        },
        {
          id: 'wf-move-up',
          label: 'Move Up',
          icon: 'arrow-up',
          disabled: index === 0,
          onClick: () => moveFolder(-1),
        },
        {
          id: 'wf-move-down',
          label: 'Move Down',
          icon: 'arrow-down',
          disabled: index >= allFolders.length - 1,
          onClick: () => moveFolder(1),
        },
        { id: 'wf-sep-3', type: 'separator' },
        {
          id: 'wf-settings',
          label: 'Open Folder Settings',
          icon: 'settings',
          onClick: () => void openFolderSettingsFile(folder),
        },
        {
          id: 'wf-remove',
          label: 'Remove from Workspace',
          icon: 'close',
          onClick: () => void commands.executeCommand('workbench.action.removeRootFolder', folder.id),
        },
      ];

      useMenuStore.getState().openMenuDirect(e.clientX, e.clientY, items, 'top-left');
    },
    [folder, allFolders.length, index, isActive, showHiddenFiles, expandedFolders, toggleFolder, setInlineAction, setSelectedItem, triggerRefresh],
  );

  const handleChildContextMenu = useCallback(
    (e: React.MouseEvent, file: FileStat | undefined, parentPath: string) => {
      if (file) {
        onContextMenu(e, file, parentPath);
      } else {
        openRootContextMenu(e);
      }
    },
    [onContextMenu, openRootContextMenu],
  );

  return (
    <div className="ms-multi-root-section" data-root-id={folder.id}>
      <Collapsible
        expanded={effectiveExpanded}
        onToggle={(next) => {
          toggleFolder(folder.uri, next);
        }}
        hideIcon={showFolderIcon}
        titleStyle={showFolderIcon ? { paddingLeft: '6px' } : undefined}
        showGuideLine={true}
        headerClassName={
          isDropTarget
            ? `ms-tree-drop-target${dragMode === 'copy' ? ' ms-tree-drop-target--copy' : ''}`
            : ''
        }
        headerDataAttrs={{
          'data-drop-dir': folder.uri,
          'data-drop-is-dir': 'true',
        }}
        title={
          <div className="ms-multi-root-header-inner" style={{ fontSize: `${metrics.fontSize}px` }}>
            <div className="ms-multi-root-header-left">
              {folder.color && (
                <span
                  className="ms-multi-root-dot"
                  style={{ backgroundColor: folder.color }}
                  aria-hidden="true"
                />
              )}
              {showFolderIcon && (
                <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
                  <FileIcon name={folder.name} isDir={true} isOpen={isExpanded} scale={metrics.folderScale} />
                </div>
              )}
              <span
                className={`ms-multi-root-name${isActive ? ' ms-multi-root-name--active' : ''}${hasOpenFile ? ' ms-tree-label--open' : ''}`}
                style={isActive ? { color: folder.color || 'var(--ms-accent)' } : undefined}
                title={formatFriendlyPath(folder.uri)}
              >
                {folder.name}
              </span>
              {folder.kind === 'saf' && (
                <span
                  className="ms-multi-root-badge"
                  onClick={(e) => {
                    e.stopPropagation();
                    toast.info('SAF folder: shell, git, LSP, and live file watching have limited support.');
                  }}
                >
                  {t('Limited')}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
              {subtitle && (
                <span className="ms-multi-root-subtitle" title={formatFriendlyPath(folder.uri)}>
                  {subtitle}
                </span>
              )}
              <button
                type="button"
                aria-label={t('Workspace folder actions')}
                title={t('Folder actions')}
                onClick={openRootContextMenu}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '22px',
                  height: '22px',
                  padding: 0,
                  border: 'none',
                  borderRadius: '4px',
                  background: 'transparent',
                  color: 'var(--ms-text-faded)',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <Icon name="more-vertical" size={14} />
              </button>
            </div>
          </div>
        }
        onHeaderClick={(e) => {
          e.stopPropagation();
          setSelectedItem({ path: folder.uri, isDirectory: true });
        }}
        onHeaderContextMenu={openRootContextMenu}
        onHeaderDragOver={handleDragOver}
        onHeaderDragLeave={handleDragLeave}
        onHeaderDrop={handleDrop}
      >
        {explorerInputMode === 'inline' &&
          inlineAction?.parentPath === folder.uri &&
          inlineAction.type !== 'rename' && (
            <InlineInput
              action={inlineAction}
              onSubmit={onInlineSubmit}
              onCancel={() => setInlineAction(null)}
            />
          )}

        {loadError && (
          <div className="ms-multi-root-error">{loadError}</div>
        )}

        {!loadError &&
          visibleEntries.map((file) => (
            <TreeNode
              key={file.path}
              file={file}
              parentPath={folder.uri}
              depth={1}
              openFilePaths={openFilePaths}
              openDirAncestors={openDirAncestors}
              filterQuery={normalizedQuery}
              matchesFilter={matchesFilter}
              virtualExpandedDirs={virtualExpandedDirs}
              nowMs={nowMs}
              onFileClick={onFileClick}
              onContextMenu={handleChildContextMenu}
              onInlineSubmit={onInlineSubmit}
              onLongPress={onLongPress}
              onDropMoveOrCopy={onDropMoveOrCopy}
            />
          ))}

        {!loadError && normalizedQuery && visibleEntries.length === 0 && (
          <div className="ms-tree-filter-empty">{t('No files matching "{0}"', filterQuery.trim())}</div>
        )}
      </Collapsible>
    </div>
  );
};

export const MultiRootFileTree: React.FC<MultiRootFileTreeProps> = ({
  folders,
  openFilePaths,
  openDirAncestors,
  filterQuery,
  normalizedQuery,
  matchesFilter,
  virtualExpandedDirs,
  nowMs,
  metrics,
  showFolderIcon,
  explorerInputMode,
  onFileClick,
  onContextMenu,
  onInlineSubmit,
  onLongPress,
  onDropMoveOrCopy,
}) => {
  const activeFolderId = useWorkspaceFoldersStore((s) => s.activeFolderId);

  return (
    <div className="ms-multi-root-list">
      {folders.map((folder, index) => (
        <MultiRootFolderSection
          key={folder.id}
          folder={folder}
          allFolders={folders}
          index={index}
          isActive={activeFolderId === folder.id}
          openFilePaths={openFilePaths}
          openDirAncestors={openDirAncestors}
          filterQuery={filterQuery}
          normalizedQuery={normalizedQuery}
          matchesFilter={matchesFilter}
          virtualExpandedDirs={virtualExpandedDirs}
          nowMs={nowMs}
          metrics={metrics}
          showFolderIcon={showFolderIcon}
          explorerInputMode={explorerInputMode}
          onFileClick={onFileClick}
          onContextMenu={onContextMenu}
          onInlineSubmit={onInlineSubmit}
          onLongPress={onLongPress}
          onDropMoveOrCopy={onDropMoveOrCopy}
        />
      ))}
    </div>
  );
};
