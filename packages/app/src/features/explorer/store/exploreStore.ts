// src/store/exploreStore.ts

import { create } from 'zustand';
import { fs } from '@/core/fileSystem';
import type { FileStat } from '@/core/fileSystem/IFileSystem';
import { loadGlobalState, saveGlobalState } from '@/core/services/storageService';
import { useRecentStore } from '@/store/recentStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import {
  registerExplorerWorkspaceBridge,
  useWorkspaceFoldersStore,
} from '@/features/workspace/workspaceFoldersStore';
import {
  migrateLegacyLastWorkspace,
  serializeLastWorkspace,
} from '@/features/workspace/workspacePathResolver';

export type InlineAction = {
  type: 'newFile' | 'newFolder' | 'rename';
  targetPath?: string; 
  parentPath: string;  
  initialValue: string;
  isDirectory?: boolean;
};

const EXPLORER_SCROLL_SNAPSHOT_KEY = 'ms-explorer-scroll-snapshot';
const MAX_EXPLORER_SCROLL_WORKSPACES = 12;
const EXPLORER_BOOKMARKED_FILES_KEY = 'ms-explorer-bookmarked-files';
const EXPLORER_ROOT_EXPANDED_KEY = 'ms-explorer-root-expanded';

export interface BookmarkedFile {
  path: string;
  name: string;
  addedAt: number;
}

function readBookmarkedFiles(): BookmarkedFile[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(EXPLORER_BOOKMARKED_FILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is BookmarkedFile =>
        Boolean(item && typeof item.path === 'string' && typeof item.name === 'string'),
    );
  } catch {
    return [];
  }
}

function writeBookmarkedFiles(files: BookmarkedFile[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(EXPLORER_BOOKMARKED_FILES_KEY, JSON.stringify(files));
  } catch {
    /* ignore */
  }
}

function readRootExpanded(workspacePath: string | null): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    const raw = localStorage.getItem(EXPLORER_ROOT_EXPANDED_KEY);
    if (!raw) return true;
    const map = JSON.parse(raw) as Record<string, boolean>;
    const val = map?.[explorerScrollWsKey(workspacePath)];
    return typeof val === 'boolean' ? val : true;
  } catch {
    return true;
  }
}

function writeRootExpanded(workspacePath: string | null, expanded: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    let map: Record<string, boolean> = {};
    try {
      const raw = localStorage.getItem(EXPLORER_ROOT_EXPANDED_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          map = parsed;
        }
      }
    } catch {
      map = {};
    }
    map[explorerScrollWsKey(workspacePath)] = expanded;
    localStorage.setItem(EXPLORER_ROOT_EXPANDED_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

interface ExplorerScrollSnapshotEntry {
  scrollTop: number;
  scrollLeft: number;
  savedAt: number;
}

function explorerScrollWsKey(workspacePath: string | null): string {
  return workspacePath || '__default_workspace__';
}

function readExplorerScrollSnapshot(workspacePath: string | null): ExplorerScrollSnapshotEntry | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(EXPLORER_SCROLL_SNAPSHOT_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, ExplorerScrollSnapshotEntry>;
    const entry = map?.[explorerScrollWsKey(workspacePath)];
    if (entry && typeof entry.scrollTop === 'number' && Number.isFinite(entry.scrollTop)) {
      return {
        scrollTop: Math.max(0, Math.round(entry.scrollTop)),
        scrollLeft: typeof entry.scrollLeft === 'number' && Number.isFinite(entry.scrollLeft)
          ? Math.max(0, Math.round(entry.scrollLeft))
          : 0,
        savedAt: typeof entry.savedAt === 'number' ? entry.savedAt : 0,
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

function writeExplorerScrollSnapshot(
  workspacePath: string | null,
  scrollTop: number,
  scrollLeft: number,
  savedAt: number,
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    let map: Record<string, ExplorerScrollSnapshotEntry> = {};
    try {
      const raw = localStorage.getItem(EXPLORER_SCROLL_SNAPSHOT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          map = parsed;
        }
      }
    } catch {
      map = {};
    }
    map[explorerScrollWsKey(workspacePath)] = { scrollTop, scrollLeft, savedAt };
    const keys = Object.keys(map);
    if (keys.length > MAX_EXPLORER_SCROLL_WORKSPACES) {
      keys
        .sort((a, b) => (map[b]?.savedAt ?? 0) - (map[a]?.savedAt ?? 0))
        .slice(MAX_EXPLORER_SCROLL_WORKSPACES)
        .forEach((k) => delete map[k]);
    }
    localStorage.setItem(EXPLORER_SCROLL_SNAPSHOT_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

let explorerScrollFsTimer: ReturnType<typeof setTimeout> | null = null;

interface ExplorerState {
  selectedItem: { path: string; isDirectory: boolean } | null;
  inlineAction: InlineAction | null;
  refreshId: number;
  workspaceName: string | null;
  workspacePath: string | null;
  virtualGitDir: string | null;
  expandedFolders: string[];
  rootExpanded: boolean;
  bookmarkedFiles: BookmarkedFile[];
  explorerScrollTop: number;
  explorerScrollLeft: number;

  // ── Multi-Selection State ──
  selectionMode: boolean;
  selectedPaths: string[];
  /** Map of parentDirPath -> loaded child entries (for Select All & Copy Tree dir lookup) */
  loadedDirEntries: Record<string, Array<{ path: string; isDirectory: boolean }>>;
  /** Map of parentDirPath -> full FileStat entries preloaded during boot or Explorer read */
  loadedDirStats: Record<string, FileStat[]>;
  /** Monotonic per-directory patch counter incremented ONLY when auto-refresh detects a diff in that dir. */
  dirVersionByPath: Record<string, number>;
  /** File paths evicted/blocked as unregistered binary or crash-risk files (rendered with red underline in Explorer). */
  binaryWarningPaths: string[];

  // ── Drag & Drop State ──
  draggingPaths: string[];
  dragOverPath: string | null;
  dragMode: 'move' | 'copy';
  touchDragPos: { x: number; y: number } | null;
  
  setSelectedItem: (item: { path: string; isDirectory: boolean } | null) => void;
  setInlineAction: (action: InlineAction | null) => void;
  triggerRefresh: () => void;
  setWorkspace: (name: string | null, path: string | null) => void;
  setVirtualGitDir: (dir: string | null) => void;
  toggleFolder: (path: string, isOpen: boolean) => void;
  setRootExpanded: (expanded: boolean) => void;
  collapseAllFolders: () => void;
  setExplorerScroll: (scrollTop: number, scrollLeft?: number) => void;
  initWorkspace: () => Promise<void>;
  preloadWorkspaceFiles: (workspacePath?: string | null, expandedFolders?: string[]) => Promise<void>;

  // ── File Bookmarks Actions ──
  toggleBookmarkFile: (path: string, name?: string) => boolean;
  removeBookmarkFile: (path: string) => void;
  migrateBookmarkPath: (oldPath: string, newPath: string) => void;

  // ── Multi-Selection Actions ──
  enterSelectionMode: (initialPath?: string) => void;
  exitSelectionMode: () => void;
  toggleSelectPath: (path: string) => void;
  selectPath: (path: string) => void;
  setSelectedPaths: (paths: string[]) => void;
  registerLoadedDir: (parentPath: string, entries: Array<{ path: string; isDirectory: boolean }>) => void;
  registerLoadedDirStats: (parentPath: string, stats: FileStat[]) => void;
  applyDirDiff: (parentPath: string, stats: FileStat[], removedDirPaths?: string[]) => void;

  // ── Binary Warning Underline Actions ──
  addBinaryWarningPath: (path: string) => void;
  clearBinaryWarningPath: (path: string) => void;
  migrateBinaryWarningPath: (oldPath: string, newPath: string) => void;

  // ── Drag & Drop Actions ──
  setDragState: (patch: {
    draggingPaths?: string[];
    dragOverPath?: string | null;
    dragMode?: 'move' | 'copy';
    touchDragPos?: { x: number; y: number } | null;
  }) => void;
  clearDragState: () => void;
}

/**
 * State store managing file explorer views, contextual interactive actions, 
 * active workspace loading coordinates, multi-selection, drag-and-drop, and folder visibility expansion history trees.
 */
export const useExplorerStore = create<ExplorerState>((set, get) => ({
  selectedItem: null,
  inlineAction: null,
  refreshId: 0,
  workspaceName: null,
  workspacePath: null,
  virtualGitDir: null,
  expandedFolders: [],
  rootExpanded: true,
  bookmarkedFiles: readBookmarkedFiles(),
  explorerScrollTop: 0,
  explorerScrollLeft: 0,

  selectionMode: false,
  selectedPaths: [],
  loadedDirEntries: {},
  loadedDirStats: {},
  dirVersionByPath: {},
  binaryWarningPaths: [],

  draggingPaths: [],
  dragOverPath: null,
  dragMode: 'move',
  touchDragPos: null,
  
  setSelectedItem: (item) => set({ selectedItem: item }),
  setInlineAction: (action) => set({ inlineAction: action }),
  setVirtualGitDir: (dir) => set({ virtualGitDir: dir }),
  triggerRefresh: () => set((state) => ({ refreshId: state.refreshId + 1 })),

  enterSelectionMode: (initialPath) => set((state) => {
    if (!initialPath) {
      return { selectionMode: true };
    }
    const next = state.selectedPaths.includes(initialPath)
      ? state.selectedPaths
      : [...state.selectedPaths, initialPath];
    return { selectionMode: true, selectedPaths: next };
  }),

  exitSelectionMode: () => set({ selectionMode: false, selectedPaths: [] }),

  toggleSelectPath: (path) => set((state) => {
    const exists = state.selectedPaths.includes(path);
    const next = exists
      ? state.selectedPaths.filter((p) => p !== path)
      : [...state.selectedPaths, path];
    return {
      selectionMode: state.selectionMode,
      selectedPaths: next,
    };
  }),

  selectPath: (path) => set((state) => {
    if (state.selectedPaths.includes(path)) return state;
    return { selectedPaths: [...state.selectedPaths, path] };
  }),

  setSelectedPaths: (paths) => set({
    selectionMode: true,
    selectedPaths: Array.from(new Set(paths)),
  }),

  registerLoadedDir: (parentPath, entries) => set((state) => ({
    loadedDirEntries: {
      ...state.loadedDirEntries,
      [parentPath]: entries,
    },
  })),

  registerLoadedDirStats: (parentPath, stats) => set((state) => ({
    loadedDirStats: {
      ...state.loadedDirStats,
      [parentPath]: stats,
    },
    loadedDirEntries: {
      ...state.loadedDirEntries,
      [parentPath]: stats.map((d) => ({ path: d.path, isDirectory: d.isDirectory })),
    },
  })),

  applyDirDiff: (parentPath, stats, removedDirPaths = []) => set((state) => {
    const nextStats: Record<string, FileStat[]> = {
      ...state.loadedDirStats,
      [parentPath]: stats,
    };
    const nextEntries: Record<string, Array<{ path: string; isDirectory: boolean }>> = {
      ...state.loadedDirEntries,
      [parentPath]: stats.map((d) => ({ path: d.path, isDirectory: d.isDirectory })),
    };
    const nextVersions: Record<string, number> = {
      ...state.dirVersionByPath,
      [parentPath]: (state.dirVersionByPath[parentPath] ?? 0) + 1,
    };
    let nextExpanded = state.expandedFolders;

    if (removedDirPaths.length > 0) {
      const prefixes = removedDirPaths.map((p) => {
        const clean = p.replace(/\\/g, '/').replace(/\/+$/, '');
        return { exact: clean, prefix: `${clean}/` };
      });
      const isDropped = (raw: string) => {
        const norm = raw.replace(/\\/g, '/').replace(/\/+$/, '');
        return prefixes.some((item) => norm === item.exact || norm.startsWith(item.prefix));
      };
      for (const k of Object.keys(nextStats)) {
        if (isDropped(k)) {
          delete nextStats[k];
          delete nextEntries[k];
          delete nextVersions[k];
        }
      }
      nextExpanded = state.expandedFolders.filter((p) => !isDropped(p));
    }

    return {
      loadedDirStats: nextStats,
      loadedDirEntries: nextEntries,
      dirVersionByPath: nextVersions,
      expandedFolders: nextExpanded,
    };
  }),

  addBinaryWarningPath: (path) => set((state) => {
    const clean = path.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!clean) return state;
    if (state.binaryWarningPaths.includes(clean)) return state;
    return { binaryWarningPaths: [...state.binaryWarningPaths, clean] };
  }),

  clearBinaryWarningPath: (path) => set((state) => {
    const clean = path.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!state.binaryWarningPaths.some((p) => p === clean || p.startsWith(`${clean}/`))) {
      return state;
    }
    return {
      binaryWarningPaths: state.binaryWarningPaths.filter(
        (p) => p !== clean && !p.startsWith(`${clean}/`),
      ),
    };
  }),

  migrateBinaryWarningPath: (oldPath, newPath) => set((state) => {
    const cleanOld = oldPath.replace(/\\/g, '/').replace(/\/+$/, '');
    const cleanNew = newPath.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!state.binaryWarningPaths.some((p) => p === cleanOld || p.startsWith(`${cleanOld}/`))) {
      return state;
    }
    return {
      binaryWarningPaths: state.binaryWarningPaths.map((p) => {
        if (p === cleanOld) return cleanNew;
        if (p.startsWith(`${cleanOld}/`)) return `${cleanNew}${p.slice(cleanOld.length)}`;
        return p;
      }),
    };
  }),

  setDragState: (patch) => set((state) => ({
    draggingPaths: patch.draggingPaths !== undefined ? patch.draggingPaths : state.draggingPaths,
    dragOverPath: patch.dragOverPath !== undefined ? patch.dragOverPath : state.dragOverPath,
    dragMode: patch.dragMode !== undefined ? patch.dragMode : state.dragMode,
    touchDragPos: patch.touchDragPos !== undefined ? patch.touchDragPos : state.touchDragPos,
  })),

  clearDragState: () => set({
    draggingPaths: [],
    dragOverPath: null,
    dragMode: 'move',
    touchDragPos: null,
  }),
  
  toggleFolder: async (path, isOpen) => {
    set((state) => {
      const newFolders = isOpen 
        ? (state.expandedFolders.includes(path) ? state.expandedFolders : [...state.expandedFolders, path])
        : state.expandedFolders.filter(p => p !== path);
      return { expandedFolders: newFolders };
    });

    // Mirror modification records context safely down into non-volatile configuration entries
    const currentGlobalState = await loadGlobalState() || {};
    const { workspaceName, workspacePath, expandedFolders } = get();
    
    await saveGlobalState({
      ...currentGlobalState,
      lastWorkspace: { 
        ...(currentGlobalState.lastWorkspace || {}),
        name: workspaceName, 
        path: workspacePath, 
        expandedFolders 
      }
    });
  },

  setRootExpanded: (expanded) => {
    const { workspacePath } = get();
    set({ rootExpanded: expanded });
    writeRootExpanded(workspacePath, expanded);
  },

  toggleBookmarkFile: (path, name) => {
    const clean = path.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!clean) return false;
    const current = get().bookmarkedFiles;
    const exists = current.some((b) => b.path.replace(/\\/g, '/').replace(/\/+$/, '') === clean);
    let next: BookmarkedFile[];
    if (exists) {
      next = current.filter((b) => b.path.replace(/\\/g, '/').replace(/\/+$/, '') !== clean);
    } else {
      const fallbackName = clean.split('/').pop() || clean;
      next = [{ path, name: name || fallbackName, addedAt: Date.now() }, ...current];
    }
    set({ bookmarkedFiles: next });
    writeBookmarkedFiles(next);
    return !exists;
  },

  removeBookmarkFile: (path) => {
    const clean = path.replace(/\\/g, '/').replace(/\/+$/, '');
    const next = get().bookmarkedFiles.filter(
      (b) => b.path.replace(/\\/g, '/').replace(/\/+$/, '') !== clean,
    );
    set({ bookmarkedFiles: next });
    writeBookmarkedFiles(next);
  },

  migrateBookmarkPath: (oldPath, newPath) => {
    const cleanOld = oldPath.replace(/\\/g, '/').replace(/\/+$/, '');
    const cleanNew = newPath.replace(/\\/g, '/').replace(/\/+$/, '');
    const current = get().bookmarkedFiles;
    if (!current.some((b) => {
      const p = b.path.replace(/\\/g, '/').replace(/\/+$/, '');
      return p === cleanOld || p.startsWith(`${cleanOld}/`);
    })) {
      return;
    }
    const next = current.map((b) => {
      const p = b.path.replace(/\\/g, '/').replace(/\/+$/, '');
      if (p === cleanOld) {
        return { ...b, path: newPath, name: cleanNew.split('/').pop() || b.name };
      }
      if (p.startsWith(`${cleanOld}/`)) {
        const updated = `${cleanNew}${p.slice(cleanOld.length)}`;
        return { ...b, path: updated };
      }
      return b;
    });
    set({ bookmarkedFiles: next });
    writeBookmarkedFiles(next);
  },

  collapseAllFolders: async () => {
    const { workspaceName, workspacePath } = get();
    const folders = useWorkspaceFoldersStore.getState().folders;
    const next =
      folders.length > 0
        ? folders.map((f) => f.uri)
        : workspacePath
          ? [workspacePath]
          : [];
    set({ expandedFolders: next, rootExpanded: true });
    writeRootExpanded(workspacePath, true);

    const currentGlobalState = await loadGlobalState() || {};
    await saveGlobalState({
      ...currentGlobalState,
      lastWorkspace: {
        ...(currentGlobalState.lastWorkspace || {}),
        name: workspaceName,
        path: workspacePath,
        expandedFolders: next,
      }
    });
  },

  setExplorerScroll: (scrollTop, scrollLeft = 0) => {
    const safeTop = Math.max(0, Math.round(Number.isFinite(scrollTop) ? scrollTop : 0));
    const safeLeft = Math.max(0, Math.round(Number.isFinite(scrollLeft) ? scrollLeft : 0));
    const { workspacePath } = get();
    const now = Date.now();
    set({ explorerScrollTop: safeTop, explorerScrollLeft: safeLeft });
    writeExplorerScrollSnapshot(workspacePath, safeTop, safeLeft, now);

    if (explorerScrollFsTimer) clearTimeout(explorerScrollFsTimer);
    explorerScrollFsTimer = setTimeout(async () => {
      explorerScrollFsTimer = null;
      const { workspaceName, workspacePath: curPath, expandedFolders, explorerScrollTop, explorerScrollLeft } = get();
      if (!curPath) return;
      const currentGlobalState = (await loadGlobalState()) || {};
      await saveGlobalState({
        ...currentGlobalState,
        lastWorkspace: {
          ...(currentGlobalState.lastWorkspace || {}),
          name: workspaceName,
          path: curPath,
          expandedFolders,
          scrollTop: explorerScrollTop,
          scrollLeft: explorerScrollLeft,
          scrollSavedAt: Date.now(),
        },
      });
    }, 500);
  },

  initWorkspace: async () => {
    const config = await loadGlobalState();
    if (config && config.lastWorkspace) {
      const migrated = migrateLegacyLastWorkspace(config.lastWorkspace);
      const settings = useSettingsStore.getState().settings;
      const restoreExpanded = settings['workbench.session.restoreExpandedFolders'] !== false;
      const restoreScroll = settings['workbench.session.restoreExplorerScroll'] !== false;

      if (migrated.folders.length > 0) {
        useWorkspaceFoldersStore.getState().replaceAll(migrated.folders, {
          activeFolderId: migrated.activeFolderId,
          persist: false,
        });
      } else {
        useWorkspaceFoldersStore.getState().replaceAll([], { persist: false });
      }

      const activeFolder = useWorkspaceFoldersStore.getState().getActiveFolder();
      const wsPath = activeFolder?.uri ?? config.lastWorkspace.path ?? null;
      const wsName = activeFolder?.name ?? config.lastWorkspace.name ?? null;
      const allRootUris = useWorkspaceFoldersStore.getState().folders.map((f) => f.uri);

      const lsScroll = readExplorerScrollSnapshot(wsPath);
      const fsSavedAt = typeof config.lastWorkspace.scrollSavedAt === 'number' ? config.lastWorkspace.scrollSavedAt : 0;
      const fsTop = typeof config.lastWorkspace.scrollTop === 'number' ? Math.max(0, Math.round(config.lastWorkspace.scrollTop)) : 0;
      const fsLeft = typeof config.lastWorkspace.scrollLeft === 'number' ? Math.max(0, Math.round(config.lastWorkspace.scrollLeft)) : 0;
      const useLs = Boolean(lsScroll && lsScroll.savedAt >= fsSavedAt);
      set({
        workspaceName: wsName,
        workspacePath: wsPath,
        expandedFolders: restoreExpanded
          ? (config.lastWorkspace.expandedFolders || allRootUris)
          : allRootUris,
        rootExpanded: readRootExpanded(wsPath),
        explorerScrollTop: restoreScroll ? (useLs ? lsScroll!.scrollTop : fsTop) : 0,
        explorerScrollLeft: restoreScroll ? (useLs ? lsScroll!.scrollLeft : fsLeft) : 0,
      });
    }
  },

  preloadWorkspaceFiles: async (explicitWorkspacePath, explicitExpanded) => {
    const state = get();
    const rootUris =
      explicitWorkspacePath !== undefined
        ? (explicitWorkspacePath ? [explicitWorkspacePath] : [])
        : useWorkspaceFoldersStore.getState().folders.map((f) => f.uri);
    const fallbackRoots = rootUris.length > 0 ? rootUris : (state.workspacePath ? [state.workspacePath] : []);
    if (fallbackRoots.length === 0) return;

    const expandedList = explicitExpanded ?? state.expandedFolders ?? [];
    const perRootBudget = Math.max(4, Math.floor(24 / fallbackRoots.length));
    const uniqueDirs = Array.from(
      new Set([...fallbackRoots, ...expandedList].filter((p): p is string => typeof p === 'string' && p.length > 0)),
    ).slice(0, Math.max(24, fallbackRoots.length * perRootBudget));

    const nextStats: Record<string, FileStat[]> = {};
    const nextEntries: Record<string, Array<{ path: string; isDirectory: boolean }>> = {};

    await Promise.allSettled(
      uniqueDirs.map(async (dirPath) => {
        try {
          const data = await fs.readDir(dirPath);
          nextStats[dirPath] = data;
          nextEntries[dirPath] = data.map((d) => ({ path: d.path, isDirectory: d.isDirectory }));
        } catch {
          /* ignore inaccessible or deleted folder during boot preload */
        }
      }),
    );

    if (Object.keys(nextStats).length > 0) {
      set((cur) => ({
        loadedDirStats: { ...cur.loadedDirStats, ...nextStats },
        loadedDirEntries: { ...cur.loadedDirEntries, ...nextEntries },
      }));
    }
  },

  setWorkspace: async (name, path) => {
    const lsScroll = readExplorerScrollSnapshot(path);
    set({
      workspaceName: name,
      workspacePath: path,
      expandedFolders: path ? [path] : [],
      rootExpanded: readRootExpanded(path),
      explorerScrollTop: lsScroll?.scrollTop ?? 0,
      explorerScrollLeft: lsScroll?.scrollLeft ?? 0,
      selectionMode: false,
      selectedPaths: [],
      loadedDirEntries: {},
      loadedDirStats: {},
      dirVersionByPath: {},
      binaryWarningPaths: [],
      draggingPaths: [],
      dragOverPath: null,
      touchDragPos: null,
    });

    if (name && path) {
      useWorkspaceFoldersStore.getState().replaceAll(
        [{ uri: path, name }],
        { persist: false },
      );
    } else {
      useWorkspaceFoldersStore.getState().replaceAll([], { persist: false });
    }
    
    const currentGlobalState = await loadGlobalState() || {};
    const wsState = useWorkspaceFoldersStore.getState();
    await saveGlobalState({
      ...currentGlobalState,
      lastWorkspace: serializeLastWorkspace(wsState.folders, wsState.activeFolderId, {
        expandedFolders: path ? [path] : [],
        scrollTop: lsScroll?.scrollTop ?? 0,
        scrollLeft: lsScroll?.scrollLeft ?? 0,
        scrollSavedAt: Date.now(),
      }),
    });
    
    if (name && path) {
      await useRecentStore.getState().addRecent(name, path);
    }

    // events
    import('@/core/extensionAPI/events/EventManager').then(({ msEvents }) => {
       msEvents.emit('onDidChangeWorkspace', { name, path });
    });
  }
  
  
}));

// Keep legacy workspacePath / workspaceName derived strictly from workspaceFoldersStore
registerExplorerWorkspaceBridge((activeFolder, folders) => {
  const cur = useExplorerStore.getState();
  const nextPath = activeFolder?.uri ?? null;
  const nextName = activeFolder?.name ?? null;
  if (cur.workspacePath !== nextPath || cur.workspaceName !== nextName) {
    useExplorerStore.setState({
      workspacePath: nextPath,
      workspaceName: nextName,
      expandedFolders: folders.length > 0 ? cur.expandedFolders : [],
    });
  }
});
