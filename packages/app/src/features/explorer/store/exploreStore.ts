// src/store/exploreStore.ts

import { create } from 'zustand';
import { loadGlobalState, saveGlobalState } from '@/core/services/storageService'; 
import { useRecentStore } from '@/store/recentStore';

export type InlineAction = {
  type: 'newFile' | 'newFolder' | 'rename';
  targetPath?: string; 
  parentPath: string;  
  initialValue: string;
};

interface ExplorerState {
  selectedItem: { path: string; isDirectory: boolean } | null;
  inlineAction: InlineAction | null;
  refreshId: number;
  workspaceName: string | null;
  workspacePath: string | null;
  expandedFolders: string[];

  // ── Multi-Selection State ──
  selectionMode: boolean;
  selectedPaths: string[];
  /** Map of parentDirPath -> loaded child entries (for Select All & Copy Tree dir lookup) */
  loadedDirEntries: Record<string, Array<{ path: string; isDirectory: boolean }>>;

  // ── Drag & Drop State ──
  draggingPaths: string[];
  dragOverPath: string | null;
  dragMode: 'move' | 'copy';
  touchDragPos: { x: number; y: number } | null;
  
  setSelectedItem: (item: { path: string; isDirectory: boolean } | null) => void;
  setInlineAction: (action: InlineAction | null) => void;
  triggerRefresh: () => void;
  setWorkspace: (name: string | null, path: string | null) => void;
  toggleFolder: (path: string, isOpen: boolean) => void;
  collapseAllFolders: () => void;
  initWorkspace: () => Promise<void>;

  // ── Multi-Selection Actions ──
  enterSelectionMode: (initialPath?: string) => void;
  exitSelectionMode: () => void;
  toggleSelectPath: (path: string) => void;
  selectPath: (path: string) => void;
  setSelectedPaths: (paths: string[]) => void;
  registerLoadedDir: (parentPath: string, entries: Array<{ path: string; isDirectory: boolean }>) => void;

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
  expandedFolders: [],

  selectionMode: false,
  selectedPaths: [],
  loadedDirEntries: {},

  draggingPaths: [],
  dragOverPath: null,
  dragMode: 'move',
  touchDragPos: null,
  
  setSelectedItem: (item) => set({ selectedItem: item }),
  setInlineAction: (action) => set({ inlineAction: action }),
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

  collapseAllFolders: async () => {
    const { workspaceName, workspacePath } = get();
    const next = workspacePath ? [workspacePath] : [];
    set({ expandedFolders: next });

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

  initWorkspace: async () => {
    const config = await loadGlobalState();
    if (config && config.lastWorkspace) {
      set({ 
        workspaceName: config.lastWorkspace.name, 
        workspacePath: config.lastWorkspace.path,
        expandedFolders: config.lastWorkspace.expandedFolders || []
      });
    }
  },

  setWorkspace: async (name, path) => {
    set({
      workspaceName: name,
      workspacePath: path,
      expandedFolders: path ? [path] : [],
      selectionMode: false,
      selectedPaths: [],
      loadedDirEntries: {},
      draggingPaths: [],
      dragOverPath: null,
      touchDragPos: null,
    });
    
    const currentGlobalState = await loadGlobalState() || {};
    await saveGlobalState({
      ...currentGlobalState,
      lastWorkspace: name && path ? { name, path, expandedFolders: [path] } : null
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
