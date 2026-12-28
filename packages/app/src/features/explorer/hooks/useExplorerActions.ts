// src/features/explorer/hooks/useExplorerActions.ts

import { useTabStore } from '@/store/tabStore';
import { useMenuStore, type MenuGroup, type MenuItem } from '@/store/menuStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { fs } from '@/core/fileSystem';
import type { FileStat } from '@/core/fileSystem/IFileSystem';
import { useClipboardStore } from '@/store/clipboardStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { useNotificationStore } from '@/store/notificationStore';
import { customPreviewerRegistry } from '@/core/extensionAPI/registry/previewerRegistry';
import { useFilePickerStore } from '@/store/filePickerStore';
import { useGitStore } from '@/features/git/store/gitStore';
import { toast } from '@/store/toastStore';
import { detectMediaMode } from '@/core/media/mediaKinds';
import { migrateFileMetadata, recordFileEdited } from '@/core/services/fileMetadataService';
import { confirmAndOpenFileWithBinaryGuard } from '@/core/services/binaryFileGuard';
import { installMsxtExtensionWithFeedback, isMsxtFile } from '@/features/extensions/services/msxtIconService';
import { useCompareModalStore } from '@/features/compare/compareModalStore';
import {
  copySelectedRelativePaths,
  copySelectedTree,
  copySelectedTreeAsMarkdown,
  deletePathsWithConfirmation,
  moveOrCopyPaths,
  pasteClipboardItems,
  stageSelectedForClipboard,
  toggleSelectAllExplorerItems,
  uniqueDestPath,
} from '../utils/explorerOperations';
import { copyTextToClipboard, toRelativePath } from '../utils/explorerTreeCopy';
import { formatFriendlyPath, getDisplayBaseName } from '@/features/workspace/workspacePathResolver';
import { t, tn } from '@/core/l10n';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { matchesHtmlPreviewExtension } from '@/features/browser/utils/urlUtils';
import {
  isVirtualGitEntryPath,
  normalizeFsPath,
} from '@/features/git/core/modules/virtualGitBridge';
import { isWorkspaceLaunchFilePath, reloadWorkspaceLaunchConfigs } from '@/features/debug/launchConfigSync';
import { openNewTerminalAtDir } from '@/features/termis/components/terminal/core/terminalWorkspaceHelpers';
import type { ExplorerInputSubmitOptions } from '../components/FileTree/components/ExplorerInputModal';

export function useExplorerActions() {
  const { addTab } = useTabStore();
  const { openMenu, openMenuDirect } = useMenuStore();
  
  const {
    inlineAction, setInlineAction,
    triggerRefresh,
    workspacePath, 
    expandedFolders, toggleFolder,
    enterSelectionMode,
  } = useExplorerStore();

  const {
    clipboardFile,
    clipboardItems,
    setClipboardFile,
    clearClipboard,
  } = useClipboardStore();

  const hasClipboard = clipboardItems.length > 0 || clipboardFile !== null;
  const activeClipboardAction = clipboardItems[0]?.action ?? clipboardFile?.action ?? 'copy';
  const activeClipboardCount = clipboardItems.length || (clipboardFile ? 1 : 0);

  // ─── 1. FILE/WORKSPACE HANDLERS ───

  const handleOpenAsText = (file: FileStat) => {
    if (!file.isDirectory) {
      addTab({ id: `text-${file.path}`, type: 'fallback_text', title: t('(Text) {0}', file.name), filePath: file.path } as any);
    }
  };

  const handleFileClick = (file: FileStat) => {
    if (file.isDirectory) return;
    void confirmAndOpenFileWithBinaryGuard(
      file,
      () => {
        const isMedia = detectMediaMode(file.path) !== 'unknown';
        const hasPreviewer = Boolean(customPreviewerRegistry.getPreviewerForExtension(file.path));
        const hideChrome = isMedia || hasPreviewer;
        addTab({
          id: file.path,
          type: 'code',
          title: file.name,
          filePath: file.path,
          ...(hideChrome
            ? { showStatusBar: false, showBreadcrumb: false }
            : {}),
        });
      },
      () => handleOpenAsText(file),
    );
  };

  const handleDelete = (path: string) => {
    deletePathsWithConfirmation([path]);
  };

  const handleInlineSubmit = async (
    value: string,
    options?: ExplorerInputSubmitOptions,
  ) => {
    const trimmed = value.trim().replace(/^\/+/, '');
    if (!trimmed || !inlineAction) return setInlineAction(null);
    const targetPath = inlineAction.parentPath === '/' ? `/${trimmed}` : `${inlineAction.parentPath}/${trimmed}`;

    try {
      if (inlineAction.type === 'newFile') {
        await fs.writeFile(targetPath, options?.initialContent ?? '');
        recordFileEdited(targetPath, workspacePath);
        if (isWorkspaceLaunchFilePath(targetPath, workspacePath)) {
          void reloadWorkspaceLaunchConfigs();
        }
        if (options?.openAfterCreate) {
          const createdName = targetPath.split('/').filter(Boolean).pop() || trimmed;
          handleFileClick({
            name: createdName,
            path: targetPath,
            isDirectory: false,
          });
        }
      } else if (inlineAction.type === 'newFolder') {
        await fs.mkdir(targetPath);
      } else if (inlineAction.type === 'rename' && inlineAction.targetPath) {
        await fs.rename(inlineAction.targetPath, targetPath);
        useTabStore.getState().updateTabPaths(inlineAction.targetPath, targetPath);
        useExplorerStore.getState().migrateBinaryWarningPath(inlineAction.targetPath, targetPath);
        migrateFileMetadata(inlineAction.targetPath, targetPath);
        if (
          isWorkspaceLaunchFilePath(inlineAction.targetPath, workspacePath) ||
          isWorkspaceLaunchFilePath(targetPath, workspacePath)
        ) {
          void reloadWorkspaceLaunchConfigs();
        }
        if (!inlineAction.isDirectory && options?.openAfterRename) {
          const renamedName = targetPath.split('/').filter(Boolean).pop() || trimmed;
          handleFileClick({
            name: renamedName,
            path: targetPath,
            isDirectory: false,
          });
        }
      }
    } catch (err) {
      console.error(err);
    }
    setInlineAction(null);
    triggerRefresh();
  };
  
  const handleCopyPath = async (path: string) => {
    await copyTextToClipboard(formatFriendlyPath(path));
  };

  const handleCopyRelativePath = async (path: string) => {
    if (!workspacePath) return;
    const relPath = toRelativePath(path, workspacePath);
    await copyTextToClipboard(relPath);
  };

  const handlePaste = async (targetParentPath: string) => {
    await pasteClipboardItems(targetParentPath);
  };

  const handleDropMoveOrCopy = async (
    sourcePaths: string[],
    targetDirPath: string,
    mode: 'move' | 'copy',
  ) => {
    await moveOrCopyPaths(sourcePaths, targetDirPath, mode);
  };

  /**
   * Insert (copy) one or more external files/folders into targetParentPath.
   * Uses multi-select File Picker; confirm is disabled until something is marked.
   * Large batches show a cancellable progress toast with shine animation.
   */
  const handleInsert = async (targetParentPath: string) => {
    const picked = await useFilePickerStore.getState().showMultiPicker({
      title: t('Insert Files & Folders'),
      icon: 'add',
      buttonText: t('Insert'),
      allowCreate: false,
    });
    if (!picked || picked.length === 0) return;

    const notif = useNotificationStore.getState();
    const notifId = `insert_${Date.now()}`;
    let cancelled = false;

    notif.addNotification({
      id: notifId,
      type: 'loading',
      title: t('Inserting…'),
      message: `${0} / ${picked.length}`,
      source: t('Explorer'),
      progress: 0,
      actions: [
        {
          label: t('Cancel'),
          variant: 'type2',
          onClick: () => {
            cancelled = true;
            notif.updateNotification(notifId, {
              type: 'warning',
              title: t('Insert cancelled'),
              message: t('Stopping after current item…'),
              progress: undefined,
              actions: [],
            });
          },
        },
      ],
    });
    // Expand so Cancel is visible (addNotification omits `collapsed` from its input type)
    notif.updateNotification(notifId, { collapsed: false });

    let done = 0;
    let failed = 0;

    for (const src of picked) {
      if (cancelled) break;
      const name = getDisplayBaseName(src, 'item');
      try {
        const destPath = await uniqueDestPath(targetParentPath, name);
        if (typeof (fs as any).copy === 'function') {
          await (fs as any).copy(src, destPath);
        } else {
          // File-only fallback when copy() is unavailable
          const content = await fs.readFile(src);
          await fs.writeFile(destPath, content);
        }
      } catch (err) {
        console.error('Insert item failed:', src, err);
        failed++;
      }
      done++;
      const pct = Math.round((done / picked.length) * 100);
      if (!cancelled) {
        notif.updateNotification(notifId, {
          message: failed
            ? t('{0} / {1} ({2} failed)', done, picked.length, failed)
            : `${done} / ${picked.length}`,
          progress: pct,
        });
      }
    }

    triggerRefresh();

    if (cancelled) {
      notif.updateNotification(notifId, {
        type: 'warning',
        title: t('Insert cancelled'),
        message: failed
          ? t('{0} of {1} completed, {2} failed.', done, picked.length, failed)
          : t('{0} of {1} completed.', done, picked.length),
        progress: undefined,
        actions: [],
      });
      setTimeout(() => notif.dismissToast(notifId), 2500);
      return;
    }

    notif.updateNotification(notifId, {
      type: failed === picked.length ? 'error' : failed > 0 ? 'warning' : 'success',
      title: failed === picked.length ? t('Insert failed') : failed > 0 ? t('Insert finished with errors') : t('Insert complete'),
      message:
        failed === 0
          ? tn('{0} item inserted.', '{0} items inserted.', done)
          : t('{0} inserted, {1} failed.', done - failed, failed),
      progress: undefined,
      actions: [],
    });
    setTimeout(() => notif.dismissToast(notifId), 4000);
  };

  // ─── 2. SELECTION QUICK MENU (ONLY WHEN SELECTION MODE IS ACTIVE) ───

  const openSelectionQuickMenu = (x: number, y: number, file: FileStat) => {
    if (!workspacePath || file.path === workspacePath) return;

    const { selectedPaths, selectPath, virtualGitDir } = useExplorerStore.getState();
    const effectivePaths = selectedPaths.length > 0 ? selectedPaths : [file.path];
    if (selectedPaths.length === 0) {
      selectPath(file.path);
    }
    const hasVirtualGitSelection = effectivePaths.some((p) =>
      isVirtualGitEntryPath(p, virtualGitDir),
    );

    const selectionItems: MenuItem[] = [
      ...(!hasVirtualGitSelection
        ? [
            {
              id: 'lp-copy',
              label: 'Copy',
              icon: 'copy',
              onClick: () => stageSelectedForClipboard('copy'),
            },
            {
              id: 'lp-cut',
              label: 'Cut',
              icon: 'move',
              onClick: () => stageSelectedForClipboard('cut'),
            },
          ]
        : []),
      {
        id: 'lp-select-all',
        label: 'Select All',
        icon: 'check-all',
        onClick: () => void toggleSelectAllExplorerItems(),
      },
      { id: 'lp-sep-1', type: 'separator' },
      {
        id: 'lp-copy-path-menu',
        label: 'Copy Path',
        icon: 'link',
        children: [
          {
            id: 'lp-copy-paths',
            label: 'Copy Relative Path(s)',
            icon: 'link',
            onClick: () => void copySelectedRelativePaths(),
          },
          {
            id: 'lp-copy-tree',
            label: 'Copy Tree',
            icon: 'list-tree',
            onClick: () => void copySelectedTree(),
          },
          {
            id: 'lp-copy-tree-md',
            label: 'Copy Tree as Markdown',
            icon: 'markdown',
            onClick: () => void copySelectedTreeAsMarkdown(),
          },
        ],
      },
      {
        id: 'lp-delete',
        label: 'Delete',
        icon: 'trash',
        onClick: () => deletePathsWithConfirmation(useExplorerStore.getState().selectedPaths),
      },
      { id: 'lp-sep-2', type: 'separator' },
      {
        id: 'lp-cancel-selection',
        label: 'Cancel Selection',
        icon: 'close',
        onClick: () => useExplorerStore.getState().exitSelectionMode(),
      },
    ];

    openMenuDirect(x, y, selectionItems);
  };

  // ─── 3. THE ADVANCED CONTEXT MENU HANDLER ───

  const openNormalContextMenu = (
    x: number,
    y: number,
    clickedFile?: FileStat,
    clickedParentPath: string = workspacePath || '/',
    extraGroups?: MenuGroup[],
  ) => {
    if (!workspacePath) return;

    const targetParentPath = clickedFile ? (clickedFile.isDirectory ? clickedFile.path : clickedParentPath) : workspacePath;

    const ensureOpen = () => {
      if (targetParentPath !== workspacePath && !expandedFolders.includes(targetParentPath)) {
        toggleFolder(targetParentPath, true);
      }
    };
    
    const isRoot = clickedFile?.path === workspacePath;
    const virtualGitDir = useExplorerStore.getState().virtualGitDir;
    const isVirtualGitItem = Boolean(
      clickedFile &&
        (clickedFile.isVirtualGit || isVirtualGitEntryPath(clickedFile.path, virtualGitDir)),
    );
    const isVirtualGitRoot = Boolean(
      clickedFile &&
        (clickedFile.isVirtualGit ||
          (virtualGitDir && normalizeFsPath(clickedFile.path) === normalizeFsPath(virtualGitDir))),
    );

    contextKeyService.setContext('explorerResourceIsFolder', clickedFile ? clickedFile.isDirectory : true);
    contextKeyService.setContext('explorerResourcePath', clickedFile?.path || workspacePath);
    contextKeyService.setContext('explorerResourceExt', clickedFile?.name.split('.').pop() || '');
    contextKeyService.setContext('clickedFile&isRoot', clickedFile && !isRoot);

    let hasCustomPreviewer = false;
    let previewerName = 'Preview';
    if (clickedFile && !clickedFile.isDirectory) {
       const previewer = customPreviewerRegistry.getPreviewerForExtension(clickedFile.name);
       if (previewer) {
         hasCustomPreviewer = true;
         previewerName = previewer.name;
       }
    }

    const isMsxt = Boolean(clickedFile && !clickedFile.isDirectory && isMsxtFile(clickedFile.name));
    const appSettings = useSettingsStore.getState().settings;
    const showHiddenFiles = appSettings['explorer.showHiddenFiles'] !== false;
    const browserExplorerEnabled =
      appSettings['browser.enabled'] !== false &&
      appSettings['browser.preview.explorerMenuItem'] !== false;
    const canPreviewInMonoBrowser = Boolean(
      browserExplorerEnabled &&
      clickedFile &&
      !clickedFile.isDirectory &&
      matchesHtmlPreviewExtension(
        clickedFile.name,
        appSettings['browser.preview.htmlExtensions'] as string[] | undefined,
      ),
    );

    openMenu('sidebar/files/tree', x, y, [
      {
        options: isMsxt && clickedFile ? [
          {
            id: 'install-msxt-extension',
            label: 'Install Extension',
            icon: 'extensions',
            onClick: () => {
              void installMsxtExtensionWithFeedback(clickedFile.path, clickedFile.name);
            },
          },
        ] : []
      },
      {
        options: [
          ...(canPreviewInMonoBrowser && clickedFile ? [{
            id: 'preview-in-mono-browser',
            label: t('Preview in Mono Browser'),
            icon: 'globe',
            onClick: () => {
              void commands.executeCommand('mscode.browser.openFile', clickedFile.path);
            },
          }] : []),
          ...(hasCustomPreviewer && clickedFile ? [
            { id: 'open-preview', label: t('Open in {0}', previewerName), icon: 'open-preview', onClick: () => handleFileClick(clickedFile) },
            { id: 'open-text', label: 'Open as Text', icon: 'file-text', onClick: () => handleOpenAsText(clickedFile) }
          ] : []),
        ]
      },
      {
        options: clickedFile && !isRoot ? [
          {
            id: 'select',
            label: 'Select',
            icon: 'checklist',
            onClick: () => enterSelectionMode(clickedFile.path),
          },
          ...(!clickedFile.isDirectory ? (() => {
            const cleanTarget = clickedFile.path.replace(/\\/g, '/').replace(/\/+$/, '');
            const isBookmarked = useExplorerStore.getState().bookmarkedFiles.some(
              (b) => b.path.replace(/\\/g, '/').replace(/\/+$/, '') === cleanTarget,
            );
            return [
              {
                id: 'compare-file',
                label: t('Compare…'),
                icon: 'files',
                onClick: () => {
                  useCompareModalStore.getState().openForFile(clickedFile.path, clickedFile.name);
                },
              },
              {
                id: 'toggle-bookmark-file',
                label: isBookmarked ? t('Remove Bookmark') : t('Bookmark'),
                icon: 'star',
                onClick: () => {
                  const added = useExplorerStore.getState().toggleBookmarkFile(clickedFile.path, clickedFile.name);
                  toast.info(added ? t('Bookmarked {0}', clickedFile.name) : t('Removed bookmark for {0}', clickedFile.name));
                },
              },
            ];
          })() : []),
        ] : []
      },
      {
        options: [
          {
            id: 'nf',
            label: 'New Folder',
            icon: 'new-folder',
            showOnlyWhenSubOptionAvailable: true,
            children: [
              { id: 'nf-new', label: 'New Folder...', icon: 'new-folder', onClick: () => { isRoot ? commands.executeCommand('explorer.newFolder') : setInlineAction({ type: 'newFolder', parentPath: targetParentPath, initialValue: '' }); ensureOpen(); } }
            ]
          },
          {
            id: 'nfile',
            label: 'New File',
            icon: 'new-file',
            showOnlyWhenSubOptionAvailable: true,
            children: [ 
              { id: 'nfile-new', label: 'New File...', icon: 'new-file', onClick: () => { isRoot ? commands.executeCommand('explorer.newFile') : setInlineAction({ type: 'newFile', parentPath: targetParentPath, initialValue: '' }); ensureOpen(); } }
            ]
          },
          {
            id: 'insert',
            label: 'Insert…',
            icon: 'add',
            onClick: () => {
              ensureOpen();
              void handleInsert(targetParentPath);
            },
          },
          ...(clickedFile?.isDirectory && !isVirtualGitItem ? [{
            id: 'open-in-terminal',
            label: t('Open in Terminal'),
            icon: 'terminal',
            onClick: () => {
              void openNewTerminalAtDir(clickedFile.path, clickedFile.name);
            },
          }] : []),
        ]
      },
      {
        options: clickedFile && !isRoot && !isVirtualGitItem ? [
          { id: 'cut',  label: 'Cut',  icon: 'move', onClick: () => setClipboardFile(clickedFile.path, 'cut') },
          { id: 'copy', label: 'Copy', icon: 'copy', onClick: () => setClipboardFile(clickedFile.path, 'copy') },
        ] : []
      },
      {
        options: [
          {
            id: 'paste',
            label: activeClipboardCount > 1 ? t('Paste ({0} items)', activeClipboardCount) : 'Paste',
            icon: 'clippy',
            disabled: !hasClipboard || isVirtualGitItem,
            onClick: () => { void handlePaste(targetParentPath); ensureOpen(); },
          },
          ...(hasClipboard ? [{
            id: 'cancel-clipboard',
            label: activeClipboardAction === 'cut' ? 'Cancel Cut' : 'Cancel Copy',
            icon: 'close',
            onClick: () => clearClipboard()
          }] : [])
        ]
      },
      {
        options: clickedFile ? [
          {
            id: 'copy-path-menu',
            label: isRoot ? t('Copy') : 'Copy Path',
            icon: isRoot ? 'copy' : 'link',
            children: isRoot ? [
              { id: 'copypath',    label: t('Copy Path'),             icon: 'link',      onClick: () => void handleCopyPath(clickedFile.path) },
              {
                id: 'copytree',
                label: t('Copy Full Tree'),
                icon: 'list-tree',
                onClick: () =>
                  void copySelectedTree([clickedFile.path], {
                    rootPath: clickedFile.path,
                    rootName: clickedFile.name,
                  }),
              },
              {
                id: 'copytree-md',
                label: t('Copy Tree as Markdown'),
                icon: 'markdown',
                onClick: () =>
                  void copySelectedTreeAsMarkdown([clickedFile.path], {
                    rootPath: clickedFile.path,
                    rootName: clickedFile.name,
                  }),
              },
            ] : [
              { id: 'copypath',    label: 'Copy Path',             icon: 'link',      onClick: () => void handleCopyPath(clickedFile.path) },
              { id: 'copyrel',     label: 'Copy Relative Path',    icon: 'link',      onClick: () => void handleCopyRelativePath(clickedFile.path) },
              { id: 'copytree',    label: 'Copy Tree',             icon: 'list-tree', onClick: () => void copySelectedTree([clickedFile.path]) },
              { id: 'copytree-md', label: 'Copy Tree as Markdown', icon: 'markdown',  onClick: () => void copySelectedTreeAsMarkdown([clickedFile.path]) },
            ],
          },
          ...(!isRoot && useGitStore.getState().isGitRepo ? [{
            id: 'add-to-gitignore',
            label: 'Add to .gitignore',
            icon: 'eye-closed',
            onClick: async () => {
              if (!workspacePath) return;
              const relRaw = toRelativePath(clickedFile.path, workspacePath).replace(/\\/g, '/').replace(/^\/+/, '');
              if (!relRaw) return;
              const pattern = clickedFile.isDirectory ? `${relRaw.replace(/\/+$/, '')}/` : relRaw;
              const gitignorePath = `${workspacePath.replace(/\/+$/, '')}/.gitignore`;
              try {
                let existing = '';
                try {
                  const raw = await fs.readFile(gitignorePath);
                  existing = typeof raw === 'string'
                    ? raw
                    : raw && (raw as any).byteLength
                      ? new TextDecoder().decode(raw as any)
                      : String(raw ?? '');
                } catch {
                  existing = '';
                }
                const lines = existing.split(/\r?\n/).map((l) => l.trim());
                if (lines.includes(pattern)) {
                  toast.info(t('Already in .gitignore: {0}', pattern));
                  return;
                }
                const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
                await fs.writeFile(gitignorePath, `${existing}${prefix}${pattern}\n`);
                toast.success(t('Added "{0}" to .gitignore', pattern));
                triggerRefresh();
                void useGitStore.getState().refresh();
              } catch (err: any) {
                useNotificationStore.getState().addNotification({
                  type: 'error',
                  title: t('Add to .gitignore'),
                  source: t('Git'),
                  message: err?.message ?? t('Could not update .gitignore'),
                });
              }
            },
          }] : []),
        ] : []
      },
      {
        options: isRoot ? [
          {
            id: 'toggle-hidden-files',
            label: showHiddenFiles ? t('Hide Hidden Files') : t('Show Hidden Files'),
            icon: showHiddenFiles ? 'eye-closed' : 'eye',
            checked: showHiddenFiles,
            onClick: () => {
              const current = useSettingsStore.getState().settings['explorer.showHiddenFiles'] !== false;
              useSettingsStore.getState().updateSetting('explorer.showHiddenFiles', !current);
            },
          },
          { id: 'of', label: 'Open Folder',  icon: 'folder-opened', onClick: () => commands.executeCommand('workbench.action.files.openFolder') },
          { id: 'cf', label: 'Close Folder', icon: 'close',         onClick: () => commands.executeCommand('workbench.action.closeFolder') },
        ] : (clickedFile ? [
          ...(!isVirtualGitRoot ? [{ id: 'ren', label: 'Rename...', icon: 'edit', shortcut: 'F2', onClick: () => setInlineAction({ type: 'rename', targetPath: clickedFile.path, parentPath: clickedParentPath, initialValue: clickedFile.name, isDirectory: clickedFile.isDirectory }) }] : []),
          { id: 'del', label: 'Delete Permanently',  icon: 'trash', shortcut: 'Del', onClick: () => handleDelete(clickedFile.path) },
        ] : [])
      },
      ...(extraGroups && extraGroups.length > 0 ? extraGroups : []),
    ]);
  };

  const handleLongPress = (x: number, y: number, file: FileStat, parentPath: string) => {
    if (!workspacePath || file.path === workspacePath) return;
    const { selectionMode } = useExplorerStore.getState();
    if (selectionMode) {
      openSelectionQuickMenu(x, y, file);
    } else {
      // Never enable selection mode on long press — open the standard file context menu
      openNormalContextMenu(x, y, file, parentPath);
    }
  };

  const handleContextMenu = (e: React.MouseEvent, clickedFile?: FileStat, clickedParentPath: string = workspacePath || '/') => {
    e.preventDefault(); e.stopPropagation();
    if (!workspacePath) return;

    const { selectionMode } = useExplorerStore.getState();

    // If selection mode is active and user right-clicks a non-root item, offer batch selection actions
    if (selectionMode && clickedFile && clickedFile.path !== workspacePath) {
      openSelectionQuickMenu(e.clientX, e.clientY, clickedFile);
      return;
    }

    openNormalContextMenu(e.clientX, e.clientY, clickedFile, clickedParentPath);
  };

  const openContextMenuWithExtras = (
    x: number,
    y: number,
    clickedFile: FileStat | undefined,
    clickedParentPath: string = workspacePath || '/',
    extraGroups?: MenuGroup[],
  ) => {
    openNormalContextMenu(x, y, clickedFile, clickedParentPath, extraGroups);
  };

  return {
    handleFileClick, 
    handleDelete, 
    handleInlineSubmit, 
    handleContextMenu,
    handleLongPress,
    handleDropMoveOrCopy,
    openContextMenuWithExtras,
  };
}