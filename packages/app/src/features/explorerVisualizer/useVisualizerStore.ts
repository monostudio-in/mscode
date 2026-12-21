// packages/app/src/features/explorerVisualizer/useVisualizerStore.ts
// Single shared Zustand store across Sidebar, Tab, and Modal hosts.
// Switching host preserves camera, zoom, layout, collapsed, faded, pinned, and selection state.

import { create } from 'zustand';
import type {
  VizCamera,
  VizColorBy,
  VizFilterChip,
  VizFilterMode,
  VizHost,
  VizLayoutMode,
  VizSavedView,
  VizSizeBy,
} from './types';

const STORAGE_KEY = 'ms-explorer-visualizer-state-v1';
const MAX_SAVED_WORKSPACES = 16;

interface PersistedWorkspaceVizState {
  layout: VizLayoutMode;
  camera: VizCamera;
  collapsed: string[];
  faded: string[];
  pinned: string[];
  isolateRoot: string | null;
  colorBy: VizColorBy;
  sizeBy: VizSizeBy;
  showHidden: boolean;
  depthLimit: number;
  savedViews: VizSavedView[];
  savedAt: number;
}

type PersistedMap = Record<string, PersistedWorkspaceVizState>;

function wsKey(rootPath: string | null): string {
  return rootPath ? rootPath.replace(/\\/g, '/').replace(/\/+$/, '') || '/' : '__empty__';
}

function readPersistedMap(): PersistedMap {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as PersistedMap) : {};
  } catch {
    return {};
  }
}

function writePersistedEntry(rootPath: string | null, entry: PersistedWorkspaceVizState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const map = readPersistedMap();
    map[wsKey(rootPath)] = entry;
    const keys = Object.keys(map);
    if (keys.length > MAX_SAVED_WORKSPACES) {
      keys
        .sort((a, b) => (map[b]?.savedAt ?? 0) - (map[a]?.savedAt ?? 0))
        .slice(MAX_SAVED_WORKSPACES)
        .forEach((k) => delete map[k]);
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* ignore storage quota errors */
  }
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;

export interface VisualizerState {
  activeRoot: string | null;
  hasRestoredCamera: boolean;

  // Host state
  modalOpen: boolean;
  lastHost: VizHost;

  // Core view state
  layout: VizLayoutMode;
  camera: VizCamera;
  cameraHistory: VizCamera[];
  cameraHistoryIndex: number;

  collapsed: Record<string, true>;
  faded: Record<string, true>;
  pinned: Record<string, true>;
  expandedIgnored: Record<string, true>;
  isolateRoot: string | null;

  colorBy: VizColorBy;
  sizeBy: VizSizeBy;
  showHidden: boolean;
  depthLimit: number;
  openPathsOnly: boolean;

  // Filter / search state
  filterQuery: string;
  filterMode: VizFilterMode;
  filterChip: VizFilterChip;
  filterOpen: boolean;
  activeMatchIndex: number;
  matchCount: number;

  // Selection & UI modes
  selectedId: string | null;
  listMode: boolean;
  presentationMode: boolean;
  savedViews: VizSavedView[];

  // One-shot command triggers (monotonic nonces so any mounted host reacts immediately)
  fitNonce: number;
  centerNonce: number;
  centerTargetPath: string | null;
  refreshNonce: number;
  exportNonce: number;
  exportFormatOverride: 'png' | 'svg' | 'markdown' | 'mermaid' | 'json' | null;
  searchFocusNonce: number;

  // Hydration
  hydrateForWorkspace: (
    rootPath: string | null,
    defaults: {
      layout: VizLayoutMode;
      colorBy: VizColorBy;
      sizeBy: VizSizeBy;
      showHidden: boolean;
      depthLimit: number;
      rememberView: boolean;
    },
  ) => void;

  // Actions
  setModalOpen: (open: boolean) => void;
  setLastHost: (host: VizHost) => void;
  setLayout: (layout: VizLayoutMode) => void;
  setCamera: (camera: VizCamera, opts?: { persist?: boolean; recordHistory?: boolean }) => void;
  goBackCamera: () => void;
  goForwardCamera: () => void;

  toggleCollapsed: (path: string) => void;
  setCollapsedMap: (next: Record<string, true>) => void;
  expandIgnoredDir: (path: string) => void;
  toggleFaded: (path: string) => void;
  clearFaded: () => void;
  togglePinned: (path: string) => void;
  setIsolateRoot: (path: string | null) => void;

  setColorBy: (colorBy: VizColorBy) => void;
  setSizeBy: (sizeBy: VizSizeBy) => void;
  setShowHidden: (show: boolean) => void;
  toggleShowHidden: () => void;
  setDepthLimit: (limit: number) => void;
  toggleOpenPathsOnly: () => void;

  setFilterQuery: (q: string) => void;
  setFilterMode: (mode: VizFilterMode) => void;
  setFilterChip: (chip: VizFilterChip) => void;
  setFilterOpen: (open: boolean) => void;
  setMatchCount: (count: number) => void;
  nextMatch: () => void;
  prevMatch: () => void;
  clearFilter: () => void;

  selectNode: (path: string | null) => void;
  setListMode: (enabled: boolean) => void;
  setPresentationMode: (enabled: boolean) => void;

  saveView: (name: string) => void;
  loadView: (id: string) => void;
  deleteView: (id: string) => void;

  resetView: (defaults?: Partial<{ layout: VizLayoutMode; colorBy: VizColorBy; showHidden: boolean }>) => void;

  requestFit: () => void;
  requestCenterPath: (path: string | null) => void;
  requestRefresh: () => void;
  requestExport: (format?: 'png' | 'svg' | 'markdown' | 'mermaid' | 'json') => void;
  requestSearchFocus: () => void;
}

const DEFAULT_CAMERA: VizCamera = { x: 60, y: 80, k: 1 };

function schedulePersist(get: () => VisualizerState, enabled = true): void {
  if (!enabled) return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const s = get();
    if (!s.activeRoot) return;
    writePersistedEntry(s.activeRoot, {
      layout: s.layout,
      camera: s.camera,
      collapsed: Object.keys(s.collapsed),
      faded: Object.keys(s.faded),
      pinned: Object.keys(s.pinned),
      isolateRoot: s.isolateRoot,
      colorBy: s.colorBy,
      sizeBy: s.sizeBy,
      showHidden: s.showHidden,
      depthLimit: s.depthLimit,
      savedViews: s.savedViews,
      savedAt: Date.now(),
    });
  }, 300);
}

function arrToMap(arr?: string[]): Record<string, true> {
  const out: Record<string, true> = {};
  if (!Array.isArray(arr)) return out;
  for (const item of arr) {
    if (typeof item === 'string' && item) out[item] = true;
  }
  return out;
}

export const useVisualizerStore = create<VisualizerState>((set, get) => ({
  activeRoot: null,
  hasRestoredCamera: false,

  modalOpen: false,
  lastHost: 'sidebar',

  layout: 'tidyH',
  camera: DEFAULT_CAMERA,
  cameraHistory: [DEFAULT_CAMERA],
  cameraHistoryIndex: 0,

  collapsed: {},
  faded: {},
  pinned: {},
  expandedIgnored: {},
  isolateRoot: null,

  colorBy: 'type',
  sizeBy: 'uniform',
  showHidden: false,
  depthLimit: 0,
  openPathsOnly: false,

  filterQuery: '',
  filterMode: 'fuzzy',
  filterChip: 'all',
  filterOpen: false,
  activeMatchIndex: 0,
  matchCount: 0,

  selectedId: null,
  listMode: false,
  presentationMode: false,
  savedViews: [],

  fitNonce: 0,
  centerNonce: 0,
  centerTargetPath: null,
  refreshNonce: 0,
  exportNonce: 0,
  exportFormatOverride: null,
  searchFocusNonce: 0,

  hydrateForWorkspace: (rootPath, defaults) => {
    const key = wsKey(rootPath);
    const curKey = wsKey(get().activeRoot);
    if (curKey === key && get().activeRoot !== null) return;

    const saved = defaults.rememberView && rootPath ? readPersistedMap()[key] : undefined;
    if (saved) {
      const cam =
        saved.camera &&
        typeof saved.camera.x === 'number' &&
        typeof saved.camera.y === 'number' &&
        typeof saved.camera.k === 'number' &&
        Number.isFinite(saved.camera.k)
          ? { x: saved.camera.x, y: saved.camera.y, k: Math.max(0.08, Math.min(4, saved.camera.k)) }
          : DEFAULT_CAMERA;

      set({
        activeRoot: rootPath,
        hasRestoredCamera: true,
        layout: saved.layout || defaults.layout,
        camera: cam,
        cameraHistory: [cam],
        cameraHistoryIndex: 0,
        collapsed: arrToMap(saved.collapsed),
        faded: arrToMap(saved.faded),
        pinned: arrToMap(saved.pinned),
        expandedIgnored: {},
        isolateRoot: saved.isolateRoot ?? null,
        colorBy: saved.colorBy || defaults.colorBy,
        sizeBy: saved.sizeBy || defaults.sizeBy,
        showHidden: typeof saved.showHidden === 'boolean' ? saved.showHidden : defaults.showHidden,
        depthLimit: typeof saved.depthLimit === 'number' ? saved.depthLimit : defaults.depthLimit,
        savedViews: Array.isArray(saved.savedViews) ? saved.savedViews : [],
        filterQuery: '',
        filterChip: 'all',
        activeMatchIndex: 0,
        matchCount: 0,
        selectedId: null,
      });
    } else {
      set({
        activeRoot: rootPath,
        hasRestoredCamera: false,
        layout: defaults.layout,
        camera: DEFAULT_CAMERA,
        cameraHistory: [DEFAULT_CAMERA],
        cameraHistoryIndex: 0,
        collapsed: {},
        faded: {},
        pinned: {},
        expandedIgnored: {},
        isolateRoot: null,
        colorBy: defaults.colorBy,
        sizeBy: defaults.sizeBy,
        showHidden: defaults.showHidden,
        depthLimit: defaults.depthLimit,
        savedViews: [],
        filterQuery: '',
        filterChip: 'all',
        activeMatchIndex: 0,
        matchCount: 0,
        selectedId: null,
      });
    }
  },

  setModalOpen: (open) => set({ modalOpen: open }),
  setLastHost: (host) => set({ lastHost: host }),

  setLayout: (layout) => {
    set({ layout });
    schedulePersist(get);
  },

  setCamera: (camera, opts) => {
    const safeCam: VizCamera = {
      x: Number.isFinite(camera.x) ? camera.x : 0,
      y: Number.isFinite(camera.y) ? camera.y : 0,
      k: Math.max(0.08, Math.min(4, Number.isFinite(camera.k) ? camera.k : 1)),
    };
    if (opts?.recordHistory) {
      const { cameraHistory, cameraHistoryIndex } = get();
      const base = cameraHistory.slice(0, cameraHistoryIndex + 1);
      const last = base[base.length - 1];
      if (!last || Math.hypot(last.x - safeCam.x, last.y - safeCam.y) > 12 || Math.abs(last.k - safeCam.k) > 0.04) {
        base.push(safeCam);
        if (base.length > 24) base.shift();
        set({
          camera: safeCam,
          hasRestoredCamera: true,
          cameraHistory: base,
          cameraHistoryIndex: base.length - 1,
        });
      } else {
        set({ camera: safeCam, hasRestoredCamera: true });
      }
    } else {
      set({ camera: safeCam, hasRestoredCamera: true });
    }
    if (opts?.persist !== false) schedulePersist(get);
  },

  goBackCamera: () => {
    const { cameraHistory, cameraHistoryIndex } = get();
    if (cameraHistoryIndex <= 0) return;
    const nextIdx = cameraHistoryIndex - 1;
    const cam = cameraHistory[nextIdx]!;
    set({ camera: cam, cameraHistoryIndex: nextIdx });
    schedulePersist(get);
  },

  goForwardCamera: () => {
    const { cameraHistory, cameraHistoryIndex } = get();
    if (cameraHistoryIndex >= cameraHistory.length - 1) return;
    const nextIdx = cameraHistoryIndex + 1;
    const cam = cameraHistory[nextIdx]!;
    set({ camera: cam, cameraHistoryIndex: nextIdx });
    schedulePersist(get);
  },

  toggleCollapsed: (path) => {
    set((s) => {
      const next = { ...s.collapsed };
      if (next[path]) delete next[path];
      else next[path] = true;
      return { collapsed: next };
    });
    schedulePersist(get);
  },

  setCollapsedMap: (next) => {
    set({ collapsed: next });
    schedulePersist(get);
  },

  expandIgnoredDir: (path) =>
    set((s) => ({
      expandedIgnored: { ...s.expandedIgnored, [path]: true },
      collapsed: (() => {
        const next = { ...s.collapsed };
        delete next[path];
        return next;
      })(),
    })),

  toggleFaded: (path) => {
    set((s) => {
      const next = { ...s.faded };
      if (next[path]) delete next[path];
      else next[path] = true;
      return { faded: next };
    });
    schedulePersist(get);
  },

  clearFaded: () => {
    set({ faded: {} });
    schedulePersist(get);
  },

  togglePinned: (path) => {
    set((s) => {
      const next = { ...s.pinned };
      if (next[path]) delete next[path];
      else next[path] = true;
      return { pinned: next };
    });
    schedulePersist(get);
  },

  setIsolateRoot: (path) => {
    set({ isolateRoot: path, fitNonce: get().fitNonce + 1 });
    schedulePersist(get);
  },

  setColorBy: (colorBy) => {
    set({ colorBy });
    schedulePersist(get);
  },

  setSizeBy: (sizeBy) => {
    set({ sizeBy });
    schedulePersist(get);
  },

  setShowHidden: (show) => {
    set({ showHidden: show });
    schedulePersist(get);
  },

  toggleShowHidden: () => {
    set((s) => ({ showHidden: !s.showHidden }));
    schedulePersist(get);
  },

  setDepthLimit: (limit) => {
    set({ depthLimit: Math.max(0, Math.min(20, Math.round(limit))) });
    schedulePersist(get);
  },

  toggleOpenPathsOnly: () => set((s) => ({ openPathsOnly: !s.openPathsOnly })),

  setFilterQuery: (q) => set({ filterQuery: q, activeMatchIndex: 0 }),
  setFilterMode: (mode) => set({ filterMode: mode, activeMatchIndex: 0 }),
  setFilterChip: (chip) => set({ filterChip: chip, activeMatchIndex: 0 }),
  setFilterOpen: (open) => set({ filterOpen: open }),
  setMatchCount: (count) =>
    set((s) => ({
      matchCount: count,
      activeMatchIndex: count === 0 ? 0 : Math.min(s.activeMatchIndex, count - 1),
    })),
  nextMatch: () =>
    set((s) => ({
      activeMatchIndex: s.matchCount > 0 ? (s.activeMatchIndex + 1) % s.matchCount : 0,
    })),
  prevMatch: () =>
    set((s) => ({
      activeMatchIndex:
        s.matchCount > 0 ? (s.activeMatchIndex - 1 + s.matchCount) % s.matchCount : 0,
    })),
  clearFilter: () => set({ filterQuery: '', filterChip: 'all', activeMatchIndex: 0, matchCount: 0 }),

  selectNode: (path) => set({ selectedId: path }),
  setListMode: (enabled) => set({ listMode: enabled }),
  setPresentationMode: (enabled) => set({ presentationMode: enabled }),

  saveView: (name) => {
    const s = get();
    const clean = name.trim() || `View ${s.savedViews.length + 1}`;
    const view: VizSavedView = {
      id: `vv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: clean,
      layout: s.layout,
      camera: { ...s.camera },
      filterQuery: s.filterQuery,
      filterMode: s.filterMode,
      colorBy: s.colorBy,
      showHidden: s.showHidden,
      faded: Object.keys(s.faded),
      collapsed: Object.keys(s.collapsed),
      pinned: Object.keys(s.pinned),
      isolateRoot: s.isolateRoot,
      savedAt: Date.now(),
    };
    set({ savedViews: [view, ...s.savedViews].slice(0, 20) });
    schedulePersist(get);
  },

  loadView: (id) => {
    const view = get().savedViews.find((v) => v.id === id);
    if (!view) return;
    set({
      layout: view.layout,
      camera: { ...view.camera },
      filterQuery: view.filterQuery,
      filterMode: view.filterMode,
      colorBy: view.colorBy,
      showHidden: view.showHidden,
      faded: arrToMap(view.faded),
      collapsed: arrToMap(view.collapsed),
      pinned: arrToMap(view.pinned),
      isolateRoot: view.isolateRoot,
      hasRestoredCamera: true,
    });
    schedulePersist(get);
  },

  deleteView: (id) => {
    set((s) => ({ savedViews: s.savedViews.filter((v) => v.id !== id) }));
    schedulePersist(get);
  },

  resetView: (defaults) => {
    set((s) => ({
      layout: defaults?.layout ?? 'tidyH',
      colorBy: defaults?.colorBy ?? 'type',
      showHidden: defaults?.showHidden ?? false,
      collapsed: {},
      faded: {},
      pinned: {},
      expandedIgnored: {},
      isolateRoot: null,
      filterQuery: '',
      filterChip: 'all',
      depthLimit: 0,
      openPathsOnly: false,
      presentationMode: false,
      hasRestoredCamera: false,
      fitNonce: s.fitNonce + 1,
    }));
    schedulePersist(get);
  },

  requestFit: () => set((s) => ({ fitNonce: s.fitNonce + 1 })),
  requestCenterPath: (path) =>
    set((s) => ({ centerNonce: s.centerNonce + 1, centerTargetPath: path })),
  requestRefresh: () => set((s) => ({ refreshNonce: s.refreshNonce + 1 })),
  requestExport: (format) =>
    set((s) => ({ exportNonce: s.exportNonce + 1, exportFormatOverride: format ?? null })),
  requestSearchFocus: () =>
    set((s) => ({ filterOpen: true, searchFocusNonce: s.searchFocusNonce + 1 })),
}));
