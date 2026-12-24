// src/core/services/fileMetadataService.ts
// IndexedDB-backed file metadata & analytics store with fast synchronous memory cache.

import { create } from 'zustand';
import { ANALYTICS_STORES, openAnalyticsDb } from '@/core/services/analyticsDb';
import { formatTime, t } from '@/core/l10n';
import { getDisplayBaseName } from '@/features/workspace/workspacePathResolver';

export interface FileMetadataRecord {
  path: string;
  name: string;
  workspacePath: string | null;
  createdAt: number;
  lastOpened?: number;
  lastEdited?: number;
  openCount: number;
  editCount: number;
}

export interface FileAnalyticsSummary {
  totalTrackedFiles: number;
  totalOpens: number;
  totalEdits: number;
  recentlyEdited: FileMetadataRecord[];
  recentlyOpened: FileMetadataRecord[];
  mostEdited: FileMetadataRecord[];
}

const STORE_NAME = ANALYTICS_STORES.FILE_METADATA;

const RAW_ENCODED_NAME_RE = /%2[fF]|%252[fF]|%3[aA]|^content:\/+/i;

export function normalizeMetadataPath(rawPath: string): string {
  if (!rawPath) return '';
  const trimmed = rawPath.trim().replace(/\\/g, '/');
  if (/^content:\/+/i.test(trimmed)) {
    const rest = trimmed.replace(/^content:\/+/i, '').replace(/\/+/g, '/');
    return `content://${rest.length > 1 ? rest.replace(/\/+$/, '') : rest}`;
  }
  if (/^file:\/+/i.test(trimmed)) {
    const rest = trimmed.replace(/^file:\/+/i, '').replace(/\/+/g, '/');
    return `file:///${rest.replace(/^\/+/, '').replace(/\/+$/, '')}`;
  }
  const cleaned = trimmed.replace(/\/+/g, '/');
  if (cleaned === '/') return '/';
  return cleaned.replace(/\/+$/, '');
}

export function isTrackableFilePath(filePath?: string | null): filePath is string {
  if (!filePath) return false;
  const p = filePath.trim();
  if (!p) return false;
  if (p.startsWith('untitled') || p.startsWith('mscode://')) return false;
  return true;
}

function resolveCleanMetadataName(path: string, existingName?: string): string {
  if (existingName && !RAW_ENCODED_NAME_RE.test(existingName)) {
    return existingName;
  }
  const decoded = getDisplayBaseName(path);
  if (decoded) return decoded;
  const norm = normalizeMetadataPath(path);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) || norm : norm;
}

function getFileName(path: string): string {
  return resolveCleanMetadataName(path);
}

// Fast in-memory cache (source of truth after hydration)
const memoryCache = new Map<string, FileMetadataRecord>();

interface FileMetadataState {
  records: Record<string, FileMetadataRecord>;
  hydrated: boolean;
}

export const useFileMetadataStore = create<FileMetadataState>(() => ({
  records: {},
  hydrated: false,
}));

function syncStoreRecord(record: FileMetadataRecord): void {
  useFileMetadataStore.setState((state) => ({
    records: {
      ...state.records,
      [record.path]: record,
    },
  }));
}

function removeStorePrefix(normPrefix: string): void {
  useFileMetadataStore.setState((state) => {
    let changed = false;
    const next = { ...state.records };
    for (const key of Object.keys(next)) {
      if (key === normPrefix || key.startsWith(`${normPrefix}/`)) {
        delete next[key];
        changed = true;
      }
    }
    return changed ? { records: next } : state;
  });
}

let hydrationPromise: Promise<void> | null = null;

function openMetadataDb(): Promise<IDBDatabase | null> {
  return openAnalyticsDb();
}

export async function initFileMetadataService(): Promise<void> {
  if (hydrationPromise) return hydrationPromise;

  hydrationPromise = (async () => {
    const db = await openMetadataDb();
    if (!db) {
      useFileMetadataStore.setState({ hydrated: true });
      return;
    }

    try {
      const all = await new Promise<FileMetadataRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => resolve((req.result as FileMetadataRecord[]) || []);
        req.onerror = () => reject(req.error);
      });

      const mergedSnapshot: Record<string, FileMetadataRecord> = {};
      const staleKeysToDelete: string[] = [];
      for (const rec of all) {
        const normPath = normalizeMetadataPath(rec.path);
        const cleanRecName = resolveCleanMetadataName(normPath, rec.name);
        const needsRepair = normPath !== rec.path || cleanRecName !== rec.name;
        if (normPath !== rec.path) {
          staleKeysToDelete.push(rec.path);
        }
        const existingInMem = memoryCache.get(normPath);
        if (existingInMem) {
          // Merge records written in-memory before hydration finished
          const merged: FileMetadataRecord = {
            path: normPath,
            name: resolveCleanMetadataName(normPath, existingInMem.name || cleanRecName),
            workspacePath: existingInMem.workspacePath ?? rec.workspacePath ?? null,
            createdAt: Math.min(existingInMem.createdAt, rec.createdAt || existingInMem.createdAt),
            lastOpened: Math.max(existingInMem.lastOpened ?? 0, rec.lastOpened ?? 0) || undefined,
            lastEdited: Math.max(existingInMem.lastEdited ?? 0, rec.lastEdited ?? 0) || undefined,
            openCount: (rec.openCount || 0) + (existingInMem.openCount || 0),
            editCount: (rec.editCount || 0) + (existingInMem.editCount || 0),
          };
          memoryCache.set(normPath, merged);
          mergedSnapshot[normPath] = merged;
          void persistRecord(merged);
        } else {
          const normalizedRec: FileMetadataRecord = {
            ...rec,
            path: normPath,
            name: cleanRecName,
          };
          memoryCache.set(normPath, normalizedRec);
          mergedSnapshot[normPath] = normalizedRec;
          if (needsRepair) {
            void persistRecord(normalizedRec);
          }
        }
      }
      if (staleKeysToDelete.length > 0) {
        void deleteKeysFromDb(staleKeysToDelete);
      }

      for (const [key, val] of memoryCache.entries()) {
        if (!mergedSnapshot[key]) {
          mergedSnapshot[key] = val;
        }
      }

      useFileMetadataStore.setState({
        records: mergedSnapshot,
        hydrated: true,
      });
    } catch (err) {
      console.warn('[FileMetadataService] Hydration failed:', err);
      useFileMetadataStore.setState({ hydrated: true });
    }
  })();

  return hydrationPromise;
}

// Kick off eager hydration
void initFileMetadataService();

async function persistRecord(record: FileMetadataRecord): Promise<void> {
  const db = await openMetadataDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Non-fatal
  }
}

async function deleteKeysFromDb(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const db = await openMetadataDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const k of keys) {
        store.delete(k);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Non-fatal
  }
}

export function recordFileOpened(
  filePath: string,
  workspacePath: string | null = null,
): FileMetadataRecord | null {
  if (!isTrackableFilePath(filePath)) return null;
  const norm = normalizeMetadataPath(filePath);
  const now = Date.now();
  const prev = memoryCache.get(norm);

  const next: FileMetadataRecord = prev
    ? {
        ...prev,
        name: resolveCleanMetadataName(norm, prev.name),
        workspacePath: workspacePath ?? prev.workspacePath,
        lastOpened: now,
        openCount: prev.openCount + 1,
      }
    : {
        path: norm,
        name: getFileName(norm),
        workspacePath,
        createdAt: now,
        lastOpened: now,
        openCount: 1,
        editCount: 0,
      };

  memoryCache.set(norm, next);
  syncStoreRecord(next);
  void persistRecord(next);
  return next;
}

export function recordFileEdited(
  filePath: string,
  workspacePath: string | null = null,
): FileMetadataRecord | null {
  if (!isTrackableFilePath(filePath)) return null;
  const norm = normalizeMetadataPath(filePath);
  const now = Date.now();
  const prev = memoryCache.get(norm);

  const next: FileMetadataRecord = prev
    ? {
        ...prev,
        name: resolveCleanMetadataName(norm, prev.name),
        workspacePath: workspacePath ?? prev.workspacePath,
        lastEdited: now,
        lastOpened: prev.lastOpened ?? now,
        editCount: prev.editCount + 1,
      }
    : {
        path: norm,
        name: getFileName(norm),
        workspacePath,
        createdAt: now,
        lastOpened: now,
        lastEdited: now,
        openCount: 0,
        editCount: 1,
      };

  memoryCache.set(norm, next);
  syncStoreRecord(next);
  void persistRecord(next);
  return next;
}

export function migrateFileMetadata(oldPath: string, newPath: string): void {
  const normOld = normalizeMetadataPath(oldPath);
  const normNew = normalizeMetadataPath(newPath);
  if (!normOld || !normNew || normOld === normNew) return;

  const keysToDelete: string[] = [];
  const entriesToAdd: FileMetadataRecord[] = [];

  for (const [key, rec] of memoryCache.entries()) {
    if (key === normOld || key.startsWith(`${normOld}/`)) {
      const updatedPath =
        key === normOld ? normNew : `${normNew}${key.slice(normOld.length)}`;
      const updatedRec: FileMetadataRecord = {
        ...rec,
        path: updatedPath,
        name: getFileName(updatedPath),
      };
      keysToDelete.push(key);
      entriesToAdd.push(updatedRec);
    }
  }

  if (keysToDelete.length === 0) return;

  for (const k of keysToDelete) memoryCache.delete(k);
  for (const rec of entriesToAdd) memoryCache.set(rec.path, rec);

  useFileMetadataStore.setState((state) => {
    const next = { ...state.records };
    for (const k of keysToDelete) delete next[k];
    for (const rec of entriesToAdd) next[rec.path] = rec;
    return { records: next };
  });

  void (async () => {
    await deleteKeysFromDb(keysToDelete);
    for (const rec of entriesToAdd) {
      await persistRecord(rec);
    }
  })();
}

export function removeFileMetadata(pathOrPrefix: string): void {
  const norm = normalizeMetadataPath(pathOrPrefix);
  if (!norm) return;

  const keysToDelete: string[] = [];
  for (const key of memoryCache.keys()) {
    if (key === norm || key.startsWith(`${norm}/`)) {
      keysToDelete.push(key);
    }
  }

  if (keysToDelete.length === 0) return;
  for (const k of keysToDelete) memoryCache.delete(k);
  removeStorePrefix(norm);
  void deleteKeysFromDb(keysToDelete);
}

export function getFileMetadata(filePath: string): FileMetadataRecord | undefined {
  const norm = normalizeMetadataPath(filePath);
  return norm ? memoryCache.get(norm) : undefined;
}

export function getAllFileMetadata(): FileMetadataRecord[] {
  return Array.from(memoryCache.values());
}

export function getFileStatsForAnalytics(limit = 20): FileAnalyticsSummary {
  const all = getAllFileMetadata();
  let totalOpens = 0;
  let totalEdits = 0;
  for (const r of all) {
    totalOpens += r.openCount;
    totalEdits += r.editCount;
  }

  return {
    totalTrackedFiles: all.length,
    totalOpens,
    totalEdits,
    recentlyEdited: all
      .filter((r) => typeof r.lastEdited === 'number')
      .sort((a, b) => (b.lastEdited ?? 0) - (a.lastEdited ?? 0))
      .slice(0, limit),
    recentlyOpened: all
      .filter((r) => typeof r.lastOpened === 'number')
      .sort((a, b) => (b.lastOpened ?? 0) - (a.lastOpened ?? 0))
      .slice(0, limit),
    mostEdited: [...all]
      .sort((a, b) => b.editCount - a.editCount)
      .slice(0, limit),
  };
}

/**
 * Formats a timestamp cleanly for the Explorer row suffix:
 * - format='ago': `30s ago`, `1mi ago`, `1h ago`, `1d ago`, `1mo ago`, `1y ago`
 * - format='time' with clock='24h': `13:59`
 * - format='time' with clock='12h': `1:59pm`
 */
export function formatLastEditedLabel(
  timestamp: number,
  format: 'ago' | 'time' = 'ago',
  clock: '24h' | '12h' = '24h',
  nowMs: number = Date.now(),
): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';

  if (format === 'time') {
    const d = new Date(timestamp);
    return formatTime(d, {
      hour: clock === '12h' ? 'numeric' : '2-digit',
      minute: '2-digit',
      hour12: clock === '12h',
    });
  }

  const diffSec = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (diffSec < 60) return t('{0}s ago', diffSec);

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t('{0}mi ago', diffMin);

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return t('{0}h ago', diffHours);

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return t('{0}d ago', diffDays);

  const diffMonths = Math.floor(diffDays / 30);
  if (diffDays < 365) return t('{0}mo ago', Math.max(1, diffMonths));

  const diffYears = Math.floor(diffDays / 365);
  return t('{0}y ago', Math.max(1, diffYears));
}
