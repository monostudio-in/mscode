// packages/app/src/features/explorer/services/explorerSyncService.ts
// Event + cheap-revalidate Explorer auto-refresh engine.
// Only re-lists expanded visible dirs (ignoring heavy dirs), compares a lightweight
// signature, and performs ZERO store writes / ZERO re-renders when nothing changed.

import { fs } from '@/core/fileSystem';
import type { FileStat } from '@/core/fileSystem/IFileSystem';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useWorkspaceFoldersStore } from '@/features/workspace/workspaceFoldersStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import { resolveWorkspaceVirtualGit } from '@/features/git/core/modules/virtualGitBridge';
import {
  buildIgnoreDirSet,
  computeDirSignature,
  diffDirEntries,
  getExplorerBaseName,
  normalizeExplorerPath,
  shouldIgnoreDirName,
} from './explorerSyncHelpers';
import { workspaceNameIndex } from './workspaceNameIndex';

export type RevalidateReason = 'focus' | 'visible' | 'poll' | 'invalidate' | 'manual';

const DEFAULT_MAX_VISIBLE_DIRS = 40;
const MAX_CONCURRENCY = 3;
const INVALIDATE_DEBOUNCE_MS = 160;
const SLOW_READ_THRESHOLD_MS = 450;
const SLOW_BACKOFF_MS = 6000;

class ExplorerSyncService {
  private signatures = new Map<string, string>();
  private inFlight = false;
  private pendingReason: RevalidateReason | null = null;
  private pendingTargets: Set<string> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private slowBackoffUntil = 0;
  private activeAbort: AbortController | null = null;

  clearSignatures(): void {
    this.signatures.clear();
  }

  recordSignature(dirPath: string, entries: readonly FileStat[]): void {
    this.signatures.set(normalizeExplorerPath(dirPath), computeDirSignature(entries));
  }

  /**
   * Cheaply notifies Explorer that a file/folder or root likely changed in-app
   * (create, rename, delete, move, copy, save, terminal write). Coalesced via 160ms debounce.
   */
  invalidate(targetPathOrRoot?: string | string[]): void {
    if (!this.pendingTargets) {
      this.pendingTargets = new Set();
    }
    if (Array.isArray(targetPathOrRoot)) {
      for (const p of targetPathOrRoot) {
        if (p) this.pendingTargets.add(normalizeExplorerPath(p));
      }
    } else if (targetPathOrRoot) {
      this.pendingTargets.add(normalizeExplorerPath(targetPathOrRoot));
    }

    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      const targets = this.pendingTargets ? Array.from(this.pendingTargets) : undefined;
      this.pendingTargets = null;
      void this.revalidateActiveRoots('invalidate', { targetDirs: targets });
    }, INVALIDATE_DEBOUNCE_MS);
  }

  private getActiveRoots(): string[] {
    const settings = useSettingsStore.getState().settings;
    const multiRootEnabled = Boolean(settings['workbench.experimental.multiRootWorkspace']);
    const folders = useWorkspaceFoldersStore.getState().folders;
    if (multiRootEnabled && folders.length >= 2) {
      return folders.map((f) => normalizeExplorerPath(f.uri));
    }
    const wsPath = useExplorerStore.getState().workspacePath;
    return wsPath ? [normalizeExplorerPath(wsPath)] : [];
  }

  private resolveRootForDir(dirPath: string, roots: readonly string[]): string | null {
    const norm = normalizeExplorerPath(dirPath);
    let best: string | null = null;
    for (const root of roots) {
      if (norm === root || norm.startsWith(root === '/' ? '/' : `${root}/`)) {
        if (!best || root.length > best.length) {
          best = root;
        }
      }
    }
    return best;
  }

  async revalidateActiveRoots(
    reason: RevalidateReason,
    opts: { force?: boolean; targetDirs?: string[] } = {},
  ): Promise<{ checked: number; changed: number }> {
    const settings = useSettingsStore.getState().settings;
    const autoEnabled = settings['explorer.autoRefresh'] !== false;
    if (!opts.force && reason !== 'manual') {
      if (!autoEnabled) return { checked: 0, changed: 0 };
      if (reason === 'focus' && settings['explorer.autoRefresh.onFocus'] === false) {
        return { checked: 0, changed: 0 };
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return { checked: 0, changed: 0 };
      }
      if (reason === 'poll' && Date.now() < this.slowBackoffUntil) {
        return { checked: 0, changed: 0 };
      }
    }

    const roots = this.getActiveRoots();
    if (roots.length === 0) return { checked: 0, changed: 0 };

    if (this.inFlight) {
      if (opts.force || reason === 'manual') {
        this.activeAbort?.abort();
      } else {
        this.pendingReason = reason;
        return { checked: 0, changed: 0 };
      }
    }

    const explorer = useExplorerStore.getState();
    const expanded = explorer.expandedFolders || [];
    const ignoreSet = buildIgnoreDirSet(settings['explorer.autoRefresh.ignoreDirs']);
    const maxDirsRaw = settings['explorer.autoRefresh.maxVisibleDirs'];
    const maxVisibleDirs =
      typeof maxDirsRaw === 'number' && maxDirsRaw > 0
        ? Math.floor(maxDirsRaw)
        : DEFAULT_MAX_VISIBLE_DIRS;

    // Collect roots + expanded visible folders (never crawling ignored dirs unless it IS the root)
    const dirSet = new Set<string>(roots);
    if (Array.isArray(opts.targetDirs) && opts.targetDirs.length > 0 && reason === 'invalidate') {
      dirSet.clear();
      for (const target of opts.targetDirs) {
        if (roots.includes(target) || expanded.some((e) => normalizeExplorerPath(e) === target)) {
          dirSet.add(target);
        }
      }
      if (dirSet.size === 0) {
        for (const r of roots) dirSet.add(r);
      }
    } else {
      for (const dir of expanded) {
        const norm = normalizeExplorerPath(dir);
        if (!norm) continue;
        if (!roots.includes(norm) && shouldIgnoreDirName(getExplorerBaseName(norm), ignoreSet)) {
          continue;
        }
        dirSet.add(norm);
      }
    }

    // Shallowest first (root before subfolders), capped to maxVisibleDirs
    const dirsToCheck = Array.from(dirSet)
      .sort((a, b) => a.split('/').length - b.split('/').length)
      .slice(0, maxVisibleDirs);

    const abortController = new AbortController();
    this.activeAbort = abortController;
    this.inFlight = true;

    let checked = 0;
    let changed = 0;
    let slowestMs = 0;
    const configFolder = workspaceConfigService.getConfigFolderName(settings);

    try {
      for (let i = 0; i < dirsToCheck.length; i += MAX_CONCURRENCY) {
        if (abortController.signal.aborted) break;
        const chunk = dirsToCheck.slice(i, i + MAX_CONCURRENCY);
        await Promise.allSettled(
          chunk.map(async (dirPath) => {
            if (abortController.signal.aborted) return;
            const t0 = performance.now();
            const isRoot = roots.includes(dirPath);
            const [rawEntries, virtualGit] = await Promise.all([
              fs.readDir(dirPath),
              isRoot
                ? resolveWorkspaceVirtualGit(dirPath, configFolder).catch(() => null)
                : Promise.resolve(null),
            ]);
            const elapsed = performance.now() - t0;
            if (elapsed > slowestMs) slowestMs = elapsed;
            if (abortController.signal.aborted) return;

            let nextEntries = rawEntries;
            if (isRoot && virtualGit?.targetGitDir) {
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

            checked += 1;
            const nextSig = computeDirSignature(nextEntries);
            const prevSig = this.signatures.get(dirPath);
            const st = useExplorerStore.getState();
            const prevEntries =
              st.loadedDirStats[dirPath] ??
              Object.entries(st.loadedDirStats).find(
                ([k]) => normalizeExplorerPath(k) === dirPath,
              )?.[1];

            // Fast exit: signature unchanged and not forced -> ZERO state write, ZERO re-render!
            if (!opts.force && prevSig === nextSig && prevEntries) {
              return;
            }

            this.signatures.set(dirPath, nextSig);
            const diff = diffDirEntries(prevEntries, nextEntries);
            if (!diff.changed && !opts.force) {
              return;
            }

            changed += 1;
            // Patch only the changed directory (matching original key casing/trailing slash if present)
            const storeKey =
              Object.keys(st.loadedDirStats).find((k) => normalizeExplorerPath(k) === dirPath) ??
              dirPath;
            st.applyDirDiff(storeKey, nextEntries, diff.removedDirPaths);

            const owningRoot = this.resolveRootForDir(dirPath, roots);
            if (owningRoot) {
              workspaceNameIndex.applyDirDiff(owningRoot, diff);
            }
          }),
        );
      }

      if (slowestMs >= SLOW_READ_THRESHOLD_MS) {
        this.slowBackoffUntil = Date.now() + SLOW_BACKOFF_MS;
      }
    } finally {
      this.inFlight = false;
      if (this.activeAbort === abortController) {
        this.activeAbort = null;
      }
      if (this.pendingReason && !abortController.signal.aborted) {
        const nextReason = this.pendingReason;
        this.pendingReason = null;
        void this.revalidateActiveRoots(nextReason);
      }
    }

    return { checked, changed };
  }
}

export const explorerSyncService = new ExplorerSyncService();
