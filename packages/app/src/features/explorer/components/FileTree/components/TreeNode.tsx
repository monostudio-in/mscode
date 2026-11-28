// src/features/explorer/components/FileTree/components/TreeNode.tsx

import React, { useEffect, useRef, useState } from 'react';
import { fs }                          from '@/core/fileSystem';
import type { FileStat }               from '@/core/fileSystem/IFileSystem';
import { useExplorerStore }            from '@/features/explorer/store/exploreStore';
import { useDecorationStore }          from '@/features/explorer/store/decorationStore';
import { FileIcon }                    from '@/ui/components/FileIcon/DefaultIconTheme';
import { Icon }                        from '@/ui/components/Icon/IconRegistry';
import { Collapsible }                 from '@/ui/components/Collapsible/Collapsible';
import { InlineInput }                 from './InlineInput';
import { ROW_HEIGHT }                  from '../constant/constants';
import { useSettingsStore }            from '@/features/settings/store/settingsStore';
import { useTabStore }                 from '@/store/tabStore';
import { useClipboardStore }           from '@/store/clipboardStore';
import { Filesystem, Directory }       from '@capacitor/filesystem';
import {
  getParentDirPath,
  isDescendantPath,
  normalizePath,
} from '../../../utils/explorerTreeCopy';

// ─── Props ───────────────────────────────────────────────────────────────────

interface TreeNodeProps {
  file:             FileStat;
  parentPath:       string;
  depth?:           number;
  onFileClick:      (file: FileStat) => void;
  onContextMenu:    (e: React.MouseEvent, file: FileStat, parentPath: string) => void;
  onInlineSubmit:   (val: string) => void;
  onLongPress:      (x: number, y: number, file: FileStat) => void;
  onDropMoveOrCopy: (sourcePaths: string[], targetDirPath: string, mode: 'move' | 'copy') => void;
}

// ─── Decoration Badge ─────────────────────────────────────────────────────────

const DecorationBadge: React.FC<{ badge: string; color: string; tooltip?: string }> = ({ badge, color, tooltip }) => (
  <span
    title={tooltip}
    style={{
      fontSize:      '10px',
      fontWeight:    700,
      color,
      marginLeft:    'auto',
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

// ─── Selection Checkbox Indicator ─────────────────────────────────────────────

const SelectionBox: React.FC<{ checked: boolean }> = ({ checked }) => (
  <span
    className={`ms-tree-select-box${checked ? ' ms-tree-select-box--checked' : ''}`}
    aria-hidden="true"
  >
    {checked && <Icon name="check" size={11} color="#ffffff" />}
  </span>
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
  onFileClick,
  onContextMenu,
  onInlineSubmit,
  onLongPress,
  onDropMoveOrCopy,
}) => {
  const [children, setChildren] = useState<FileStat[]>([]);

  const {
    selectedItem, inlineAction, setInlineAction,
    refreshId, setSelectedItem, expandedFolders, toggleFolder,
    selectionMode, selectedPaths, toggleSelectPath, registerLoadedDir,
    draggingPaths, dragOverPath, dragMode, setDragState, clearDragState,
  } = useExplorerStore();

  const activeTabId    = useTabStore(s => s.activeTabId);
  const clipboardItems = useClipboardStore(s => s.clipboardItems);
  const clipboardFile  = useClipboardStore(s => s.clipboardFile);

  const settings       = useSettingsStore(s => s.settings);
  const showFileIcon   = settings['workbench.explorer.showFileIcons']   ?? true;
  const showFolderIcon = settings['workbench.explorer.showFolderIcons'] ?? false;

  // GIT ILLUSION STATE
  const [magicDir, setMagicDir] = useState<string | null>(null);

  // Touch long-press & drag auto-expand refs
  const longPressTimerRef  = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchStartRef      = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef   = useRef<boolean>(false);
  const dragExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      if (dragExpandTimerRef.current) clearTimeout(dragExpandTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (file.name === '.git' && !file.isDirectory) {
      const checkMagic = async () => {
         try {
           const normalizedParent = parentPath.replace('/storage/emulated/0', '/sdcard');
           const safeName = normalizedParent.replace(/[^a-zA-Z0-9]/g, '_');
           
           const uriRes = await Filesystem.getUri({ directory: Directory.Data, path: '' });
           const dataPath = uriRes.uri.replace('file://', '');
           const targetHostPath = `${dataPath}/.mscode_git_repos/${safeName}`;

           const stat = await Filesystem.stat({ path: targetHostPath });
           if (stat.type === 'directory') {
              setMagicDir(targetHostPath);
           }
         } catch {
           // Silently ignore
         }
      };
      checkMagic();
    }
  }, [file.name, file.isDirectory, parentPath]);

  // Override properties if magic is active
  const isDir = file.isDirectory || magicDir !== null;
  const targetPath = magicDir !== null ? magicDir : file.path;

  // ── Decoration ──────────────────────────────────────────────────────────────
  const decorations   = useDecorationStore(s => s.decorations);
  const ownDecoration = decorations[targetPath] ?? decorations[file.path] ?? null;

  // For folders: check if any direct/nested child path has propagate:true
  const propagatedColor = isDir
    ? Object.entries(decorations).find(
        ([path, dec]) => dec.propagate && path.startsWith(targetPath + '/')
      )?.[1]?.color ?? null
    : null;

  // ── Derived State ───────────────────────────────────────────────────────────
  const isOpen           = expandedFolders.includes(targetPath);
  const isSelected       = selectedItem?.path === targetPath;
  const isMultiSelected  = selectionMode && selectedPaths.includes(targetPath);
  const isActiveTab      = !isDir && activeTabId === targetPath;
  const clipboardEntry   =
    clipboardItems.find((i) => i.path === targetPath) ??
    (clipboardFile?.path === targetPath ? clipboardFile : null);
  const isBeingDragged   = draggingPaths.includes(targetPath);
  const itemOpacity      = isBeingDragged
    ? 0.45
    : clipboardEntry
      ? (clipboardEntry.action === 'cut' ? 0.4 : 0.7)
      : 1;

  const isDropTarget = isDir && dragOverPath === targetPath;

  // ── Effects ─────────────────────────────────────────────────────────────────

  // Auto-open folder when an inline action targets it
  useEffect(() => {
    if (inlineAction?.parentPath === targetPath && !isOpen) toggleFolder(targetPath, true);
  }, [inlineAction, targetPath, isOpen, toggleFolder]);

  // Load children when folder is open
  useEffect(() => {
    let alive = true;
    if (isOpen && isDir) {
      fs.readDir(targetPath)
        .then(data => {
          if (!alive) return;
          setChildren(data);
          registerLoadedDir(
            targetPath,
            data.map((d) => ({ path: d.path, isDirectory: d.isDirectory })),
          );
        })
        .catch(console.error);
    }
    return () => { alive = false; };
  }, [isOpen, refreshId, targetPath, isDir, registerLoadedDir]);

  // ── Long-Press Touch Helpers ────────────────────────────────────────────────

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    touchStartRef.current = null;
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) {
      cancelLongPress();
      return;
    }
    const t = e.touches[0]!;
    touchStartRef.current = { x: t.clientX, y: t.clientY };
    const x = t.clientX;
    const y = t.clientY;
    cancelLongPress();
    touchStartRef.current = { x, y };

    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      suppressClickRef.current = true;
      setTimeout(() => { suppressClickRef.current = false; }, 350);
      try { navigator.vibrate?.(15); } catch { /* ignore */ }
      onLongPress(x, y, { ...file, path: targetPath, isDirectory: isDir });
    }, 460);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartRef.current || e.touches.length !== 1) {
      cancelLongPress();
      return;
    }
    const t = e.touches[0]!;
    const dx = Math.abs(t.clientX - touchStartRef.current.x);
    const dy = Math.abs(t.clientY - touchStartRef.current.y);
    if (dx > 8 || dy > 8) {
      cancelLongPress();
    }
  };

  // ── Drag & Drop Handlers ────────────────────────────────────────────────────

  const clearDragExpandTimer = () => {
    if (dragExpandTimerRef.current) {
      clearTimeout(dragExpandTimerRef.current);
      dragExpandTimerRef.current = null;
    }
  };

  const handleDragStart = (e: React.DragEvent) => {
    e.stopPropagation();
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
    setDragState({ draggingPaths: pathsToDrag, dragOverPath: null, dragMode: mode });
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

  // ── Rename Inline Input ─────────────────────────────────────────────────────
  if (inlineAction?.type === 'rename' && inlineAction.targetPath === targetPath) {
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
  const headerHeight  = 28;
  const currentZIndex = 30 - depth;

  // ── Directory Rendering ─────────────────────────────────────────────────────
  if (isDir) {
    const dirHeaderClasses = [
      isMultiSelected ? 'ms-tree-item--selected' : '',
      isDropTarget ? `ms-tree-drop-target${dragMode === 'copy' ? ' ms-tree-drop-target--copy' : ''}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <Collapsible
        expanded={isOpen}
        onToggle={() => toggleFolder(targetPath, !isOpen)}
        toggleOnHeaderClick={!selectionMode}
        showGuideLine={true}
        makeSticky={shouldStick}
        stickyTop={depth * headerHeight}
        stickyZIndex={currentZIndex}
        style={{ opacity: itemOpacity }}
        titleStyle={{ fontWeight: 'normal' }}
        headerClassName={dirHeaderClasses}
        headerDraggable={!inlineAction}
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', width: '100%' }}>
            {selectionMode && <SelectionBox checked={isMultiSelected} />}
            {showFolderIcon && (
              <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
                <FileIcon name={file.name} isDir={true} isOpen={isOpen} />
              </div>
            )}
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {file.name}
            </span>

            {/* Own decoration badge (e.g. folder-level error count '2') */}
            {ownDecoration && (
              <DecorationBadge
                badge={ownDecoration.badge}
                color={ownDecoration.color}
                tooltip={ownDecoration.tooltip}
              />
            )}

            {/* Propagated child dot — only shown when folder is collapsed */}
            {!ownDecoration && propagatedColor && !isOpen && (
              <FolderDot color={propagatedColor} />
            )}
          </div>
        }
        onHeaderClick={e => {
          e.stopPropagation();
          if (suppressClickRef.current) return;
          if (selectionMode) {
            toggleSelectPath(targetPath);
            return;
          }
          setSelectedItem({ path: targetPath, isDirectory: true });
        }}
        onHeaderContextMenu={e => {
          e.stopPropagation();
          setSelectedItem({ path: targetPath, isDirectory: true });
          onContextMenu(e, { ...file, path: targetPath, isDirectory: true }, parentPath);
        }}
        onHeaderDragStart={handleDragStart}
        onHeaderDragOver={handleDragOver}
        onHeaderDragLeave={handleDragLeave}
        onHeaderDrop={handleDrop}
        onHeaderDragEnd={handleDragEnd}
        onHeaderTouchStart={handleTouchStart}
        onHeaderTouchMove={handleTouchMove}
        onHeaderTouchEnd={cancelLongPress}
        onHeaderTouchCancel={cancelLongPress}
      >
        {/* New file / folder inline input inside this folder */}
        {inlineAction?.parentPath === targetPath && inlineAction.type !== 'rename' && (
          <InlineInput
            action={inlineAction}
            onSubmit={onInlineSubmit}
            onCancel={() => setInlineAction(null)}
          />
        )}

        {children.map((child) => (
          <TreeNode
            key={child.path}
            file={child}
            parentPath={targetPath}
            depth={depth + 1}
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
      className={`ms-file-item${isMultiSelected ? ' ms-tree-item--selected' : ''}`}
      draggable={!inlineAction}
      onClick={e => {
        e.stopPropagation();
        if (suppressClickRef.current) return;
        if (selectionMode) {
          toggleSelectPath(targetPath);
          return;
        }
        setSelectedItem({ path: targetPath, isDirectory: false });
        onFileClick({ ...file, path: targetPath });
      }}
      onContextMenu={e => {
        e.stopPropagation();
        setSelectedItem({ path: targetPath, isDirectory: false });
        onContextMenu(e, { ...file, path: targetPath }, parentPath);
      }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onDragEnd={handleDragEnd}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={cancelLongPress}
      onTouchCancel={cancelLongPress}
      style={{
        backgroundColor: isMultiSelected
          ? undefined
          : isSelected
            ? 'var(--ms-bg-activity)'
            : isActiveTab ? 'var(--ms-menu-hover-bg)' : 'transparent',
        marginLeft:  '0px',
        paddingLeft: '4px',
        height:      `${ROW_HEIGHT}px`,
        display:     'flex',
        alignItems:  'center',
        gap:         '6px',
        cursor:      'pointer',
        opacity:     itemOpacity,
      }}
    >
      {selectionMode && <SelectionBox checked={isMultiSelected} />}

      {showFileIcon && (
        <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
          <FileIcon name={file.name} isDir={false} />
        </div>
      )}

      <span style={{
        whiteSpace:   'nowrap',
        overflow:     'hidden',
        textOverflow: 'ellipsis',
        fontSize:     '13px',
        // Color the filename itself when decorated (e.g. yellow for Modified)
        color: ownDecoration ? ownDecoration.color : undefined,
      }}>
        {file.name}
      </span>

      {/* Badge: 'M', 'U', 'A', 'D' etc. */}
      {ownDecoration && (
        <DecorationBadge
          badge={ownDecoration.badge}
          color={ownDecoration.color}
          tooltip={ownDecoration.tooltip}
        />
      )}
    </div>
  );
};