// src/features/explorer/components/FileTree/FileTree.tsx

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fs } from '@/core/fileSystem';
import type { FileStat } from '@/core/fileSystem/IFileSystem';
import { useTabStore } from '@/store/tabStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useWorkspaceFoldersStore } from '@/features/workspace/workspaceFoldersStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import { resolveWorkspaceVirtualGit } from '@/features/git/core/modules/virtualGitBridge';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Collapsible } from '@/ui/components/Collapsible/Collapsible';
import { isTrackableFilePath } from '@/core/services/fileMetadataService';
import { t, tn, useLocale } from '@/core/l10n';

import { TreeNode }            from './components/TreeNode';
import { InlineInput }         from './components/InlineInput';
import { ExplorerInputModal }  from './components/ExplorerInputModal';
import { EmptyWorkspace }      from './components/EmptyWorkspace';
import { MultiRootFileTree }   from './MultiRootFileTree';
import { resolveExplorerMetrics } from './constant/constants';
import { useExplorerActions }  from '../../hooks/useExplorerActions';
import {
  getParentDirPath,
  isDescendantPath,
  normalizePath,
} from '../../utils/explorerTreeCopy';
import { isSelectableExplorerPath } from '../../utils/explorerTargetPath';
import {
  decodeSafDocumentPath,
  getDisplayBaseName,
} from '@/features/workspace/workspacePathResolver';
import { explorerSyncService } from '../../services/explorerSyncService';
import {
  filterHiddenEntries,
  getExplorerBaseName,
} from '../../services/explorerSyncHelpers';
import { workspaceNameIndex } from '../../services/workspaceNameIndex';

import './FileTree.css';

function formatWorkspaceHeader(
  workspacePath: string | null,
  workspaceName: string | null,
): { folderName: string; pathHint: string } {
  const decoded = workspacePath ? decodeSafDocumentPath(workspacePath) : '';
  const segments = decoded.split('/').filter(Boolean);

  const rawNameClean = workspaceName ? getDisplayBaseName(workspaceName, workspaceName) : '';
  const folderName = segments.length > 0 ? segments[segments.length - 1]! : rawNameClean || 'PROJECT';

  let pathHint = '';
  if (segments.length > 1) {
    const parentSegs = segments.slice(0, -1);
    if (parentSegs.length > 3) {
      pathHint = `${parentSegs.slice(0, 3).join('/')}/..`;
    } else if (segments.length > 3) {
      pathHint = `${segments.slice(0, 3).join('/')}/..`;
    } else {
      pathHint = parentSegs.join('/');
    }
  }

  return { folderName, pathHint };
}

function parseDraggedPaths(e: React.DragEvent, fallbackPaths: string[]): string[] {
  if (fallbackPaths.length > 0) return fallbackPaths;
  try {
    const raw = e.dataTransfer.getData('application/x-mscode-paths');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((p): p is string => typeof p === 'string');
    }
  } catch {
    // ignore malformed dataTransfer
  }
  return [];
}

function canDropIntoTarget(
  sourcePaths: string[],
  targetDir: string,
  mode: 'move' | 'copy',
): boolean {
  if (sourcePaths.length === 0) return false;
  const normTarget = normalizePath(targetDir);
  return sourcePaths.some((src) => {
    const normSrc = normalizePath(src);
    if (normSrc === normTarget) return false;
    if (isDescendantPath(normSrc, normTarget)) return false;
    if (mode === 'move' && getParentDirPath(normSrc) === normTarget) return false;
    return true;
  });
}

function findScrollableAncestor(node: HTMLElement | null): HTMLElement | null {
  let cur = node?.parentElement ?? null;
  while (cur) {
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(cur);
      const oy = style.overflowY;
      const ox = style.overflowX;
      if (oy === 'auto' || oy === 'scroll' || oy === 'overlay' || ox === 'auto' || ox === 'scroll') {
        return cur;
      }
    }
    cur = cur.parentElement;
  }
  return node?.parentElement?.parentElement ?? node?.parentElement ?? null;
}

export const FileTree: React.FC = () => {
  useLocale();
  const [rootFiles, setRootFiles] = useState<FileStat[]>(() => {
    const st = useExplorerStore.getState();
    return (st.workspacePath && st.loadedDirStats[st.workspacePath]) || [];
  });
  const [filterQuery, setFilterQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [includeIgnoredFilter, setIncludeIgnoredFilter] = useState(
    () => Boolean(useSettingsStore.getState().settings['explorer.filter.includeIgnored']),
  );
  const [indexTick, setIndexTick] = useState(0);
  const [viewportWidth, setViewportWidth] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const rootRef = useRef<HTMLDivElement>(null);
  const restoringExplorerScrollRef = useRef(false);
  const restoredScrollWsRef = useRef<string | null>(null);

  const activeTabId = useTabStore(s => s.activeTabId);
  const tabs = useTabStore(s => s.tabs);

  const settings = useSettingsStore(s => s.settings);
  const showFolderIcon = settings['workbench.explorer.showFolderIcons'] ?? true;
  const showHiddenFiles = settings['explorer.showHiddenFiles'] !== false;
  const showLastEdited = settings['workbench.explorer.showLastEdited'] ?? true;
  const lastEditedFormat = settings['workbench.explorer.lastEditedFormat'] === 'time' ? 'time' : 'ago';
  const explorerInputMode = settings['workbench.explorer.inputMode'] === 'modal' ? 'modal' : 'inline';
  const deepSearchEnabled = settings['explorer.filter.deepSearch'] !== false;
  const filterDebounceMs =
    typeof settings['explorer.filter.debounceMs'] === 'number' && settings['explorer.filter.debounceMs'] >= 0
      ? settings['explorer.filter.debounceMs']
      : 120;
  const maxIndexedEntries =
    typeof settings['explorer.filter.maxIndexedEntries'] === 'number' && settings['explorer.filter.maxIndexedEntries'] > 0
      ? settings['explorer.filter.maxIndexedEntries']
      : 50_000;
  const autoRefreshEnabled = settings['explorer.autoRefresh'] !== false;
  const pollSeconds =
    typeof settings['explorer.autoRefresh.pollSeconds'] === 'number'
      ? settings['explorer.autoRefresh.pollSeconds']
      : 8;
  const metrics = useMemo(() => resolveExplorerMetrics(settings), [settings]);

  const {
    inlineAction, setInlineAction,
    refreshId, setSelectedItem,
    workspacePath, workspaceName,
    rootExpanded, setRootExpanded,
    setExplorerScroll,
    selectionMode, exitSelectionMode,
    registerLoadedDirStats, loadedDirEntries,
    draggingPaths, dragOverPath, dragMode, touchDragPos,
    setDragState, clearDragState,
  } = useExplorerStore();
  const rootPatchVersion = useExplorerStore((s) =>
    s.workspacePath ? (s.dirVersionByPath[s.workspacePath] ?? 0) : 0,
  );
  const workspaceFolders = useWorkspaceFoldersStore((s) => s.folders);
  const multiRootEnabled = Boolean(settings['workbench.experimental.multiRootWorkspace']);
  const isMultiRoot = multiRootEnabled && workspaceFolders.length >= 2;

  const {
    handleFileClick,
    handleInlineSubmit,
    handleContextMenu,
    handleLongPress,
    handleDropMoveOrCopy,
  } = useExplorerActions();

  // Compute normalized sets of open files and all of their ancestor folders immediately on tab/workspace changes
  const { openFilePaths, openDirAncestors } = useMemo(() => {
    const fileSet = new Set<string>();
    const dirSet = new Set<string>();

    for (const tab of tabs) {
      const candidate = tab.filePath || tab.id;
      if (!isTrackableFilePath(candidate)) continue;
      const norm = normalizePath(candidate);
      fileSet.add(norm);

      let parent = getParentDirPath(norm);
      while (parent && parent !== '/') {
        dirSet.add(parent);
        const nextParent = getParentDirPath(parent);
        if (nextParent === parent) break;
        parent = nextParent;
      }
      if (parent === '/') {
        dirSet.add('/');
      }
    }

    return { openFilePaths: fileSet, openDirAncestors: dirSet };
  }, [tabs]);

  // Keep relative `ago` labels fresh every 15s while enabled
  useEffect(() => {
    if (!showLastEdited || lastEditedFormat !== 'ago') return;
    const initId = setTimeout(() => setNowMs(Date.now()), 0);
    const id = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => {
      clearTimeout(initId);
      clearInterval(id);
    };
  }, [showLastEdited, lastEditedFormat]);

  // Track scrollable parent container's viewport width so the sticky bottom filter bar never overflows horizontally
  useEffect(() => {
    const scrollParent = rootRef.current?.parentElement;
    if (!scrollParent) return;

    const updateWidth = () => {
      const w = scrollParent.clientWidth;
      if (w > 0) setViewportWidth(w);
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(scrollParent);
      return () => ro.disconnect();
    }
  }, [workspacePath]);

  // Persist Explorer scrollTop & scrollLeft across restarts (debounced + immediate lifecycle flush)
  useEffect(() => {
    if (!workspacePath) return;
    const scrollEl = findScrollableAncestor(rootRef.current);
    if (!scrollEl) return;

    let saveTimer: ReturnType<typeof setTimeout> | null = null;

    const flushScroll = () => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (restoringExplorerScrollRef.current) return;
      setExplorerScroll(scrollEl.scrollTop, scrollEl.scrollLeft);
    };

    const onScroll = () => {
      if (restoringExplorerScrollRef.current) return;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(flushScroll, 120);
    };

    const onVisChange = () => {
      if (document.visibilityState === 'hidden') flushScroll();
    };

    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('pagehide', flushScroll);

    return () => {
      scrollEl.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('pagehide', flushScroll);
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (!restoringExplorerScrollRef.current) {
        setExplorerScroll(scrollEl.scrollTop, scrollEl.scrollLeft);
      }
    };
  }, [workspacePath, setExplorerScroll]);

  // Restore saved Explorer scroll position once root files & expanded subfolders finish laying out
  useEffect(() => {
    if (!workspacePath || rootFiles.length === 0) return;
    if (restoredScrollWsRef.current === workspacePath) return;

    const scrollEl = findScrollableAncestor(rootRef.current);
    const rootEl = rootRef.current;
    if (!scrollEl || !rootEl) return;

    restoredScrollWsRef.current = workspacePath;
    if (useSettingsStore.getState().settings['workbench.session.restoreExplorerScroll'] === false) {
      return;
    }
    const { explorerScrollTop, explorerScrollLeft } = useExplorerStore.getState();
    const targetTop = Math.max(0, Math.round(explorerScrollTop));
    const targetLeft = Math.max(0, Math.round(explorerScrollLeft));
    if (targetTop <= 0 && targetLeft <= 0) return;

    let cancelled = false;
    let rafId: number | null = null;
    let ro: ResizeObserver | null = null;
    let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
    restoringExplorerScrollRef.current = true;

    const stopRestoring = () => {
      if (cancelled) return;
      cancelled = true;
      restoringExplorerScrollRef.current = false;
      if (rafId != null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (deadlineTimer) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
      ro?.disconnect();
      ro = null;
      scrollEl.removeEventListener('touchstart', stopRestoring);
      scrollEl.removeEventListener('wheel', stopRestoring);
      scrollEl.removeEventListener('pointerdown', stopRestoring);
    };

    const applyTarget = () => {
      if (cancelled) return;
      scrollEl.scrollTop = targetTop;
      scrollEl.scrollLeft = targetLeft;
      const reachedTop = targetTop <= 0 || Math.abs(scrollEl.scrollTop - targetTop) <= 2;
      const reachedLeft = targetLeft <= 0 || Math.abs(scrollEl.scrollLeft - targetLeft) <= 2;
      if (reachedTop && reachedLeft) {
        stopRestoring();
      }
    };

    scrollEl.addEventListener('touchstart', stopRestoring, { passive: true });
    scrollEl.addEventListener('wheel', stopRestoring, { passive: true });
    scrollEl.addEventListener('pointerdown', stopRestoring, { passive: true });

    rafId = requestAnimationFrame(applyTarget);
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (!cancelled) applyTarget();
      });
      ro.observe(rootEl);
    }
    deadlineTimer = setTimeout(stopRestoring, 900);

    return () => stopRestoring();
  }, [workspacePath, rootFiles.length]);

  useEffect(() => {
    if (!activeTabId) return;
    if (isSelectableExplorerPath(activeTabId, workspacePath)) {
      setSelectedItem({ path: activeTabId, isDirectory: false });
    } else {
      const curSelected = useExplorerStore.getState().selectedItem;
      if (curSelected && !isSelectableExplorerPath(curSelected.path, workspacePath)) {
        setSelectedItem(null);
      }
    }
  }, [activeTabId, workspacePath, setSelectedItem]);

  // Escape key exits selection mode cleanly
  useEffect(() => {
    if (!selectionMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        exitSelectionMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectionMode, exitSelectionMode]);

  useEffect(() => {
    let alive = true;
    if (workspacePath) {
      const configFolder = workspaceConfigService.getConfigFolderName(
        useSettingsStore.getState().settings,
      );
      Promise.all([
        fs.readDir(workspacePath),
        resolveWorkspaceVirtualGit(workspacePath, configFolder).catch(() => null),
      ])
        .then(([data, virtualGit]) => {
          if (!alive) return;
          useExplorerStore.getState().setVirtualGitDir(virtualGit?.targetGitDir ?? null);

          let entries = data;
          if (virtualGit?.targetGitDir) {
            // Ensure migrated root pointer file (if lingering) doesn't appear as a file
            entries = entries.filter((e) => !(e.name === '.git' && !e.isDirectory));
            const hasGitFolder = entries.some((e) => e.name === '.git' && e.isDirectory);
            if (!hasGitFolder) {
              const virtualEntry: FileStat = {
                name: '.git',
                path: virtualGit.targetGitDir,
                isDirectory: true,
                isVirtualGit: true,
              };
              entries = [virtualEntry, ...entries];
            }
          }

          setRootFiles(entries);
          registerLoadedDirStats(workspacePath, entries);
          explorerSyncService.recordSignature(workspacePath, entries);
        })
        .catch(console.error);
    } else {
      useExplorerStore.getState().setVirtualGitDir(null);
      explorerSyncService.clearSignatures();
      void Promise.resolve().then(() => {
        if (alive) setRootFiles([]);
      });
    }
    return () => { alive = false; };
  }, [refreshId, workspacePath, registerLoadedDirStats]);

  // Apply patched root entries from auto-refresh without triggering a global reload
  useEffect(() => {
    if (!workspacePath || rootPatchVersion === 0) return;
    const patched = useExplorerStore.getState().loadedDirStats[workspacePath];
    if (patched) {
      setRootFiles(patched);
    }
  }, [workspacePath, rootPatchVersion]);

  // Clear cached signatures & name index when switching workspaces
  const prevWsRef = useRef<string | null>(workspacePath);
  useEffect(() => {
    if (prevWsRef.current !== workspacePath) {
      explorerSyncService.clearSignatures();
      if (prevWsRef.current) {
        workspaceNameIndex.clear(prevWsRef.current);
      }
      prevWsRef.current = workspacePath;
    }
  }, [workspacePath]);

  // Foreground lightweight auto-refresh poll (only while visible & foreground)
  useEffect(() => {
    if (!workspacePath || !autoRefreshEnabled || pollSeconds <= 0) return;
    const intervalMs = Math.max(2000, Math.round(pollSeconds * 1000));
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void explorerSyncService.revalidateActiveRoots('poll');
    }, intervalMs);
    return () => clearInterval(id);
  }, [workspacePath, autoRefreshEnabled, pollSeconds]);

  // Subscribe to lazy WorkspaceNameIndex progress/updates
  useEffect(() => workspaceNameIndex.subscribe(() => setIndexTick((v) => v + 1)), []);

  // Debounce Explorer filter query
  useEffect(() => {
    const clean = filterQuery;
    if (!clean.trim() || filterDebounceMs <= 0) {
      setDebouncedQuery(clean);
      return;
    }
    const timer = setTimeout(() => setDebouncedQuery(clean), filterDebounceMs);
    return () => clearTimeout(timer);
  }, [filterQuery, filterDebounceMs]);

  const activeRoots = useMemo(() => {
    if (isMultiRoot && workspaceFolders.length >= 2) {
      return workspaceFolders.map((f) => f.uri);
    }
    return workspacePath ? [workspacePath] : [];
  }, [isMultiRoot, workspaceFolders, workspacePath]);

  const ensureDeepIndexBuilt = useCallback(
    (forceRebuild = false) => {
      if (!deepSearchEnabled || activeRoots.length === 0) return;
      const ignoreDirs = useSettingsStore.getState().settings['explorer.autoRefresh.ignoreDirs'];
      for (const root of activeRoots) {
        workspaceNameIndex.ensureBuilt(root, {
          includeIgnored: includeIgnoredFilter,
          ignoreDirs,
          maxEntries: maxIndexedEntries,
          forceRebuild,
        });
      }
    },
    [deepSearchEnabled, activeRoots, includeIgnoredFilter, maxIndexedEntries],
  );

  // Trigger lazy index build when user types a query or toggles Include Ignored while filtering
  useEffect(() => {
    if (debouncedQuery.trim()) {
      ensureDeepIndexBuilt(false);
    }
  }, [debouncedQuery, ensureDeepIndexBuilt]);

  const normalizedQuery = debouncedQuery.trim().toLowerCase();

  // Compute deep-index matches + virtual ancestor dirs across active roots (never mutating expandedFolders)
  const deepFilterSummary = useMemo(() => {
    // Include indexTick so memo refreshes as background crawl yields slices
    void indexTick;
    const matchedPaths = new Set<string>();
    const ancestorDirs = new Set<string>();
    let indexing = false;
    let truncated = false;
    let matchCount = 0;

    for (const root of activeRoots) {
      const st = workspaceNameIndex.getState(root);
      if (st.status === 'indexing') indexing = true;
      if (st.status === 'truncated') truncated = true;
      if (normalizedQuery && deepSearchEnabled) {
        const res = workspaceNameIndex.search(root, normalizedQuery, 1500);
        matchCount += res.matchCount;
        if (res.truncated) truncated = true;
        for (const p of res.matchedPaths) matchedPaths.add(p);
        for (const d of res.ancestorDirs) ancestorDirs.add(d);
      }
    }

    return { matchedPaths, ancestorDirs, indexing, truncated, matchCount };
  }, [activeRoots, normalizedQuery, deepSearchEnabled, indexTick]);

  const matchesFilter = useCallback(
    (item: FileStat): boolean => {
      if (!normalizedQuery) return true;
      if (item.name.toLowerCase().includes(normalizedQuery)) return true;
      if (item.path.toLowerCase().includes(normalizedQuery)) return true;

      const normItem = normalizePath(item.path);
      if (deepSearchEnabled) {
        if (deepFilterSummary.matchedPaths.has(normItem)) return true;
        if (item.isDirectory && deepFilterSummary.ancestorDirs.has(normItem)) return true;
      }

      if (!item.isDirectory) return false;

      const visited = new Set<string>();
      const checkDir = (dirPath: string): boolean => {
        const norm = normalizePath(dirPath);
        if (visited.has(norm)) return false;
        visited.add(norm);
        const entries = loadedDirEntries[dirPath] || loadedDirEntries[norm] || [];
        for (const entry of entries) {
          const entryName = getExplorerBaseName(entry.path);
          if (
            entryName.toLowerCase().includes(normalizedQuery) ||
            entry.path.toLowerCase().includes(normalizedQuery)
          ) {
            return true;
          }
          if (entry.isDirectory && checkDir(entry.path)) return true;
        }
        return false;
      };

      return checkDir(item.path);
    },
    [normalizedQuery, loadedDirEntries, deepSearchEnabled, deepFilterSummary],
  );

  const visibleRootFiles = useMemo(() => {
    const base = filterHiddenEntries(rootFiles, showHiddenFiles);
    return normalizedQuery ? base.filter(matchesFilter) : base;
  }, [normalizedQuery, rootFiles, showHiddenFiles, matchesFilter]);

  const handleRootDragOver = (e: React.DragEvent) => {
    if (!workspacePath) return;
    const sources = parseDraggedPaths(e, draggingPaths);
    const mode: 'move' | 'copy' = e.altKey || e.ctrlKey ? 'copy' : 'move';
    if (!canDropIntoTarget(sources, workspacePath, mode)) return;

    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = mode;
    if (dragOverPath !== workspacePath || dragMode !== mode) {
      setDragState({ dragOverPath: workspacePath, dragMode: mode });
    }
  };

  const handleRootDragLeave = (e: React.DragEvent) => {
    if (!workspacePath) return;
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    if (dragOverPath === workspacePath) {
      setDragState({ dragOverPath: null });
    }
  };

  const handleRootDrop = (e: React.DragEvent) => {
    if (!workspacePath) return;
    e.preventDefault();
    e.stopPropagation();
    const sources = parseDraggedPaths(e, draggingPaths);
    const mode: 'move' | 'copy' = e.altKey || e.ctrlKey ? 'copy' : 'move';
    clearDragState();
    if (canDropIntoTarget(sources, workspacePath, mode)) {
      void handleDropMoveOrCopy(sources, workspacePath, mode);
    }
  };

  const isRootDropTarget = Boolean(workspacePath && dragOverPath === workspacePath);
  const isRootHasOpenFile = Boolean(workspacePath && openDirAncestors.has(normalizePath(workspacePath)));
  const effectiveRootExpanded =
    rootExpanded ||
    Boolean(normalizedQuery && (deepFilterSummary.matchCount > 0 || visibleRootFiles.length > 0));
  const { folderName: displayWorkspaceName, pathHint: workspacePathHint } = useMemo(
    () => formatWorkspaceHeader(workspacePath, workspaceName),
    [workspacePath, workspaceName],
  );

  return (
    <div
      ref={rootRef}
      className={`ms-file-tree-root${isRootDropTarget ? ` ms-tree-root-drop${dragMode === 'copy' ? ' ms-tree-root-drop--copy' : ''}` : ''}`}
      data-drop-dir={workspacePath || undefined}
      data-drop-is-dir="true"
      style={{ 
        padding: 0, 
        position: 'relative', 
        flex: 1, 
        display: 'flex', 
        flexDirection: 'column',
        minHeight: '100%',
        width: workspacePath ? 'max-content' : 'auto', 
        minWidth: '100%',
        '--ms-explorer-font-size': `${metrics.fontSize}px`,
        '--ms-explorer-padding-y': `${metrics.rowPaddingY}px`,
        '--ms-explorer-row-height': `${metrics.rowHeight}px`,
        '--ms-explorer-indent-margin': `${metrics.indentMargin}px`,
        '--ms-explorer-indent-pad': `${metrics.indentPadding}px`,
      } as React.CSSProperties}
      onClick={() => setSelectedItem(null)}
      onContextMenu={e => {
        setSelectedItem(null);
        handleContextMenu(e, undefined, workspacePath || '/');
      }}
      onDragOver={handleRootDragOver}
      onDragLeave={handleRootDragLeave}
      onDrop={handleRootDrop}
    >
      {!workspacePath && !isMultiRoot && !inlineAction && <EmptyWorkspace />}

      {isMultiRoot && (
        <div style={{ flex: 1 }}>
          <MultiRootFileTree
            folders={workspaceFolders}
            openFilePaths={openFilePaths}
            openDirAncestors={openDirAncestors}
            filterQuery={filterQuery}
            normalizedQuery={normalizedQuery}
            matchesFilter={matchesFilter}
            virtualExpandedDirs={deepFilterSummary.ancestorDirs}
            nowMs={nowMs}
            metrics={metrics}
            showFolderIcon={showFolderIcon}
            explorerInputMode={explorerInputMode}
            onFileClick={handleFileClick}
            onContextMenu={handleContextMenu}
            onInlineSubmit={handleInlineSubmit}
            onLongPress={handleLongPress}
            onDropMoveOrCopy={handleDropMoveOrCopy}
          />
        </div>
      )}

      {!isMultiRoot && workspacePath && (
        <div style={{ flex: 1 }}>
          <Collapsible
            expanded={effectiveRootExpanded}
            onToggle={(next) => setRootExpanded(next)}
            hideIcon={showFolderIcon}
            titleStyle={showFolderIcon ? { paddingLeft: '6px' } : undefined}
            showGuideLine={true}
            makeSticky={true}
            stickyTop={0}
            stickyZIndex={40}
            stickyLeft={0} 
            headerClassName={
              isRootDropTarget
                ? `ms-tree-drop-target${dragMode === 'copy' ? ' ms-tree-drop-target--copy' : ''}`
                : ''
            }
            headerDataAttrs={{
              'data-drop-dir': workspacePath,
              'data-drop-is-dir': 'true',
            }}
            title={
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  fontSize: `${metrics.fontSize}px`,
                  width: '100%',
                  minWidth: 0,
                  paddingRight: '8px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: '0 1 auto' }}>
                  {showFolderIcon && (
                    <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
                      <FileIcon name={displayWorkspaceName} isDir={true} isOpen={effectiveRootExpanded} scale={metrics.folderScale} />
                    </div>
                  )}
                  <span
                    className={isRootHasOpenFile ? 'ms-tree-label--open' : undefined}
                    style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 600 }}
                    title={displayWorkspaceName}
                  >
                    {displayWorkspaceName}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', minWidth: 0, flexShrink: 1 }}>
                  {workspacePathHint && (
                    <span
                      style={{
                        fontSize: '10.5px',
                        color: 'var(--ms-text-faded)',
                        opacity: 0.72,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        maxWidth: '100%',
                        flexShrink: 1,
                        fontWeight: 400,
                        textTransform: 'none',
                        letterSpacing: 0,
                      }}
                      title={workspacePath}
                    >
                      {workspacePathHint}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={t('Workspace folder actions')}
                    title={t('Folder actions')}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedItem({ path: workspacePath, isDirectory: true });
                      handleContextMenu(
                        e,
                        { path: workspacePath, isDirectory: true, name: displayWorkspaceName } as FileStat,
                        workspacePath,
                      );
                    }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: '22px',
                      height: '22px',
                      padding: 0,
                      border: 'none',
                      borderRadius: '4px',
                      background: 'transparent',
                      color: 'var(--ms-text-faded)',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    <Icon name="more-vertical" size={14} />
                  </button>
                </div>
              </div>
            }
            onHeaderClick={e => {
              e.stopPropagation();
              setSelectedItem({ path: workspacePath, isDirectory: true });
            }}
            onHeaderContextMenu={e => {
              setSelectedItem({ path: workspacePath, isDirectory: true });
              handleContextMenu(e, { path: workspacePath, isDirectory: true, name: displayWorkspaceName } as FileStat, workspacePath);
            }}
            onHeaderDragOver={handleRootDragOver}
            onHeaderDragLeave={handleRootDragLeave}
            onHeaderDrop={handleRootDrop}
          >
            {explorerInputMode === 'inline' &&
              inlineAction?.parentPath === workspacePath &&
              inlineAction.type !== 'rename' && (
              <InlineInput action={inlineAction} onSubmit={handleInlineSubmit} onCancel={() => setInlineAction(null)} />
            )}

            {visibleRootFiles.map((file) => (
              <TreeNode
                key={file.path}
                file={file}
                parentPath={workspacePath}
                depth={1}
                openFilePaths={openFilePaths}
                openDirAncestors={openDirAncestors}
                filterQuery={normalizedQuery}
                matchesFilter={matchesFilter}
                virtualExpandedDirs={deepFilterSummary.ancestorDirs}
                nowMs={nowMs}
                onFileClick={handleFileClick}
                onContextMenu={handleContextMenu}
                onInlineSubmit={handleInlineSubmit}
                onLongPress={handleLongPress}
                onDropMoveOrCopy={handleDropMoveOrCopy}
              />
            ))}

            {normalizedQuery && visibleRootFiles.length === 0 && !deepFilterSummary.indexing && (
              <div className="ms-tree-filter-empty">{t('No files matching "{0}"', filterQuery.trim())}</div>
            )}
          </Collapsible>
        </div>
      )}

      {draggingPaths.length > 0 && !touchDragPos && (
        <div className={`ms-tree-drag-banner${dragMode === 'copy' ? ' ms-tree-drag-banner--copy' : ''}`}>
          {dragMode === 'copy'
            ? tn('Copy {0} item', 'Copy {0} items', draggingPaths.length)
            : tn('Move {0} item (hold Alt/Ctrl to copy)', 'Move {0} items (hold Alt/Ctrl to copy)', draggingPaths.length)}
        </div>
      )}

      {draggingPaths.length > 0 && touchDragPos && (
        <div
          className="ms-tree-touch-drag-ghost"
          style={{ left: `${touchDragPos.x}px`, top: `${touchDragPos.y}px` }}
        >
          {draggingPaths.length === 1
            ? t('Move {0}', draggingPaths[0]!.split('/').filter(Boolean).pop() || t('item'))
            : t('Move {0} items', draggingPaths.length)}
        </div>
      )}

      {workspacePath && (
        <div
          className="ms-tree-filter-bar"
          style={viewportWidth ? { width: `${viewportWidth}px` } : { width: '100%' }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.stopPropagation()}
        >
          {deepFilterSummary.indexing && normalizedQuery && (
            <div className="ms-tree-filter-progress" role="progressbar" aria-label={t('Indexing workspace files')} />
          )}
          <div className="ms-tree-filter-row">
            <div className="ms-tree-filter-input-wrap">
              <Icon name="filter" size={13} style={{ color: 'var(--ms-text-faded)', flexShrink: 0 }} />
              <input
                type="text"
                className="ms-tree-filter-input"
                placeholder={t('Filter files...')}
                aria-label={t('Filter explorer files')}
                value={filterQuery}
                onFocus={() => ensureDeepIndexBuilt(false)}
                onChange={(e) => setFilterQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && filterQuery) {
                    e.stopPropagation();
                    setFilterQuery('');
                  }
                }}
              />
              {normalizedQuery && deepSearchEnabled && (
                <span className="ms-tree-filter-count" aria-live="polite">
                  {deepFilterSummary.truncated
                    ? `${deepFilterSummary.matchCount}+`
                    : `${deepFilterSummary.matchCount}`}
                </span>
              )}
              {filterQuery && (
                <button
                  type="button"
                  className="ms-tree-filter-clear"
                  aria-label={t('Clear file filter')}
                  title={t('Clear filter')}
                  onClick={() => setFilterQuery('')}
                >
                  <Icon name="close" size={12} />
                </button>
              )}
            </div>
          </div>
          {normalizedQuery && deepSearchEnabled && (
            <div className="ms-tree-filter-meta">
              <span className="ms-tree-filter-trunc">
                {deepFilterSummary.indexing
                  ? t('Indexing folders...')
                  : deepFilterSummary.truncated
                    ? t('Showing partial results (index cap reached)')
                    : t('Includes collapsed folders')}
              </span>
              <button
                type="button"
                className={`ms-tree-filter-chip${includeIgnoredFilter ? ' ms-tree-filter-chip--active' : ''}`}
                aria-pressed={includeIgnoredFilter}
                onClick={() => {
                  const next = !includeIgnoredFilter;
                  setIncludeIgnoredFilter(next);
                  const ignoreDirs = useSettingsStore.getState().settings['explorer.autoRefresh.ignoreDirs'];
                  for (const root of activeRoots) {
                    workspaceNameIndex.ensureBuilt(root, {
                      includeIgnored: next,
                      ignoreDirs,
                      maxEntries: maxIndexedEntries,
                      forceRebuild: true,
                    });
                  }
                }}
              >
                {t('Include ignored')}
              </button>
            </div>
          )}
        </div>
      )}
      {explorerInputMode === 'modal' && inlineAction && (
        <ExplorerInputModal
          action={inlineAction}
          onSubmit={handleInlineSubmit}
          onCancel={() => setInlineAction(null)}
        />
      )}
    </div>
  );
  
};