// src/core/services/analyticsDb.ts
// Shared IndexedDB opener for `mscode_analytics_db` (v2).
// Both `fileMetadataService` (v1 `file_metadata`) and `projectAnalyticsService` (v2 analytics stores)
// share this single connection & upgrade path so there is never an IndexedDB VersionError.

export const ANALYTICS_DB_NAME = 'mscode_analytics_db';
export const ANALYTICS_DB_VERSION = 2;

export const ANALYTICS_STORES = {
  FILE_METADATA: 'file_metadata',
  DAILY_ACTIVITY: 'daily_activity',
  CODING_SESSIONS: 'coding_sessions',
  PROJECT_SNAPSHOTS: 'project_snapshots',
  DIAGNOSTICS_HISTORY: 'diagnostics_history',
  GIT_COMMITS: 'git_commits',
  TERMINAL_COMMANDS: 'terminal_commands',
} as const;

export type AnalyticsStoreName = (typeof ANALYTICS_STORES)[keyof typeof ANALYTICS_STORES];

let sharedDbPromise: Promise<IDBDatabase | null> | null = null;

function ensureIndex(
  store: IDBObjectStore,
  name: string,
  keyPath: string | string[],
  options?: IDBIndexParameters,
): void {
  if (!store.indexNames.contains(name)) {
    store.createIndex(name, keyPath, options);
  }
}

export function openAnalyticsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (sharedDbPromise) return sharedDbPromise;

  sharedDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(ANALYTICS_DB_NAME, ANALYTICS_DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;

        // v1: File metadata store (preserved untouched)
        if (!db.objectStoreNames.contains(ANALYTICS_STORES.FILE_METADATA)) {
          const store = db.createObjectStore(ANALYTICS_STORES.FILE_METADATA, { keyPath: 'path' });
          ensureIndex(store, 'lastEdited', 'lastEdited', { unique: false });
          ensureIndex(store, 'lastOpened', 'lastOpened', { unique: false });
          ensureIndex(store, 'workspacePath', 'workspacePath', { unique: false });
        }

        // v2: Daily coding activity per project (key = `${projectKey}::${dateKey}`)
        if (!db.objectStoreNames.contains(ANALYTICS_STORES.DAILY_ACTIVITY)) {
          const store = db.createObjectStore(ANALYTICS_STORES.DAILY_ACTIVITY, { keyPath: 'id' });
          ensureIndex(store, 'projectKey', 'projectKey', { unique: false });
          ensureIndex(store, 'dateKey', 'dateKey', { unique: false });
          ensureIndex(store, 'timestamp', 'timestamp', { unique: false });
        }

        // v2: Fine-grained coding session blocks
        if (!db.objectStoreNames.contains(ANALYTICS_STORES.CODING_SESSIONS)) {
          const store = db.createObjectStore(ANALYTICS_STORES.CODING_SESSIONS, {
            keyPath: 'id',
            autoIncrement: true,
          });
          ensureIndex(store, 'projectKey', 'projectKey', { unique: false });
          ensureIndex(store, 'timestamp', 'timestamp', { unique: false });
        }

        // v2: Project structure, LOC, and language breakdown snapshots
        if (!db.objectStoreNames.contains(ANALYTICS_STORES.PROJECT_SNAPSHOTS)) {
          const store = db.createObjectStore(ANALYTICS_STORES.PROJECT_SNAPSHOTS, {
            keyPath: 'id',
            autoIncrement: true,
          });
          ensureIndex(store, 'projectKey', 'projectKey', { unique: false });
          ensureIndex(store, 'timestamp', 'timestamp', { unique: false });
        }

        // v2: Diagnostics history (errors / warnings / infos over time)
        if (!db.objectStoreNames.contains(ANALYTICS_STORES.DIAGNOSTICS_HISTORY)) {
          const store = db.createObjectStore(ANALYTICS_STORES.DIAGNOSTICS_HISTORY, {
            keyPath: 'id',
            autoIncrement: true,
          });
          ensureIndex(store, 'projectKey', 'projectKey', { unique: false });
          ensureIndex(store, 'timestamp', 'timestamp', { unique: false });
        }

        // v2: Git commit activity (privacy-first: hash, timestamp, file/line stats; details opt-in)
        if (!db.objectStoreNames.contains(ANALYTICS_STORES.GIT_COMMITS)) {
          const store = db.createObjectStore(ANALYTICS_STORES.GIT_COMMITS, {
            keyPath: 'id',
            autoIncrement: true,
          });
          ensureIndex(store, 'projectKey', 'projectKey', { unique: false });
          ensureIndex(store, 'timestamp', 'timestamp', { unique: false });
        }

        // v2: Terminal command activity (privacy-first: command binary/category & counts; raw text opt-in)
        if (!db.objectStoreNames.contains(ANALYTICS_STORES.TERMINAL_COMMANDS)) {
          const store = db.createObjectStore(ANALYTICS_STORES.TERMINAL_COMMANDS, {
            keyPath: 'id',
            autoIncrement: true,
          });
          ensureIndex(store, 'projectKey', 'projectKey', { unique: false });
          ensureIndex(store, 'timestamp', 'timestamp', { unique: false });
          ensureIndex(store, 'commandName', 'commandName', { unique: false });
        }
      };

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        console.warn('[AnalyticsDb] IndexedDB unavailable:', req.error);
        sharedDbPromise = null;
        resolve(null);
      };
    } catch (err) {
      console.warn('[AnalyticsDb] Failed to open IndexedDB:', err);
      sharedDbPromise = null;
      resolve(null);
    }
  });

  return sharedDbPromise;
}
