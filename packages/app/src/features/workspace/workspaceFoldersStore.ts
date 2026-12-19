// packages/app/src/features/workspace/workspaceFoldersStore.ts
// Single source of truth for single- and multi-root workspace folders.
// Keeps legacy `useExplorerStore.workspacePath` / `workspaceName` synchronized
// as a derived bridge (active folder or first folder) so existing single-root
// consumers continue working unchanged.

import { create } from 'zustand';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { loadGlobalState, saveGlobalState } from '@/core/services/storageService';
import {
  buildWorkspaceFolder,
  computeWorkspaceIdSync,
  computeWorkspaceStorageKey,
  detectFolderOverlap,
  normalizeFolderList,
  normalizeWorkspaceUri,
  resolveFolderForPath,
  serializeLastWorkspace,
  WORKSPACE_FOLDER_COLORS,
  type PersistedLastWorkspace,
  type ResolvedWorkspaceFolder,
  type WorkspaceFolder,
  type WorkspaceFolderInput,
  type WorkspaceKind,
} from './workspacePathResolver';

export interface WorkspaceFoldersChangeEvent {
  added: readonly WorkspaceFolder[];
  removed: readonly WorkspaceFolder[];
}

export interface WorkspaceFoldersState {
  /** Order-independent identity string (`empty`, single path, or `multi:<sorted>`). */
  id: string;
  /** Ordered list of root folders. */
  folders: WorkspaceFolder[];
  /** Currently active folder ID (follows active tab or last tapped root). */
  activeFolderId: string | null;
  /** `'empty' | 'folder' | 'workspace'` mirroring VS Code `workbenchState`. */
  kind: WorkspaceKind;
  /** Saved workspace file path (Phase 4 `.mscode-workspace`). */
  workspaceFile: string | null;

  // ── Core Actions ──
  addFolders: (
    inputs: WorkspaceFolderInput[],
    opts?: { index?: number; persist?: boolean; activateFirstAdded?: boolean },
  ) => { added: WorkspaceFolder[]; skippedDuplicates: string[] };
  removeFolder: (folderIdOrUri: string, opts?: { persist?: boolean }) => WorkspaceFolder | null;
  reorderFolders: (orderedIds: string[], opts?: { persist?: boolean }) => void;
  renameFolder: (folderId: string, name: string, opts?: { persist?: boolean }) => void;
  setFolderColor: (folderId: string, color: string | undefined, opts?: { persist?: boolean }) => void;
  setFolderUnavailable: (folderId: string, unavailable: boolean) => void;
  setActiveFolder: (folderIdOrPath: string | null, opts?: { persist?: boolean }) => void;
  replaceAll: (
    inputs: WorkspaceFolderInput[],
    opts?: { activeFolderId?: string | null; workspaceFile?: string | null; persist?: boolean },
  ) => void;

  // ── Helpers ──
  getActiveFolder: () => WorkspaceFolder | null;
  getFolderById: (id: string | null | undefined) => WorkspaceFolder | null;
  resolveFolder: (pathOrUri: string | null | undefined) => ResolvedWorkspaceFolder | null;
  getStorageKey: () => Promise<string>;
}

function deriveKind(folders: WorkspaceFolder[]): WorkspaceKind {
  if (folders.length === 0) return 'empty';
  if (folders.length === 1) return 'folder';
  return 'workspace';
}

function syncContextKeys(folders: WorkspaceFolder[]): void {
  const kind = deriveKind(folders);
  contextKeyService.setContext('workspaceFolderCount', folders.length);
  contextKeyService.setContext('workbenchState', kind);
  const first = folders[0] ?? null;
  contextKeyService.setContext('workspacePath', first ? first.uri : null);
}

type BridgeSyncFn = (activeFolder: WorkspaceFolder | null, folders: WorkspaceFolder[]) => void;
let bridgeSyncFn: BridgeSyncFn | null = null;

/**
 * Registered by `exploreStore` to keep legacy `workspacePath` / `workspaceName`
 * strictly synchronized without creating circular imports.
 */
export function registerExplorerWorkspaceBridge(fn: BridgeSyncFn): void {
  bridgeSyncFn = fn;
}

let persistChain: Promise<void> = Promise.resolve();

function persistWorkspaceState(folders: WorkspaceFolder[], activeFolderId: string | null): void {
  const snapshotFolders = folders;
  const snapshotActiveId = activeFolderId;
  persistChain = persistChain
    .then(async () => {
      const currentGlobal = (await loadGlobalState()) || {};
      const prevLast: PersistedLastWorkspace = currentGlobal.lastWorkspace || {};
      const nextLast = serializeLastWorkspace(snapshotFolders, snapshotActiveId, {
        expandedFolders: prevLast.expandedFolders,
        scrollTop: prevLast.scrollTop,
        scrollLeft: prevLast.scrollLeft,
        scrollSavedAt: prevLast.scrollSavedAt,
      });
      await saveGlobalState({
        ...currentGlobal,
        lastWorkspace: nextLast,
      });
    })
    .catch(() => {
      /* ignore persistence failures */
    });
}

function applyMutation(
  prevFolders: WorkspaceFolder[],
  nextFolders: WorkspaceFolder[],
  nextActiveId: string | null,
  persist: boolean,
  emitDiff = true,
): {
  id: string;
  folders: WorkspaceFolder[];
  activeFolderId: string | null;
  kind: WorkspaceKind;
} {
  const reindexed = nextFolders.map((f, idx) => (f.index === idx ? f : { ...f, index: idx }));
  const validActive =
    nextActiveId && reindexed.some((f) => f.id === nextActiveId)
      ? nextActiveId
      : reindexed[0]?.id ?? null;
  const kind = deriveKind(reindexed);
  const id = computeWorkspaceIdSync(reindexed);

  syncContextKeys(reindexed);

  const activeFolder = reindexed.find((f) => f.id === validActive) ?? reindexed[0] ?? null;
  bridgeSyncFn?.(activeFolder, reindexed);

  if (emitDiff) {
    const prevIds = new Set(prevFolders.map((f) => f.id));
    const nextIds = new Set(reindexed.map((f) => f.id));
    const added = reindexed.filter((f) => !prevIds.has(f.id));
    const removed = prevFolders.filter((f) => !nextIds.has(f.id));
    if (added.length > 0 || removed.length > 0) {
      msEvents.emit('onDidChangeWorkspaceFolders', { added, removed } satisfies WorkspaceFoldersChangeEvent);
    }
    const prevPrimary = prevFolders[0]?.uri ?? null;
    const nextPrimary = activeFolder?.uri ?? null;
    if (prevPrimary !== nextPrimary || added.length > 0 || removed.length > 0) {
      msEvents.emit('onDidChangeWorkspace', {
        name: activeFolder?.name ?? null,
        path: activeFolder?.uri ?? null,
      });
    }
  }

  if (persist) {
    persistWorkspaceState(reindexed, validActive);
  }

  return {
    id,
    folders: reindexed,
    activeFolderId: validActive,
    kind,
  };
}

export const useWorkspaceFoldersStore = create<WorkspaceFoldersState>((set, get) => ({
  id: 'empty',
  folders: [],
  activeFolderId: null,
  kind: 'empty',
  workspaceFile: null,

  addFolders: (inputs, opts) => {
    const { folders: prevFolders, activeFolderId: prevActiveId } = get();
    const persist = opts?.persist !== false;
    const working = [...prevFolders];
    const added: WorkspaceFolder[] = [];
    const skippedDuplicates: string[] = [];

    const insertAt =
      typeof opts?.index === 'number' && Number.isFinite(opts.index)
        ? Math.max(0, Math.min(working.length, Math.floor(opts.index)))
        : working.length;
    let cursor = insertAt;

    for (const input of inputs) {
      if (!input?.uri || !input.uri.trim()) continue;
      const normalized = normalizeWorkspaceUri(input.uri);
      const overlap = detectFolderOverlap(working, normalized);
      if (overlap.kind === 'duplicate') {
        skippedDuplicates.push(normalized);
        continue;
      }
      const usedColors = new Set(working.map((f) => f.color).filter(Boolean));
      const fallbackColor =
        WORKSPACE_FOLDER_COLORS.find((c) => !usedColors.has(c)) ??
        WORKSPACE_FOLDER_COLORS[working.length % WORKSPACE_FOLDER_COLORS.length];
      const created = buildWorkspaceFolder({ ...input, uri: normalized }, cursor, fallbackColor);
      working.splice(cursor, 0, created);
      cursor += 1;
      added.push(created);
    }

    if (added.length === 0) {
      return { added, skippedDuplicates };
    }

    const nextActiveId = opts?.activateFirstAdded ? added[0]!.id : prevActiveId ?? added[0]!.id;
    const nextState = applyMutation(prevFolders, working, nextActiveId, persist);
    set(nextState);
    return { added, skippedDuplicates };
  },

  removeFolder: (folderIdOrUri, opts) => {
    const { folders: prevFolders, activeFolderId: prevActiveId } = get();
    const normTarget = normalizeWorkspaceUri(folderIdOrUri);
    const target = prevFolders.find(
      (f) => f.id === folderIdOrUri || normalizeWorkspaceUri(f.uri) === normTarget,
    );
    if (!target) return null;

    const remaining = prevFolders.filter((f) => f.id !== target.id);
    const nextActiveId =
      prevActiveId === target.id ? remaining[0]?.id ?? null : prevActiveId;
    const nextState = applyMutation(prevFolders, remaining, nextActiveId, opts?.persist !== false);
    set({
      ...nextState,
      ...(remaining.length === 0 ? { workspaceFile: null } : {}),
    });
    return target;
  },

  reorderFolders: (orderedIds, opts) => {
    const { folders: prevFolders, activeFolderId } = get();
    const byId = new Map(prevFolders.map((f) => [f.id, f]));
    const next: WorkspaceFolder[] = [];
    for (const id of orderedIds) {
      const f = byId.get(id);
      if (f) {
        next.push(f);
        byId.delete(id);
      }
    }
    // Preserve any folders omitted from orderedIds at the end
    for (const leftover of byId.values()) next.push(leftover);

    const sameOrder =
      next.length === prevFolders.length &&
      next.every((f, idx) => f.id === prevFolders[idx]?.id);
    if (sameOrder) return;

    const nextState = applyMutation(prevFolders, next, activeFolderId, opts?.persist !== false, false);
    set(nextState);
  },

  renameFolder: (folderId, name, opts) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const { folders: prevFolders, activeFolderId } = get();
    if (!prevFolders.some((f) => f.id === folderId)) return;
    const next = prevFolders.map((f) => (f.id === folderId ? { ...f, name: trimmed } : f));
    const nextState = applyMutation(prevFolders, next, activeFolderId, opts?.persist !== false, false);
    set(nextState);
  },

  setFolderColor: (folderId, color, opts) => {
    const { folders: prevFolders, activeFolderId } = get();
    if (!prevFolders.some((f) => f.id === folderId)) return;
    const next = prevFolders.map((f) => (f.id === folderId ? { ...f, color } : f));
    const nextState = applyMutation(prevFolders, next, activeFolderId, opts?.persist !== false, false);
    set(nextState);
  },

  setFolderUnavailable: (folderId, unavailable) => {
    set((state) => ({
      folders: state.folders.map((f) =>
        f.id === folderId ? { ...f, unavailable } : f,
      ),
    }));
  },

  setActiveFolder: (folderIdOrPath, opts) => {
    const { folders, activeFolderId } = get();
    if (!folderIdOrPath) {
      if (activeFolderId !== null) {
        set({ activeFolderId: null });
      }
      return;
    }
    let resolved = folders.find((f) => f.id === folderIdOrPath) ?? null;
    if (!resolved) {
      resolved = resolveFolderForPath(folders, folderIdOrPath)?.folder ?? null;
    }
    if (!resolved || resolved.id === activeFolderId) return;
    bridgeSyncFn?.(resolved, folders);
    set({ activeFolderId: resolved.id });
    if (opts?.persist !== false) {
      persistWorkspaceState(folders, resolved.id);
    }
  },

  replaceAll: (inputs, opts) => {
    const prevFolders = get().folders;
    const nextFolders = normalizeFolderList(inputs);
    const nextState = applyMutation(
      prevFolders,
      nextFolders,
      opts?.activeFolderId ?? nextFolders[0]?.id ?? null,
      opts?.persist !== false,
    );
    set({
      ...nextState,
      workspaceFile: opts?.workspaceFile ?? null,
    });
  },

  getActiveFolder: () => {
    const { folders, activeFolderId } = get();
    if (folders.length === 0) return null;
    return folders.find((f) => f.id === activeFolderId) ?? folders[0]!;
  },

  getFolderById: (id) => {
    if (!id) return null;
    return get().folders.find((f) => f.id === id) ?? null;
  },

  resolveFolder: (pathOrUri) => resolveFolderForPath(get().folders, pathOrUri),

  getStorageKey: () => computeWorkspaceStorageKey(get().folders),
}));
