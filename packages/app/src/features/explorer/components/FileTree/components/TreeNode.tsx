// src/features/explorer/components/FileTree/components/TreeNode.tsx

import React, { useEffect, useRef, useState } from 'react';
import { haptic }                      from '@monostudio/editor';
import { fs }                          from '@/core/fileSystem';
import type { FileStat }               from '@/core/fileSystem/IFileSystem';
import { useExplorerStore }            from '@/features/explorer/store/exploreStore';
import { useDecorationStore }          from '@/features/explorer/store/decorationStore';
import { FileIcon }                    from '@/ui/components/FileIcon/DefaultIconTheme';
import { Icon }                        from '@/ui/components/Icon/IconRegistry';
import { Collapsible }                 from '@/ui/components/Collapsible/Collapsible';
import { InlineInput }                 from './InlineInput';
import { resolveExplorerMetrics }      from '../constant/constants';
import { useSettingsStore }            from '@/features/settings/store/settingsStore';
import { useTabStore }                 from '@/store/tabStore';
import { useClipboardStore }           from '@/store/clipboardStore';
import { useMenuStore }                from '@/store/menuStore';
import { isVirtualGitEntryPath }       from '@/features/git/core/modules/virtualGitBridge';
import {
  formatLastEditedLabel,
  normalizeMetadataPath,
  useFileMetadataStore,
} from '@/core/services/fileMetadataService';
import {
  getParentDirPath,
  isDescendantPath,
  normalizePath,
} from '../../../utils/explorerTreeCopy';
import { filterHiddenEntries } from '../../../services/explorerSyncHelpers';
import { t, useLocale } from '@/core/l10n';

// ─── Props ───────────────────────────────────────────────────────────────────

interface TreeNodeProps {
  file:             FileStat;
  parentPath:       string;
  depth?:           number;
  openFilePaths:    Set<string>;
  openDirAncestors: Set<string>;
  filterQuery:          string;
  matchesFilter:        (item: FileStat) => boolean;
  virtualExpandedDirs?: ReadonlySet<string>;
  nowMs:                number;
  onFileClick:          (file: FileStat) => void;
  onContextMenu:        (e: React.MouseEvent, file: FileStat, parentPath: string) => void;
  onInlineSubmit:       (val: string) => void;
  onLongPress:          (x: number, y: number, file: FileStat, parentPath: string) => void;
  onDropMoveOrCopy:     (sourcePaths: string[], targetDirPath: string, mode: 'move' | 'copy') => void;
}

// ─── Decoration Badge ─────────────────────────────────────────────────────────

const DecorationBadge: React.FC<{ badge: string; color: string; tooltip?: string; hasLeftSibling?: boolean }> = ({
  badge,
  color,
  tooltip,
  hasLeftSibling = false,
}) => (
  <span
    title={tooltip ? t(tooltip) : undefined}
    style={{
      fontSize:      '10px',
      fontWeight:    700,
      color,
      marginLeft:    hasLeftSibling ? '4px' : 'auto',
      paddingRight:  '8px',
      flexShrink:    0,
      lineHeight:    1,
    }}
  >
    {badge}
  </span>
);

// ─── FolderDot ────────────────────────────────────────────────────────────────

const FolderDot: React.FC<{ color: string }> = ({ color }) => (
  <span
    style={{
      width:         6,
      height:        6,
      borderRadius:  '50%',
      backgroundColor: color,
      flexShrink:    0,
      marginLeft:    'auto',
      marginRight:   '10px',
    }}
  />
);

function readDraggedPaths(e: React.DragEvent, storePaths: string[]): string[] {
  if (storePaths.length > 0) return storePaths;
  try {
    const raw = e.dataTransfer.getData('application/x-mscode-paths');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((p): p is string => typeof p === 'string');
    }
  } catch {
    // ignore
  }
  return [];
}

function isValidDropTarget(
  sources: string[],
  targetDir: string,
  mode: 'move' | 'copy',
): boolean {
  if (sources.length === 0) return false;
  const normTarget = normalizePath(targetDir);
  return sources.some((src) => {
    const normSrc = normalizePath(src);
    if (normSrc === normTarget) return false;
    if (isDescendantPath(normSrc, normTarget)) return false;
    if (mode === 'move' && getParentDirPath(normSrc) === normTarget) return false;
    return true;
  });
}

// ─── Component ───────────────────────────────────────────────────────────────

export const TreeNode: React.FC<TreeNodeProps> = ({
  file,
  parentPath,
  depth = 0,
  openFilePaths,
  openDirAncestors,
  filterQuery,
  matchesFilter,
  virtualExpandedDirs,
  nowMs,
  onFileClick,
  onContextMenu,
  onInlineSubmit,
  onLongPress,
  onDropMoveOrCopy,
}) => {
  useLocale();
  const [children, setChildren] = useState<FileStat[]>(() => {
    const stats = useExplorerStore.getState().loadedDirStats;
    const norm = normalizePath(file.path);
    return stats[file.path] || stats[norm] || [];
  });

  const {
    selectedItem, inlineAction, setInlineAction,
    refreshId, setSelectedItem, expandedFolders, toggleFolder,
    selectionMode, selectedPaths, toggleSelectPath, registerLoadedDirStats,
    draggingPaths, dragOverPath, dragMode, setDragState, clearDragState,
    binaryWarningPaths, bookmarkedFiles,
  } = useExplorerStore();

  const activeTabId    = useTabStore(s => s.activeTabId);
  const clipboardItems = useClipboardStore(s => s.clipboardItems);
  const clipboardFile  = useClipboardStore(s => s.clipboardFile);

  const settings         = useSettingsStore(s => s.settings);
  const showFileIcon     = settings['workbench.explorer.showFileIcons']   ?? true;
  const showFolderIcon   = settings['workbench.explorer.showFolderIcons'] ?? true;
  const showHiddenFiles  = settings['explorer.showHiddenFiles'] !== false;
  const showLastEdited   = settings['workbench.explorer.showLastEdited']  ?? true;
  const lastEditedFormat = settings['workbench.explorer.lastEditedFormat'] === 'time' ? 'time' : 'ago';
  const lastEditedClock  = settings['workbench.explorer.lastEditedClock']  === '12h'  ? '12h'  : '24h';
  const dragWithoutSelection = Boolean(settings['workbench.explorer.dragAndDropWithoutSelection']);
  const metrics = resolveExplorerMetrics(settings);

  // Touch active feedback
  const [isTouchActive, setIsTouchActive] = useState(false);
  const virtualGitDir = useExplorerStore((s) => s.virtualGitDir);

  // Touch long-press + seamless drag-after-long-press refs
  const longPressTimerRef      = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragExpandTimerRef     = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickUntilRef  = useRef<number>(0);
  const suppressCtxUntilRef    = useRef<number>(0);
  const touchCleanupRef        = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      if (dragExpandTimerRef.current) clearTimeout(dragExpandTimerRef.current);
      touchCleanupRef.current?.();
      touchCleanupRef.current = null;
    };
  }, []);

  const isDir = file.isDirectory;
  const targetPath = file.path;
  const isVirtualGitNode = Boolean(
    file.isVirtualGit || isVirtualGitEntryPath(targetPath, virtualGitDir),
  );
  const normTargetPath = normalizePath(targetPath);
  const normOrigPath = normalizePath(file.path);

  const fileMetadata = useFileMetadataStore(
    (s) => s.records[normalizeMetadataPath(targetPath)] ?? s.records[normalizeMetadataPath(file.path)],
  );

  // ── Decoration ──────────────────────────────────────────────────────────────
  const decorations   = useDecorationStore(s => s.decorations);
  const ownDecoration = decorations[targetPath] ?? decorations[file.path] ?? null;

  // For folders: check if any direct/nested child path has propagate:true
  const normDirPrefix = normTargetPath.endsWith('/') ? normTargetPath : `${normTargetPath}/`;
  const propagatedColor = isDir
    ? Object.entries(decorations).find(
        ([path, dec]) => dec.propagate && normalizePath(path).startsWith(normDirPrefix)
      )?.[1]?.color ?? null
    : null;

  // ── Derived State ───────────────────────────────────────────────────────────
  const dirPatchVersion = useExplorerStore((s) => s.dirVersionByPath[targetPath] ?? 0);
  const cachedDirEntries = useExplorerStore((s) =>
    isDir ? s.loadedDirStats[targetPath] || s.loadedDirStats[normTargetPath] : undefined,
  );
  const isOpen           = expandedFolders.includes(targetPath);
  const isVirtuallyOpen  = Boolean(
    filterQuery &&
      isDir &&
      (virtualExpandedDirs?.has(normTargetPath) || virtualExpandedDirs?.has(targetPath)),
  );
  const effectiveOpen    = isOpen || isVirtuallyOpen;
  const isSelected       = selectedItem?.path === targetPath;
  const isMultiSelected  = selectionMode && selectedPaths.includes(targetPath);
  const canDragCurrentItem = !inlineAction && !isVirtualGitNode && (dragWithoutSelection || isMultiSelected);
  const isActiveTab      = !isDir && activeTabId === targetPath;
  const isOpenInEditor   = !isDir && (openFilePaths.has(normTargetPath) || openFilePaths.has(normOrigPath));
  const hasBinaryWarning =
    !isDir && (binaryWarningPaths.includes(normTargetPath) || binaryWarningPaths.includes(normOrigPath));
  const hasOpenDescendant =
    isDir && (openDirAncestors.has(normTargetPath) || openDirAncestors.has(normOrigPath));
  const clipboardEntry   =
    clipboardItems.find((i) => i.path === targetPath) ??
    (clipboardFile?.path === targetPath ? clipboardFile : null);
  const isBeingDragged   = draggingPaths.includes(targetPath);
  const isDimmed         = Boolean(ownDecoration?.dimmed);
  const itemOpacity      = isBeingDragged
    ? 0.45
    : clipboardEntry
      ? (clipboardEntry.action === 'cut' ? 0.4 : 0.7)
      : isDimmed
        ? 0.48
        : 1;

  const isDropTarget = isDir && dragOverPath === targetPath;

  const lastEditedLabel =
    !isDir && showLastEdited && fileMetadata?.lastEdited
      ? formatLastEditedLabel(fileMetadata.lastEdited, lastEditedFormat, lastEditedClock, nowMs)
      : '';

  // ── Effects ─────────────────────────────────────────────────────────────────

  // Auto-open folder when an inline action targets it
  useEffect(() => {
    if (inlineAction?.parentPath === targetPath && !isOpen) toggleFolder(targetPath, true);
  }, [inlineAction, targetPath, isOpen, toggleFolder]);

  // Apply patched entries from Explorer auto-refresh without triggering a global tree reload
  useEffect(() => {
    if (!isDir || dirPatchVersion === 0) return;
    const patched = useExplorerStore.getState().loadedDirStats[targetPath];
    if (patched) {
      setChildren(patched);
    }
  }, [dirPatchVersion, isDir, targetPath]);

  // Load children when folder is expanded (either by user or virtually while filtering)
  useEffect(() => {
    let alive = true;
    if (effectiveOpen && isDir) {
      fs.readDir(targetPath)
        .then(data => {
          if (!alive) return;
          setChildren(data);
          registerLoadedDirStats(targetPath, data);
        })
        .catch(console.error);
    }
    return () => { alive = false; };
  }, [effectiveOpen, refreshId, targetPath, isDir, registerLoadedDirStats]);

  // ── Drag Expand Timer Helper ────────────────────────────────────────────────

  const clearDragExpandTimer = () => {
    if (dragExpandTimerRef.current) {
      clearTimeout(dragExpandTimerRef.current);
      dragExpandTimerRef.current = null;
    }
  };

  // ── Touch Long-Press & Seamless Drag-After-Long-Press ───────────────────────

  const handleTouchStart = (e: React.TouchEvent) => {
    if (inlineAction || e.touches.length !== 1) return;
    e.stopPropagation();

    // Clean up any stale gesture
    touchCleanupRef.current?.();
    touchCleanupRef.current = null;

    const first = e.touches[0]!;
    const startX = first.clientX;
    const startY = first.clientY;
    const startedInSelection = useExplorerStore.getState().selectionMode;

    setIsTouchActive(true);
    let longPressed = false;
    let dragging = false;
    let pathsToDrag: string[] = [];
    let hoverExpandPath: string | null = null;
    let hoverExpandTimer: ReturnType<typeof setTimeout> | null = null;

    const clearHoverExpand = () => {
      if (hoverExpandTimer) {
        clearTimeout(hoverExpandTimer);
        hoverExpandTimer = null;
      }
      hoverExpandPath = null;
    };

    const cleanup = () => {
      setIsTouchActive(false);
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      clearHoverExpand();
      window.removeEventListener('touchmove', onWindowTouchMove);
      window.removeEventListener('touchend', onWindowTouchEnd);
      window.removeEventListener('touchcancel', onWindowTouchCancel);
      if (touchCleanupRef.current === cleanup) {
        touchCleanupRef.current = null;
      }
    };

    const updateTouchDropTarget = (x: number, y: number) => {
      const hit = document.elementFromPoint(x, y) as HTMLElement | null;
      const dropEl = hit?.closest('[data-drop-dir]') as HTMLElement | null;
      const dropDir = dropEl?.getAttribute('data-drop-dir') || null;
      const dropIsDir = dropEl?.getAttribute('data-drop-is-dir') === 'true';

      const store = useExplorerStore.getState();
      if (dropDir && isValidDropTarget(pathsToDrag, dropDir, 'move')) {
        if (store.dragOverPath !== dropDir) {
          store.setDragState({ dragOverPath: dropDir, touchDragPos: { x, y } });
        } else {
          store.setDragState({ touchDragPos: { x, y } });
        }

        if (dropIsDir && !store.expandedFolders.includes(dropDir)) {
          if (hoverExpandPath !== dropDir) {
            clearHoverExpand();
            hoverExpandPath = dropDir;
            hoverExpandTimer = setTimeout(() => {
              hoverExpandTimer = null;
              useExplorerStore.getState().toggleFolder(dropDir, true);
            }, 550);
          }
        } else {
          clearHoverExpand();
        }
      } else {
        clearHoverExpand();
        store.setDragState({ dragOverPath: null, touchDragPos: { x, y } });
      }
    };

    const onWindowTouchMove = (ev: TouchEvent) => {
      if (ev.touches.length !== 1) {
        if (dragging) useExplorerStore.getState().clearDragState();
        cleanup();
        return;
      }
      const t = ev.touches[0]!;
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      const dist = Math.hypot(dx, dy);

      if (!longPressed) {
        // Finger moved before long-press threshold -> allow normal list scrolling
        if (dist > 8) {
          cleanup();
        }
        return;
      }

      if (!dragging) {
        if (dist > 10) {
          const allowDragWithoutSelection = Boolean(
            useSettingsStore.getState().settings['workbench.explorer.dragAndDropWithoutSelection'],
          );
          const st = useExplorerStore.getState();
          const canTouchDrag =
            !isVirtualGitNode &&
            (allowDragWithoutSelection || (st.selectionMode && st.selectedPaths.includes(targetPath)));
          if (!canTouchDrag) {
            return;
          }

          // Immediately dismiss any open menu the instant the user starts dragging
          useMenuStore.getState().forceCloseMenu();
          dragging = true;
          suppressClickUntilRef.current = Date.now() + 500;
          suppressCtxUntilRef.current = Date.now() + 800;

          pathsToDrag =
            st.selectionMode && st.selectedPaths.includes(targetPath)
              ? [...st.selectedPaths]
              : [targetPath];

          st.setDragState({
            draggingPaths: pathsToDrag,
            dragOverPath: null,
            dragMode: 'move',
            touchDragPos: { x: t.clientX, y: t.clientY },
          });
          haptic('light');
          if (ev.cancelable) ev.preventDefault();
          updateTouchDropTarget(t.clientX, t.clientY);
        }
        return;
      }

      // Actively touch-dragging
      if (ev.cancelable) ev.preventDefault();
      updateTouchDropTarget(t.clientX, t.clientY);
    };

    const finishDrag = (commit: boolean) => {
      if (dragging) {
        const dropDir = useExplorerStore.getState().dragOverPath;
        useExplorerStore.getState().clearDragState();
        suppressClickUntilRef.current = Date.now() + 450;
        if (commit && dropDir && isValidDropTarget(pathsToDrag, dropDir, 'move')) {
          onDropMoveOrCopy(pathsToDrag, dropDir, 'move');
        }
      }
      cleanup();
    };

    const onWindowTouchEnd = () => finishDrag(true);
    const onWindowTouchCancel = () => finishDrag(false);

    touchCleanupRef.current = cleanup;
    window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
    window.addEventListener('touchend', onWindowTouchEnd);
    window.addEventListener('touchcancel', onWindowTouchCancel);

    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      longPressed = true;
      suppressClickUntilRef.current = Date.now() + 500;
      suppressCtxUntilRef.current = Date.now() + 900;
      haptic('medium');
      onLongPress(startX, startY, { ...file, path: targetPath, isDirectory: isDir }, parentPath);
    }, startedInSelection ? 320 : 420);
  };

  // ── HTML5 Mouse Drag & Drop Handlers ────────────────────────────────────────

  const handleDragStart = (e: React.DragEvent) => {
    if (isVirtualGitNode) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    e.stopPropagation();
    // Dismiss any open context/selection menu immediately when dragging begins
    useMenuStore.getState().forceCloseMenu();

    const pathsToDrag =
      selectionMode && selectedPaths.includes(targetPath)
        ? selectedPaths
        : [targetPath];

    const mode: 'move' | 'copy' = e.altKey || e.ctrlKey ? 'copy' : 'move';
    e.dataTransfer.effectAllowed = 'copyMove';
    try {
      e.dataTransfer.setData('application/x-mscode-paths', JSON.stringify(pathsToDrag));
      e.dataTransfer.setData('text/plain', pathsToDrag.join('\n'));
    } catch {
      // ignore dataTransfer restrictions
    }
    setDragState({ draggingPaths: pathsToDrag, dragOverPath: null, dragMode: mode, touchDragPos: null });
  };

  const handleDragOver = (e: React.DragEvent) => {
    const dropDir = isDir ? targetPath : parentPath;
    const sources = readDraggedPaths(e, draggingPaths);
    const mode: 'move' | 'copy' = e.altKey || e.ctrlKey ? 'copy' : 'move';
    if (!isValidDropTarget(sources, dropDir, mode)) return;

    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = mode;

    if (dragOverPath !== dropDir || dragMode !== mode) {
      setDragState({ dragOverPath: dropDir, dragMode: mode });
    }

    // Auto-expand collapsed folder after hovering over it briefly
    if (isDir && !isOpen && !dragExpandTimerRef.current) {
      dragExpandTimerRef.current = setTimeout(() => {
        dragExpandTimerRef.current = null;
        toggleFolder(targetPath, true);
      }, 550);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.stopPropagation();
    clearDragExpandTimer();
    const dropDir = isDir ? targetPath : parentPath;
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    if (dragOverPath === dropDir) {
      setDragState({ dragOverPath: null });
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    clearDragExpandTimer();
    const dropDir = isDir ? targetPath : parentPath;
    const sources = readDraggedPaths(e, draggingPaths);
    const mode: 'move' | 'copy' = e.altKey || e.ctrlKey ? 'copy' : 'move';
    clearDragState();

    if (isValidDropTarget(sources, dropDir, mode)) {
      onDropMoveOrCopy(sources, dropDir, mode);
    }
  };

  const handleDragEnd = (e: React.DragEvent) => {
    e.stopPropagation();
    clearDragExpandTimer();
    clearDragState();
  };

  const isModalInputMode = settings['workbench.explorer.inputMode'] === 'modal';

  // ── Rename Inline Input ─────────────────────────────────────────────────────
  if (!isModalInputMode && inlineAction?.type === 'rename' && inlineAction.targetPath === targetPath) {
    return (
      <InlineInput
        action={inlineAction}
        onSubmit={onInlineSubmit}
        onCancel={() => setInlineAction(null)}
      />
    );
  }

  // ── Sticky Scroll Settings ──────────────────────────────────────────────────
  const maxStickyFolders = settings['workbench.explorer.stickyScroll.maxItemCount'] ?? 5;
  const shouldStick   = depth <= maxStickyFolders;
  const headerHeight  = metrics.rowHeight;
  const currentZIndex = 30 - depth;

  // ── Directory Rendering ─────────────────────────────────────────────────────
  if (isDir) {
    const dirHeaderClasses = [
      isTouchActive ? 'ms-touch-active' : '',
      isMultiSelected ? 'ms-tree-item--selected' : '',
      isDropTarget ? `ms-tree-drop-target${dragMode === 'copy' ? ' ms-tree-drop-target--copy' : ''}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const effectiveChildren = children.length > 0 ? children : (cachedDirEntries ?? []);
    const unfilteredChildren = filterHiddenEntries(effectiveChildren, showHiddenFiles);
    const visibleChildren = filterQuery ? unfilteredChildren.filter(matchesFilter) : unfilteredChildren;

    return (
      <Collapsible
        expanded={effectiveOpen}
        onToggle={() => toggleFolder(targetPath, !isOpen)}
        toggleOnHeaderClick={!selectionMode}
        hideIcon={showFolderIcon}
        titleStyle={showFolderIcon ? { paddingLeft: '4px' } : undefined}
        showGuideLine={true}
        makeSticky={shouldStick}
        stickyTop={depth * headerHeight}
        stickyZIndex={currentZIndex}
        style={{ opacity: itemOpacity }}
        headerStyle={{
          padding: `${metrics.rowPaddingY}px 0`,
          minHeight: `${metrics.rowHeight}px`,
        }}
        headerClassName={dirHeaderClasses}
        headerDraggable={canDragCurrentItem}
        headerDataAttrs={{
          'data-drop-dir': targetPath,
          'data-drop-is-dir': 'true',
        }}
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: `${metrics.fontSize}px`, width: '100%' }}>
            {showFolderIcon && (
              <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
                <FileIcon name={file.name} isDir={true} isOpen={effectiveOpen} scale={metrics.folderScale} />
              </div>
            )}
            <span
              className={hasOpenDescendant ? 'ms-tree-label--open' : undefined}
              style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            >
              {file.name}
            </span>

            {/* Own decoration badge (e.g. folder-level error count '2') */}
            {ownDecoration && ownDecoration.badge && (
              <DecorationBadge
                badge={ownDecoration.badge}
                color={ownDecoration.color}
                tooltip={ownDecoration.tooltip}
              />
            )}

            {/* Propagated child dot — only shown when folder is collapsed */}
            {!ownDecoration?.badge && propagatedColor && !isOpen && (
              <FolderDot color={propagatedColor} />
            )}
          </div>
        }
        onHeaderClick={e => {
          e.stopPropagation();
          if (Date.now() < suppressClickUntilRef.current) return;
          if (selectionMode) {
            toggleSelectPath(targetPath);
            return;
          }
          setSelectedItem({ path: targetPath, isDirectory: true });
        }}
        onHeaderContextMenu={e => {
          e.preventDefault();
          e.stopPropagation();
          if (Date.now() < suppressCtxUntilRef.current) return;
          setSelectedItem({ path: targetPath, isDirectory: true });
          onContextMenu(e, { ...file, path: targetPath, isDirectory: true }, parentPath);
        }}
        onHeaderDragStart={handleDragStart}
        onHeaderDragOver={handleDragOver}
        onHeaderDragLeave={handleDragLeave}
        onHeaderDrop={handleDrop}
        onHeaderDragEnd={handleDragEnd}
        onHeaderTouchStart={handleTouchStart}
      >
        {/* New file / folder inline input inside this folder */}
        {!isModalInputMode && inlineAction?.parentPath === targetPath && inlineAction.type !== 'rename' && (
          <InlineInput
            action={inlineAction}
            onSubmit={onInlineSubmit}
            onCancel={() => setInlineAction(null)}
          />
        )}

        {visibleChildren.map((child) => (
          <TreeNode
            key={child.path}
            file={child}
            parentPath={targetPath}
            depth={depth + 1}
            openFilePaths={openFilePaths}
            openDirAncestors={openDirAncestors}
            filterQuery={filterQuery}
            matchesFilter={matchesFilter}
            virtualExpandedDirs={virtualExpandedDirs}
            nowMs={nowMs}
            onFileClick={onFileClick}
            onContextMenu={onContextMenu}
            onInlineSubmit={onInlineSubmit}
            onLongPress={onLongPress}
            onDropMoveOrCopy={onDropMoveOrCopy}
          />
        ))}
      </Collapsible>
    );
  }

  // ── File Rendering ──────────────────────────────────────────────────────────
  return (
    <div
      className={[
        'ms-file-item',
        'ms-touch-item',
        isTouchActive ? 'ms-touch-active' : '',
        isMultiSelected ? 'ms-tree-item--selected' : '',
      ].filter(Boolean).join(' ')}
      draggable={canDragCurrentItem}
      data-drop-dir={parentPath}
      data-drop-is-dir="false"
      onClick={e => {
        e.stopPropagation();
        if (Date.now() < suppressClickUntilRef.current) return;
        if (selectionMode) {
          toggleSelectPath(targetPath);
          return;
        }
        setSelectedItem({ path: targetPath, isDirectory: false });
        onFileClick({ ...file, path: targetPath });
      }}
      onContextMenu={e => {
        e.preventDefault();
        e.stopPropagation();
        if (Date.now() < suppressCtxUntilRef.current) return;
        setSelectedItem({ path: targetPath, isDirectory: false });
        onContextMenu(e, { ...file, path: targetPath }, parentPath);
      }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onDragEnd={handleDragEnd}
      onTouchStart={handleTouchStart}
      style={{
        backgroundColor: (isMultiSelected || isTouchActive)
          ? undefined
          : isSelected
            ? 'var(--ms-bg-surface, var(--ms-icon-hover-bg))'
            : isActiveTab ? 'var(--ms-menu-hover-bg)' : undefined,
        marginLeft:  '0px',
        padding:     `${metrics.rowPaddingY}px 0 ${metrics.rowPaddingY}px 4px`,
        minHeight:   `${metrics.rowHeight}px`,
        boxSizing:   'border-box',
        display:     'flex',
        alignItems:  'center',
        gap:         '6px',
        cursor:      'pointer',
        opacity:     itemOpacity,
      }}
    >
      {showFileIcon && (
        <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
          <FileIcon name={file.name} isDir={false} filePath={targetPath} scale={metrics.fileScale} />
        </div>
      )}

      <span
        className={[
          isOpenInEditor ? 'ms-tree-label--open' : '',
          hasBinaryWarning ? 'ms-tree-label--binary-warning' : '',
        ].filter(Boolean).join(' ') || undefined}
        style={{
          whiteSpace:   'nowrap',
          overflow:     'hidden',
          textOverflow: 'ellipsis',
          fontSize:     `${metrics.fontSize}px`,
          // Color the filename itself when decorated (e.g. yellow for Modified)
          color: ownDecoration ? ownDecoration.color : undefined,
        }}
      >
        {file.name}
      </span>

      {(() => {
        const cleanTarget = targetPath.replace(/\\/g, '/').replace(/\/+$/, '');
        const isBookmarked = bookmarkedFiles.some(
          (b) => b.path.replace(/\\/g, '/').replace(/\/+$/, '') === cleanTarget,
        );
        if (!isBookmarked) return null;
        return (
          <Icon
            name="star"
            size={11}
            title={t('Bookmarked')}
            style={{
              opacity: 0.46,
              color: 'var(--ms-text-faded)',
              flexShrink: 0,
              marginLeft: '6px',
            }}
          />
        );
      })()}

      {lastEditedLabel && (
        <span
          className="ms-tree-last-edited"
          style={{ paddingRight: ownDecoration ? '4px' : '8px' }}
        >
          {lastEditedLabel}
        </span>
      )}

      {/* Badge: 'M', 'U', 'A', 'D' etc. */}
      {ownDecoration && ownDecoration.badge && (
        <DecorationBadge
          badge={ownDecoration.badge}
          color={ownDecoration.color}
          tooltip={ownDecoration.tooltip}
          hasLeftSibling={Boolean(lastEditedLabel)}
        />
      )}
    </div>
  );
};