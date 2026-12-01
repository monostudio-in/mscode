// src/features/explorer/utils/explorerOperations.ts

import { fs } from '@/core/fileSystem';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useTabStore } from '@/store/tabStore';
import { useClipboardStore } from '@/store/clipboardStore';
import { useNotificationStore } from '@/store/notificationStore';
import {
  migrateFileMetadata,
  recordFileEdited,
  removeFileMetadata,
} from '@/core/services/fileMetadataService';
import {
  buildSelectedTree,
  copyTextToClipboard,
  formatRelativePaths,
  getParentDirPath,
  isDescendantPath,
  normalizePath,
  pruneRedundantDescendants,
} from './explorerTreeCopy';

function showQuickToast(
  title: string,
  message: string,
  type: 'info' | 'success' | 'warning' | 'error' = 'info',
  durationMs = 2200,
): void {
  const notif = useNotificationStore.getState();
  const id = `explorer_toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  notif.addNotification({
    id,
    type,
    title,
    source: 'Explorer',
    message,
  });
  setTimeout(() => {
    useNotificationStore.getState().dismissToast(id);
  }, durationMs);
}

/** Unique dest path if name already exists: name → name (1) → name (2) … */
export async function uniqueDestPath(parentPath: string, name: string): Promise<string> {
  const normParent = normalizePath(parentPath);
  const join = (n: string) =>
    normParent === '/' ? `/${n}` : `${normParent}/${n}`;

  let existing = new Set<string>();
  try {
    const entries = await fs.readDir(normParent);
    existing = new Set(entries.map((e) => e.name));
  } catch {
    /* parent may not list; still try original name */
  }

  if (!existing.has(name)) return join(name);

  const dot = name.lastIndexOf('.');
  const hasExt = dot > 0 && !name.startsWith('.');
  const base = hasExt ? name.slice(0, dot) : name;
  const ext = hasExt ? name.slice(dot) : '';

  for (let i = 1; i < 500; i++) {
    const n = `${base} (${i})${ext}`;
    if (!existing.has(n)) return join(n);
  }
  return join(`${base}-${Date.now()}${ext}`);
}

/**
 * Move or copy one or more files/folders into `targetDirPath`.
 * Guards against invalid self/descendant drops and updates open editor tabs on move.
 */
export async function moveOrCopyPaths(
  sourcePaths: string[],
  targetDirPath: string,
  mode: 'move' | 'copy',
): Promise<boolean> {
  const normTarget = normalizePath(targetDirPath);
  const pruned = pruneRedundantDescendants(sourcePaths);
  if (pruned.length === 0) return false;

  const validSources = pruned.filter((src) => {
    const normSrc = normalizePath(src);
    if (normSrc === normTarget) return false;
    if (isDescendantPath(normSrc, normTarget)) return false;
    if (mode === 'move' && getParentDirPath(normSrc) === normTarget) return false;
    return true;
  });

  if (validSources.length === 0) return false;

  let succeeded = 0;
  let failed = 0;

  for (const src of validSources) {
    const name = normalizePath(src).split('/').filter(Boolean).pop();
    if (!name) continue;
    try {
      const destPath = await uniqueDestPath(normTarget, name);
      if (mode === 'move') {
        await fs.rename(src, destPath);
        useTabStore.getState().updateTabPaths(src, destPath);
        useExplorerStore.getState().migrateBinaryWarningPath(src, destPath);
        migrateFileMetadata(src, destPath);
      } else {
        if (typeof (fs as any).copy === 'function') {
          await (fs as any).copy(src, destPath);
        } else {
          const content = await fs.readFile(src);
          await fs.writeFile(destPath, content);
        }
        recordFileEdited(destPath, useExplorerStore.getState().workspacePath);
      }
      succeeded++;
    } catch (err) {
      console.error(`[Explorer] ${mode} failed for ${src}:`, err);
      failed++;
    }
  }

  const store = useExplorerStore.getState();
  if (
    store.workspacePath &&
    normTarget !== normalizePath(store.workspacePath) &&
    !store.expandedFolders.includes(normTarget)
  ) {
    store.toggleFolder(normTarget, true);
  }

  if (mode === 'move' && store.selectionMode) {
    store.exitSelectionMode();
  }

  store.triggerRefresh();

  if (failed > 0 && succeeded === 0) {
    showQuickToast(
      mode === 'move' ? 'Move Failed' : 'Copy Failed',
      `Could not ${mode} selected item${validSources.length === 1 ? '' : 's'}.`,
      'error',
      3000,
    );
    return false;
  }

  if (succeeded > 0) {
    const verb = mode === 'move' ? 'Moved' : 'Copied';
    showQuickToast(
      verb,
      `${verb} ${succeeded} item${succeeded === 1 ? '' : 's'}${failed ? ` (${failed} failed)` : ''}.`,
      failed ? 'warning' : 'success',
    );
  }

  return succeeded > 0;
}

/** Paste all staged clipboard items (copy or cut) into `targetParentPath`. */
export async function pasteClipboardItems(targetParentPath: string): Promise<void> {
  const { clipboardItems, clipboardFile, clearClipboard } = useClipboardStore.getState();
  const items = clipboardItems.length > 0 ? clipboardItems : clipboardFile ? [clipboardFile] : [];
  if (items.length === 0) return;

  const action = items[0]!.action;
  const paths = items.map((i) => i.path);
  const ok = await moveOrCopyPaths(paths, targetParentPath, action === 'cut' ? 'move' : 'copy');

  if (ok && action === 'cut') {
    clearClipboard();
  }
}

/** Stage selected items for Copy or Cut and exit selection mode. */
export function stageSelectedForClipboard(action: 'copy' | 'cut', explicitPaths?: string[]): void {
  const store = useExplorerStore.getState();
  const paths = explicitPaths ?? store.selectedPaths;
  if (paths.length === 0) return;

  useClipboardStore.getState().setClipboardItems(paths, action);
  store.exitSelectionMode();

  const label = action === 'copy' ? 'Copied' : 'Cut';
  showQuickToast(
    label,
    `${label} ${paths.length} item${paths.length === 1 ? '' : 's'}. Open any folder menu to Paste.`,
    'info',
  );
}

/**
 * Select all visible/loaded files & folders in the active workspace
 * (or deselect all if every loaded item is already selected).
 */
export async function toggleSelectAllExplorerItems(): Promise<void> {
  const store = useExplorerStore.getState();
  const { workspacePath, loadedDirEntries, selectedPaths } = store;
  if (!workspacePath) return;

  const normWs = normalizePath(workspacePath);
  const allPathsSet = new Set<string>();

  for (const entries of Object.values(loadedDirEntries)) {
    for (const entry of entries) {
      if (normalizePath(entry.path) !== normWs) {
        allPathsSet.add(entry.path);
      }
    }
  }

  // Fallback if root wasn't registered yet
  if (allPathsSet.size === 0) {
    try {
      const rootEntries = await fs.readDir(workspacePath);
      store.registerLoadedDir(
        workspacePath,
        rootEntries.map((e) => ({ path: e.path, isDirectory: e.isDirectory })),
      );
      rootEntries.forEach((e) => allPathsSet.add(e.path));
    } catch {
      return;
    }
  }

  const allPaths = Array.from(allPathsSet);
  if (allPaths.length === 0) return;

  const allAlreadySelected =
    allPaths.length > 0 && allPaths.every((p) => selectedPaths.includes(p));

  if (allAlreadySelected) {
    store.setSelectedPaths([]);
  } else {
    store.setSelectedPaths(allPaths);
  }
}

/**
 * Permanently delete one or more files/folders using the existing
 * confirmation notification component (`useNotificationStore`).
 */
export function deletePathsWithConfirmation(paths: string[]): void {
  const pruned = pruneRedundantDescendants(paths);
  if (pruned.length === 0) return;

  const isSingle = pruned.length === 1;
  const singleName = pruned[0]!.split('/').filter(Boolean).pop() || pruned[0]!;
  const notifId = `delete_${Date.now()}`;

  const message = isSingle
    ? `Are you sure you want to permanently delete '${singleName}'?`
    : `Are you sure you want to permanently delete ${pruned.length} selected items?`;

  useNotificationStore.getState().addNotification({
    id: notifId,
    type: 'confirmation',
    title: 'Delete Permanently?',
    source: 'Explorer',
    message,
    actions: [
      {
        label: isSingle ? 'Delete' : `Delete (${pruned.length})`,
        variant: 'type1',
        customStyle: { backgroundColor: '#d32f2f', color: '#ffffff', borderColor: '#d32f2f' },
        onClick: async () => {
          useNotificationStore.getState().removeNotification(notifId);
          let failed = 0;
          const { tabs, closeTab } = useTabStore.getState();

          for (const target of pruned) {
            try {
              await fs.delete(target);
              removeFileMetadata(target);
              useExplorerStore.getState().clearBinaryWarningPath(target);
              tabs.forEach((t) => {
                if (t.id === target || t.id.startsWith(`${target}/`)) {
                  closeTab(t.id);
                }
              });
            } catch (error) {
              console.error('[Explorer] Delete failed:', target, error);
              failed++;
            }
          }

          const explorerStore = useExplorerStore.getState();
          if (explorerStore.selectionMode) {
            explorerStore.exitSelectionMode();
          }
          explorerStore.triggerRefresh();

          if (failed > 0) {
            useNotificationStore.getState().addNotification({
              type: 'error',
              title: 'Delete Failed',
              source: 'Explorer',
              message: isSingle
                ? `Failed to delete '${singleName}'.`
                : `Failed to delete ${failed} of ${pruned.length} items.`,
            });
          }
        },
      },
      {
        label: 'Cancel',
        variant: 'type2',
        onClick: () => useNotificationStore.getState().removeNotification(notifId),
      },
    ],
  });
}

/** Copy relative path(s) of selected items line-by-line to clipboard. */
export async function copySelectedRelativePaths(explicitPaths?: string[]): Promise<void> {
  const { selectedPaths, workspacePath } = useExplorerStore.getState();
  const paths = explicitPaths ?? selectedPaths;
  if (paths.length === 0) return;

  const formatted = formatRelativePaths(paths, workspacePath);
  if (!formatted) return;

  await copyTextToClipboard(formatted);
  const count = formatted.split('\n').length;
  showQuickToast(
    'Copied Path' + (count === 1 ? '' : 's'),
    `Copied ${count} relative path${count === 1 ? '' : 's'} to clipboard.`,
    'success',
  );
}

/** Copy a pruned ASCII tree (root + ancestor folders + ONLY selected items) to clipboard. */
export async function copySelectedTree(explicitPaths?: string[]): Promise<void> {
  const { selectedPaths, workspacePath, workspaceName, loadedDirEntries } =
    useExplorerStore.getState();
  const paths = explicitPaths ?? selectedPaths;
  if (paths.length === 0) return;

  const dirLookup: Record<string, boolean> = {};
  for (const entries of Object.values(loadedDirEntries)) {
    for (const entry of entries) {
      dirLookup[normalizePath(entry.path)] = entry.isDirectory;
    }
  }

  const treeText = buildSelectedTree(paths, workspacePath, workspaceName, dirLookup);
  if (!treeText) return;

  await copyTextToClipboard(treeText);
  showQuickToast(
    'Copied Tree',
    `Copied tree structure for ${paths.length} selected item${paths.length === 1 ? '' : 's'}.`,
    'success',
  );
}
