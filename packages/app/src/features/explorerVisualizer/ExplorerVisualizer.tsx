// packages/app/src/features/explorerVisualizer/ExplorerVisualizer.tsx
// High-performance Canvas 2D zoomable node-link Explorer Visualizer.
// Zero per-node React components; on-demand rAF rendering; off-main-thread Web Worker layout.
// Reuses explorerSyncService, workspaceNameIndex, and openContextMenuWithExtras (no drag-and-drop move).

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { haptic } from '@monostudio/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { fs } from '@/core/fileSystem';
import type { FileStat } from '@/core/fileSystem/IFileSystem';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useWorkspaceFoldersStore } from '@/features/workspace/workspaceFoldersStore';
import { useDecorationStore } from '@/features/explorer/store/decorationStore';
import { useExplorerActions } from '@/features/explorer/hooks/useExplorerActions';
import { explorerSyncService } from '@/features/explorer/services/explorerSyncService';
import { workspaceNameIndex } from '@/features/explorer/services/workspaceNameIndex';
import {
  buildIgnoreDirSet,
  DEFAULT_EXPLORER_IGNORE_DIRS,
  getExplorerBaseName,
  getExplorerParentDir,
  normalizeExplorerPath,
  shouldIgnoreDirName,
} from '@/features/explorer/services/explorerSyncHelpers';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useTabStore } from '@/store/tabStore';
import { useMenuStore, rectToMenuAnchor, type MenuGroup, type MenuItem } from '@/store/menuStore';
import { useThemeStore } from '@/core/theme/store/themeStore';
import { toast } from '@/store/toastStore';
import { copyTextToClipboard } from '@/features/explorer/utils/explorerTreeCopy';
import { t } from '@/core/l10n';
import { useVisualizerStore } from './useVisualizerStore';
import { buildVizPalette } from './vizPalette';
import {
  cameraScreenToWorld,
  compareVizNodes,
  computeExtAccent,
  computeFitCamera,
  computeVizLayout,
  exportTreeAsJson,
  exportTreeAsMarkdown,
  exportTreeAsMermaid,
  exportTreeAsSvg,
  formatBytes,
  formatRelativeTime,
  getExtension,
  interpolateHeat,
  isHiddenName,
  matchFilterQuery,
  zoomCameraAtPoint,
} from './vizHelpers';
import type {
  VizCamera,
  VizColorBy,
  VizDensity,
  VizFilterChip,
  VizFilterMode,
  VizHost,
  VizLayoutInputNode,
  VizLayoutMode,
  VizLayoutOutput,
  VizNode,
  VizNodeShape,
  VizPalette,
  VizSizeBy,
  VizSortOrder,
  VizWireStyle,
} from './types';
import './ExplorerVisualizer.css';

export interface ExplorerVisualizerProps {
  host?: VizHost;
}

const LAYOUT_LABELS: Record<VizLayoutMode, string> = {
  tidyH: 'Tree H',
  tidyV: 'Tree V',
  radial: 'Radial',
  mindmap: 'Mind Map',
  indented: 'Indented',
  treemap: 'Treemap',
  sunburst: 'Sunburst',
};

const COLOR_LABELS: Record<VizColorBy, string> = {
  type: 'Type',
  git: 'Git',
  size: 'Size',
  mtime: 'Recent',
  diagnostics: 'Diag',
  open: 'Open',
  bookmarks: 'Saved',
  depth: 'Depth',
};

const FILTER_CHIPS: { id: VizFilterChip; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'folders', label: 'Folders' },
  { id: 'files', label: 'Files' },
  { id: 'git', label: 'Git' },
  { id: 'open', label: 'Open' },
  { id: 'bookmarks', label: 'Starred' },
];

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (maxW <= 10) return '';
  if (ctx.measureText(text).width <= maxW) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${text.slice(0, lo)}…` : '…';
}

export const ExplorerVisualizer: React.FC<ExplorerVisualizerProps> = ({ host = 'sidebar' }) => {
  const workspacePath = useExplorerStore((s) => s.workspacePath);
  const workspaceName = useExplorerStore((s) => s.workspaceName);
  const loadedDirStats = useExplorerStore((s) => s.loadedDirStats);
  const dirVersionByPath = useExplorerStore((s) => s.dirVersionByPath);
  const bookmarkedFiles = useExplorerStore((s) => s.bookmarkedFiles);
  const refreshId = useExplorerStore((s) => s.refreshId);
  const folders = useWorkspaceFoldersStore((s) => s.folders);
  const decorations = useDecorationStore((s) => s.decorations);
  const tabs = useTabStore((s) => s.tabs);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const settings = useSettingsStore((s) => s.settings);
  const activeThemeId = useThemeStore((s) => s.activeThemeId);

  const { handleFileClick, openContextMenuWithExtras } = useExplorerActions();

  // Shared Visualizer Store
  const layout = useVisualizerStore((s) => s.layout);
  const collapsed = useVisualizerStore((s) => s.collapsed);
  const faded = useVisualizerStore((s) => s.faded);
  const pinned = useVisualizerStore((s) => s.pinned);
  const expandedIgnored = useVisualizerStore((s) => s.expandedIgnored);
  const isolateRoot = useVisualizerStore((s) => s.isolateRoot);
  const colorBy = useVisualizerStore((s) => s.colorBy);
  const sizeBy = useVisualizerStore((s) => s.sizeBy);
  const showHidden = useVisualizerStore((s) => s.showHidden);
  const depthLimit = useVisualizerStore((s) => s.depthLimit);
  const openPathsOnly = useVisualizerStore((s) => s.openPathsOnly);
  const filterQuery = useVisualizerStore((s) => s.filterQuery);
  const filterMode = useVisualizerStore((s) => s.filterMode);
  const filterChip = useVisualizerStore((s) => s.filterChip);
  const filterOpen = useVisualizerStore((s) => s.filterOpen);
  const activeMatchIndex = useVisualizerStore((s) => s.activeMatchIndex);
  const matchCount = useVisualizerStore((s) => s.matchCount);
  const selectedId = useVisualizerStore((s) => s.selectedId);
  const listMode = useVisualizerStore((s) => s.listMode);
  const presentationMode = useVisualizerStore((s) => s.presentationMode);
  const savedViews = useVisualizerStore((s) => s.savedViews);
  const cameraHistoryIndex = useVisualizerStore((s) => s.cameraHistoryIndex);
  const cameraHistoryLen = useVisualizerStore((s) => s.cameraHistory.length);
  const fitNonce = useVisualizerStore((s) => s.fitNonce);
  const centerNonce = useVisualizerStore((s) => s.centerNonce);
  const centerTargetPath = useVisualizerStore((s) => s.centerTargetPath);
  const refreshNonce = useVisualizerStore((s) => s.refreshNonce);
  const exportNonce = useVisualizerStore((s) => s.exportNonce);
  const exportFormatOverride = useVisualizerStore((s) => s.exportFormatOverride);
  const searchFocusNonce = useVisualizerStore((s) => s.searchFocusNonce);

  const hydrateForWorkspace = useVisualizerStore((s) => s.hydrateForWorkspace);
  const setLastHost = useVisualizerStore((s) => s.setLastHost);
  const setLayout = useVisualizerStore((s) => s.setLayout);
  const setCamera = useVisualizerStore((s) => s.setCamera);
  const goBackCamera = useVisualizerStore((s) => s.goBackCamera);
  const goForwardCamera = useVisualizerStore((s) => s.goForwardCamera);
  const toggleCollapsed = useVisualizerStore((s) => s.toggleCollapsed);
  const setCollapsedMap = useVisualizerStore((s) => s.setCollapsedMap);
  const expandIgnoredDir = useVisualizerStore((s) => s.expandIgnoredDir);
  const toggleFaded = useVisualizerStore((s) => s.toggleFaded);
  const clearFaded = useVisualizerStore((s) => s.clearFaded);
  const togglePinned = useVisualizerStore((s) => s.togglePinned);
  const setIsolateRoot = useVisualizerStore((s) => s.setIsolateRoot);
  const setColorBy = useVisualizerStore((s) => s.setColorBy);
  const toggleShowHidden = useVisualizerStore((s) => s.toggleShowHidden);
  const setDepthLimit = useVisualizerStore((s) => s.setDepthLimit);
  const toggleOpenPathsOnly = useVisualizerStore((s) => s.toggleOpenPathsOnly);
  const setFilterQuery = useVisualizerStore((s) => s.setFilterQuery);
  const setFilterMode = useVisualizerStore((s) => s.setFilterMode);
  const setFilterChip = useVisualizerStore((s) => s.setFilterChip);
  const setFilterOpen = useVisualizerStore((s) => s.setFilterOpen);
  const setMatchCount = useVisualizerStore((s) => s.setMatchCount);
  const nextMatch = useVisualizerStore((s) => s.nextMatch);
  const prevMatch = useVisualizerStore((s) => s.prevMatch);
  const clearFilter = useVisualizerStore((s) => s.clearFilter);
  const selectNode = useVisualizerStore((s) => s.selectNode);
  const setListMode = useVisualizerStore((s) => s.setListMode);
  const setPresentationMode = useVisualizerStore((s) => s.setPresentationMode);
  const saveView = useVisualizerStore((s) => s.saveView);
  const loadView = useVisualizerStore((s) => s.loadView);
  const deleteView = useVisualizerStore((s) => s.deleteView);
  const resetView = useVisualizerStore((s) => s.resetView);
  const requestFit = useVisualizerStore((s) => s.requestFit);

  // Settings values
  const sortOrder = (settings['explorerVisualizer.sort'] as VizSortOrder) || 'foldersFirst-name';
  const nodeSpacing = Number(settings['explorerVisualizer.nodeSpacing'] ?? 18);
  const levelSpacing = Number(settings['explorerVisualizer.levelSpacing'] ?? 180);
  const autoFitOnOpen = settings['explorerVisualizer.autoFitOnOpen'] !== false;
  const animateLayout = settings['explorerVisualizer.animateLayout'] !== false;
  const animationMs = Math.max(0, Number(settings['explorerVisualizer.animationMs'] ?? 180));
  const wireStyle = (settings['explorerVisualizer.wireStyle'] as VizWireStyle) || 'curve';
  const wireThicknessBySize = Boolean(settings['explorerVisualizer.wireThicknessBySize']);
  const nodeShape = (settings['explorerVisualizer.nodeShape'] as VizNodeShape) || 'pill';
  const showIcons = settings['explorerVisualizer.showIcons'] !== false;
  const labelMinZoom = Number(settings['explorerVisualizer.labelMinZoom'] ?? 0.42);
  const fadedOpacity = Number(settings['explorerVisualizer.fadedOpacity'] ?? 0.18);
  const glowHighlight = settings['explorerVisualizer.glowHighlight'] !== false;
  const minimapSetting = (settings['explorerVisualizer.minimap'] as 'auto' | 'on' | 'off') || 'auto';
  const showLegend = settings['explorerVisualizer.legend'] !== false;
  const density = (settings['explorerVisualizer.density'] as VizDensity) || 'normal';
  const recentDays = Math.max(1, Number(settings['explorerVisualizer.heat.recentDays'] ?? 14));
  const hiddenPatterns = useMemo(() => {
    const raw = settings['explorerVisualizer.hidden.patterns'];
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : ['*.DS_Store', 'Thumbs.db', '*.swp'];
  }, [settings]);
  const ignoreSet = useMemo(
    () => buildIgnoreDirSet(settings['explorerVisualizer.ignore.dirs'] ?? DEFAULT_EXPLORER_IGNORE_DIRS),
    [settings],
  );
  const includeIgnored = Boolean(settings['explorerVisualizer.includeIgnored']);
  const dimOthers = settings['explorerVisualizer.filter.dimOthers'] !== false;
  const animateWire = settings['explorerVisualizer.filter.animateWire'] !== false;
  const autoFly = settings['explorerVisualizer.filter.autoFly'] !== false;
  const tapAction = (settings['explorerVisualizer.tapAction'] as 'toggle' | 'select' | 'open') || 'toggle';
  const doubleTapAction = (settings['explorerVisualizer.doubleTapAction'] as 'open' | 'zoom') || 'open';
  const longPressMs = Math.max(200, Number(settings['explorerVisualizer.longPressMs'] ?? 350));
  const pinchSensitivity = Math.max(0.4, Number(settings['explorerVisualizer.pinchSensitivity'] ?? 1));
  const wheelZoomSpeed = Math.max(0.3, Number(settings['explorerVisualizer.wheelZoomSpeed'] ?? 1));
  const useInertia = settings['explorerVisualizer.inertia'] !== false;
  const useHaptic = settings['explorerVisualizer.hapticFeedback'] !== false;
  const keyboardNav = settings['explorerVisualizer.keyboardNav'] !== false;
  const dragMoveEnabled = settings['explorerVisualizer.dragMove'] === true;
  const autoRefresh = settings['explorerVisualizer.autoRefresh'] !== false;
  const autoRefreshOnFocus = settings['explorerVisualizer.autoRefresh.onFocus'] !== false;
  const pollSeconds = Number(settings['explorerVisualizer.autoRefresh.pollSeconds'] ?? 10);
  const pauseInBg = settings['explorerVisualizer.autoRefresh.pauseInBackground'] !== false;
  const maxNodesDrawn = Math.max(200, Number(settings['explorerVisualizer.maxNodesDrawn'] ?? 4000));
  const clusterThreshold = Math.max(15, Number(settings['explorerVisualizer.clusterThreshold'] ?? 60));
  const useWorker = settings['explorerVisualizer.useWorker'] !== false;
  const dprCap = Math.max(1, Math.min(3, Number(settings['explorerVisualizer.dprCap'] ?? 2)));
  const overlayGit = settings['explorerVisualizer.overlay.git'] !== false;
  const overlayDiag = settings['explorerVisualizer.overlay.diagnostics'] !== false;
  const overlayOpen = settings['explorerVisualizer.overlay.openTabs'] !== false;
  const overlayBookmarks = settings['explorerVisualizer.overlay.bookmarks'] !== false;
  const defaultExportFmt = (settings['explorerVisualizer.export.format'] as 'png' | 'svg' | 'markdown' | 'mermaid' | 'json') || 'png';
  const exportScale = Math.max(1, Math.min(4, Number(settings['explorerVisualizer.export.scale'] ?? 2)));
  const exportIncludeLegend = settings['explorerVisualizer.export.includeLegend'] !== false;
  const rememberView = settings['explorerVisualizer.rememberView'] !== false;
  const initialExpandDepth = Math.max(1, Number(settings['explorerVisualizer.initialExpandDepth'] ?? 2));

  // Local UI refs/state
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);

  const [activeRootOverride, setActiveRootOverride] = useState<string | null>(null);
  const [refreshingSlow, setRefreshingSlow] = useState(false);
  const [indexVersion, setIndexVersion] = useState(0);
  const [savedOpen, setSavedOpen] = useState(false);
  const [saveNameDraft, setSaveNameDraft] = useState('');
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const palette = useMemo<VizPalette>(() => {
    void activeThemeId;
    return buildVizPalette();
  }, [activeThemeId]);
  const paletteRef = useRef<VizPalette>(palette);
  const dirtyRef = useRef(true);
  const scheduleDrawRef = useRef<(() => void) | null>(null);
  const dragStateRef = useRef<{
    srcIdx: number;
    srcId: string;
    srcName: string;
    srcIsDir: boolean;
    curX: number;
    curY: number;
    targetIdx: number;
    targetValid: boolean;
  } | null>(null);
  const [isDraggingNode, setIsDraggingNode] = useState(false);

  // Immediately clear any lingering drag state if drag-and-drop is disabled
  useEffect(() => {
    if (!dragMoveEnabled && dragStateRef.current) {
      dragStateRef.current = null;
      setIsDraggingNode(false);
      dirtyRef.current = true;
      scheduleDrawRef.current?.();
    }
  }, [dragMoveEnabled]);

  const effectiveRoot = useMemo(() => {
    if (activeRootOverride && folders.some((f) => normalizeExplorerPath(f.uri) === normalizeExplorerPath(activeRootOverride))) {
      return normalizeExplorerPath(activeRootOverride);
    }
    return workspacePath ? normalizeExplorerPath(workspacePath) : null;
  }, [activeRootOverride, folders, workspacePath]);

  // Keep lastHost synced when mounted inside a host
  useEffect(() => {
    setLastHost(host);
  }, [host, setLastHost]);

  // Hydrate persisted camera/branch state when workspace changes
  useEffect(() => {
    hydrateForWorkspace(effectiveRoot, {
      layout: (settings['explorerVisualizer.layout'] as VizLayoutMode) || 'tidyH',
      colorBy: (settings['explorerVisualizer.colorBy'] as VizColorBy) || 'type',
      sizeBy: (settings['explorerVisualizer.sizeBy'] as VizSizeBy) || 'uniform',
      showHidden: Boolean(settings['explorerVisualizer.showHidden']),
      depthLimit: Number(settings['explorerVisualizer.depthLimit'] ?? 0),
      rememberView,
    });
  }, [effectiveRoot, hydrateForWorkspace, rememberView]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep palette ref synced and trigger canvas redraw whenever the theme changes
  useEffect(() => {
    paletteRef.current = palette;
    dirtyRef.current = true;
    scheduleDrawRef.current?.();
  }, [palette]);

  // Subscribe to workspaceNameIndex updates when filtering
  useEffect(() => {
    const unsub = workspaceNameIndex.subscribe(() => {
      setIndexVersion((v) => v + 1);
    });
    return unsub;
  }, []);

  // Build index lazily once user types a filter query
  useEffect(() => {
    if (!effectiveRoot || !filterQuery.trim()) return;
    workspaceNameIndex.ensureBuilt(effectiveRoot, {
      includeIgnored,
      ignoreDirs: settings['explorerVisualizer.ignore.dirs'],
      maxEntries: Number(settings['explorerVisualizer.maxIndexedEntries'] ?? 50000),
    });
  }, [effectiveRoot, filterQuery, includeIgnored, settings]);

  // Ensure a directory's children are loaded via fs into shared explorerStore (reuses existing store!)
  const loadingDirsRef = useRef<Set<string>>(new Set());
  const failedAutoLoadRef = useRef<Set<string>>(new Set());
  const loadDirIntoStore = useCallback(async (dirPath: string): Promise<boolean> => {
    const norm = normalizeExplorerPath(dirPath);
    if (!norm || loadingDirsRef.current.has(norm)) return false;
    loadingDirsRef.current.add(norm);
    try {
      const entries = await fs.readDir(norm);
      useExplorerStore.getState().registerLoadedDirStats(norm, entries);
      explorerSyncService.recordSignature(norm, entries);
      return true;
    } catch {
      return false;
    } finally {
      loadingDirsRef.current.delete(norm);
    }
  }, []);

  // Ensure root + shallow initial folders load on open
  useEffect(() => {
    if (!effectiveRoot) return;
    const stats = useExplorerStore.getState().loadedDirStats;
    const hasRoot = Object.keys(stats).some((k) => normalizeExplorerPath(k) === effectiveRoot);
    if (!hasRoot) {
      void loadDirIntoStore(effectiveRoot);
    } else if (initialExpandDepth >= 2) {
      const rootEntries = stats[effectiveRoot] ?? Object.entries(stats).find(([k]) => normalizeExplorerPath(k) === effectiveRoot)?.[1] ?? [];
      for (const entry of rootEntries.slice(0, 12)) {
        if (entry.isDirectory && !shouldIgnoreDirName(entry.name, ignoreSet)) {
          const ep = normalizeExplorerPath(entry.path);
          if (!Object.keys(stats).some((k) => normalizeExplorerPath(k) === ep)) {
            void loadDirIntoStore(ep);
          }
        }
      }
    }
  }, [effectiveRoot, initialExpandDepth, ignoreSet, loadDirIntoStore, loadedDirStats]);

  // Normalized directory listing lookup map from shared explorerStore
  const normalizedDirMap = useMemo(() => {
    const map = new Map<string, FileStat[]>();
    for (const [k, v] of Object.entries(loadedDirStats)) {
      map.set(normalizeExplorerPath(k), v);
    }
    return map;
  }, [loadedDirStats, dirVersionByPath]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset failed auto-load cache whenever workspace, refresh nonce, or includeIgnored changes
  useEffect(() => {
    failedAutoLoadRef.current.clear();
  }, [effectiveRoot, refreshId, includeIgnored]);

  // Automatically load unloaded ancestor folders for deep search matches so the Visualizer
  // expands directly to nested files/folders without requiring manual expand first.
  useEffect(() => {
    if (!effectiveRoot) return;
    const q = filterQuery.trim();
    if (!q) return;

    void indexVersion;
    const idxRes = workspaceNameIndex.search(effectiveRoot, q, 600);
    if (idxRes.ancestorDirs.size === 0) return;

    const toLoad: string[] = [];
    for (const rawAnc of idxRes.ancestorDirs) {
      const anc = normalizeExplorerPath(rawAnc);
      if (!anc || normalizedDirMap.has(anc)) continue;
      if (loadingDirsRef.current.has(anc) || failedAutoLoadRef.current.has(anc)) continue;
      if (anc !== effectiveRoot) {
        const dirName = getExplorerBaseName(anc);
        if (shouldIgnoreDirName(dirName, ignoreSet) && !includeIgnored && !expandedIgnored[anc]) {
          continue;
        }
      }
      toLoad.push(anc);
      if (toLoad.length >= 16) break;
    }

    if (toLoad.length === 0) return;
    for (const dir of toLoad) {
      void loadDirIntoStore(dir).then((ok) => {
        if (!ok) {
          failedAutoLoadRef.current.add(dir);
        }
      });
    }
  }, [
    effectiveRoot,
    filterQuery,
    indexVersion,
    normalizedDirMap,
    ignoreSet,
    includeIgnored,
    expandedIgnored,
    loadDirIntoStore,
  ]);

  // Open file paths & bookmark paths sets
  const openFilePaths = useMemo(() => {
    const set = new Set<string>();
    for (const tab of tabs) {
      if (tab.filePath) set.add(normalizeExplorerPath(tab.filePath));
    }
    return set;
  }, [tabs]);

  const bookmarkPaths = useMemo(() => {
    const set = new Set<string>();
    for (const bm of bookmarkedFiles) {
      set.add(normalizeExplorerPath(bm.path));
    }
    return set;
  }, [bookmarkedFiles]);

  // Refresh runner (reuses explorerSyncService; thin indicator only if >400ms)
  const triggerManualRefresh = useCallback(
    async (hard = false) => {
      if (!effectiveRoot) return;
      const slowTimer = setTimeout(() => setRefreshingSlow(true), 400);
      try {
        if (hard) {
          explorerSyncService.clearSignatures();
          workspaceNameIndex.ensureBuilt(effectiveRoot, {
            includeIgnored,
            ignoreDirs: settings['explorerVisualizer.ignore.dirs'],
            forceRebuild: true,
          });
        }
        await explorerSyncService.revalidateActiveRoots('manual', { force: true });
      } finally {
        clearTimeout(slowTimer);
        setRefreshingSlow(false);
      }
    },
    [effectiveRoot, includeIgnored, settings],
  );

  // React to refresh commands & explorer refreshId
  const lastRefreshRef = useRef(refreshNonce);
  useEffect(() => {
    if (refreshNonce !== lastRefreshRef.current) {
      lastRefreshRef.current = refreshNonce;
      void triggerManualRefresh(false);
    }
  }, [refreshNonce, triggerManualRefresh]);

  // Auto-refresh polling & focus revalidation (paused when hidden!)
  useEffect(() => {
    if (!effectiveRoot || !autoRefresh) return;
    const onFocus = () => {
      if (!autoRefreshOnFocus) return;
      if (pauseInBg && document.hidden) return;
      void explorerSyncService.revalidateActiveRoots('focus');
    };
    window.addEventListener('focus', onFocus);

    let timer: ReturnType<typeof setInterval> | null = null;
    if (pollSeconds > 0) {
      timer = setInterval(() => {
        if (pauseInBg && document.hidden) return;
        void explorerSyncService.revalidateActiveRoots('poll');
      }, pollSeconds * 1000);
    }

    return () => {
      window.removeEventListener('focus', onFocus);
      if (timer) clearInterval(timer);
    };
  }, [effectiveRoot, autoRefresh, autoRefreshOnFocus, pollSeconds, pauseInBg, refreshId]);

  // Focus filter input when requested by command palette or `/` shortcut
  useEffect(() => {
    if (searchFocusNonce > 0) {
      requestAnimationFrame(() => filterInputRef.current?.focus());
    }
  }, [searchFocusNonce]);

  // ── Build Visible Graph Model (reusing shared dir cache + name index) ──────
  const { nodes, nodeIndexById, rootIndex, matchedIds, maxFileSize } = useMemo(() => {
    if (!effectiveRoot) {
      return {
        nodes: [] as VizNode[],
        nodeIndexById: new Map<string, number>(),
        rootIndex: -1,
        matchedIds: [] as string[],
        maxFileSize: 1,
      };
    }

    const q = filterQuery.trim();
    const hasFilter = q.length > 0 || filterChip !== 'all';

    // Pull index matches for virtual ancestor reveal when a text query is active
    const virtualAncestors = new Set<string>();
    const indexMatched = new Set<string>();
    if (q.length > 0) {
      const idxRes = workspaceNameIndex.search(effectiveRoot, q, 600);
      for (const p of idxRes.matchedPaths) indexMatched.add(p);
      for (const a of idxRes.ancestorDirs) virtualAncestors.add(a);
    }
    void indexVersion;

    // Precompute open-file ancestor paths when `openPathsOnly` is toggled
    const openAncestors = new Set<string>();
    if (openPathsOnly) {
      for (const op of openFilePaths) {
        let cur = op;
        let guard = 0;
        while (cur && guard < 40) {
          openAncestors.add(cur);
          if (cur === effectiveRoot || cur === '/') break;
          const next = getExplorerParentDir(cur);
          if (next === cur) break;
          cur = next;
          guard++;
        }
      }
    }

    const rootPath =
      isolateRoot && normalizedDirMap.has(normalizeExplorerPath(isolateRoot))
        ? normalizeExplorerPath(isolateRoot)
        : effectiveRoot;
    const rootLabel =
      rootPath === effectiveRoot
        ? workspaceName || getExplorerBaseName(effectiveRoot) || effectiveRoot
        : getExplorerBaseName(rootPath) || rootPath;

    const outNodes: VizNode[] = [];
    const byId = new Map<string, number>();
    const matches: string[] = [];
    let maxSz = 1;

    const matchesChip = (path: string, isDir: boolean, gitBadge?: string): boolean => {
      if (filterChip === 'all') return true;
      if (filterChip === 'folders') return isDir;
      if (filterChip === 'files') return !isDir;
      if (filterChip === 'git') return Boolean(gitBadge);
      if (filterChip === 'open') return openFilePaths.has(path);
      if (filterChip === 'bookmarks') return bookmarkPaths.has(path);
      return true;
    };

    const isSubtreeFaded = (path: string, parentFaded: boolean): boolean =>
      parentFaded || Boolean(faded[path]);

    const visit = (
      path: string,
      parentId: string | null,
      name: string,
      isDir: boolean,
      depth: number,
      size: number,
      mtime: number,
      isVirtualGit: boolean,
      parentFaded: boolean,
    ) => {
      if (outNodes.length >= maxNodesDrawn) return;
      const norm = normalizeExplorerPath(path);
      if (openPathsOnly && depth > 0 && !openAncestors.has(norm)) return;

      const hidden = depth > 0 && isHiddenName(name, hiddenPatterns);
      if (hidden && !showHidden) return;

      const autoExpand = q.length > 0 && virtualAncestors.has(norm);
      const ignored =
        depth > 0 &&
        isDir &&
        shouldIgnoreDirName(name, ignoreSet) &&
        !expandedIgnored[norm] &&
        !(autoExpand && includeIgnored);
      const rawChildren = isDir ? normalizedDirMap.get(norm) : undefined;
      const isLoaded = Boolean(rawChildren);

      const dec = decorations[norm] ?? decorations[path];
      const isDiag = Boolean(dec && (dec.badge === '!' || dec.badge?.toLowerCase().includes('e') || dec.badge?.toLowerCase().includes('w')));
      const gitBadge = overlayGit && dec && !isDiag ? dec.badge : undefined;
      const diagBadge = overlayDiag && dec && isDiag ? dec.badge : undefined;

      const relPath = norm.startsWith(effectiveRoot)
        ? norm.slice(effectiveRoot.length).replace(/^\/+/, '') || name
        : name;

      const textMatch = q.length > 0 && (indexMatched.has(norm) || matchFilterQuery(name, relPath, q, filterMode));
      const chipMatch = filterChip !== 'all' && matchesChip(norm, isDir, gitBadge);
      const matched = hasFilter ? (q.length > 0 ? textMatch && (filterChip === 'all' || matchesChip(norm, isDir, gitBadge)) : chipMatch) : false;

      if (matched) matches.push(norm);
      if (!isDir && size > maxSz) maxSz = size;

      const isCollapsedUser = Boolean(collapsed[norm]);
      const hitDepthLimit = depthLimit > 0 && depth >= depthLimit && !autoExpand;
      const isCluster = ignored || (isDir && rawChildren && rawChildren.length > clusterThreshold && isCollapsedUser && !autoExpand);

      const nodeIdx = outNodes.length;
      const node: VizNode = {
        id: norm,
        parentId,
        name,
        ext: getExtension(name, isDir),
        isDir,
        hidden,
        ignored,
        size,
        mtime,
        childCount: rawChildren ? rawChildren.length : 0,
        depth,
        isLoaded,
        gitBadge,
        gitColor: gitBadge ? dec?.color : undefined,
        diagBadge,
        diagColor: diagBadge ? dec?.color : undefined,
        isVirtualGit,
        clusterCount: ignored ? (rawChildren?.length || undefined) : isCluster ? rawChildren?.length : undefined,
        flags: {
          collapsed: (isCollapsedUser && !autoExpand) || hitDepthLimit || ignored,
          faded: isSubtreeFaded(norm, parentFaded),
          pinned: Boolean(pinned[norm]),
          matched,
          onMatchPath: matched,
          selected: selectedId === norm,
          open: overlayOpen && openFilePaths.has(norm),
          bookmarked: overlayBookmarks && bookmarkPaths.has(norm),
          isCluster: Boolean(isCluster),
        },
      };
      outNodes.push(node);
      byId.set(norm, nodeIdx);

      const shouldDescend =
        isDir &&
        rawChildren &&
        rawChildren.length > 0 &&
        !ignored &&
        !hitDepthLimit &&
        (!isCollapsedUser || autoExpand);

      if (!shouldDescend) return;

      const childModels: { stat: FileStat; model: VizNode }[] = [];
      for (let i = 0; i < rawChildren.length; i++) {
        const ch = rawChildren[i]!;
        const cHidden = isHiddenName(ch.name, hiddenPatterns);
        if (cHidden && !showHidden) continue;
        childModels.push({
          stat: ch,
          model: {
            id: normalizeExplorerPath(ch.path),
            parentId: norm,
            name: ch.name,
            ext: getExtension(ch.name, ch.isDirectory),
            isDir: ch.isDirectory,
            hidden: cHidden,
            ignored: false,
            size: typeof ch.size === 'number' ? ch.size : 0,
            mtime: typeof ch.mtime === 'number' ? ch.mtime : (typeof (ch as FileStat & { modified?: number }).modified === 'number' ? Number((ch as FileStat & { modified?: number }).modified) : 0),
            childCount: 0,
            depth: depth + 1,
            isLoaded: false,
            flags: {
              collapsed: false,
              faded: false,
              pinned: false,
              matched: false,
              onMatchPath: false,
              selected: false,
              open: false,
              bookmarked: false,
              isCluster: false,
            },
          },
        });
      }

      childModels.sort((a, b) => compareVizNodes(a.model, b.model, sortOrder));
      for (let i = 0; i < childModels.length; i++) {
        const { stat, model } = childModels[i]!;
        visit(
          stat.path,
          norm,
          stat.name,
          stat.isDirectory,
          depth + 1,
          model.size,
          model.mtime,
          Boolean(stat.isVirtualGit),
          node.flags.faded,
        );
      }
    };

    visit(rootPath, null, rootLabel, true, 0, 0, 0, false, false);

    // Propagate `onMatchPath` upward from every matched node to root so root→match wires highlight!
    if (hasFilter) {
      for (let i = 0; i < matches.length; i++) {
        let curId: string | null = matches[i]!;
        let guard = 0;
        while (curId && guard < 64) {
          const ci = byId.get(curId);
          if (ci === undefined) break;
          const node = outNodes[ci]!;
          if (node.flags.onMatchPath && curId !== matches[i]) break;
          node.flags.onMatchPath = true;
          curId = node.parentId;
          guard++;
        }
      }
    }

    return {
      nodes: outNodes,
      nodeIndexById: byId,
      rootIndex: outNodes.length > 0 ? 0 : -1,
      matchedIds: matches,
      maxFileSize: maxSz,
    };
  }, [
    effectiveRoot,
    workspaceName,
    isolateRoot,
    normalizedDirMap,
    filterQuery,
    filterMode,
    filterChip,
    indexVersion,
    openPathsOnly,
    openFilePaths,
    bookmarkPaths,
    decorations,
    overlayGit,
    overlayDiag,
    overlayOpen,
    overlayBookmarks,
    hiddenPatterns,
    showHidden,
    ignoreSet,
    includeIgnored,
    expandedIgnored,
    collapsed,
    faded,
    pinned,
    selectedId,
    depthLimit,
    sortOrder,
    maxNodesDrawn,
    clusterThreshold,
  ]);

  // Sync match count into shared store
  useEffect(() => {
    setMatchCount(matchedIds.length);
  }, [matchedIds.length, setMatchCount]);

  // ── Layout Computation (Web Worker + smooth 180ms tweening) ────────────────
  const nodesRef = useRef<VizNode[]>(nodes);
  const nodeIndexRef = useRef<Map<string, number>>(nodeIndexById);
  const targetLayoutRef = useRef<VizLayoutOutput>({
    xs: new Float32Array(0),
    ys: new Float32Array(0),
    ws: new Float32Array(0),
    hs: new Float32Array(0),
    minX: 0,
    minY: 0,
    maxX: 200,
    maxY: 120,
  });
  const displayPosRef = useRef<{ xs: Float32Array; ys: Float32Array; ws: Float32Array; hs: Float32Array }>({
    xs: new Float32Array(0),
    ys: new Float32Array(0),
    ws: new Float32Array(0),
    hs: new Float32Array(0),
  });
  const tweenStartRef = useRef<{ xs: Float32Array; ys: Float32Array; ws: Float32Array; hs: Float32Array } | null>(null);
  const tweenBeginTsRef = useRef(0);
  const tweenDurRef = useRef(0);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const flowPhaseRef = useRef(0);
  const cameraRef = useRef<VizCamera>(useVisualizerStore.getState().camera);
  const viewportRef = useRef<{ w: number; h: number }>({ w: 320, h: 400 });
  const inertiaRef = useRef<{ vx: number; vy: number } | null>(null);
  const flyAnimRef = useRef<{ from: VizCamera; to: VizCamera; start: number; dur: number } | null>(null);
  const hoveredIdRef = useRef<string | null>(null);

  useEffect(() => {
    nodesRef.current = nodes;
    nodeIndexRef.current = nodeIndexById;
  }, [nodes, nodeIndexById]);

  useEffect(() => {
    hoveredIdRef.current = hoveredNodeId;
    dirtyRef.current = true;
    scheduleDrawRef.current?.();
  }, [hoveredNodeId]);

  // Measure node dimensions using density & shape
  const layoutInput = useMemo((): VizLayoutInputNode[] => {
    const padX = density === 'compact' ? 18 : density === 'spacious' ? 30 : 24;
    const baseH =
      nodeShape === 'dot'
        ? 16
        : density === 'compact'
          ? 24
          : density === 'spacious'
            ? 34
            : 28;
    const charW = density === 'compact' ? 6.2 : density === 'spacious' ? 7.4 : 6.7;

    const childBuckets: number[][] = Array.from({ length: nodes.length }, () => []);
    const parentIdxArr = new Array<number>(nodes.length).fill(-1);
    for (let i = 0; i < nodes.length; i++) {
      const pid = nodes[i]!.parentId;
      if (pid && nodeIndexById.has(pid)) {
        const pi = nodeIndexById.get(pid)!;
        parentIdxArr[i] = pi;
        childBuckets[pi]!.push(i);
      }
    }

    return nodes.map((n, i) => {
      const labelExtra = n.isDir && n.childCount > 0 ? ` ${n.childCount}` : '';
      const rawW =
        nodeShape === 'dot'
          ? 18
          : Math.min(220, Math.max(72, Math.round((n.name.length + labelExtra.length) * charW + padX + (showIcons ? 16 : 0))));
      const sizeScale =
        sizeBy === 'size' && !n.isDir
          ? 0.85 + Math.min(0.65, Math.sqrt(n.size / Math.max(1, maxFileSize)) * 0.65)
          : sizeBy === 'children' && n.isDir
            ? 0.9 + Math.min(0.6, Math.sqrt(n.childCount / 30) * 0.6)
            : 1;
      const weight =
        sizeBy === 'size'
          ? Math.max(1, n.size || 200)
          : sizeBy === 'children'
            ? Math.max(1, n.childCount || 1)
            : 1;
      return {
        id: n.id,
        parentIndex: parentIdxArr[i]!,
        childIndices: childBuckets[i]!,
        isDir: n.isDir,
        weight,
        width: Math.round(rawW * sizeScale),
        height: Math.round(baseH * (nodeShape === 'card' ? 1.24 : 1)),
        depth: n.depth,
        name: n.name,
      };
    });
  }, [nodes, nodeIndexById, density, nodeShape, showIcons, sizeBy, maxFileSize]);

  // Helper to apply fresh layout output with smooth 180ms tweening
  const applyLayoutResult = useCallback(
    (result: VizLayoutOutput, prevNodes: VizNode[], prevPos: { xs: Float32Array; ys: Float32Array; ws: Float32Array; hs: Float32Array }) => {
      targetLayoutRef.current = result;
      const n = result.xs.length;
      const prefersReduced =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const shouldTween = animateLayout && !prefersReduced && animationMs > 0 && prevPos.xs.length > 0 && n > 0 && n <= 1600;

      if (shouldTween) {
        const prevMap = new Map<string, number>();
        for (let i = 0; i < prevNodes.length; i++) prevMap.set(prevNodes[i]!.id, i);
        const startXs = new Float32Array(n);
        const startYs = new Float32Array(n);
        const startWs = new Float32Array(n);
        const startHs = new Float32Array(n);
        const curNodes = nodesRef.current;
        for (let i = 0; i < n; i++) {
          const id = curNodes[i]?.id;
          const oldIdx = id ? prevMap.get(id) : undefined;
          if (oldIdx !== undefined && oldIdx < prevPos.xs.length) {
            startXs[i] = prevPos.xs[oldIdx]!;
            startYs[i] = prevPos.ys[oldIdx]!;
            startWs[i] = prevPos.ws[oldIdx]!;
            startHs[i] = prevPos.hs[oldIdx]!;
          } else {
            startXs[i] = result.xs[i]!;
            startYs[i] = result.ys[i]!;
            startWs[i] = result.ws[i]!;
            startHs[i] = result.hs[i]!;
          }
        }
        tweenStartRef.current = { xs: startXs, ys: startYs, ws: startWs, hs: startHs };
        tweenBeginTsRef.current = performance.now();
        tweenDurRef.current = animationMs;
        displayPosRef.current = {
          xs: new Float32Array(startXs),
          ys: new Float32Array(startYs),
          ws: new Float32Array(startWs),
          hs: new Float32Array(startHs),
        };
      } else {
        tweenStartRef.current = null;
        displayPosRef.current = {
          xs: new Float32Array(result.xs),
          ys: new Float32Array(result.ys),
          ws: new Float32Array(result.ws),
          hs: new Float32Array(result.hs),
        };
      }

      dirtyRef.current = true;
      scheduleDrawRef.current?.();
    },
    [animateLayout, animationMs],
  );

  // Run layout inside Web Worker when enabled, else synchronous fallback
  const prevNodesForTweenRef = useRef<VizNode[]>([]);
  useEffect(() => {
    const reqId = ++reqIdRef.current;
    const prevNodes = prevNodesForTweenRef.current;
    const prevPos = {
      xs: new Float32Array(displayPosRef.current.xs),
      ys: new Float32Array(displayPosRef.current.ys),
      ws: new Float32Array(displayPosRef.current.ws),
      hs: new Float32Array(displayPosRef.current.hs),
    };
    prevNodesForTweenRef.current = nodes;

    const config = {
      layout,
      nodeSpacing,
      levelSpacing,
      canvasW: Math.max(640, viewportRef.current.w * 1.1),
      canvasH: Math.max(420, viewportRef.current.h * 1.1),
    };

    const runSync = () => {
      const res = computeVizLayout(layoutInput, rootIndex, config);
      if (reqId !== reqIdRef.current) return;
      applyLayoutResult(res, prevNodes, prevPos);
    };

    if (!useWorker || typeof Worker === 'undefined' || layoutInput.length < 24) {
      runSync();
      return;
    }

    try {
      if (!workerRef.current) {
        workerRef.current = new Worker(new URL('./vizLayoutWorker.ts', import.meta.url), {
          type: 'module',
        });
      }
      const w = workerRef.current;
      const onMsg = (ev: MessageEvent<{ reqId: number; result: VizLayoutOutput }>) => {
        if (ev.data.reqId !== reqIdRef.current) return;
        applyLayoutResult(ev.data.result, prevNodes, prevPos);
      };
      const onErr = () => {
        runSync();
      };
      w.onmessage = onMsg;
      w.onerror = onErr;
      w.postMessage({ reqId, nodes: layoutInput, rootIndex, config });
    } catch {
      runSync();
    }
  }, [layoutInput, rootIndex, layout, nodeSpacing, levelSpacing, useWorker, nodes, applyLayoutResult]);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  // Fly camera helper
  const flyToCamera = useCallback(
    (target: VizCamera, duration = 220) => {
      const prefersReduced =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (prefersReduced || duration <= 0) {
        cameraRef.current = target;
        setCamera(target, { recordHistory: true });
        dirtyRef.current = true;
        scheduleDrawRef.current?.();
        return;
      }
      flyAnimRef.current = {
        from: { ...cameraRef.current },
        to: target,
        start: performance.now(),
        dur: duration,
      };
      dirtyRef.current = true;
      scheduleDrawRef.current?.();
    },
    [setCamera],
  );

  // Fit graph when requested or on first open without restored camera
  const autoFittedRef = useRef<string | null>(null);
  useEffect(() => {
    if (nodes.length === 0 || !effectiveRoot) return;
    const restored = useVisualizerStore.getState().hasRestoredCamera;
    if (autoFitOnOpen && !restored && autoFittedRef.current !== effectiveRoot) {
      autoFittedRef.current = effectiveRoot;
      const cam = computeFitCamera(targetLayoutRef.current, viewportRef.current.w, viewportRef.current.h);
      cameraRef.current = cam;
      setCamera(cam, { recordHistory: false });
      dirtyRef.current = true;
      scheduleDrawRef.current?.();
    }
  }, [effectiveRoot, nodes.length, autoFitOnOpen, setCamera]);

  const lastFitNonceRef = useRef(fitNonce);
  useEffect(() => {
    if (fitNonce === lastFitNonceRef.current) return;
    lastFitNonceRef.current = fitNonce;
    const cam = computeFitCamera(targetLayoutRef.current, viewportRef.current.w, viewportRef.current.h);
    flyToCamera(cam, 240);
  }, [fitNonce, flyToCamera]);

  const lastCenterNonceRef = useRef(centerNonce);
  useEffect(() => {
    if (centerNonce === lastCenterNonceRef.current) return;
    lastCenterNonceRef.current = centerNonce;
    const target = centerTargetPath ? normalizeExplorerPath(centerTargetPath) : selectedId;
    if (!target) return;
    const idx = nodeIndexRef.current.get(target);
    if (idx === undefined) return;
    const x = targetLayoutRef.current.xs[idx]!;
    const y = targetLayoutRef.current.ys[idx]!;
    const k = Math.max(0.85, cameraRef.current.k);
    flyToCamera({ x: viewportRef.current.w * 0.5 - x * k, y: viewportRef.current.h * 0.5 - y * k, k }, 240);
  }, [centerNonce, centerTargetPath, selectedId, flyToCamera]);

  // Auto-fly camera to active search match
  useEffect(() => {
    if (!autoFly || matchedIds.length === 0) return;
    const matchId = matchedIds[activeMatchIndex % matchedIds.length];
    if (!matchId) return;
    const idx = nodeIndexRef.current.get(matchId);
    if (idx === undefined) return;
    const x = targetLayoutRef.current.xs[idx]!;
    const y = targetLayoutRef.current.ys[idx]!;
    const k = Math.max(0.8, cameraRef.current.k);
    flyToCamera({ x: viewportRef.current.w * 0.5 - x * k, y: viewportRef.current.h * 0.5 - y * k, k }, 200);
  }, [activeMatchIndex, matchedIds, autoFly, flyToCamera]);

  // Keep cameraRef aligned when external actions (history back/forward, loadView) change store camera
  useEffect(() => {
    const unsub = useVisualizerStore.subscribe((state, prev) => {
      if (
        state.camera.x !== prev.camera.x ||
        state.camera.y !== prev.camera.y ||
        state.camera.k !== prev.camera.k
      ) {
        if (
          Math.abs(state.camera.x - cameraRef.current.x) > 0.5 ||
          Math.abs(state.camera.y - cameraRef.current.y) > 0.5 ||
          Math.abs(state.camera.k - cameraRef.current.k) > 0.005
        ) {
          cameraRef.current = { ...state.camera };
          dirtyRef.current = true;
          scheduleDrawRef.current?.();
        }
      }
    });
    return unsub;
  }, []);

  // Presentation mode: calm auto-tour across top-level branches
  useEffect(() => {
    if (!presentationMode || nodes.length <= 1) return;
    const topBranches = nodes.filter((n) => n.depth === 1);
    if (topBranches.length === 0) return;
    let i = 0;
    const step = () => {
      const target = topBranches[i % topBranches.length]!;
      const idx = nodeIndexRef.current.get(target.id);
      if (idx !== undefined) {
        selectNode(target.id);
        const x = targetLayoutRef.current.xs[idx]!;
        const y = targetLayoutRef.current.ys[idx]!;
        const k = 1.05;
        flyToCamera({ x: viewportRef.current.w * 0.5 - x * k, y: viewportRef.current.h * 0.5 - y * k, k }, 650);
      }
      i++;
    };
    step();
    const timer = setInterval(step, 3200);
    return () => clearInterval(timer);
  }, [presentationMode, nodes, selectNode, flyToCamera]);

  // ── Hit-Testing ────────────────────────────────────────────────────────────
  const hitTestWorld = useCallback((wx: number, wy: number): number => {
    const curNodes = nodesRef.current;
    const pos = displayPosRef.current;
    const arcs = targetLayoutRef.current.arcs;

    if (layout === 'sunburst' && arcs && arcs.length >= curNodes.length * 4) {
      const dist = Math.hypot(wx, wy);
      let angle = Math.atan2(wy, wx);
      if (angle < -Math.PI * 0.5) angle += Math.PI * 2;
      for (let i = curNodes.length - 1; i >= 0; i--) {
        const innerR = arcs[i * 4]!;
        const outerR = arcs[i * 4 + 1]!;
        const a0 = arcs[i * 4 + 2]!;
        const a1 = arcs[i * 4 + 3]!;
        if (dist >= innerR && dist <= outerR && angle >= a0 && angle <= a1) {
          return i;
        }
      }
      return -1;
    }

    for (let i = curNodes.length - 1; i >= 0; i--) {
      const cx = pos.xs[i]!;
      const cy = pos.ys[i]!;
      const hw = pos.ws[i]! * 0.5 + 4;
      const hh = pos.hs[i]! * 0.5 + 4;
      if (wx >= cx - hw && wx <= cx + hw && wy >= cy - hh && wy <= cy + hh) {
        return i;
      }
    }
    return -1;
  }, [layout]);

  // ── Export Handler ─────────────────────────────────────────────────────────
  const runExport = useCallback(
    (fmt: 'png' | 'svg' | 'markdown' | 'mermaid' | 'json') => {
      const rootNode = nodesRef.current[0];
      if (!rootNode) return;
      const baseName = rootNode.name.replace(/[^\w.-]+/g, '_') || 'project-tree';

      if (fmt === 'png') {
        const srcCanvas = canvasRef.current;
        if (!srcCanvas) return;
        const out = document.createElement('canvas');
        out.width = srcCanvas.width * Math.min(2, exportScale / 2 + 0.5);
        out.height = srcCanvas.height * Math.min(2, exportScale / 2 + 0.5);
        const octx = out.getContext('2d');
        if (!octx) return;
        octx.fillStyle = paletteRef.current.background;
        octx.fillRect(0, 0, out.width, out.height);
        octx.drawImage(srcCanvas, 0, 0, out.width, out.height);
        if (exportIncludeLegend) {
          octx.fillStyle = paletteRef.current.label;
          octx.font = '600 14px system-ui, sans-serif';
          octx.fillText(`Explorer Visualizer — ${rootNode.name} (${nodesRef.current.length} nodes)`, 16, 26);
        }
        out.toBlob((blob) => {
          if (blob) {
            downloadBlob(blob, `${baseName}-tree.png`);
            toast.success(t('Exported PNG tree image'));
          }
        }, 'image/png');
        return;
      }

      if (fmt === 'svg') {
        const svg = exportTreeAsSvg(nodesRef.current, targetLayoutRef.current, paletteRef.current, exportIncludeLegend);
        downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `${baseName}-tree.svg`);
        toast.success(t('Exported SVG diagram'));
        return;
      }

      if (fmt === 'markdown') {
        const md = exportTreeAsMarkdown(nodesRef.current, rootNode.id);
        void copyTextToClipboard(md);
        toast.success(t('Copied tree as Markdown'));
        return;
      }

      if (fmt === 'mermaid') {
        const mmd = exportTreeAsMermaid(nodesRef.current);
        void copyTextToClipboard(mmd);
        toast.success(t('Copied Mermaid diagram'));
        return;
      }

      const json = exportTreeAsJson(nodesRef.current, rootNode.id);
      downloadBlob(new Blob([json], { type: 'application/json' }), `${baseName}-tree.json`);
      toast.success(t('Exported JSON tree'));
    },
    [exportIncludeLegend, exportScale],
  );

  const lastExportNonceRef = useRef(exportNonce);
  useEffect(() => {
    if (exportNonce === lastExportNonceRef.current) return;
    lastExportNonceRef.current = exportNonce;
    runExport(exportFormatOverride ?? defaultExportFmt);
  }, [exportNonce, exportFormatOverride, defaultExportFmt, runExport]);

  // ── Canvas 2D On-Demand Renderer ───────────────────────────────────────────
  useEffect(() => {
    if (listMode) return;
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const rect = stage.getBoundingClientRect();
      const w = Math.max(100, Math.round(rect.width));
      const h = Math.max(100, Math.round(rect.height));
      viewportRef.current = { w, h };
      const dpr = Math.min(dprCap, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      dirtyRef.current = true;
      scheduleDraw();
    };

    const drawMinimap = (w: number, h: number, cam: VizCamera, p: VizPalette) => {
      const mc = minimapCanvasRef.current;
      if (!mc) return;
      const mctx = mc.getContext('2d');
      if (!mctx) return;
      const mw = mc.width;
      const mh = mc.height;
      mctx.clearRect(0, 0, mw, mh);
      mctx.fillStyle = p.minimapBg;
      mctx.fillRect(0, 0, mw, mh);

      const b = targetLayoutRef.current;
      const bw = Math.max(1, b.maxX - b.minX);
      const bh = Math.max(1, b.maxY - b.minY);
      const scale = Math.min((mw - 12) / bw, (mh - 12) / bh);
      const ox = (mw - bw * scale) * 0.5 - b.minX * scale;
      const oy = (mh - bh * scale) * 0.5 - b.minY * scale;

      const curNodes = nodesRef.current;
      const pos = displayPosRef.current;
      for (let i = 0; i < curNodes.length; i++) {
        const n = curNodes[i]!;
        const x = pos.xs[i]! * scale + ox;
        const y = pos.ys[i]! * scale + oy;
        mctx.fillStyle = n.flags.matched ? p.nodeHighlight : n.isDir ? p.accent : p.labelMuted;
        mctx.globalAlpha = n.flags.faded ? 0.25 : 0.85;
        mctx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
      }
      mctx.globalAlpha = 1;

      const vx = (-cam.x / cam.k) * scale + ox;
      const vy = (-cam.y / cam.k) * scale + oy;
      const vw = (w / cam.k) * scale;
      const vh = (h / cam.k) * scale;
      mctx.strokeStyle = p.minimapViewport;
      mctx.lineWidth = 1.4;
      mctx.strokeRect(vx, vy, vw, vh);
    };

    const renderFrame = (now: number) => {
      rafRef.current = null;
      if (pauseInBg && document.hidden) return;

      let keepAnimating = false;

      // Advance layout tween
      if (tweenStartRef.current) {
        const tRaw = Math.min(1, (now - tweenBeginTsRef.current) / Math.max(1, tweenDurRef.current));
        const ease = 1 - Math.pow(1 - tRaw, 3);
        const st = tweenStartRef.current;
        const tg = targetLayoutRef.current;
        const dp = displayPosRef.current;
        const len = Math.min(dp.xs.length, tg.xs.length, st.xs.length);
        for (let i = 0; i < len; i++) {
          dp.xs[i] = st.xs[i]! + (tg.xs[i]! - st.xs[i]!) * ease;
          dp.ys[i] = st.ys[i]! + (tg.ys[i]! - st.ys[i]!) * ease;
          dp.ws[i] = st.ws[i]! + (tg.ws[i]! - st.ws[i]!) * ease;
          dp.hs[i] = st.hs[i]! + (tg.hs[i]! - st.hs[i]!) * ease;
        }
        if (tRaw >= 1) tweenStartRef.current = null;
        else keepAnimating = true;
      }

      // Advance camera fly animation
      if (flyAnimRef.current) {
        const f = flyAnimRef.current;
        const tRaw = Math.min(1, (now - f.start) / Math.max(1, f.dur));
        const ease = 1 - Math.pow(1 - tRaw, 3);
        cameraRef.current = {
          x: f.from.x + (f.to.x - f.from.x) * ease,
          y: f.from.y + (f.to.y - f.from.y) * ease,
          k: f.from.k + (f.to.k - f.from.k) * ease,
        };
        if (tRaw >= 1) {
          flyAnimRef.current = null;
          setCamera(cameraRef.current, { recordHistory: true });
        } else {
          keepAnimating = true;
        }
      }

      // Advance pan inertia coasting
      if (inertiaRef.current) {
        const mom = inertiaRef.current;
        cameraRef.current = {
          ...cameraRef.current,
          x: cameraRef.current.x + mom.vx,
          y: cameraRef.current.y + mom.vy,
        };
        mom.vx *= 0.91;
        mom.vy *= 0.91;
        if (Math.hypot(mom.vx, mom.vy) < 0.35) {
          inertiaRef.current = null;
          setCamera(cameraRef.current, { recordHistory: true });
        } else {
          keepAnimating = true;
        }
      }

      const hasActiveFilter = filterQuery.trim().length > 0 || filterChip !== 'all';
      if (hasActiveFilter && animateWire && matchedIds.length > 0) {
        flowPhaseRef.current = (now * 0.04) % 16;
        keepAnimating = true;
      }

      const p = paletteRef.current;
      const cam = cameraRef.current;
      const { w, h } = viewportRef.current;
      const dpr = Math.min(dprCap, window.devicePixelRatio || 1);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = p.background;
      ctx.fillRect(0, 0, w, h);

      ctx.translate(cam.x, cam.y);
      ctx.scale(cam.k, cam.k);

      const curNodes = nodesRef.current;
      const pos = displayPosRef.current;
      const idxMap = nodeIndexRef.current;
      const arcs = targetLayoutRef.current.arcs;

      // Viewport culling bounds in world space
      const vMinX = -cam.x / cam.k - 140;
      const vMinY = -cam.y / cam.k - 90;
      const vMaxX = (w - cam.x) / cam.k + 140;
      const vMaxY = (h - cam.y) / cam.k + 90;

      const fontSize = density === 'compact' ? 11 : density === 'spacious' ? 13 : 12;
      const nowMs = Date.now();
      const recentWindowMs = recentDays * 86400000;

      const getNodeAccent = (n: VizNode): string => {
        if (n.hidden) return p.hiddenFile;
        if (colorBy === 'git') {
          if (n.gitColor) return n.gitColor;
          return p.labelMuted;
        }
        if (colorBy === 'diagnostics') {
          if (n.diagColor) return n.diagColor;
          return p.labelMuted;
        }
        if (colorBy === 'size') {
          return interpolateHeat(Math.sqrt(n.size / Math.max(1, maxFileSize)), p);
        }
        if (colorBy === 'mtime') {
          if (!n.mtime) return p.labelMuted;
          const age = Math.max(0, nowMs - n.mtime);
          return interpolateHeat(1 - Math.min(1, age / recentWindowMs), p);
        }
        if (colorBy === 'open') {
          return n.flags.open ? p.accent : p.labelMuted;
        }
        if (colorBy === 'bookmarks') {
          return n.flags.bookmarked ? p.gitModified : p.labelMuted;
        }
        if (colorBy === 'depth') {
          return interpolateHeat(Math.min(1, n.depth / 7), p);
        }
        return computeExtAccent(n.ext, n.isDir, p);
      };

      // ── Helper: Draw floating drag ghost & drop badge in screen space ──────
      const drawDragOverlay = () => {
        const drag = dragStateRef.current;
        if (!drag) return;
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const label = drag.targetValid && drag.targetIdx >= 0
          ? `Move "${drag.srcName}" → ${curNodes[drag.targetIdx]?.name ?? ''}`
          : `Move "${drag.srcName}"`;
        ctx.font = '600 11px system-ui, -apple-system, sans-serif';
        const tw = Math.min(240, ctx.measureText(label).width + 20);
        const gx = Math.max(8, Math.min(w - tw - 8, drag.curX + 12));
        const gy = Math.max(8, Math.min(h - 32, drag.curY + 12));
        drawRoundedRect(ctx, gx, gy, tw, 24, 6);
        ctx.fillStyle = p.nodeDir;
        ctx.globalAlpha = 0.94;
        ctx.fill();
        ctx.strokeStyle = drag.targetValid ? p.accent : p.nodeBorder;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = drag.targetValid ? p.labelBright : p.label;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(truncateText(ctx, label, tw - 16), gx + 10, gy + 12);
        ctx.restore();
      };

      // ── Sunburst Rendering (Google Maps-style zoom-adaptive detail) ────────
      if (layout === 'sunburst' && arcs && arcs.length >= curNodes.length * 4) {
        const activeDrag = dragStateRef.current;
        const screenBaseFont = Math.max(9.5, Math.min(13, 10 + Math.log2(Math.max(1, cam.k)) * 0.9));
        const screenSubFont = Math.max(8.5, screenBaseFont - 2);
        const hairline = Math.max(0.35, 0.9 / cam.k);

        // Pass 1: Slice geometry
        for (let i = 0; i < curNodes.length; i++) {
          const n = curNodes[i]!;
          const innerR = arcs[i * 4]!;
          const outerR = arcs[i * 4 + 1]!;
          const a0 = arcs[i * 4 + 2]!;
          const a1 = arcs[i * 4 + 3]!;
          const span = a1 - a0;
          // Cull slices narrower than ~0.7px in screen space so deep zoom stays crisp
          if (span * outerR * cam.k < 0.7) continue;

          const isDropTarget = Boolean(activeDrag && activeDrag.targetIdx === i && activeDrag.targetValid);
          const isDragSource = Boolean(activeDrag && activeDrag.srcId === n.id);
          const dim = isDragSource || n.flags.faded || (hasActiveFilter && dimOthers && !n.flags.onMatchPath);
          ctx.globalAlpha = isDragSource ? 0.35 : dim ? fadedOpacity : 1;
          ctx.beginPath();
          ctx.arc(0, 0, outerR, a0, a1);
          if (innerR > 0) ctx.arc(0, 0, innerR, a1, a0, true);
          ctx.closePath();

          ctx.fillStyle = isDropTarget
            ? p.accent
            : n.flags.matched
              ? p.nodeHighlight
              : n.isDir
                ? p.nodeDir
                : getNodeAccent(n);
          ctx.fill();

          if (isDropTarget) {
            ctx.save();
            ctx.globalAlpha = 1;
            ctx.strokeStyle = p.labelBright;
            ctx.lineWidth = 2.4 / cam.k;
            ctx.setLineDash([5 / cam.k, 3 / cam.k]);
            ctx.stroke();
            ctx.restore();
          } else {
            ctx.strokeStyle = n.flags.selected ? p.nodeSelected : n.hidden ? p.hiddenFile : p.background;
            ctx.lineWidth = n.flags.selected ? Math.max(1.2, 2.2 / cam.k) : hairline;
            ctx.stroke();
          }
        }

        // Pass 2: Screen-space crisp labels that progressively fade in as you zoom
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        for (let i = 0; i < curNodes.length; i++) {
          const n = curNodes[i]!;
          const innerR = arcs[i * 4]!;
          const outerR = arcs[i * 4 + 1]!;
          const a0 = arcs[i * 4 + 2]!;
          const a1 = arcs[i * 4 + 3]!;
          const span = a1 - a0;
          const midR = (innerR + outerR) * 0.5;
          const thickPx = (outerR - innerR) * cam.k;
          const arcPx = span * midR * cam.k;

          if (i === 0 && innerR === 0) {
            const diamPx = outerR * 2 * cam.k;
            if (diamPx < 28) continue;
            const sx = cam.x;
            const sy = cam.y;
            if (sx < -60 || sx > w + 60 || sy < -60 || sy > h + 60) continue;
            ctx.globalAlpha = Math.min(1, (diamPx - 28) / 22);
            ctx.fillStyle = p.labelBright;
            ctx.font = `600 ${Math.min(14, screenBaseFont + 1)}px system-ui, -apple-system, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(truncateText(ctx, n.name, diamPx - 12), sx, sy);
            continue;
          }

          // Progressive reveal: smaller slices smoothly appear as zoom increases
          const minDim = Math.min(arcPx, thickPx);
          if (minDim < 13 || thickPx < 13 || arcPx < 14) continue;

          const midA = (a0 + a1) * 0.5;
          const sx = cam.x + Math.cos(midA) * midR * cam.k;
          const sy = cam.y + Math.sin(midA) * midR * cam.k;
          if (sx < -80 || sx > w + 80 || sy < -40 || sy > h + 40) continue;

          const isDragSource = Boolean(activeDrag && activeDrag.srcId === n.id);
          const dim = isDragSource || n.flags.faded || (hasActiveFilter && dimOthers && !n.flags.onMatchPath);
          const revealAlpha = Math.min(1, Math.min((arcPx - 13) / 18, (thickPx - 12) / 12));
          ctx.globalAlpha = (dim ? fadedOpacity : 1) * revealAlpha;

          ctx.save();
          ctx.translate(sx, sy);
          // Align label radially along the slice, flipping on the left half so text stays upright
          const normA = ((midA % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
          let angle = midA;
          if (normA > Math.PI * 0.5 && normA < Math.PI * 1.5) angle += Math.PI;
          ctx.rotate(angle);

          ctx.fillStyle = n.hidden ? p.hiddenFile : p.labelBright;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          const showMeta = cam.k >= 1.3 && thickPx >= 42 && arcPx >= 32 && (n.isDir ? n.childCount > 0 : n.size > 0);
          ctx.font = `${n.hidden ? 'italic ' : ''}${n.isDir ? '600 ' : ''}${screenBaseFont}px system-ui, -apple-system, sans-serif`;
          const maxLabelW = Math.max(18, thickPx - 10);
          ctx.fillText(truncateText(ctx, n.name, maxLabelW), 0, showMeta ? -screenBaseFont * 0.52 : 0);

          if (showMeta) {
            ctx.fillStyle = p.labelMuted;
            ctx.font = `${screenSubFont}px system-ui, -apple-system, sans-serif`;
            const metaText = n.isDir ? `${n.childCount} items` : formatBytes(n.size);
            ctx.fillText(truncateText(ctx, metaText, maxLabelW), 0, screenBaseFont * 0.58);
          }
          ctx.restore();
        }
        ctx.restore();

        ctx.globalAlpha = 1;
        ctx.restore();
        drawDragOverlay();
        drawMinimap(w, h, cam, p);
        dirtyRef.current = false;
        if (keepAnimating) scheduleDraw();
        return;
      }

      // ── Treemap Rendering ──────────────────────────────────────────────────
      if (layout === 'treemap') {
        for (let i = 0; i < curNodes.length; i++) {
          const n = curNodes[i]!;
          const cx = pos.xs[i]!;
          const cy = pos.ys[i]!;
          const nw = pos.ws[i]!;
          const nh = pos.hs[i]!;
          const x = cx - nw * 0.5;
          const y = cy - nh * 0.5;
          if (x + nw < vMinX || x > vMaxX || y + nh < vMinY || y > vMaxY) continue;

          const dim = n.flags.faded || (hasActiveFilter && dimOthers && !n.flags.onMatchPath);
          ctx.globalAlpha = dim ? fadedOpacity : 1;
          drawRoundedRect(ctx, x, y, nw, nh, 4);
          ctx.fillStyle = n.isDir ? p.nodeDir : p.node;
          ctx.fill();
          ctx.strokeStyle = n.flags.matched || n.flags.selected ? p.nodeHighlight : n.hidden ? p.hiddenFile : p.nodeBorder;
          ctx.lineWidth = n.flags.matched || n.flags.selected ? 2 : 1;
          if (n.hidden) ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);

          if (!n.isDir) {
            ctx.fillStyle = getNodeAccent(n);
            ctx.fillRect(x, y, 4, nh);
          }

          if (nw > 38 && nh > 16 && cam.k >= labelMinZoom * 0.7) {
            ctx.fillStyle = n.hidden ? p.hiddenFile : n.flags.matched ? p.labelBright : p.label;
            ctx.font = `${n.hidden ? 'italic ' : ''}${n.isDir ? '600 ' : ''}${fontSize - 1}px system-ui, sans-serif`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(truncateText(ctx, n.name, nw - 12), x + 7, y + 4);
          }
        }
        ctx.globalAlpha = 1;
        ctx.restore();
        drawMinimap(w, h, cam, p);
        dirtyRef.current = false;
        if (keepAnimating) scheduleDraw();
        return;
      }

      // ── 1. Draw Wires (node-link trees) ────────────────────────────────────
      for (let i = 0; i < curNodes.length; i++) {
        const n = curNodes[i]!;
        if (!n.parentId) continue;
        const pi = idxMap.get(n.parentId);
        if (pi === undefined) continue;

        const x1 = pos.xs[pi]!;
        const y1 = pos.ys[pi]!;
        const x2 = pos.xs[i]!;
        const y2 = pos.ys[i]!;

        const minX = Math.min(x1, x2);
        const maxX = Math.max(x1, x2);
        const minY = Math.min(y1, y2);
        const maxY = Math.max(y1, y2);
        if (maxX < vMinX || minX > vMaxX || maxY < vMinY || minY > vMaxY) continue;

        const onMatch = hasActiveFilter && n.flags.onMatchPath;
        const isFaded = n.flags.faded || (hasActiveFilter && dimOthers && !onMatch);

        ctx.save();
        ctx.globalAlpha = isFaded ? fadedOpacity : 1;
        ctx.strokeStyle = onMatch
          ? p.wireHighlight
          : n.hidden
            ? p.hiddenWire
            : isFaded
              ? p.wireFaded
              : p.wire;

        let lw = onMatch ? 2.2 : 1.25;
        if (wireThicknessBySize && n.size > 0) {
          lw += Math.min(2.6, Math.sqrt(n.size / Math.max(1, maxFileSize)) * 2.6);
        }
        ctx.lineWidth = lw;

        if (n.hidden) {
          ctx.setLineDash([4, 3]);
        } else if (onMatch && animateWire) {
          ctx.setLineDash([8, 6]);
          ctx.lineDashOffset = -flowPhaseRef.current;
        }

        ctx.beginPath();
        if (layout === 'indented') {
          const trunkX = x1 - pos.ws[pi]! * 0.5 + 10;
          const targetX = x2 - pos.ws[i]! * 0.5;
          ctx.moveTo(trunkX, y1 + pos.hs[pi]! * 0.5);
          ctx.lineTo(trunkX, y2);
          ctx.lineTo(targetX, y2);
        } else if (wireStyle === 'straight' || layout === 'radial') {
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
        } else if (wireStyle === 'elbow') {
          if (layout === 'tidyV') {
            const midY = (y1 + y2) * 0.5;
            ctx.moveTo(x1, y1);
            ctx.lineTo(x1, midY);
            ctx.lineTo(x2, midY);
            ctx.lineTo(x2, y2);
          } else {
            const midX = (x1 + x2) * 0.5;
            ctx.moveTo(x1, y1);
            ctx.lineTo(midX, y1);
            ctx.lineTo(midX, y2);
            ctx.lineTo(x2, y2);
          }
        } else {
          if (layout === 'tidyV') {
            const midY = (y1 + y2) * 0.5;
            ctx.moveTo(x1, y1);
            ctx.bezierCurveTo(x1, midY, x2, midY, x2, y2);
          } else {
            const midX = (x1 + x2) * 0.5;
            ctx.moveTo(x1, y1);
            ctx.bezierCurveTo(midX, y1, midX, y2, x2, y2);
          }
        }
        ctx.stroke();
        ctx.restore();
      }

      // ── 2. Draw Nodes (LOD by zoom!) ───────────────────────────────────────
      const drawLabels = cam.k >= labelMinZoom;
      const drawDetail = cam.k >= 1.25 && nodeShape === 'card';
      const activeHover = hoveredIdRef.current;

      for (let i = 0; i < curNodes.length; i++) {
        const n = curNodes[i]!;
        const cx = pos.xs[i]!;
        const cy = pos.ys[i]!;
        const nw = pos.ws[i]!;
        const nh = pos.hs[i]!;
        if (cx + nw < vMinX || cx - nw > vMaxX || cy + nh < vMinY || cy - nh > vMaxY) continue;

        const onMatch = hasActiveFilter && n.flags.onMatchPath;
        const isFaded = n.flags.faded || (hasActiveFilter && dimOthers && !onMatch && !n.flags.pinned);
        const accent = getNodeAccent(n);
        const isHovered = activeHover === n.id;

        ctx.save();
        const activeDrag = dragStateRef.current;
        const isDropTarget = Boolean(activeDrag && activeDrag.targetIdx === i && activeDrag.targetValid);
        const isDragSource = Boolean(activeDrag && activeDrag.srcId === n.id);
        ctx.globalAlpha = isDragSource ? 0.35 : isFaded ? fadedOpacity : 1;

        if (nodeShape === 'dot' || cam.k < 0.28) {
          const r = n.isDir ? 6.5 : 4.5;
          if (glowHighlight && (n.flags.matched || n.flags.selected || isDropTarget)) {
            ctx.shadowColor = isDropTarget ? p.accent : n.flags.matched ? p.nodeHighlight : p.nodeSelected;
            ctx.shadowBlur = 12;
          }
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = isDropTarget ? p.accent : n.flags.matched ? p.nodeHighlight : n.hidden ? p.hiddenFile : accent;
          ctx.fill();
          if (n.flags.selected || isDropTarget) {
            ctx.strokeStyle = p.labelBright;
            ctx.lineWidth = 2;
            ctx.stroke();
          }
          ctx.restore();
          continue;
        }

        const x = cx - nw * 0.5;
        const y = cy - nh * 0.5;
        const radius = nodeShape === 'pill' ? nh * 0.5 : 7;

        if (glowHighlight && (n.flags.matched || n.flags.selected || isHovered || isDropTarget)) {
          ctx.shadowColor = isDropTarget ? p.accent : n.flags.matched ? p.nodeHighlight : p.nodeSelected;
          ctx.shadowBlur = isDropTarget ? 16 : n.flags.matched ? 14 : 9;
        }

        drawRoundedRect(ctx, x, y, nw, nh, radius);
        ctx.fillStyle = n.flags.isCluster ? p.cluster : n.isDir ? p.nodeDir : p.node;
        ctx.fill();
        ctx.shadowBlur = 0;

        ctx.strokeStyle = isDropTarget
          ? p.accent
          : n.flags.matched
            ? p.nodeHighlight
            : n.flags.selected
              ? p.nodeSelected
              : isHovered
                ? p.accent
                : n.hidden
                  ? p.hiddenFile
                  : p.nodeBorder;
        ctx.lineWidth = isDropTarget || n.flags.matched || n.flags.selected ? 2.2 : 1;
        if (isDropTarget || n.hidden || n.flags.isCluster) ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        if (showIcons) {
          ctx.beginPath();
          if (n.isDir) {
            drawRoundedRect(ctx, x + 9, cy - 4.5, 10, 9, 2);
          } else {
            ctx.arc(x + 13, cy, 4, 0, Math.PI * 2);
          }
          ctx.fillStyle = n.flags.matched ? p.nodeHighlight : accent;
          ctx.fill();
        }

        if (drawLabels || n.flags.pinned || n.flags.matched || n.flags.selected) {
          const textX = x + (showIcons ? 24 : 10);
          const badgeSpace = (n.gitBadge || n.diagBadge ? 18 : 0) + (n.flags.open ? 10 : 0) + (n.isDir && n.flags.collapsed ? 14 : 0);
          const label = n.flags.isCluster && n.clusterCount ? `${n.name} (+${n.clusterCount})` : n.name;
          ctx.fillStyle = n.hidden ? p.hiddenFile : n.flags.matched ? p.labelBright : p.label;
          ctx.font = `${n.hidden ? 'italic ' : ''}${n.isDir ? '600 ' : ''}${fontSize}px system-ui, -apple-system, sans-serif`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const textY = drawDetail && !n.isDir && n.size > 0 ? cy - 5 : cy;
          ctx.fillText(truncateText(ctx, label, nw - (textX - x) - badgeSpace - 8), textX, textY);

          if (drawDetail && !n.isDir && n.size > 0) {
            ctx.fillStyle = p.labelMuted;
            ctx.font = `10px system-ui, sans-serif`;
            ctx.fillText(formatBytes(n.size), textX, cy + 7);
          }
        }

        // Trailing state indicators (open dot, git/diag badge, bookmark star)
        let rx = x + nw - 9;
        if (n.flags.collapsed && n.isDir) {
          ctx.fillStyle = p.labelMuted;
          ctx.font = '700 10px system-ui, sans-serif';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(n.clusterCount ? `+${n.clusterCount}` : '▸', rx, cy);
          rx -= n.clusterCount ? 22 : 12;
        }
        const badge = n.diagBadge || n.gitBadge;
        if (badge) {
          ctx.fillStyle = n.diagColor || n.gitColor || p.gitModified;
          ctx.font = '700 10px system-ui, sans-serif';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(badge.slice(0, 1), rx, cy);
          rx -= 12;
        }
        if (n.flags.open) {
          ctx.beginPath();
          ctx.arc(rx - 2, cy, 3, 0, Math.PI * 2);
          ctx.fillStyle = p.accent;
          ctx.fill();
          rx -= 10;
        }
        if (n.flags.bookmarked || n.flags.pinned) {
          ctx.fillStyle = n.flags.pinned ? p.accent : p.gitModified;
          ctx.font = '10px system-ui, sans-serif';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(n.flags.pinned ? '●' : '★', rx, cy);
        }

        ctx.restore();
      }

      ctx.restore();
      drawDragOverlay();
      drawMinimap(w, h, cam, p);
      dirtyRef.current = false;
      if (keepAnimating) scheduleDraw();
    };

    const scheduleDraw = () => {
      if (rafRef.current !== null) return;
      if (pauseInBg && document.hidden) return;
      rafRef.current = window.requestAnimationFrame(renderFrame);
    };
    scheduleDrawRef.current = scheduleDraw;

    const ro = new ResizeObserver(resize);
    ro.observe(stage);
    resize();

    const onVis = () => {
      if (!document.hidden && dirtyRef.current) scheduleDraw();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      scheduleDrawRef.current = null;
    };
  }, [
    listMode,
    dprCap,
    pauseInBg,
    layout,
    wireStyle,
    wireThicknessBySize,
    nodeShape,
    showIcons,
    labelMinZoom,
    fadedOpacity,
    glowHighlight,
    density,
    colorBy,
    recentDays,
    maxFileSize,
    filterQuery,
    filterChip,
    dimOthers,
    animateWire,
    matchedIds.length,
    setCamera,
  ]);

  // Trigger redraw whenever visual props change
  useEffect(() => {
    dirtyRef.current = true;
    scheduleDrawRef.current?.();
  }, [nodes, palette, selectedId, layout, colorBy, showHidden, filterQuery, filterChip]);

  // ── Node Context Menu (REUSES openContextMenuWithExtras!) ──────────────────
  const openNodeContextMenu = useCallback(
    (clientX: number, clientY: number, nodeIdx: number) => {
      const node = nodesRef.current[nodeIdx];
      if (!node || !effectiveRoot) return;
      if (useHaptic) haptic('medium');
      selectNode(node.id);

      const fileStat: FileStat = {
        name: node.name,
        path: node.id,
        isDirectory: node.isDir,
        size: node.size || undefined,
        mtime: node.mtime || undefined,
        isVirtualGit: node.isVirtualGit,
      };
      const parentPath = node.parentId || effectiveRoot;

      const vizGroup: MenuGroup = {
        options: [
          { type: 'separator', id: 'viz-sep-top' },
          {
            id: 'viz-focus-branch',
            label: isolateRoot === node.id ? t('Exit Focus Branch') : t('Focus / Set as Root'),
            icon: 'target',
            disabled: !node.isDir,
            onClick: () => setIsolateRoot(isolateRoot === node.id ? null : node.id),
          },
          {
            id: 'viz-fade-branch',
            label: node.flags.faded ? t('Unfade Branch') : t('Fade Branch'),
            icon: 'eye-closed',
            onClick: () => toggleFaded(node.id),
          },
          ...(node.isDir
            ? [
                {
                  id: 'viz-toggle-collapse',
                  label: node.flags.collapsed ? t('Expand Folder') : t('Collapse Folder'),
                  icon: node.flags.collapsed ? 'expand-all' : 'collapse-all',
                  onClick: () => {
                    if (node.ignored) {
                      expandIgnoredDir(node.id);
                      void loadDirIntoStore(node.id);
                    } else {
                      toggleCollapsed(node.id);
                      if (node.flags.collapsed && !node.isLoaded) void loadDirIntoStore(node.id);
                    }
                  },
                },
                {
                  id: 'viz-collapse-below',
                  label: t('Collapse All Below'),
                  icon: 'collapse-all',
                  onClick: () => {
                    const next = { ...collapsed };
                    const prefix = `${node.id}/`;
                    for (const n of nodesRef.current) {
                      if (n.isDir && (n.id === node.id || n.id.startsWith(prefix))) next[n.id] = true;
                    }
                    setCollapsedMap(next);
                  },
                },
              ]
            : []),
          {
            id: 'viz-pin-node',
            label: node.flags.pinned ? t('Unpin Node') : t('Pin Node'),
            icon: 'pin',
            onClick: () => togglePinned(node.id),
          },
          {
            id: 'viz-center-here',
            label: t('Center Here'),
            icon: 'compass',
            onClick: () => {
              const x = targetLayoutRef.current.xs[nodeIdx]!;
              const y = targetLayoutRef.current.ys[nodeIdx]!;
              const k = Math.max(0.85, cameraRef.current.k);
              flyToCamera({ x: viewportRef.current.w * 0.5 - x * k, y: viewportRef.current.h * 0.5 - y * k, k }, 240);
            },
          },
          {
            id: 'viz-reveal-explorer',
            label: t('Reveal in Explorer'),
            icon: 'files',
            onClick: () => {
              useExplorerStore.getState().setSelectedItem({ path: node.id, isDirectory: node.isDir });
              void commands.executeCommand('workbench.view.explorer');
            },
          },
        ],
      };

      openContextMenuWithExtras(clientX, clientY, fileStat, parentPath, [vizGroup]);
    },
    [
      effectiveRoot,
      useHaptic,
      selectNode,
      isolateRoot,
      setIsolateRoot,
      toggleFaded,
      toggleCollapsed,
      expandIgnoredDir,
      loadDirIntoStore,
      collapsed,
      setCollapsedMap,
      togglePinned,
      flyToCamera,
      openContextMenuWithExtras,
    ],
  );

  // Empty canvas context menu
  const openCanvasContextMenu = useCallback(
    (clientX: number, clientY: number) => {
      const items: MenuItem[] = [
        {
          id: 'viz-canvas-fit',
          label: t('Fit View'),
          icon: 'screen-full',
          onClick: () => requestFit(),
        },
        {
          id: 'viz-canvas-hidden',
          label: showHidden ? t('Hide Hidden Files') : t('Show Hidden Files'),
          icon: showHidden ? 'eye-closed' : 'eye',
          onClick: () => toggleShowHidden(),
        },
        {
          id: 'viz-canvas-layout',
          label: t('Layout'),
          icon: 'symbol-structure',
          children: (Object.keys(LAYOUT_LABELS) as VizLayoutMode[]).map((mode) => ({
            id: `viz-l-${mode}`,
            label: LAYOUT_LABELS[mode],
            checked: layout === mode,
            onClick: () => {
              setLayout(mode);
              requestFit();
            },
          })),
        },
        {
          id: 'viz-canvas-color',
          label: t('Color By'),
          icon: 'symbol-color',
          children: (Object.keys(COLOR_LABELS) as VizColorBy[]).map((cb) => ({
            id: `viz-c-${cb}`,
            label: COLOR_LABELS[cb],
            checked: colorBy === cb,
            onClick: () => setColorBy(cb),
          })),
        },
        { type: 'separator', id: 'viz-c-sep' },
        {
          id: 'viz-canvas-refresh',
          label: t('Refresh'),
          icon: 'refresh',
          onClick: () => void triggerManualRefresh(false),
        },
        {
          id: 'viz-canvas-export',
          label: t('Export PNG'),
          icon: 'export',
          onClick: () => runExport('png'),
        },
        {
          id: 'viz-canvas-settings',
          label: t('Explorer Visualizer Settings'),
          icon: 'settings-gear',
          onClick: () => void commands.executeCommand('workbench.action.openSettings', 'explorerVisualizer'),
        },
      ];
      useMenuStore.getState().openMenuDirect(clientX, clientY, items);
    },
    [showHidden, toggleShowHidden, layout, setLayout, requestFit, colorBy, setColorBy, triggerManualRefresh, runExport],
  );

  // ── mscode Section Menu Handlers (stopPropagation prevents MainLayout closeMenu!) ──
  const openLayoutMenu = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      const anchor = rectToMenuAnchor(e.currentTarget.getBoundingClientRect());
      const x = anchor?.left ?? e.clientX;
      const y = anchor?.bottom ?? e.clientY;
      const items: MenuItem[] = (Object.keys(LAYOUT_LABELS) as VizLayoutMode[]).map((mode) => ({
        id: `viz-tb-layout-${mode}`,
        label: LAYOUT_LABELS[mode],
        checked: layout === mode,
        onClick: () => {
          setLayout(mode);
          requestFit();
        },
      }));
      useMenuStore.getState().openMenuDirect(x, y, items, 'top-left', { anchorRect: anchor });
    },
    [layout, setLayout, requestFit],
  );

  const openFilterModeMenu = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      const anchor = rectToMenuAnchor(e.currentTarget.getBoundingClientRect());
      const x = anchor?.right ?? e.clientX;
      const y = anchor?.bottom ?? e.clientY;
      const modes: Array<{ id: VizFilterMode; label: string }> = [
        { id: 'fuzzy', label: 'Fuzzy' },
        { id: 'substring', label: 'Exact' },
        { id: 'glob', label: 'Glob' },
      ];
      useMenuStore.getState().openMenuDirect(
        x,
        y,
        modes.map((m) => ({
          id: `viz-fmode-${m.id}`,
          label: m.label,
          checked: filterMode === m.id,
          onClick: () => setFilterMode(m.id),
        })),
        'top-right',
        { anchorRect: anchor },
      );
    },
    [filterMode, setFilterMode],
  );

  // Header overflow `⋯` menu — houses secondary toolbar actions so only 5 stay inline
  const openHeaderMenu = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      const anchor = rectToMenuAnchor(
        (e.currentTarget instanceof Element ? e.currentTarget.getBoundingClientRect() : undefined) ??
          moreBtnRef.current?.getBoundingClientRect(),
      );
      const x = (anchor?.right ?? window.innerWidth - 16) - 220;
      const y = anchor?.top ?? 48;

      const items: MenuItem[] = [
        {
          id: 'viz-open-host',
          label: t('Open in'),
          icon: 'layout',
          children: [
            {
              id: 'viz-host-sidebar',
              label: t('Sidebar'),
              checked: host === 'sidebar',
              onClick: () => void commands.executeCommand('explorerVisualizer.openInSidebar'),
            },
            {
              id: 'viz-host-tab',
              label: t('Editor Tab'),
              checked: host === 'tab',
              onClick: () => void commands.executeCommand('explorerVisualizer.openInTab'),
            },
            {
              id: 'viz-host-modal',
              label: t('Modal Sheet'),
              checked: host === 'modal',
              onClick: () => void commands.executeCommand('explorerVisualizer.openInModal'),
            },
          ],
        },
        ...(folders.length >= 2
          ? [
              {
                id: 'viz-h-root',
                label: t('Workspace Root'),
                icon: 'root-folder',
                children: folders.map((f) => {
                  const norm = normalizeExplorerPath(f.uri);
                  return {
                    id: `viz-root-${norm}`,
                    label: f.name,
                    checked: effectiveRoot === norm,
                    onClick: () => setActiveRootOverride(norm),
                  };
                }),
              },
            ]
          : []),
        {
          id: 'viz-h-color',
          label: t('Color By'),
          icon: 'symbol-color',
          children: (Object.keys(COLOR_LABELS) as VizColorBy[]).map((cb) => ({
            id: `viz-h-cb-${cb}`,
            label: COLOR_LABELS[cb],
            checked: colorBy === cb,
            onClick: () => setColorBy(cb),
          })),
        },
        {
          id: 'viz-h-center-active',
          label: t('Center on Active File'),
          icon: 'target',
          onClick: () => {
            const active = tabs.find((tab) => tab.id === activeTabId)?.filePath;
            if (active) useVisualizerStore.getState().requestCenterPath(active);
            else requestFit();
          },
        },
        {
          id: 'viz-h-cam-nav',
          label: t('Camera History'),
          icon: 'history',
          children: [
            {
              id: 'viz-h-cam-back',
              label: t('Previous View'),
              icon: 'arrow-left',
              disabled: cameraHistoryIndex <= 0,
              onClick: () => goBackCamera(),
            },
            {
              id: 'viz-h-cam-fwd',
              label: t('Next View'),
              icon: 'arrow-right',
              disabled: cameraHistoryIndex >= cameraHistoryLen - 1,
              onClick: () => goForwardCamera(),
            },
          ],
        },
        { type: 'separator', id: 'viz-h-sep1' },
        {
          id: 'viz-h-hidden',
          label: showHidden ? t('Hide Hidden Files') : t('Show Hidden Files'),
          icon: showHidden ? 'eye-closed' : 'eye',
          checked: showHidden,
          onClick: () => toggleShowHidden(),
        },
        {
          id: 'viz-h-drag-move',
          label: t('Drag & Drop Move (Mouse)'),
          icon: 'move',
          checked: dragMoveEnabled,
          onClick: () => useSettingsStore.getState().updateSetting('explorerVisualizer.dragMove', !dragMoveEnabled),
        },
        {
          id: 'viz-h-open-only',
          label: t('Show Only Open File Paths'),
          icon: 'files',
          checked: openPathsOnly,
          onClick: () => toggleOpenPathsOnly(),
        },
        {
          id: 'viz-h-list',
          label: listMode ? t('Canvas Mode') : t('List Mode (Accessible)'),
          icon: listMode ? 'type-hierarchy' : 'list-tree',
          onClick: () => setListMode(!listMode),
        },
        {
          id: 'viz-h-tour',
          label: presentationMode ? t('Stop Presentation Tour') : t('Presentation Tour'),
          icon: 'play',
          onClick: () => setPresentationMode(!presentationMode),
        },
        {
          id: 'viz-h-clear-fade',
          label: t('Clear Faded Branches'),
          icon: 'eye',
          disabled: Object.keys(faded).length === 0,
          onClick: () => clearFaded(),
        },
        { type: 'separator', id: 'viz-h-sep2' },
        {
          id: 'viz-h-saved',
          label: t('Saved Views…'),
          icon: 'bookmark',
          onClick: () => setSavedOpen((v) => !v),
        },
        {
          id: 'viz-h-export',
          label: t('Export'),
          icon: 'export',
          children: [
            { id: 'viz-exp-png', label: 'PNG Image', onClick: () => runExport('png') },
            { id: 'viz-exp-svg', label: 'SVG Vector', onClick: () => runExport('svg') },
            { id: 'viz-exp-md', label: 'Markdown Tree (Copy)', onClick: () => runExport('markdown') },
            { id: 'viz-exp-mmd', label: 'Mermaid Diagram (Copy)', onClick: () => runExport('mermaid') },
            { id: 'viz-exp-json', label: 'JSON Tree', onClick: () => runExport('json') },
          ],
        },
        {
          id: 'viz-h-hard-refresh',
          label: t('Hard Refresh & Re-index'),
          icon: 'refresh',
          onClick: () => void triggerManualRefresh(true),
        },
        {
          id: 'viz-h-settings',
          label: t('Extension Settings'),
          icon: 'settings-gear',
          onClick: () => void commands.executeCommand('workbench.action.openSettings', 'explorerVisualizer'),
        },
        {
          id: 'viz-h-reset',
          label: t('Reset View'),
          icon: 'discard',
          onClick: () => resetView(),
        },
      ];
      useMenuStore.getState().openMenuDirect(x, y, items, 'top-right', { anchorRect: anchor });
    },
    [
      host,
      folders,
      effectiveRoot,
      colorBy,
      setColorBy,
      tabs,
      activeTabId,
      requestFit,
      cameraHistoryIndex,
      cameraHistoryLen,
      goBackCamera,
      goForwardCamera,
      showHidden,
      toggleShowHidden,
      dragMoveEnabled,
      openPathsOnly,
      toggleOpenPathsOnly,
      listMode,
      setListMode,
      presentationMode,
      setPresentationMode,
      faded,
      clearFaded,
      runExport,
      triggerManualRefresh,
      resetView,
    ],
  );

  // ── Drag-and-Drop Move Execution (with validation, refresh & undo toast) ───
  const moveNodeToFolder = useCallback(
    async (srcNode: VizNode, targetFolder: VizNode) => {
      const srcPath = normalizeExplorerPath(srcNode.id);
      const destDir = normalizeExplorerPath(targetFolder.id);
      if (!srcPath || !destDir || !targetFolder.isDir) return;
      if (srcPath === destDir || destDir.startsWith(`${srcPath}/`) || srcNode.parentId === destDir) {
        return;
      }
      const destPath = normalizeExplorerPath(`${destDir}/${srcNode.name}`);
      if (destPath === srcPath) return;

      try {
        // Conflict check before renaming
        let exists = false;
        if (typeof fs.stat === 'function') {
          try {
            const st = await fs.stat(destPath);
            if (st) exists = true;
          } catch {
            exists = false;
          }
        }
        if (exists) {
          toast.error(t('"{0}" already exists in {1}.', srcNode.name, targetFolder.name));
          return;
        }

        await fs.rename(srcPath, destPath);
        if (useHaptic) haptic('medium');
        useExplorerStore.getState().triggerRefresh();
        void triggerManualRefresh(false);

        toast.success(t('Moved "{0}" to {1}', srcNode.name, targetFolder.name), {
          duration: 6000,
          action: {
            label: t('Undo'),
            onClick: () => {
              void (async () => {
                try {
                  await fs.rename(destPath, srcPath);
                  useExplorerStore.getState().triggerRefresh();
                  void triggerManualRefresh(false);
                  toast.success(t('Moved "{0}" back', srcNode.name));
                } catch (undoErr) {
                  console.error('[ExplorerVisualizer] Undo move failed:', undoErr);
                  toast.error(t('Could not undo move.'));
                }
              })();
            },
          },
        });
      } catch (err) {
        console.error('[ExplorerVisualizer] Move failed:', err);
        toast.error(t('Could not move "{0}".', srcNode.name));
      }
    },
    [triggerManualRefresh, useHaptic],
  );

  // ── Node Tap / Double-Tap Execution ────────────────────────────────────────
  const activateNode = useCallback(
    (idx: number, isDouble: boolean) => {
      const node = nodesRef.current[idx];
      if (!node) return;
      selectNode(node.id);
      setAnnouncement(`${node.name}${node.isDir ? ' folder' : ' file'}`);

      const action = isDouble ? doubleTapAction : tapAction;
      if (isDouble && action === 'zoom') {
        const x = targetLayoutRef.current.xs[idx]!;
        const y = targetLayoutRef.current.ys[idx]!;
        const k = Math.min(2.4, Math.max(1.25, cameraRef.current.k * 1.45));
        flyToCamera({ x: viewportRef.current.w * 0.5 - x * k, y: viewportRef.current.h * 0.5 - y * k, k }, 220);
        return;
      }

      if (node.isDir) {
        if (isDouble && action === 'open') {
          setIsolateRoot(isolateRoot === node.id ? null : node.id);
          return;
        }
        if (action === 'select' && !isDouble) return;
        if (node.ignored) {
          expandIgnoredDir(node.id);
          void loadDirIntoStore(node.id);
        } else if (depthLimit > 0 && node.depth >= depthLimit && !collapsed[node.id]) {
          // Folder is visually collapsed solely by depth limit; increase limit by 1 so it expands cleanly
          setDepthLimit(depthLimit + 1);
          if (!node.isLoaded) void loadDirIntoStore(node.id);
        } else {
          const willOpen = node.flags.collapsed;
          toggleCollapsed(node.id);
          if (willOpen && !node.isLoaded) void loadDirIntoStore(node.id);
        }
      } else if ((isDouble && action === 'open') || (!isDouble && action === 'open')) {
        handleFileClick({
          name: node.name,
          path: node.id,
          isDirectory: false,
          size: node.size || undefined,
          mtime: node.mtime || undefined,
        });
      }
    },
    [
      doubleTapAction,
      tapAction,
      selectNode,
      flyToCamera,
      isolateRoot,
      setIsolateRoot,
      expandIgnoredDir,
      loadDirIntoStore,
      depthLimit,
      collapsed,
      setDepthLimit,
      toggleCollapsed,
      handleFileClick,
    ],
  );

  // ── Touch / Pinch / Mouse Pan / Drag-Drop Move / Long-Press Gestures ───────
  useEffect(() => {
    if (listMode) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let pinchActive = false;
    let prevPinchDist = 1;
    let prevPinchMid = { x: 0, y: 0 };
    let panning = false;
    let panStart = { x: 0, y: 0 };
    let panLast = { x: 0, y: 0 };
    let panMoved = false;
    let panVel = { vx: 0, vy: 0 };
    let longPressTimer: ReturnType<typeof setTimeout> | null = null;
    let longPressFired = false;
    let lastTap = { ts: 0, idx: -1 };
    let lastTouchEndTs = 0;

    // Pending drag source when pressing directly on a non-root node (mouse)
    let pendingDragIdx = -1;
    let dragActive = false;

    const clearLP = () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };
    const cancelDrag = () => {
      const hadDrag = Boolean(dragStateRef.current);
      dragStateRef.current = null;
      dragActive = false;
      pendingDragIdx = -1;
      if (hadDrag) {
        setIsDraggingNode(false);
        dirtyRef.current = true;
        scheduleDrawRef.current?.();
      }
    };

    const isValidDropTarget = (srcIdx: number, targetIdx: number): boolean => {
      if (targetIdx < 0 || targetIdx === srcIdx) return false;
      const src = nodesRef.current[srcIdx];
      const tgt = nodesRef.current[targetIdx];
      if (!src || !tgt || !tgt.isDir || src.depth === 0) return false;
      if (tgt.id === src.parentId) return false;
      if (tgt.id.startsWith(`${src.id}/`)) return false;
      return true;
    };

    const updateDragHover = (localX: number, localY: number) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      drag.curX = localX;
      drag.curY = localY;
      const world = cameraScreenToWorld(localX, localY, cameraRef.current);
      const hit = hitTestWorld(world.x, world.y);
      drag.targetIdx = hit;
      drag.targetValid = isValidDropTarget(drag.srcIdx, hit);
      dirtyRef.current = true;
      scheduleDrawRef.current?.();
    };

    const finishDrag = () => {
      const drag = dragStateRef.current;
      cancelDrag();
      if (!drag || !drag.targetValid || drag.targetIdx < 0) return;
      const srcNode = nodesRef.current[drag.srcIdx];
      const targetNode = nodesRef.current[drag.targetIdx];
      if (srcNode && targetNode) {
        void moveNodeToFolder(srcNode, targetNode);
      }
    };

    const getLocal = (clientX: number, clientY: number) => {
      const r = canvas.getBoundingClientRect();
      return { x: clientX - r.left, y: clientY - r.top };
    };

    const getDistMid = (t1: Touch, t2: Touch) => {
      const p1 = getLocal(t1.clientX, t1.clientY);
      const p2 = getLocal(t2.clientX, t2.clientY);
      return {
        dist: Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
        mid: { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 },
      };
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      inertiaRef.current = null;
      flyAnimRef.current = null;
      const focal = getLocal(e.clientX, e.clientY);
      const scaleFactor = Math.exp(-e.deltaY * 0.0018 * wheelZoomSpeed);
      cameraRef.current = zoomCameraAtPoint(
        cameraRef.current,
        cameraRef.current.k * scaleFactor,
        focal.x,
        focal.y,
      );
      setCamera(cameraRef.current, { recordHistory: false });
      dirtyRef.current = true;
      scheduleDrawRef.current?.();
    };

    // Touch gestures: strictly pan, pinch-zoom, tap, double-tap, and long-press menu (no drag-to-move)
    const onTouchStart = (e: TouchEvent) => {
      inertiaRef.current = null;
      flyAnimRef.current = null;
      cancelDrag();
      if (e.touches.length >= 2) {
        e.preventDefault();
        e.stopPropagation();
        clearLP();
        pinchActive = true;
        panning = false;
        const { dist, mid } = getDistMid(e.touches[0]!, e.touches[1]!);
        prevPinchDist = dist;
        prevPinchMid = mid;
        return;
      }
      if (e.touches.length === 1) {
        const t = e.touches[0]!;
        const local = getLocal(t.clientX, t.clientY);
        // Reserve thin left edge for sidebar swipe-close when in sidebar host
        if (host === 'sidebar' && local.x < 14) return;
        e.stopPropagation();
        pinchActive = false;
        panning = true;
        panMoved = false;
        longPressFired = false;
        panStart = local;
        panLast = local;
        panVel = { vx: 0, vy: 0 };

        clearLP();
        longPressTimer = setTimeout(() => {
          longPressTimer = null;
          if (panMoved || pinchActive) return;
          longPressFired = true;
          const world = cameraScreenToWorld(local.x, local.y, cameraRef.current);
          const hit = hitTestWorld(world.x, world.y);
          if (hit >= 0) openNodeContextMenu(t.clientX, t.clientY, hit);
          else openCanvasContextMenu(t.clientX, t.clientY);
        }, longPressMs);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (pinchActive && e.touches.length >= 2) {
        e.preventDefault();
        e.stopPropagation();
        const { dist, mid } = getDistMid(e.touches[0]!, e.touches[1]!);
        const ratio = Math.pow(dist / prevPinchDist, pinchSensitivity);
        cameraRef.current = zoomCameraAtPoint(
          cameraRef.current,
          cameraRef.current.k * ratio,
          prevPinchMid.x,
          prevPinchMid.y,
          mid.x - prevPinchMid.x,
          mid.y - prevPinchMid.y,
        );
        prevPinchDist = dist;
        prevPinchMid = mid;
        dirtyRef.current = true;
        scheduleDrawRef.current?.();
        return;
      }
      if (panning && e.touches.length === 1) {
        e.preventDefault();
        e.stopPropagation();
        const t = e.touches[0]!;
        const local = getLocal(t.clientX, t.clientY);
        if (!panMoved && Math.hypot(local.x - panStart.x, local.y - panStart.y) > 8) {
          panMoved = true;
          clearLP();
        }
        if (panMoved) {
          const dx = local.x - panLast.x;
          const dy = local.y - panLast.y;
          panVel = { vx: dx, vy: dy };
          cameraRef.current = { ...cameraRef.current, x: cameraRef.current.x + dx, y: cameraRef.current.y + dy };
          dirtyRef.current = true;
          scheduleDrawRef.current?.();
        }
        panLast = local;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      lastTouchEndTs = Date.now();
      clearLP();
      cancelDrag();
      if (pinchActive && e.touches.length < 2) {
        pinchActive = false;
        setCamera(cameraRef.current, { recordHistory: true });
        return;
      }
      if (!panning) return;
      panning = false;
      if (longPressFired) return;
      if (panMoved) {
        if (useInertia && Math.hypot(panVel.vx, panVel.vy) > 2.2) {
          inertiaRef.current = { vx: panVel.vx, vy: panVel.vy };
          dirtyRef.current = true;
          scheduleDrawRef.current?.();
        } else {
          setCamera(cameraRef.current, { recordHistory: true });
        }
        return;
      }
      // Prevent browser from firing a trailing synthetic mousedown/mouseup double-toggle
      if (e.cancelable) e.preventDefault();
      const world = cameraScreenToWorld(panStart.x, panStart.y, cameraRef.current);
      const hit = hitTestWorld(world.x, world.y);
      if (hit >= 0) {
        const now = Date.now();
        const isDbl = lastTap.idx === hit && now - lastTap.ts < 320;
        lastTap = isDbl ? { ts: 0, idx: -1 } : { ts: now, idx: hit };
        activateNode(hit, isDbl);
      } else {
        selectNode(null);
      }
    };

    const onTouchCancel = () => {
      lastTouchEndTs = Date.now();
      clearLP();
      cancelDrag();
      panning = false;
      pinchActive = false;
      panMoved = false;
    };

    const onMouseDown = (e: MouseEvent) => {
      if (Date.now() - lastTouchEndTs < 550) return;
      if (e.button !== 0) return;
      inertiaRef.current = null;
      flyAnimRef.current = null;
      cancelDrag();
      panning = true;
      panMoved = false;
      const local = getLocal(e.clientX, e.clientY);
      panStart = local;
      panLast = local;
      panVel = { vx: 0, vy: 0 };

      const world = cameraScreenToWorld(local.x, local.y, cameraRef.current);
      const hit = hitTestWorld(world.x, world.y);
      if (dragMoveEnabled && hit >= 0 && (nodesRef.current[hit]?.depth ?? 0) > 0) {
        pendingDragIdx = hit;
      } else {
        pendingDragIdx = -1;
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (Date.now() - lastTouchEndTs < 550) return;
      // Keep closure flag synced if Escape or setting toggle cleared dragStateRef
      if (dragActive && !dragStateRef.current) {
        dragActive = false;
        pendingDragIdx = -1;
      }
      // Safety net: if primary button is no longer held, release panning/drag so ghost chip never sticks
      if (panning && (e.buttons & 1) === 0) {
        panning = false;
        cancelDrag();
        return;
      }
      const local = getLocal(e.clientX, e.clientY);
      if (panning) {
        if (!panMoved && Math.hypot(local.x - panStart.x, local.y - panStart.y) > 7) {
          panMoved = true;
          if (pendingDragIdx >= 0 && dragMoveEnabled) {
            const srcNode = nodesRef.current[pendingDragIdx];
            if (srcNode && srcNode.depth > 0) {
              dragActive = true;
              dragStateRef.current = {
                srcIdx: pendingDragIdx,
                srcId: srcNode.id,
                srcName: srcNode.name,
                srcIsDir: srcNode.isDir,
                curX: local.x,
                curY: local.y,
                targetIdx: -1,
                targetValid: false,
              };
              setIsDraggingNode(true);
            }
          }
        }
        if (dragActive) {
          updateDragHover(local.x, local.y);
          return;
        }
        if (panMoved) {
          const dx = local.x - panLast.x;
          const dy = local.y - panLast.y;
          panVel = { vx: dx, vy: dy };
          cameraRef.current = { ...cameraRef.current, x: cameraRef.current.x + dx, y: cameraRef.current.y + dy };
          dirtyRef.current = true;
          scheduleDrawRef.current?.();
        }
        panLast = local;
        return;
      }
      const world = cameraScreenToWorld(local.x, local.y, cameraRef.current);
      const hit = hitTestWorld(world.x, world.y);
      const nextHover = hit >= 0 ? nodesRef.current[hit]?.id ?? null : null;
      if (nextHover !== hoveredIdRef.current) {
        setHoveredNodeId(nextHover);
      }
    };

    const onMouseUp = () => {
      if (Date.now() - lastTouchEndTs < 550) return;
      if (!panning) {
        if (dragStateRef.current) cancelDrag();
        return;
      }
      panning = false;
      if (dragActive || dragStateRef.current) {
        finishDrag();
        return;
      }
      pendingDragIdx = -1;
      if (panMoved) {
        if (useInertia && Math.hypot(panVel.vx, panVel.vy) > 2.2) {
          inertiaRef.current = { vx: panVel.vx, vy: panVel.vy };
          dirtyRef.current = true;
          scheduleDrawRef.current?.();
        } else {
          setCamera(cameraRef.current, { recordHistory: true });
        }
        return;
      }
      const world = cameraScreenToWorld(panStart.x, panStart.y, cameraRef.current);
      const hit = hitTestWorld(world.x, world.y);
      if (hit >= 0) activateNode(hit, false);
      else selectNode(null);
    };

    const onWindowAbort = () => {
      clearLP();
      cancelDrag();
      panning = false;
      pinchActive = false;
    };

    const onVisibilityAbort = () => {
      if (document.hidden) onWindowAbort();
    };

    const onDoubleClick = (e: MouseEvent) => {
      if (Date.now() - lastTouchEndTs < 550) return;
      const local = getLocal(e.clientX, e.clientY);
      const world = cameraScreenToWorld(local.x, local.y, cameraRef.current);
      const hit = hitTestWorld(world.x, world.y);
      if (hit >= 0) activateNode(hit, true);
      else requestFit();
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      cancelDrag();
      panning = false;
      const local = getLocal(e.clientX, e.clientY);
      const world = cameraScreenToWorld(local.x, local.y, cameraRef.current);
      const hit = hitTestWorld(world.x, world.y);
      if (hit >= 0) openNodeContextMenu(e.clientX, e.clientY, hit);
      else openCanvasContextMenu(e.clientX, e.clientY);
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('touchstart', onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchend', onTouchEnd, { passive: false });
    canvas.addEventListener('touchcancel', onTouchCancel);
    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('blur', onWindowAbort);
    document.addEventListener('visibilitychange', onVisibilityAbort);
    canvas.addEventListener('dblclick', onDoubleClick);
    canvas.addEventListener('contextmenu', onContextMenu);

    return () => {
      clearLP();
      cancelDrag();
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchCancel);
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onWindowAbort);
      document.removeEventListener('visibilitychange', onVisibilityAbort);
      canvas.removeEventListener('dblclick', onDoubleClick);
      canvas.removeEventListener('contextmenu', onContextMenu);
    };
  }, [
    listMode,
    host,
    wheelZoomSpeed,
    pinchSensitivity,
    longPressMs,
    useInertia,
    dragMoveEnabled,
    hitTestWorld,
    setCamera,
    activateNode,
    selectNode,
    openNodeContextMenu,
    openCanvasContextMenu,
    requestFit,
    moveNodeToFolder,
  ]);

  // Minimap click/drag jumps camera smoothly
  const jumpFromMinimap = (clientX: number, clientY: number) => {
    const mc = minimapCanvasRef.current;
    if (!mc) return;
    const r = mc.getBoundingClientRect();
    const mx = clientX - r.left;
    const my = clientY - r.top;
    const b = targetLayoutRef.current;
    const bw = Math.max(1, b.maxX - b.minX);
    const bh = Math.max(1, b.maxY - b.minY);
    const scale = Math.min((mc.width - 12) / bw, (mc.height - 12) / bh);
    const ox = (mc.width - bw * scale) * 0.5 - b.minX * scale;
    const oy = (mc.height - bh * scale) * 0.5 - b.minY * scale;
    const wx = (mx - ox) / scale;
    const wy = (my - oy) / scale;
    const k = cameraRef.current.k;
    cameraRef.current = { x: viewportRef.current.w * 0.5 - wx * k, y: viewportRef.current.h * 0.5 - wy * k, k };
    setCamera(cameraRef.current, { recordHistory: true });
    dirtyRef.current = true;
    scheduleDrawRef.current?.();
  };

  // Keyboard navigation
  const onStageKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!keyboardNav || listMode) return;
    if (e.key === '/') {
      e.preventDefault();
      setFilterOpen(true);
      requestAnimationFrame(() => filterInputRef.current?.focus());
      return;
    }
    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      requestFit();
      return;
    }
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      cameraRef.current = zoomCameraAtPoint(cameraRef.current, cameraRef.current.k * 1.2, viewportRef.current.w * 0.5, viewportRef.current.h * 0.5);
      setCamera(cameraRef.current, { recordHistory: true });
      dirtyRef.current = true;
      scheduleDrawRef.current?.();
      return;
    }
    if (e.key === '-') {
      e.preventDefault();
      cameraRef.current = zoomCameraAtPoint(cameraRef.current, cameraRef.current.k / 1.2, viewportRef.current.w * 0.5, viewportRef.current.h * 0.5);
      setCamera(cameraRef.current, { recordHistory: true });
      dirtyRef.current = true;
      scheduleDrawRef.current?.();
      return;
    }
    if (e.key === 'Escape') {
      if (dragStateRef.current) {
        dragStateRef.current = null;
        setIsDraggingNode(false);
        dirtyRef.current = true;
        scheduleDrawRef.current?.();
      } else if (filterQuery) clearFilter();
      else if (isolateRoot) setIsolateRoot(null);
      else selectNode(null);
      return;
    }
    const curIdx = selectedId ? nodeIndexRef.current.get(selectedId) ?? 0 : 0;
    const curNode = nodesRef.current[curIdx];
    if (!curNode) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      activateNode(curIdx, true);
    } else if (e.key === ' ') {
      e.preventDefault();
      activateNode(curIdx, false);
    } else if (e.key === 'ArrowDown' && curIdx < nodesRef.current.length - 1) {
      e.preventDefault();
      selectNode(nodesRef.current[curIdx + 1]!.id);
    } else if (e.key === 'ArrowUp' && curIdx > 0) {
      e.preventDefault();
      selectNode(nodesRef.current[curIdx - 1]!.id);
    } else if (e.key === 'ArrowLeft' && curNode.parentId) {
      e.preventDefault();
      selectNode(curNode.parentId);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const firstChild = nodesRef.current.find((n) => n.parentId === curNode.id);
      if (firstChild) selectNode(firstChild.id);
    }
  };

  // Breadcrumb path segments for selected node
  const breadcrumbs = useMemo(() => {
    const targetId = selectedId || isolateRoot || effectiveRoot;
    if (!targetId) return [];
    const chain: VizNode[] = [];
    let cur: string | null = targetId;
    let guard = 0;
    while (cur && guard < 32) {
      const idx = nodeIndexById.get(cur);
      if (idx === undefined) break;
      chain.unshift(nodes[idx]!);
      cur = nodes[idx]!.parentId;
      guard++;
    }
    return chain;
  }, [selectedId, isolateRoot, effectiveRoot, nodeIndexById, nodes]);

  const inspectedNode = useMemo(() => {
    const id = host === 'sidebar' ? null : (hoveredNodeId || selectedId);
    if (!id) return null;
    const idx = nodeIndexById.get(id);
    return idx !== undefined ? nodes[idx]! : null;
  }, [host, hoveredNodeId, selectedId, nodeIndexById, nodes]);

  const showMinimap = minimapSetting === 'on' || (minimapSetting === 'auto' && host !== 'sidebar');

  if (!effectiveRoot) {
    return (
      <div className={`ms-viz-root ms-viz-root--${host}`}>
        <div className="ms-viz-empty">
          <Icon name="type-hierarchy" size={28} style={{ opacity: 0.5 }} />
          <div>{t('Open a folder to visualize its tree.')}</div>
        </div>
      </div>
    );
  }

  return (
    <div className={`ms-viz-root ms-viz-root--${host}`}>
      {/* Compact Toolbar (5 inline actions max; rest cleanly inside overflow ⋯ menu) */}
      <div className="ms-viz-toolbar" role="toolbar" aria-label={t('Explorer Visualizer toolbar')} onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className={`ms-viz-tool-btn${filterOpen || filterQuery ? ' is-active' : ''}`}
          title={t('Filter / Search (/)')}
          aria-label={t('Filter')}
          onClick={() => {
            const next = !filterOpen;
            setFilterOpen(next);
            if (next) requestAnimationFrame(() => filterInputRef.current?.focus());
          }}
        >
          <Icon name="search" size={14} />
        </button>

        <button
          type="button"
          className="ms-viz-dropdown-btn"
          title={t('Layout mode')}
          aria-label={t('Layout mode')}
          aria-haspopup="menu"
          onClick={openLayoutMenu}
        >
          <Icon name="symbol-structure" size={13} />
          <span className="ms-viz-dropdown-label">{LAYOUT_LABELS[layout]}</span>
          <Icon name="chevron-down" size={12} />
        </button>

        <div className="ms-viz-spacer" />

        <button
          type="button"
          className="ms-viz-tool-btn"
          title={t('Fit view (F)')}
          aria-label={t('Fit view')}
          onClick={requestFit}
        >
          <Icon name="screen-full" size={14} />
        </button>

        <button
          type="button"
          className="ms-viz-tool-btn"
          title={t('Refresh')}
          aria-label={t('Refresh')}
          onClick={() => void triggerManualRefresh(false)}
        >
          <Icon name="refresh" size={14} />
        </button>

        <button
          ref={moreBtnRef}
          type="button"
          className="ms-viz-tool-btn"
          title={t('More actions')}
          aria-label={t('More actions')}
          aria-haspopup="menu"
          onClick={openHeaderMenu}
        >
          <Icon name="ellipsis" size={14} />
        </button>
      </div>

      {/* Expandable Filter & Chips Bar */}
      {filterOpen && (
        <div className="ms-viz-filterbar" onClick={(e) => e.stopPropagation()}>
          <div className="ms-viz-filter-row">
            <input
              ref={filterInputRef}
              className="ms-viz-filter-input"
              type="text"
              value={filterQuery}
              placeholder={t('Filter files or folders…')}
              onChange={(e) => setFilterQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (e.shiftKey) prevMatch();
                  else nextMatch();
                } else if (e.key === 'Escape') {
                  clearFilter();
                }
              }}
            />
            <button
              type="button"
              className="ms-viz-dropdown-btn"
              aria-label={t('Filter mode')}
              aria-haspopup="menu"
              onClick={openFilterModeMenu}
            >
              <span className="ms-viz-dropdown-label">
                {filterMode === 'substring' ? 'Exact' : filterMode === 'glob' ? 'Glob' : 'Fuzzy'}
              </span>
              <Icon name="chevron-down" size={12} />
            </button>
            {matchCount > 0 && (
              <>
                <span className="ms-viz-match-count">
                  {activeMatchIndex + 1}/{matchCount}
                </span>
                <button type="button" className="ms-viz-tool-btn" onClick={prevMatch} aria-label={t('Previous match')}>
                  <Icon name="chevron-up" size={13} />
                </button>
                <button type="button" className="ms-viz-tool-btn" onClick={nextMatch} aria-label={t('Next match')}>
                  <Icon name="chevron-down" size={13} />
                </button>
              </>
            )}
            {(filterQuery || filterChip !== 'all') && (
              <button type="button" className="ms-viz-tool-btn" onClick={clearFilter} aria-label={t('Clear filter')}>
                <Icon name="close" size={13} />
              </button>
            )}
          </div>
          <div className="ms-viz-chips">
            {FILTER_CHIPS.map((ch) => (
              <button
                key={ch.id}
                type="button"
                className={`ms-viz-chip${filterChip === ch.id ? ' is-active' : ''}`}
                onClick={() => setFilterChip(ch.id)}
              >
                {t(ch.label)}
              </button>
            ))}
            <span className="ms-viz-tool-sep" />
            <label className="ms-viz-match-count" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <span>{t('Depth')}</span>
              <input
                type="range"
                min={0}
                max={8}
                value={depthLimit}
                style={{ width: 58 }}
                onChange={(e) => setDepthLimit(Number(e.target.value))}
              />
              <span>{depthLimit === 0 ? '∞' : depthLimit}</span>
            </label>
          </div>
        </div>
      )}

      {/* Breadcrumb Bar */}
      {host !== 'sidebar' && breadcrumbs.length > 0 && (
        <div className="ms-viz-breadcrumbs">
          {breadcrumbs.map((bc, idx) => (
            <React.Fragment key={bc.id}>
              {idx > 0 && <span>/</span>}
              <button
                type="button"
                className={`ms-viz-crumb${idx === breadcrumbs.length - 1 ? ' is-last' : ''}`}
                onClick={() => {
                  selectNode(bc.id);
                  const ni = nodeIndexRef.current.get(bc.id);
                  if (ni !== undefined) {
                    const x = targetLayoutRef.current.xs[ni]!;
                    const y = targetLayoutRef.current.ys[ni]!;
                    const k = Math.max(0.85, cameraRef.current.k);
                    flyToCamera({ x: viewportRef.current.w * 0.5 - x * k, y: viewportRef.current.h * 0.5 - y * k, k }, 220);
                  }
                }}
              >
                {bc.name}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}

      {/* Saved Views Popover */}
      {savedOpen && (
        <div className="ms-viz-saved-pop">
          <div style={{ display: 'flex', gap: 4 }}>
            <input
              className="ms-viz-filter-input"
              placeholder={t('View name…')}
              value={saveNameDraft}
              onChange={(e) => setSaveNameDraft(e.target.value)}
            />
            <button
              type="button"
              className="ms-viz-tool-btn is-active"
              onClick={() => {
                saveView(saveNameDraft);
                setSaveNameDraft('');
                toast.success(t('Saved current view'));
              }}
            >
              {t('Save')}
            </button>
            <button type="button" className="ms-viz-tool-btn" onClick={() => setSavedOpen(false)}>
              <Icon name="close" size={12} />
            </button>
          </div>
          {savedViews.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--ms-text-faded)' }}>{t('No saved views yet.')}</div>
          ) : (
            savedViews.map((v) => (
              <div key={v.id} className="ms-viz-saved-item">
                <button
                  type="button"
                  className="ms-viz-tool-btn"
                  style={{ flex: 1, justifyContent: 'flex-start' }}
                  onClick={() => {
                    loadView(v.id);
                    setSavedOpen(false);
                  }}
                >
                  {v.name} ({LAYOUT_LABELS[v.layout]})
                </button>
                <button
                  type="button"
                  className="ms-viz-tool-btn"
                  onClick={() => deleteView(v.id)}
                  aria-label={t('Delete saved view')}
                >
                  <Icon name="trash" size={12} />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {/* Main Stage: Canvas 2D OR Accessible List Fallback */}
      {listMode ? (
        <div className="ms-viz-list" role="tree" aria-label={t('Explorer Visualizer list view')}>
          {nodes.map((n, idx) => (
            <button
              key={n.id}
              type="button"
              role="treeitem"
              aria-selected={n.flags.selected}
              className={`ms-viz-list-row${n.flags.selected ? ' is-selected' : ''}${n.hidden ? ' is-hidden' : ''}${n.flags.matched ? ' is-matched' : ''}`}
              style={{ paddingLeft: 10 + n.depth * 14, opacity: n.flags.faded ? fadedOpacity : 1 }}
              onClick={() => activateNode(idx, false)}
              onDoubleClick={() => activateNode(idx, true)}
              onContextMenu={(e) => {
                e.preventDefault();
                openNodeContextMenu(e.clientX, e.clientY, idx);
              }}
            >
              <Icon name={n.isDir ? (n.flags.collapsed ? 'folder' : 'folder-opened') : 'file'} size={13} />
              <span>{n.name}</span>
              {n.gitBadge && <span style={{ marginLeft: 'auto', fontSize: 10, color: n.gitColor }}>{n.gitBadge}</span>}
            </button>
          ))}
        </div>
      ) : (
        <div
          ref={stageRef}
          className="ms-viz-stage"
          tabIndex={0}
          onKeyDown={onStageKeyDown}
          aria-label={t('Explorer Visualizer canvas')}
        >
          <canvas ref={canvasRef} className={`ms-viz-canvas${isDraggingNode ? ' is-dragging' : ''}`} />

          {refreshingSlow && <div className="ms-viz-refresh-bar" aria-label={t('Refreshing…')} />}

          {isolateRoot && (
            <div className="ms-viz-isolate-banner">
              <Icon name="target" size={12} />
              <span>{getExplorerBaseName(isolateRoot) || isolateRoot}</span>
              <button
                type="button"
                className="ms-viz-tool-btn"
                onClick={() => setIsolateRoot(null)}
                aria-label={t('Exit focus branch')}
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          )}

          {showLegend && (
            <div className="ms-viz-legend">
              <span>{nodes.length}</span>
              <span>
                <span className="ms-viz-legend-dot" style={{ background: palette.accent }} />
                {COLOR_LABELS[colorBy]}
              </span>
              {showHidden && (
                <span>
                  <span className="ms-viz-legend-dot" style={{ background: palette.hiddenFile }} />
                  {t('Hidden')}
                </span>
              )}
            </div>
          )}

          {inspectedNode && (
            <div className="ms-viz-card">
              <div className="ms-viz-card-title">{inspectedNode.name}</div>
              <div className="ms-viz-card-path">{inspectedNode.id}</div>
              <div className="ms-viz-card-meta">
                <span>{t('Type')}</span>
                <strong>{inspectedNode.isDir ? t('Folder') : inspectedNode.ext.toUpperCase() || t('File')}</strong>
                {!inspectedNode.isDir && (
                  <>
                    <span>{t('Size')}</span>
                    <strong>{formatBytes(inspectedNode.size)}</strong>
                  </>
                )}
                {inspectedNode.isDir && (
                  <>
                    <span>{t('Entries')}</span>
                    <strong>{inspectedNode.childCount}</strong>
                  </>
                )}
                {inspectedNode.mtime > 0 && (
                  <>
                    <span>{t('Modified')}</span>
                    <strong>{formatRelativeTime(inspectedNode.mtime)}</strong>
                  </>
                )}
                {inspectedNode.gitBadge && (
                  <>
                    <span>Git</span>
                    <strong style={{ color: inspectedNode.gitColor }}>{inspectedNode.gitBadge}</strong>
                  </>
                )}
              </div>
              <div className="ms-viz-card-actions">
                <button
                  type="button"
                  className="ms-viz-tool-btn is-active"
                  onClick={() => {
                    useExplorerStore.getState().setSelectedItem({ path: inspectedNode.id, isDirectory: inspectedNode.isDir });
                    void commands.executeCommand('workbench.view.explorer');
                  }}
                >
                  {t('Reveal')}
                </button>
                <button
                  type="button"
                  className="ms-viz-tool-btn"
                  onClick={() => toggleFaded(inspectedNode.id)}
                >
                  {inspectedNode.flags.faded ? t('Unfade') : t('Fade')}
                </button>
              </div>
            </div>
          )}

          {showMinimap && (
            <canvas
              ref={minimapCanvasRef}
              className="ms-viz-minimap"
              width={132}
              height={88}
              onPointerDown={(e) => {
                e.stopPropagation();
                jumpFromMinimap(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => {
                if (e.buttons !== 1) return;
                e.stopPropagation();
                jumpFromMinimap(e.clientX, e.clientY);
              }}
            />
          )}
        </div>
      )}

      <div className="ms-viz-sr-only" aria-live="polite">
        {announcement}
      </div>
    </div>
  );
};
