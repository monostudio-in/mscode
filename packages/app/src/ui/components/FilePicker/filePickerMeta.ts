// src/ui/components/FilePicker/filePickerMeta.ts
import { fs } from '@/core/fileSystem';
import { getLocale, t, tn } from '@/core/l10n';

export interface FolderMetaSummary {
  folderCount: number;
  fileCount: number;
  sizeBytes: number;
  /** True when traversal hit the entry/depth cap (e.g. node_modules or Internal Storage). */
  truncated: boolean;
  /** True while background recursive sizing is still running after direct counts arrived. */
  calculatingSize: boolean;
  timestamp: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 24 * 60 * 60 * 1000;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Formats byte sizes cleanly with compact units (`0 B`, `1.4 KB`, `14.2 MB`, `2.1 GB`).
 */
export function formatByteSize(bytes?: number, truncated?: boolean): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  const suffix = truncated ? '+' : '';
  if (bytes === 0) return `0 B${suffix}`;
  if (bytes < 1024) return `${Math.round(bytes)} B${suffix}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1).replace(/\.0$/, '')} KB${suffix}`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1).replace(/\.0$/, '')} MB${suffix}`;
  const gb = mb / 1024;
  return `${gb >= 100 ? Math.round(gb) : gb.toFixed(2).replace(/\.?0+$/, '')} GB${suffix}`;
}

/**
 * Formats timestamps:
 * - Within 24h: compact relative (`Just now`, `12m ago`, `4h ago`)
 * - >= 24h (or future): exact date & time with NO "ago" wording (`Nov 24, 14:32` or `Nov 24, 2025 14:32`)
 */
export function formatSmartTimestamp(epochMs?: number, now = Date.now()): string {
  if (typeof epochMs !== 'number' || !Number.isFinite(epochMs) || epochMs <= 0) return '';
  const diff = now - epochMs;

  if (diff >= 0 && diff < DAY_MS) {
    if (diff < 60_000) return t('Just now');
    if (diff < 3_600_000) return t('{0}m ago', Math.floor(diff / 60_000));
    return t('{0}h ago', Math.floor(diff / 3_600_000));
  }

  const d = new Date(epochMs);
  const nowYear = new Date(now).getFullYear();
  let mon = MONTHS[d.getMonth()];
  try {
    mon = new Intl.DateTimeFormat(getLocale(), { month: 'short' }).format(d);
  } catch {
    mon = MONTHS[d.getMonth()];
  }
  const day = d.getDate();
  const hh = pad2(d.getHours());
  const mm = pad2(d.getMinutes());

  if (d.getFullYear() === nowYear) {
    return `${mon} ${day}, ${hh}:${mm}`;
  }
  return `${mon} ${day}, ${d.getFullYear()} ${hh}:${mm}`;
}

/**
 * Formats folder child counts cleanly (`Empty`, `2 folders`, `5 files`, `2 folders, 5 files`).
 */
export function formatFolderCounts(folderCount: number, fileCount: number): string {
  if (folderCount === 0 && fileCount === 0) return t('Empty');
  const parts: string[] = [];
  if (folderCount > 0) parts.push(tn('{0} folder', '{0} folders', folderCount, folderCount));
  if (fileCount > 0) parts.push(tn('{0} file', '{0} files', fileCount, fileCount));
  return parts.join(', ');
}

// ── Bounded LRU Cache + Capped Background Folder Stats Scheduler ────────────

const MAX_CACHE_ENTRIES = 200;
const CACHE_TTL_MS = 45_000;
const MAX_CONCURRENCY = 2;
const MAX_RECURSIVE_DEPTH = 3;
const MAX_RECURSIVE_ENTRIES = 400;
const MAX_RECURSIVE_DIRS = 32;

const HEAVY_SKIP_ROOTS = new Set([
  '/storage/emulated/0',
  '/storage/emulated/0/Android',
  '/storage/emulated/0/Android/data',
  '/storage/emulated/0/Android/obb',
]);

class FolderMetaCache {
  private map = new Map<string, FolderMetaSummary>();

  get(path: string): FolderMetaSummary | undefined {
    const hit = this.map.get(path);
    if (!hit) return undefined;
    if (Date.now() - hit.timestamp > CACHE_TTL_MS) {
      this.map.delete(path);
      return undefined;
    }
    // Refresh LRU recency
    this.map.delete(path);
    this.map.set(path, hit);
    return hit;
  }

  set(path: string, value: FolderMetaSummary): void {
    if (this.map.has(path)) {
      this.map.delete(path);
    } else if (this.map.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) this.map.delete(oldestKey);
    }
    this.map.set(path, value);
  }

  invalidatePrefix(prefix: string): void {
    if (!prefix || prefix === 'ROOT') {
      this.map.clear();
      return;
    }
    for (const key of Array.from(this.map.keys())) {
      if (key === prefix || key.startsWith(prefix + '/') || prefix.startsWith(key + '/')) {
        this.map.delete(key);
      }
    }
  }

  clear(): void {
    this.map.clear();
  }
}

export const folderMetaCache = new FolderMetaCache();

type Listener = (path: string, summary: FolderMetaSummary) => void;

const yieldToMain = () =>
  new Promise<void>((resolve) => {
    if (typeof window !== 'undefined' && 'requestAnimationFrame' in window) {
      window.requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });

/**
 * Low-memory, cancellable background scanner for visible folders:
 * 1. Reads direct children immediately for exact folder/file counts + direct size.
 * 2. Runs a bounded BFS recursive size pass (max depth 3, max 400 entries, max 32 subdirs)
 *    with concurrency <= 2 and frame yields so scrolling stays smooth even on huge directories.
 */
export class FolderMetaScheduler {
  private epoch = 0;
  private activeCount = 0;
  private queue: string[] = [];
  private queuedSet = new Set<string>();
  private inFlightSet = new Set<string>();
  private listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(path: string, summary: FolderMetaSummary): void {
    folderMetaCache.set(path, summary);
    this.listeners.forEach((fn) => fn(path, summary));
  }

  /** Cancels all pending queued work (called on directory switch or modal close). */
  reset(): void {
    this.epoch++;
    this.queue.length = 0;
    this.queuedSet.clear();
    this.inFlightSet.clear();
  }

  /** Queues only uncached visible folder paths (front-prioritized). */
  enqueueVisible(paths: string[]): void {
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i];
      if (!p || p === 'ROOT') continue;
      if (folderMetaCache.get(p)) continue;
      if (this.inFlightSet.has(p) || this.queuedSet.has(p)) continue;
      this.queuedSet.add(p);
      this.queue.push(p);
    }
    this.pump();
  }

  private pump(): void {
    while (this.activeCount < MAX_CONCURRENCY && this.queue.length > 0) {
      const path = this.queue.shift()!;
      this.queuedSet.delete(path);
      if (folderMetaCache.get(path) || this.inFlightSet.has(path)) continue;

      const runEpoch = this.epoch;
      this.activeCount++;
      this.inFlightSet.add(path);

      this.scanFolder(path, runEpoch).finally(() => {
        this.activeCount--;
        this.inFlightSet.delete(path);
        if (this.epoch === runEpoch) {
          this.pump();
        }
      });
    }
  }

  private async scanFolder(rootPath: string, runEpoch: number): Promise<void> {
    if (this.epoch !== runEpoch) return;

    let directEntries;
    try {
      directEntries = await fs.readDir(rootPath);
    } catch {
      return;
    }
    if (this.epoch !== runEpoch) return;

    let folderCount = 0;
    let fileCount = 0;
    let directSize = 0;
    const subDirs: Array<{ path: string; depth: number }> = [];

    for (let i = 0; i < directEntries.length; i++) {
      const entry = directEntries[i];
      if (entry.isDirectory) {
        folderCount++;
        subDirs.push({ path: entry.path, depth: 1 });
      } else {
        fileCount++;
        if (typeof entry.size === 'number' && entry.size > 0) {
          directSize += entry.size;
        }
      }
    }

    const skipDeep =
      folderCount === 0 ||
      HEAVY_SKIP_ROOTS.has(rootPath) ||
      rootPath.startsWith('content://') ||
      rootPath.endsWith('/node_modules') ||
      rootPath.endsWith('/.git');

    // Stage 1: publish direct counts & direct file bytes immediately
    this.emit(rootPath, {
      folderCount,
      fileCount,
      sizeBytes: directSize,
      truncated: skipDeep && folderCount > 0,
      calculatingSize: !skipDeep,
      timestamp: Date.now(),
    });

    if (skipDeep) return;

    // Stage 2: bounded BFS for subfolder sizes
    let totalBytes = directSize;
    let scannedEntries = directEntries.length;
    let scannedDirs = 0;
    let truncated = false;
    let cursor = 0;

    while (cursor < subDirs.length) {
      if (this.epoch !== runEpoch) return;
      if (scannedDirs >= MAX_RECURSIVE_DIRS || scannedEntries >= MAX_RECURSIVE_ENTRIES) {
        truncated = true;
        break;
      }

      const current = subDirs[cursor++];
      scannedDirs++;

      // Yield periodically so touch scrolling never drops frames
      if (scannedDirs % 3 === 0) {
        await yieldToMain();
        if (this.epoch !== runEpoch) return;
      }

      let children;
      try {
        children = await fs.readDir(current.path);
      } catch {
        continue;
      }
      if (this.epoch !== runEpoch) return;

      for (let i = 0; i < children.length; i++) {
        scannedEntries++;
        const child = children[i];
        if (child.isDirectory) {
          if (current.depth < MAX_RECURSIVE_DEPTH && child.name !== 'node_modules' && child.name !== '.git') {
            subDirs.push({ path: child.path, depth: current.depth + 1 });
          } else {
            truncated = true;
          }
        } else if (typeof child.size === 'number' && child.size > 0) {
          totalBytes += child.size;
        }

        if (scannedEntries >= MAX_RECURSIVE_ENTRIES) {
          truncated = true;
          break;
        }
      }
    }

    if (this.epoch !== runEpoch) return;

    this.emit(rootPath, {
      folderCount,
      fileCount,
      sizeBytes: totalBytes,
      truncated,
      calculatingSize: false,
      timestamp: Date.now(),
    });
  }
}
