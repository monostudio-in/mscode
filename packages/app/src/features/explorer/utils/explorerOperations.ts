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
  collectRecursiveTreePaths,
  copyTextToClipboard,
  formatRelativePaths,
  getParentDirPath,
  isDescendantPath,
  normalizePath,
  pruneRedundantDescendants,
} from './explorerTreeCopy';
import {
  getExplorerParentDir,
  isHiddenEntryName,
  matchesTreeIgnorePattern,
  normalizeTreeIgnorePatterns,
} from '../services/explorerSyncHelpers';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import {
  formatFriendlyPath,
  getDisplayBaseName,
  isSafUri,
} from '@/features/workspace/workspacePathResolver';
import {
  useExplorerFileOpStore,
  type ExplorerFileOpItem,
} from '../store/explorerFileOpStore';
import { isVirtualGitEntryPath } from '@/features/git/core/modules/virtualGitBridge';
import { isWorkspaceLaunchFilePath, reloadWorkspaceLaunchConfigs } from '@/features/debug/launchConfigSync';
import { t, tn } from '@/core/l10n';

const FILE_OP_MODAL_ITEM_THRESHOLD = 10;
const FILE_OP_MODAL_SIZE_THRESHOLD_BYTES = 5 * 1024 * 1024; // 5 MB
const DELETE_BATCH_SIZE = 4;
const MAX_SCAN_ITEMS = 5000;

interface ScannedEntry {
  path: string;
  name: string;
  parentDisplay: string;
  isDirectory: boolean;
  size: number;
  depth: number;
}

interface ScanResult {
  levels: ScannedEntry[][];
  totalCount: number;
  totalBytes: number;
  exceedsThreshold: boolean;
  truncated: boolean;
  cancelled: boolean;
}

function toFriendlyParent(path: string): string {
  const parent = getExplorerParentDir(path);
  if (!parent || parent === path) return '';
  return formatFriendlyPath(parent);
}

function toOpItem(entry: { path: string; name?: string; isDirectory: boolean }): ExplorerFileOpItem {
  const name = entry.name || getDisplayBaseName(entry.path, 'item');
  return {
    path: entry.path,
    name,
    parentDisplay: toFriendlyParent(entry.path),
    isDirectory: entry.isDirectory,
  };
}

function matchesTargetOrChild(candidateId: string, target: string): boolean {
  if (candidateId === target) return true;
  if (candidateId.startsWith(`${target}/`)) return true;
  if (isSafUri(target)) {
    const lowerTarget = target.toLowerCase();
    const lowerCand = candidateId.toLowerCase();
    if (lowerCand.startsWith(`${lowerTarget}%2f`)) return true;
  }
  return false;
}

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
    source: t('Explorer'),
    message,
  });
  setTimeout(() => {
    useNotificationStore.getState().dismissToast(id);
  }, durationMs);
}

function buildKnownDirMap(): Map<string, { isDirectory: boolean; size: number }> {
  const map = new Map<string, { isDirectory: boolean; size: number }>();
  const { loadedDirEntries } = useExplorerStore.getState();
  for (const entries of Object.values(loadedDirEntries)) {
    for (const e of entries) {
      map.set(normalizePath(e.path), {
        isDirectory: e.isDirectory,
        size: typeof (e as { size?: number }).size === 'number' ? Math.max(0, (e as { size?: number }).size!) : 0,
      });
    }
  }
  return map;
}

async function resolveEntryMeta(
  targetPath: string,
  knownMap: Map<string, { isDirectory: boolean; size: number }>,
): Promise<{ isDirectory: boolean; size: number }> {
  const cached = knownMap.get(normalizePath(targetPath));
  if (cached && (cached.isDirectory || cached.size > 0)) {
    return cached;
  }
  if (typeof fs.stat === 'function') {
    try {
      const st = await fs.stat(targetPath);
      if (st) {
        return {
          isDirectory: Boolean(st.isDirectory),
          size: typeof st.size === 'number' && st.size > 0 ? st.size : 0,
        };
      }
    } catch {
      /* fallback to cached or file assumption */
    }
  }
  return cached ?? { isDirectory: false, size: 0 };
}

/**
 * BFS level-by-level scan of targets so we can:
 * 1. Decide whether item count (>10) or total size (>=5 MB) warrants the progress modal.
 * 2. Delete bottom-up level-by-level (Linux style) for SAF & non-empty folders.
 * 3. Honour user cancellation between every step.
 */
async function scanOperationTargets(
  roots: string[],
  isCancelled: () => boolean,
): Promise<ScanResult> {
  const knownMap = buildKnownDirMap();
  const visited = new Set<string>();
  const levels: ScannedEntry[][] = [];
  let totalCount = 0;
  let totalBytes = 0;
  let truncated = false;

  const rootLevel: ScannedEntry[] = [];
  for (const rawPath of roots) {
    if (isCancelled()) {
      return { levels, totalCount, totalBytes, exceedsThreshold: false, truncated: false, cancelled: true };
    }
    const norm = normalizePath(rawPath);
    if (visited.has(norm)) continue;
    visited.add(norm);
    const meta = await resolveEntryMeta(rawPath, knownMap);
    rootLevel.push({
      path: rawPath,
      name: getDisplayBaseName(rawPath, 'item'),
      parentDisplay: toFriendlyParent(rawPath),
      isDirectory: meta.isDirectory,
      size: meta.size,
      depth: 0,
    });
    totalCount++;
    totalBytes += meta.size;
  }

  if (rootLevel.length > 0) levels.push(rootLevel);

  let depth = 0;
  while (depth < levels.length) {
    if (isCancelled()) {
      return { levels, totalCount, totalBytes, exceedsThreshold: false, truncated, cancelled: true };
    }
    const curLevel = levels[depth]!;
    const nextLevel: ScannedEntry[] = [];

    for (const item of curLevel) {
      if (isCancelled()) {
        return { levels, totalCount, totalBytes, exceedsThreshold: false, truncated, cancelled: true };
      }
      if (!item.isDirectory) continue;
      if (totalCount >= MAX_SCAN_ITEMS) {
        truncated = true;
        break;
      }

      try {
        const children = await fs.readDir(item.path);
        for (const child of children) {
          if (isCancelled()) {
            return { levels, totalCount, totalBytes, exceedsThreshold: false, truncated, cancelled: true };
          }
          const normChild = normalizePath(child.path);
          if (visited.has(normChild)) continue;
          visited.add(normChild);
          const childSize =
            typeof child.size === 'number' && child.size > 0 ? child.size : 0;
          nextLevel.push({
            path: child.path,
            name: child.name || getDisplayBaseName(child.path, 'item'),
            parentDisplay: toFriendlyParent(child.path),
            isDirectory: Boolean(child.isDirectory),
            size: childSize,
            depth: depth + 1,
          });
          totalCount++;
          totalBytes += childSize;
          if (totalCount >= MAX_SCAN_ITEMS) {
            truncated = true;
            break;
          }
        }
      } catch {
        /* unreadable folder — leave root entry to try deleting directly */
      }
      if (truncated) break;
    }

    if (nextLevel.length > 0) levels.push(nextLevel);
    if (truncated) break;
    depth++;
  }

  const exceedsThreshold =
    totalCount > FILE_OP_MODAL_ITEM_THRESHOLD ||
    totalBytes >= FILE_OP_MODAL_SIZE_THRESHOLD_BYTES;

  return { levels, totalCount, totalBytes, exceedsThreshold, truncated, cancelled: false };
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
 * Copy a single file or directory recursively with per-file progress and cancellation.
 */
async function copyEntryWithProgress(
  src: string,
  dest: string,
  isDirectory: boolean,
  ctx: {
    wsPath: string | null;
    isCancelled: () => boolean;
    onProgress: (item: ExplorerFileOpItem, size: number, ok: boolean) => void;
    onTouchedLaunch: () => void;
  },
  sizeHint = 0,
): Promise<{ succeeded: number; failed: number; cancelled: boolean }> {
  if (ctx.isCancelled()) return { succeeded: 0, failed: 0, cancelled: true };

  if (!isDirectory) {
    const item = toOpItem({ path: src, isDirectory: false });
    try {
      if (typeof (fs as any).copy === 'function') {
        await (fs as any).copy(src, dest);
      } else {
        const content = await fs.readFile(src);
        await fs.writeFile(dest, content);
      }
      recordFileEdited(dest, ctx.wsPath);
      if (isWorkspaceLaunchFilePath(src, ctx.wsPath) || isWorkspaceLaunchFilePath(dest, ctx.wsPath)) {
        ctx.onTouchedLaunch();
      }
      ctx.onProgress(item, sizeHint, true);
      return { succeeded: 1, failed: 0, cancelled: false };
    } catch (err) {
      console.error(`[Explorer] copy failed for ${src}:`, err);
      ctx.onProgress(item, sizeHint, false);
      return { succeeded: 0, failed: 1, cancelled: false };
    }
  }

  let succeeded = 0;
  let failed = 0;
  const dirItem = toOpItem({ path: src, isDirectory: true });
  try {
    await fs.mkdir(dest);
    ctx.onProgress(dirItem, 0, true);
    succeeded++;
  } catch (err) {
    console.error(`[Explorer] mkdir failed during copy for ${dest}:`, err);
    ctx.onProgress(dirItem, 0, false);
    return { succeeded: 0, failed: 1, cancelled: false };
  }

  let children: Array<{ name: string; path: string; isDirectory: boolean; size?: number }> = [];
  try {
    children = await fs.readDir(src);
  } catch {
    return { succeeded, failed, cancelled: false };
  }

  for (const child of children) {
    if (ctx.isCancelled()) return { succeeded, failed, cancelled: true };
    const childName = child.name || getDisplayBaseName(child.path, 'item');
    const childDest = dest === '/' ? `/${childName}` : `${dest}/${childName}`;
    const childRes = await copyEntryWithProgress(
      child.path,
      childDest,
      Boolean(child.isDirectory),
      ctx,
      typeof child.size === 'number' && child.size > 0 ? child.size : 0,
    );
    succeeded += childRes.succeeded;
    failed += childRes.failed;
    if (childRes.cancelled) return { succeeded, failed, cancelled: true };
  }

  return { succeeded, failed, cancelled: false };
}

/**
 * Move or copy one or more files/folders into `targetDirPath`.
 * Shows the animated mscode progress modal when >10 items or >=5 MB are involved.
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

  const virtualGitDir = useExplorerStore.getState().virtualGitDir;
  const blockedVirtual = pruned.some(
    (src) =>
      isVirtualGitEntryPath(src, virtualGitDir) ||
      isVirtualGitEntryPath(normTarget, virtualGitDir),
  );
  if (blockedVirtual) {
    showQuickToast(
      mode === 'move' ? t('Move Blocked') : t('Copy Blocked'),
      t('Virtual .git items cannot be copied or moved.'),
      'warning',
      2600,
    );
    return false;
  }

  const validSources = pruned.filter((src) => {
    const normSrc = normalizePath(src);
    if (normSrc === normTarget) return false;
    if (isDescendantPath(normSrc, normTarget)) return false;
    if (mode === 'move' && getParentDirPath(normSrc) === normTarget) return false;
    return true;
  });

  if (validSources.length === 0) return false;

  let cancelFlag = false;
  const opStore = useExplorerFileOpStore.getState();
  let modalOpen = false;

  const ensureModalOpen = (totalCount: number, totalBytes: number, status: 'scanning' | 'running') => {
    if (!modalOpen) {
      modalOpen = true;
      useExplorerFileOpStore.getState().openOp({
        operation: mode,
        totalCount,
        totalBytes,
        status,
        onCancel: () => {
          cancelFlag = true;
        },
      });
    } else {
      useExplorerFileOpStore.getState().updateOp({ totalCount, totalBytes, status });
    }
  };

  if (validSources.length > FILE_OP_MODAL_ITEM_THRESHOLD) {
    ensureModalOpen(validSources.length, 0, 'scanning');
  }

  const scan = await scanOperationTargets(validSources, () => cancelFlag);
  if (scan.cancelled) {
    if (modalOpen) useExplorerFileOpStore.getState().finishOp('cancelled');
    return false;
  }

  if (scan.exceedsThreshold) {
    ensureModalOpen(scan.totalCount, scan.totalBytes, 'running');
  } else if (modalOpen) {
    opStore.updateOp({ totalCount: scan.totalCount, totalBytes: scan.totalBytes, status: 'running' });
  }

  let succeeded = 0;
  let failed = 0;
  let processedItems = 0;
  let processedBytes = 0;
  let touchedLaunchConfig = false;
  const wsPath = useExplorerStore.getState().workspacePath;
  const rootEntries = scan.levels[0] ?? [];

  for (const entry of rootEntries) {
    if (cancelFlag) break;
    const src = entry.path;
    const name = entry.name || getDisplayBaseName(src, 'item');
    if (!name) continue;

    if (modalOpen) {
      useExplorerFileOpStore.getState().updateOp({
        currentItem: toOpItem(entry),
      });
    }

    try {
      const destPath = await uniqueDestPath(normTarget, name);
      if (mode === 'move') {
        await fs.rename(src, destPath);
        useTabStore.getState().updateTabPaths(src, destPath);
        useExplorerStore.getState().migrateBinaryWarningPath(src, destPath);
        migrateFileMetadata(src, destPath);
        if (isWorkspaceLaunchFilePath(src, wsPath) || isWorkspaceLaunchFilePath(destPath, wsPath)) {
          touchedLaunchConfig = true;
        }
        succeeded++;
        processedItems += entry.isDirectory && modalOpen ? 1 : 1;
        processedBytes += entry.size;
        if (modalOpen) {
          useExplorerFileOpStore.getState().recordItem({
            ...toOpItem(entry),
            status: 'done',
          });
          useExplorerFileOpStore.getState().updateOp({
            completedCount: succeeded,
            failedCount: failed,
            processedBytes,
          });
        }
      } else {
        if (modalOpen && entry.isDirectory) {
          const res = await copyEntryWithProgress(
            src,
            destPath,
            true,
            {
              wsPath,
              isCancelled: () => cancelFlag,
              onTouchedLaunch: () => {
                touchedLaunchConfig = true;
              },
              onProgress: (item, sz, ok) => {
                if (ok) succeeded++;
                else failed++;
                processedItems++;
                processedBytes += sz;
                useExplorerFileOpStore.getState().updateOp({
                  currentItem: item,
                  completedCount: succeeded,
                  failedCount: failed,
                  processedBytes,
                });
                useExplorerFileOpStore.getState().recordItem({
                  ...item,
                  status: ok ? 'done' : 'failed',
                });
              },
            },
            entry.size,
          );
          if (res.cancelled) break;
        } else {
          if (typeof (fs as any).copy === 'function') {
            await (fs as any).copy(src, destPath);
          } else {
            const content = await fs.readFile(src);
            await fs.writeFile(destPath, content);
          }
          recordFileEdited(destPath, wsPath);
          if (isWorkspaceLaunchFilePath(src, wsPath) || isWorkspaceLaunchFilePath(destPath, wsPath)) {
            touchedLaunchConfig = true;
          }
          succeeded++;
          processedItems++;
          processedBytes += entry.size;
          if (modalOpen) {
            useExplorerFileOpStore.getState().recordItem({
              ...toOpItem(entry),
              status: 'done',
            });
            useExplorerFileOpStore.getState().updateOp({
              completedCount: succeeded,
              failedCount: failed,
              processedBytes,
            });
          }
        }
      }
    } catch (err) {
      console.error(`[Explorer] ${mode} failed for ${src}:`, err);
      failed++;
      processedItems++;
      if (modalOpen) {
        useExplorerFileOpStore.getState().recordItem({
          ...toOpItem(entry),
          status: 'failed',
          error: err instanceof Error ? err.message : undefined,
        });
        useExplorerFileOpStore.getState().updateOp({
          completedCount: succeeded,
          failedCount: failed,
        });
      }
    }
  }

  // Keep move progress bar at exact count if directories moved in one rename()
  if (modalOpen && mode === 'move' && !cancelFlag && succeeded > 0 && failed === 0) {
    useExplorerFileOpStore.getState().updateOp({
      totalCount: succeeded,
      completedCount: succeeded,
    });
  } else if (modalOpen && processedItems > scan.totalCount) {
    useExplorerFileOpStore.getState().updateOp({
      totalCount: processedItems,
    });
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
  if (touchedLaunchConfig) {
    void reloadWorkspaceLaunchConfigs();
  }

  if (modalOpen) {
    if (cancelFlag) {
      useExplorerFileOpStore.getState().finishOp('cancelled');
      return succeeded > 0;
    }
    if (failed > 0 && succeeded === 0) {
      useExplorerFileOpStore.getState().finishOp(
        'error',
        mode === 'move'
          ? tn('Could not move selected item.', 'Could not move selected items.', validSources.length)
          : tn('Could not copy selected item.', 'Could not copy selected items.', validSources.length),
      );
      return false;
    }
    useExplorerFileOpStore.getState().finishOp('done');
    return succeeded > 0;
  }

  if (failed > 0 && succeeded === 0) {
    showQuickToast(
      mode === 'move' ? t('Move Failed') : t('Copy Failed'),
      mode === 'move'
        ? tn('Could not move selected item.', 'Could not move selected items.', validSources.length)
        : tn('Could not copy selected item.', 'Could not copy selected items.', validSources.length),
      'error',
      3000,
    );
    return false;
  }

  if (succeeded > 0) {
    const title = mode === 'move' ? t('Moved') : t('Copied');
    const msg =
      mode === 'move'
        ? failed
          ? tn('Moved {0} item ({1} failed).', 'Moved {0} items ({1} failed).', succeeded, failed)
          : tn('Moved {0} item.', 'Moved {0} items.', succeeded)
        : failed
          ? tn('Copied {0} item ({1} failed).', 'Copied {0} items ({1} failed).', succeeded, failed)
          : tn('Copied {0} item.', 'Copied {0} items.', succeeded);
    showQuickToast(title, msg, failed ? 'warning' : 'success');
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
  const rawPaths = explicitPaths ?? store.selectedPaths;
  const paths = rawPaths.filter((p) => !isVirtualGitEntryPath(p, store.virtualGitDir));
  if (paths.length === 0) {
    if (rawPaths.length > 0) {
      showQuickToast(
        t('Action Blocked'),
        t('Virtual .git items cannot be copied or moved.'),
        'warning',
        2400,
      );
    }
    return;
  }

  useClipboardStore.getState().setClipboardItems(paths, action);
  store.exitSelectionMode();

  const label = action === 'copy' ? t('Copied') : t('Cut');
  showQuickToast(
    label,
    action === 'copy'
      ? tn('Copied {0} item. Open any folder menu to Paste.', 'Copied {0} items. Open any folder menu to Paste.', paths.length)
      : tn('Cut {0} item. Open any folder menu to Paste.', 'Cut {0} items. Open any folder menu to Paste.', paths.length),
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
 * Delete entries level-by-level from deepest level up (Linux style).
 * Never runs another batch or deletes parent folders once `isCancelled()` is true.
 */
async function deleteLevelsBottomUp(
  levels: ScannedEntry[][],
  ctx: {
    modalOpen: boolean;
    isCancelled: () => boolean;
    onAfterDelete: (entry: ScannedEntry, ok: boolean, err?: unknown) => void;
  },
): Promise<{ succeeded: number; failed: number; cancelled: boolean }> {
  let succeeded = 0;
  let failed = 0;

  for (let lvl = levels.length - 1; lvl >= 0; lvl--) {
    if (ctx.isCancelled()) {
      return { succeeded, failed, cancelled: true };
    }
    const items = levels[lvl]!;
    // Delete files at this level first, then emptied directories at this level.
    const files = items.filter((e) => !e.isDirectory);
    const dirs = items.filter((e) => e.isDirectory);
    const orderedGroups = [files, dirs];

    for (const group of orderedGroups) {
      for (let i = 0; i < group.length; i += DELETE_BATCH_SIZE) {
        if (ctx.isCancelled()) {
          return { succeeded, failed, cancelled: true };
        }
        const batch = group.slice(i, i + DELETE_BATCH_SIZE);
        if (ctx.modalOpen && batch[0]) {
          useExplorerFileOpStore.getState().updateOp({
            currentItem: toOpItem(batch[0]),
          });
        }

        const results = await Promise.allSettled(
          batch.map(async (entry) => {
            if (ctx.isCancelled()) return { skipped: true as const, entry };
            await fs.delete(entry.path);
            return { skipped: false as const, entry };
          }),
        );

        for (let idx = 0; idx < results.length; idx++) {
          const outcome = results[idx]!;
          const entry = batch[idx]!;
          if (outcome.status === 'fulfilled') {
            if (outcome.value.skipped) continue;
            succeeded++;
            ctx.onAfterDelete(entry, true);
          } else {
            // If user cancelled mid-batch, do not trigger fallback deletion.
            if (ctx.isCancelled()) {
              return { succeeded, failed, cancelled: true };
            }
            console.error('[Explorer] Delete failed:', entry.path, outcome.reason);
            failed++;
            ctx.onAfterDelete(entry, false, outcome.reason);
          }
        }
      }
    }
  }

  return { succeeded, failed, cancelled: false };
}

/**
 * Permanently delete one or more files/folders using the confirmation notification.
 * - Uses decoded friendly names (never leaks raw SAF `%2F` / `content://` URIs).
 * - Shows the animated progress modal when >10 items or >=5 MB are involved.
 * - On Android SAF folder delete failure, deletes children level-by-level bottom-up
 *   while strictly stopping if the user clicks Cancel.
 */
export function deletePathsWithConfirmation(paths: string[]): void {
  const pruned = pruneRedundantDescendants(paths);
  if (pruned.length === 0) return;

  const isSingle = pruned.length === 1;
  const singleName = getDisplayBaseName(pruned[0]!, 'item');
  const notifId = `delete_${Date.now()}`;

  const message = isSingle
    ? t("Are you sure you want to permanently delete '{0}'?", singleName)
    : t('Are you sure you want to permanently delete {0} selected items?', pruned.length);

  useNotificationStore.getState().addNotification({
    id: notifId,
    type: 'confirmation',
    title: t('Delete Permanently?'),
    source: t('Explorer'),
    message,
    actions: [
      {
        label: isSingle ? t('Delete') : t('Delete ({0})', pruned.length),
        variant: 'type1',
        customStyle: { backgroundColor: '#d32f2f', color: '#ffffff', borderColor: '#d32f2f' },
        onClick: async () => {
          useNotificationStore.getState().removeNotification(notifId);

          let cancelFlag = false;
          let modalOpen = false;
          let succeeded = 0;
          let failed = 0;
          let processedBytes = 0;
          let touchedLaunchConfig = false;

          const { tabs, closeTab } = useTabStore.getState();
          const explorerStore = useExplorerStore.getState();

          const ensureModalOpen = (
            totalCount: number,
            totalBytes: number,
            status: 'scanning' | 'running',
          ) => {
            if (!modalOpen) {
              modalOpen = true;
              useExplorerFileOpStore.getState().openOp({
                operation: 'delete',
                totalCount,
                totalBytes,
                status,
                onCancel: () => {
                  cancelFlag = true;
                },
              });
            } else {
              useExplorerFileOpStore.getState().updateOp({ totalCount, totalBytes, status });
            }
          };

          const cleanupDeletedPath = (target: string) => {
            removeFileMetadata(target);
            explorerStore.clearBinaryWarningPath(target);
            if (isWorkspaceLaunchFilePath(target, explorerStore.workspacePath)) {
              touchedLaunchConfig = true;
            }
            tabs.forEach((tabItem) => {
              if (matchesTargetOrChild(tabItem.id, target)) {
                closeTab(tabItem.id);
              }
            });
          };

          if (pruned.length > FILE_OP_MODAL_ITEM_THRESHOLD) {
            ensureModalOpen(pruned.length, 0, 'scanning');
          }

          const scan = await scanOperationTargets(pruned, () => cancelFlag);
          if (scan.cancelled) {
            if (modalOpen) useExplorerFileOpStore.getState().finishOp('cancelled');
            return;
          }

          if (scan.exceedsThreshold) {
            ensureModalOpen(scan.totalCount, scan.totalBytes, 'running');
          } else if (modalOpen) {
            useExplorerFileOpStore.getState().updateOp({
              totalCount: scan.totalCount,
              totalBytes: scan.totalBytes,
              status: 'running',
            });
          }

          if (modalOpen) {
            const res = await deleteLevelsBottomUp(scan.levels, {
              modalOpen: true,
              isCancelled: () => cancelFlag,
              onAfterDelete: (entry, ok, err) => {
                if (ok) {
                  cleanupDeletedPath(entry.path);
                  processedBytes += entry.size;
                }
                useExplorerFileOpStore.getState().updateOp({
                  completedCount: ok ? useExplorerFileOpStore.getState().completedCount + 1 : useExplorerFileOpStore.getState().completedCount,
                  failedCount: ok ? useExplorerFileOpStore.getState().failedCount : useExplorerFileOpStore.getState().failedCount + 1,
                  processedBytes,
                });
                useExplorerFileOpStore.getState().recordItem({
                  ...toOpItem(entry),
                  status: ok ? 'done' : 'failed',
                  error: err instanceof Error ? err.message : undefined,
                });
              },
            });
            succeeded = res.succeeded;
            failed = res.failed;
          } else {
            // Fast path for small ops (<=10 items & <5 MB).
            // Try direct delete first; only fall back to bottom-up SAF delete if it fails and NOT cancelled.
            for (const target of pruned) {
              if (cancelFlag) break;
              try {
                await fs.delete(target);
                cleanupDeletedPath(target);
                succeeded++;
              } catch (error) {
                if (cancelFlag) break;
                if (isSafUri(target)) {
                  const subScan = await scanOperationTargets([target], () => cancelFlag);
                  if (!subScan.cancelled && subScan.levels.length > 1) {
                    const fallbackRes = await deleteLevelsBottomUp(subScan.levels, {
                      modalOpen: false,
                      isCancelled: () => cancelFlag,
                      onAfterDelete: (entry, ok) => {
                        if (ok) cleanupDeletedPath(entry.path);
                      },
                    });
                    if (fallbackRes.failed === 0 && !fallbackRes.cancelled) {
                      succeeded++;
                      continue;
                    }
                  }
                }
                console.error('[Explorer] Delete failed:', target, error);
                failed++;
              }
            }
          }

          if (explorerStore.selectionMode) {
            explorerStore.exitSelectionMode();
          }
          explorerStore.triggerRefresh();
          if (touchedLaunchConfig) {
            void reloadWorkspaceLaunchConfigs();
          }

          if (modalOpen) {
            if (cancelFlag) {
              useExplorerFileOpStore.getState().finishOp('cancelled');
              return;
            }
            if (failed > 0 && succeeded === 0) {
              useExplorerFileOpStore.getState().finishOp(
                'error',
                isSingle
                  ? t("Failed to delete '{0}'.", singleName)
                  : t('Failed to delete {0} of {1} items.', failed, scan.totalCount || pruned.length),
              );
              return;
            }
            useExplorerFileOpStore.getState().finishOp('done');
            return;
          }

          if (failed > 0) {
            useNotificationStore.getState().addNotification({
              type: 'error',
              title: t('Delete Failed'),
              source: t('Explorer'),
              message: isSingle
                ? t("Failed to delete '{0}'.", singleName)
                : t('Failed to delete {0} of {1} items.', failed, pruned.length),
            });
          }
        },
      },
      {
        label: t('Cancel'),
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
    count === 1 ? t('Copied Path') : t('Copied Paths'),
    tn('Copied {0} relative path to clipboard.', 'Copied {0} relative paths to clipboard.', count),
    'success',
  );
}

export interface CopyTreeOptions {
  rootPath?: string | null;
  rootName?: string | null;
  ignoreList?: string[];
  includeHidden?: boolean;
}

async function buildExpandedTreeText(
  paths: string[],
  opts?: CopyTreeOptions,
): Promise<{ treeText: string; truncated: boolean } | null> {
  const { workspacePath, workspaceName, loadedDirEntries } = useExplorerStore.getState();
  const settings = useSettingsStore.getState().settings;
  const effectiveRootPath = opts?.rootPath ?? workspacePath;
  const effectiveRootName = opts?.rootName ?? (opts?.rootPath ? null : workspaceName);
  const ignorePatterns = normalizeTreeIgnorePatterns(
    opts?.ignoreList ?? settings['explorer.copyTree.ignore'],
  );
  const showHidden = opts?.includeHidden ?? settings['explorer.showHiddenFiles'] !== false;

  const initialDirLookup: Record<string, boolean> = {};
  for (const entries of Object.values(loadedDirEntries)) {
    for (const entry of entries) {
      initialDirLookup[normalizePath(entry.path)] = entry.isDirectory;
    }
  }
  if (effectiveRootPath) {
    initialDirLookup[normalizePath(effectiveRootPath)] = true;
  }

  const expanded = await collectRecursiveTreePaths(
    paths,
    initialDirLookup,
    async (dirPath) => {
      const entries = await fs.readDir(dirPath);
      return entries.map((e) => ({ name: e.name, path: e.path, isDirectory: e.isDirectory }));
    },
    {
      rootPath: effectiveRootPath,
      isDirectoryFallback: async (targetPath) => {
        if (typeof fs.stat !== 'function') return false;
        const st = await fs.stat(targetPath);
        return Boolean(st?.isDirectory);
      },
      shouldIgnore: (_entry, name, relPath) => {
        if (!showHidden && isHiddenEntryName(name)) return true;
        return matchesTreeIgnorePattern(name, relPath, ignorePatterns);
      },
    },
  );

  const treeText = buildSelectedTree(
    expanded.paths,
    effectiveRootPath,
    effectiveRootName,
    expanded.dirLookup,
  );
  if (!treeText) return null;
  return { treeText, truncated: expanded.truncated };
}

/** Copy an ASCII tree (root + parent/ancestor folders + selected items + nested non-ignored children) to clipboard. */
export async function copySelectedTree(
  explicitPaths?: string[],
  opts?: CopyTreeOptions,
): Promise<void> {
  const { selectedPaths } = useExplorerStore.getState();
  const paths = explicitPaths ?? selectedPaths;
  if (paths.length === 0) return;

  const result = await buildExpandedTreeText(paths, opts);
  if (!result) return;

  await copyTextToClipboard(result.treeText);
  const isRootCopy =
    paths.length === 1 &&
    opts?.rootPath &&
    normalizePath(paths[0]!) === normalizePath(opts.rootPath);
  const targetLabel = opts?.rootName || getDisplayBaseName(paths[0]!, 'folder');
  showQuickToast(
    t('Copied Tree'),
    result.truncated
      ? t('Copied tree structure (truncated at 2,000 entries).')
      : isRootCopy
        ? t('Copied full tree for "{0}".', targetLabel)
        : tn('Copied tree structure for {0} selected item.', 'Copied tree structure for {0} selected items.', paths.length),
    result.truncated ? 'warning' : 'success',
  );
}

/** Copy the selected file/folder tree formatted as a Markdown fenced code block. */
export async function copySelectedTreeAsMarkdown(
  explicitPaths?: string[],
  opts?: CopyTreeOptions,
): Promise<void> {
  const { selectedPaths } = useExplorerStore.getState();
  const paths = explicitPaths ?? selectedPaths;
  if (paths.length === 0) return;

  const result = await buildExpandedTreeText(paths, opts);
  if (!result) return;

  await copyTextToClipboard(`\`\`\`text\n${result.treeText}\n\`\`\``);
  showQuickToast(
    t('Copied Markdown Tree'),
    result.truncated
      ? t('Copied tree as Markdown (truncated at 2,000 entries).')
      : t('Copied tree structure as Markdown.'),
    result.truncated ? 'warning' : 'success',
  );
}
