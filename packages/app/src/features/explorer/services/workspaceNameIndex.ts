// packages/app/src/features/explorer/services/workspaceNameIndex.ts
// Lightweight per-root workspace name index for deep Explorer filtering & Quick Open.
// Built LAZILY on first filter focus/type (never at app startup), time-sliced, cancellable,
// capped at `maxIndexedEntries`, and incrementally updated by Explorer auto-refresh diffs.

import { Capacitor } from '@capacitor/core';
import { fs } from '@/core/fileSystem';
import type { FileStat } from '@/core/fileSystem/IFileSystem';
import {
  cancelNativeListWorkspaceFiles,
  nativeListWorkspaceFiles,
} from '@/platforms/android/SearchEngine';
import {
  buildIgnoreDirSet,
  getExplorerBaseName,
  matchNameIndex,
  normalizeExplorerPath,
  shouldIgnoreDirName,
  type DirDiffResult,
  type NameIndexEntry,
  type NameIndexMatchResult,
} from './explorerSyncHelpers';

export interface WorkspaceIndexState {
  status: 'idle' | 'indexing' | 'ready' | 'truncated' | 'error';
  count: number;
  maxEntries: number;
  includeIgnored: boolean;
  dirsScanned: number;
  error?: string;
}

interface RootIndexBucket {
  rootPath: string;
  entries: NameIndexEntry[];
  entryMap: Map<string, number>;
  parentByPath: Map<string, string>;
  includeIgnored: boolean;
  maxEntries: number;
  status: WorkspaceIndexState['status'];
  dirsScanned: number;
  error?: string;
  version: number;
  abortController: AbortController | null;
}

const DEFAULT_MAX_INDEX_ENTRIES = 50_000;
const CRAWL_CONCURRENCY = 2;
const TIME_SLICE_MS = 14;

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(() => resolve(), { timeout: 32 });
      return;
    }
    setTimeout(resolve, 0);
  });
}

class WorkspaceNameIndex {
  private buckets = new Map<string, RootIndexBucket>();
  private listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* ignore subscriber error */
      }
    }
  }

  private getBucket(rootPath: string): RootIndexBucket | undefined {
    return this.buckets.get(normalizeExplorerPath(rootPath));
  }

  getState(rootPath: string | null | undefined): WorkspaceIndexState {
    if (!rootPath) {
      return {
        status: 'idle',
        count: 0,
        maxEntries: DEFAULT_MAX_INDEX_ENTRIES,
        includeIgnored: false,
        dirsScanned: 0,
      };
    }
    const bucket = this.getBucket(rootPath);
    if (!bucket) {
      return {
        status: 'idle',
        count: 0,
        maxEntries: DEFAULT_MAX_INDEX_ENTRIES,
        includeIgnored: false,
        dirsScanned: 0,
      };
    }
    return {
      status: bucket.status,
      count: bucket.entries.length,
      maxEntries: bucket.maxEntries,
      includeIgnored: bucket.includeIgnored,
      dirsScanned: bucket.dirsScanned,
      error: bucket.error,
    };
  }

  getVersion(rootPath: string | null | undefined): number {
    if (!rootPath) return 0;
    return this.getBucket(rootPath)?.version ?? 0;
  }

  cancel(rootPath: string): void {
    const bucket = this.getBucket(rootPath);
    if (bucket?.abortController) {
      bucket.abortController.abort();
      bucket.abortController = null;
      if (Capacitor.isNativePlatform()) {
        void cancelNativeListWorkspaceFiles();
      }
      if (bucket.status === 'indexing') {
        bucket.status = 'idle';
        this.emit();
      }
    }
  }

  clear(rootPath?: string): void {
    if (!rootPath) {
      for (const bucket of this.buckets.values()) {
        bucket.abortController?.abort();
      }
      if (Capacitor.isNativePlatform()) {
        void cancelNativeListWorkspaceFiles();
      }
      this.buckets.clear();
      this.emit();
      return;
    }
    const key = normalizeExplorerPath(rootPath);
    const bucket = this.buckets.get(key);
    if (bucket) {
      bucket.abortController?.abort();
      if (Capacitor.isNativePlatform()) {
        void cancelNativeListWorkspaceFiles();
      }
      this.buckets.delete(key);
      this.emit();
    }
  }

  ensureBuilt(
    rootPath: string,
    opts: {
      includeIgnored?: boolean;
      ignoreDirs?: unknown;
      maxEntries?: number;
      forceRebuild?: boolean;
    } = {},
  ): void {
    const key = normalizeExplorerPath(rootPath);
    const includeIgnored = Boolean(opts.includeIgnored);
    const maxEntries =
      typeof opts.maxEntries === 'number' && opts.maxEntries > 0
        ? Math.floor(opts.maxEntries)
        : DEFAULT_MAX_INDEX_ENTRIES;

    const existing = this.buckets.get(key);
    if (
      existing &&
      !opts.forceRebuild &&
      existing.includeIgnored === includeIgnored &&
      existing.maxEntries === maxEntries &&
      (existing.status === 'indexing' || existing.status === 'ready' || existing.status === 'truncated')
    ) {
      return;
    }

    if (existing?.abortController) {
      existing.abortController.abort();
    }

    const abortController = new AbortController();
    const bucket: RootIndexBucket = {
      rootPath: key,
      entries: [],
      entryMap: new Map(),
      parentByPath: new Map(),
      includeIgnored,
      maxEntries,
      status: 'indexing',
      dirsScanned: 0,
      version: (existing?.version ?? 0) + 1,
      abortController,
    };
    this.buckets.set(key, bucket);
    this.emit();

    const ignoreSet = buildIgnoreDirSet(opts.ignoreDirs);
    void this.runCrawl(bucket, ignoreSet, abortController.signal);
  }

  private addEntry(
    bucket: RootIndexBucket,
    item: { path: string; name?: string; parentPath?: string; isDirectory: boolean },
  ): boolean {
    const norm = normalizeExplorerPath(item.path);
    if (norm === bucket.rootPath) return true;
    const normParent = item.parentPath ? normalizeExplorerPath(item.parentPath) : undefined;
    if (normParent && normParent !== norm) {
      bucket.parentByPath.set(norm, normParent);
    }
    if (bucket.entryMap.has(norm)) return true;
    if (bucket.entries.length >= bucket.maxEntries) {
      bucket.status = 'truncated';
      return false;
    }
    const name = item.name || getExplorerBaseName(norm);
    bucket.entryMap.set(norm, bucket.entries.length);
    bucket.entries.push({
      path: norm,
      parentPath: normParent,
      nameLower: name.toLowerCase(),
      pathLower: norm.toLowerCase(),
      isDirectory: item.isDirectory,
    });
    return true;
  }

  private async tryNativeIndex(
    bucket: RootIndexBucket,
    ignoreSet: Set<string>,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;

    const onAbort = () => {
      void cancelNativeListWorkspaceFiles();
    };
    signal.addEventListener('abort', onAbort, { once: true });

    try {
      const response = await nativeListWorkspaceFiles({
        basePath: bucket.rootPath,
        ignoreDirs: bucket.includeIgnored ? [] : Array.from(ignoreSet),
        includeIgnored: bucket.includeIgnored,
        maxEntries: bucket.maxEntries,
      });

      if (signal.aborted || response?.cancelled) {
        return true;
      }

      if (!response || !Array.isArray(response.entries)) {
        return false;
      }

      bucket.dirsScanned = typeof response.dirsScanned === 'number' ? response.dirsScanned : 0;
      for (let i = 0; i < response.entries.length; i++) {
        const entry = response.entries[i]!;
        const ok = this.addEntry(bucket, {
          path: entry.path,
          name: entry.name,
          parentPath: entry.parentPath,
          isDirectory: Boolean(entry.isDirectory),
        });
        if (!ok) break;
      }

      bucket.status = response.truncated || bucket.status === 'truncated' ? 'truncated' : 'ready';
      bucket.abortController = null;
      bucket.version += 1;
      this.emit();
      return true;
    } catch {
      // Fallback seamlessly to JS fs.readDir crawl if native listing is unavailable or rejects.
      return false;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  private async runCrawl(
    bucket: RootIndexBucket,
    ignoreSet: Set<string>,
    signal: AbortSignal,
  ): Promise<void> {
    const handledNatively = await this.tryNativeIndex(bucket, ignoreSet, signal);
    if (handledNatively || signal.aborted) return;

    const queue: string[] = [bucket.rootPath];
    const visitedDirs = new Set<string>([bucket.rootPath]);
    let sliceStart = performance.now();
    let lastEmit = performance.now();

    try {
      while (queue.length > 0 && !signal.aborted && bucket.status === 'indexing') {
        const batch = queue.splice(0, CRAWL_CONCURRENCY);
        const results = await Promise.allSettled(
          batch.map(async (dirPath) => ({ dirPath, items: await fs.readDir(dirPath) })),
        );

        if (signal.aborted) return;

        for (const res of results) {
          if (res.status !== 'fulfilled') continue;
          bucket.dirsScanned += 1;
          const parentDirPath = res.value.dirPath;
          const items = res.value.items;
          for (let i = 0; i < items.length; i++) {
            const child = items[i]!;
            const normChild = normalizeExplorerPath(child.path);
            if (!bucket.includeIgnored && child.isDirectory && shouldIgnoreDirName(child.name, ignoreSet)) {
              // Keep the ignored folder itself visible in the index so users can still find it by name,
              // but do NOT crawl inside it unless includeIgnored is enabled.
              this.addEntry(bucket, { ...child, parentPath: parentDirPath });
              continue;
            }
            const ok = this.addEntry(bucket, { ...child, parentPath: parentDirPath });
            if (!ok) break;
            if (child.isDirectory && !visitedDirs.has(normChild)) {
              visitedDirs.add(normChild);
              queue.push(normChild);
            }
          }
          if (bucket.status !== 'indexing') break;
        }

        const now = performance.now();
        if (now - lastEmit >= 160) {
          bucket.version += 1;
          lastEmit = now;
          this.emit();
        }
        if (now - sliceStart >= TIME_SLICE_MS) {
          await yieldToMain();
          sliceStart = performance.now();
        }
      }

      if (signal.aborted) return;
      if (bucket.status === 'indexing') {
        bucket.status = 'ready';
      }
      bucket.abortController = null;
      bucket.version += 1;
      this.emit();
    } catch (err) {
      if (signal.aborted) return;
      bucket.status = 'error';
      bucket.error = err instanceof Error ? err.message : String(err);
      bucket.abortController = null;
      bucket.version += 1;
      this.emit();
    }
  }

  /** Incrementally updates the index when auto-refresh detects a changed directory. */
  applyDirDiff(rootPath: string, diff: DirDiffResult<FileStat>): void {
    const bucket = this.getBucket(rootPath);
    if (!bucket || !diff.changed) return;

    let mutated = false;

    if (diff.removed.length > 0 || diff.removedDirPaths.length > 0) {
      const removedExact = new Set(diff.removed.map((r) => normalizeExplorerPath(r.path)));
      const removedDirPrefixes = diff.removedDirPaths.map((p) =>
        p.endsWith('/') ? p : `${p}/`,
      );

      const nextEntries: NameIndexEntry[] = [];
      const nextMap = new Map<string, number>();
      for (let i = 0; i < bucket.entries.length; i++) {
        const entry = bucket.entries[i]!;
        const drop =
          removedExact.has(entry.path) ||
          removedDirPrefixes.some((prefix) => entry.path.startsWith(prefix));
        if (drop) {
          mutated = true;
          continue;
        }
        nextMap.set(entry.path, nextEntries.length);
        nextEntries.push(entry);
      }
      if (mutated) {
        bucket.entries = nextEntries;
        bucket.entryMap = nextMap;
        for (const p of bucket.parentByPath.keys()) {
          if (!nextMap.has(p)) {
            bucket.parentByPath.delete(p);
          }
        }
      }
    }

    for (const added of diff.added) {
      if (this.addEntry(bucket, added)) {
        mutated = true;
      }
    }

    for (const mod of diff.modified) {
      const norm = normalizeExplorerPath(mod.path);
      const idx = bucket.entryMap.get(norm);
      if (idx !== undefined) {
        const existing = bucket.entries[idx]!;
        if (existing.isDirectory !== mod.isDirectory) {
          existing.isDirectory = mod.isDirectory;
          mutated = true;
        }
      } else if (this.addEntry(bucket, mod)) {
        mutated = true;
      }
    }

    if (mutated) {
      bucket.version += 1;
      this.emit();
    }
  }

  /** Fast name-first search across the cached index for a single root. */
  search(rootPath: string | null | undefined, query: string, limit = 1000): NameIndexMatchResult {
    if (!rootPath) {
      return { matchedPaths: new Set(), ancestorDirs: new Set(), matchCount: 0, truncated: false };
    }
    const bucket = this.getBucket(rootPath);
    if (!bucket || bucket.entries.length === 0) {
      return { matchedPaths: new Set(), ancestorDirs: new Set(), matchCount: 0, truncated: false };
    }
    return matchNameIndex(bucket.entries, query, bucket.rootPath, limit, bucket.parentByPath);
  }
}

export const workspaceNameIndex = new WorkspaceNameIndex();
