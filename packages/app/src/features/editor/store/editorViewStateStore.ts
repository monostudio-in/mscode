// src/features/editor/store/editorViewStateStore.ts
import { create } from 'zustand';
import { App as CapacitorApp } from '@capacitor/app';
import { saveEditorViewState, loadEditorViewState } from '@/core/services/storageService';
import type { ContentFingerprint } from '@/core/utils/contentFingerprint';

export interface EditorSelectionRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export interface EditorViewState {
  content?: string;
  isDirty?: boolean;
  selection?: EditorSelectionRange | any;
  scrollPos?: number;
  scrollLeft?: number;
  zoomFontSize?: number;
  folds?: Array<{ from: number; to: number }>;
  /** 1-based folded start line numbers captured from MonoEditor folding model. */
  collapsedLines?: number[];
  cursorLine?: number;
  cursorColumn?: number;
  languageId?: string;
  encoding?: string;
  tabSize?: number;
  insertSpaces?: boolean;
  lastModifiedAt?: number;
  /** Fingerprint of the disk version this buffer was cleanly loaded/saved from. */
  baseContentFingerprint?: ContentFingerprint;
}

interface EditorViewStateStore {
  currentWorkspacePath: string | null;
  viewStates: Record<string, EditorViewState>;
  initViewStates: (workspacePath: string | null) => Promise<void>;
  updateViewState: (id: string, state: Partial<EditorViewState>) => void;
  setTabDirty: (id: string, isDirty: boolean) => void;
  /** Move view-state cache from one tab id to another (e.g. untitled → real path). */
  migrateViewState: (oldId: string, newId: string, extra?: Partial<EditorViewState>) => void;
  scheduleSaveToStorage: () => void;
  flushSaveToStorage: () => void;
  saveToStorage: () => Promise<void>;
  clearViewStates: () => void;
}

const LOCAL_SNAPSHOT_KEY = 'ms-editor-view-state-snapshot';
const MAX_LOCAL_WORKSPACES = 12;
const MAX_LOCAL_CONTENT_CHARS = 100_000;

interface PersistedViewStatePayload {
  savedAt?: number;
  viewStates?: Record<string, EditorViewState>;
}

export function isUntitledOrVirtualKey(key: string): boolean {
  if (!key) return true;
  const trimmed = key.trim();
  return !trimmed || trimmed.startsWith('untitled') || trimmed.startsWith('mscode://');
}

/**
 * Strips cached `content` from clean real disk files before persisting so
 * disk always remains the single source of truth after save/reload/restart.
 * Dirty files and untitled buffers retain their `content` for hot-exit recovery.
 */
export function sanitizeViewStatesForPersistence(
  viewStates: Record<string, EditorViewState>,
  options?: { maxContentChars?: number; stripAllContent?: boolean },
): Record<string, EditorViewState> {
  const result: Record<string, EditorViewState> = {};
  const maxChars = options?.maxContentChars;
  const stripAll = Boolean(options?.stripAllContent);

  for (const [key, entry] of Object.entries(viewStates)) {
    if (!entry || typeof entry !== 'object') continue;
    const keepContent =
      !stripAll &&
      (entry.isDirty === true || isUntitledOrVirtualKey(key)) &&
      typeof entry.content === 'string' &&
      (maxChars === undefined || entry.content.length <= maxChars);

    if (keepContent) {
      result[key] = { ...entry };
    } else {
      const { content: _discarded, ...rest } = entry;
      result[key] = rest;
    }
  }
  return result;
}

function workspaceSnapshotKey(workspacePath: string | null): string {
  return workspacePath || '__default_workspace__';
}

function readLocalSnapshot(workspacePath: string | null): PersistedViewStatePayload | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LOCAL_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, PersistedViewStatePayload>;
    if (!parsed || typeof parsed !== 'object') return null;
    const entry = parsed[workspaceSnapshotKey(workspacePath)];
    return entry && typeof entry === 'object' ? entry : null;
  } catch {
    return null;
  }
}

function writeLocalSnapshot(
  workspacePath: string | null,
  viewStates: Record<string, EditorViewState>,
  savedAt: number,
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    let map: Record<string, PersistedViewStatePayload> = {};
    try {
      const raw = localStorage.getItem(LOCAL_SNAPSHOT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          map = parsed;
        }
      }
    } catch {
      map = {};
    }

    const wsKey = workspaceSnapshotKey(workspacePath);
    map[wsKey] = {
      savedAt,
      viewStates: sanitizeViewStatesForPersistence(viewStates, {
        maxContentChars: MAX_LOCAL_CONTENT_CHARS,
      }),
    };

    // Prune oldest workspaces beyond cap
    const keys = Object.keys(map);
    if (keys.length > MAX_LOCAL_WORKSPACES) {
      keys
        .sort((a, b) => (map[b]?.savedAt ?? 0) - (map[a]?.savedAt ?? 0))
        .slice(MAX_LOCAL_WORKSPACES)
        .forEach((k) => delete map[k]);
    }

    try {
      localStorage.setItem(LOCAL_SNAPSHOT_KEY, JSON.stringify(map));
    } catch {
      // Retry without any file content if localStorage quota is tight
      map[wsKey] = {
        savedAt,
        viewStates: sanitizeViewStatesForPersistence(viewStates, { stripAllContent: true }),
      };
      try {
        localStorage.setItem(LOCAL_SNAPSHOT_KEY, JSON.stringify(map));
      } catch {
        /* ignore quota errors */
      }
    }
  } catch {
    /* ignore storage errors */
  }
}

function mergeHydratedViewStates(
  fsData: PersistedViewStatePayload | null,
  lsData: PersistedViewStatePayload | null,
): Record<string, EditorViewState> {
  const fsStates = (fsData?.viewStates && typeof fsData.viewStates === 'object') ? fsData.viewStates : {};
  const lsStates = (lsData?.viewStates && typeof lsData.viewStates === 'object') ? lsData.viewStates : {};
  const fsSavedAt = typeof fsData?.savedAt === 'number' ? fsData.savedAt : 0;
  const lsSavedAt = typeof lsData?.savedAt === 'number' ? lsData.savedAt : 0;

  const merged: Record<string, EditorViewState> = {};
  const allKeys = new Set([...Object.keys(fsStates), ...Object.keys(lsStates)]);
  const lsIsFresher = Boolean(lsData) && lsSavedAt >= fsSavedAt;

  for (const key of allKeys) {
    const fsEntry = fsStates[key];
    const lsEntry = lsStates[key];
    let combined: EditorViewState;

    if (lsIsFresher && lsEntry) {
      combined = { ...(fsEntry || {}), ...lsEntry };
      // If localStorage omitted content (quota fallback or size cap), retain Filesystem content
      // for dirty buffers AND untitled/virtual buffers so drafts are never lost on restart.
      if (
        (lsEntry.isDirty === true || isUntitledOrVirtualKey(key)) &&
        lsEntry.content === undefined &&
        (fsEntry?.isDirty === true || isUntitledOrVirtualKey(key)) &&
        typeof fsEntry?.content === 'string'
      ) {
        combined.content = fsEntry.content;
        if (isUntitledOrVirtualKey(key) && fsEntry.content.length > 0 && combined.isDirty === undefined) {
          combined.isDirty = true;
        }
      }
      // Guard against empty untitled LS snapshot overwriting non-empty FS draft that has a newer modification timestamp
      if (
        isUntitledOrVirtualKey(key) &&
        typeof fsEntry?.content === 'string' &&
        fsEntry.content.length > 0 &&
        combined.content === '' &&
        (fsEntry.lastModifiedAt ?? 0) > (lsEntry.lastModifiedAt ?? 0)
      ) {
        combined.content = fsEntry.content;
        combined.isDirty = true;
      }
    } else if (fsEntry) {
      combined = { ...(lsEntry || {}), ...fsEntry };
      if (
        (fsEntry.isDirty === true || isUntitledOrVirtualKey(key)) &&
        fsEntry.content === undefined &&
        (lsEntry?.isDirty === true || isUntitledOrVirtualKey(key)) &&
        typeof lsEntry?.content === 'string'
      ) {
        combined.content = lsEntry.content;
      }
    } else if (lsEntry) {
      combined = { ...lsEntry };
    } else {
      continue;
    }

    // Never hydrate stale cached `content` for clean real disk files (fixes legacy poisoned editorState.json)
    if (!isUntitledOrVirtualKey(key) && combined.isDirty !== true) {
      delete combined.content;
    }

    merged[key] = combined;
  }

  return merged;
}

let localDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let fsDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let lifecycleListenersRegistered = false;

export const useEditorViewStateStore = create<EditorViewStateStore>((set, get) => ({
  currentWorkspacePath: null,
  viewStates: {},

  initViewStates: async (workspacePath) => {
    const [fsData, lsData] = await Promise.all([
      loadEditorViewState(workspacePath).catch(() => null),
      Promise.resolve(readLocalSnapshot(workspacePath)),
    ]);
    const merged = mergeHydratedViewStates(
      fsData as PersistedViewStatePayload | null,
      lsData,
    );
    set({ currentWorkspacePath: workspacePath, viewStates: merged });
  },

  updateViewState: (id, state) => {
    set((prev) => ({
      viewStates: {
        ...prev.viewStates,
        [id]: { ...(prev.viewStates[id] || {}), ...state },
      },
    }));
  },

  setTabDirty: (id, isDirty) => {
    get().updateViewState(id, { isDirty });
  },

  migrateViewState: (oldId, newId, extra) => {
    if (!oldId || !newId || oldId === newId) return;
    set((prev) => {
      const next = { ...prev.viewStates };
      const prevState = next[oldId] || {};
      next[newId] = { ...prevState, ...extra };
      delete next[oldId];
      return { viewStates: next };
    });
  },

  scheduleSaveToStorage: () => {
    if (localDebounceTimer) clearTimeout(localDebounceTimer);
    localDebounceTimer = setTimeout(() => {
      localDebounceTimer = null;
      const { currentWorkspacePath, viewStates } = get();
      writeLocalSnapshot(currentWorkspacePath, viewStates, Date.now());
    }, 120);

    if (fsDebounceTimer) clearTimeout(fsDebounceTimer);
    fsDebounceTimer = setTimeout(() => {
      fsDebounceTimer = null;
      void get().saveToStorage();
    }, 450);
  },

  flushSaveToStorage: () => {
    if (localDebounceTimer) {
      clearTimeout(localDebounceTimer);
      localDebounceTimer = null;
    }
    if (fsDebounceTimer) {
      clearTimeout(fsDebounceTimer);
      fsDebounceTimer = null;
    }
    const { currentWorkspacePath, viewStates } = get();
    const now = Date.now();
    writeLocalSnapshot(currentWorkspacePath, viewStates, now);
    const sanitized = sanitizeViewStatesForPersistence(viewStates);
    void saveEditorViewState(currentWorkspacePath, { savedAt: now, viewStates: sanitized });
  },

  saveToStorage: async () => {
    if (localDebounceTimer) {
      clearTimeout(localDebounceTimer);
      localDebounceTimer = null;
    }
    if (fsDebounceTimer) {
      clearTimeout(fsDebounceTimer);
      fsDebounceTimer = null;
    }
    const { currentWorkspacePath, viewStates } = get();
    const now = Date.now();
    writeLocalSnapshot(currentWorkspacePath, viewStates, now);
    const sanitized = sanitizeViewStatesForPersistence(viewStates);
    await saveEditorViewState(currentWorkspacePath, { savedAt: now, viewStates: sanitized });
  },

  clearViewStates: () => set({ viewStates: {} }),
}));

// Register lifecycle flush hooks once in browser/Android WebView environments
if (typeof window !== 'undefined' && !lifecycleListenersRegistered) {
  lifecycleListenersRegistered = true;
  const flush = () => {
    useEditorViewStateStore.getState().flushSaveToStorage();
  };
  try {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
  } catch {
    /* ignore in non-DOM test runtimes */
  }
  try {
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) flush();
    }).catch(() => {});
  } catch {
    /* ignore when Capacitor plugin unavailable */
  }
}