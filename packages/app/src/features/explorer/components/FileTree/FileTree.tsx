// src/features/explorer/components/FileTree/FileTree.tsx

import React, { useEffect, useState } from 'react';
import { fs } from '@/core/fileSystem';
import type { FileStat } from '@/core/fileSystem/IFileSystem';
import { useTabStore } from '@/store/tabStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { Collapsible } from '@/ui/components/Collapsible/Collapsible';

import { TreeNode }            from './components/TreeNode';
import { InlineInput }         from './components/InlineInput';
import { EmptyWorkspace }      from './components/EmptyWorkspace';
import { useExplorerActions }  from '../../hooks/useExplorerActions';
import {
  getParentDirPath,
  isDescendantPath,
  normalizePath,
} from '../../utils/explorerTreeCopy';

import './FileTree.css';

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

export const FileTree: React.FC = () => {
  const [rootFiles, setRootFiles] = useState<FileStat[]>([]);

  const { activeTabId } = useTabStore();
  
  const settings = useSettingsStore(s => s.settings);
  const showFolderIcon = settings['workbench.explorer.showFolderIcons'] ?? false;

  const {
    inlineAction, setInlineAction,
    refreshId, setSelectedItem,
    workspacePath, workspaceName,
    selectionMode, exitSelectionMode,
    registerLoadedDir,
    draggingPaths, dragOverPath, dragMode, touchDragPos,
    setDragState, clearDragState,
  } = useExplorerStore();

  const {
    handleFileClick,
    handleInlineSubmit,
    handleContextMenu,
    handleLongPress,
    handleDropMoveOrCopy,
  } = useExplorerActions();

  useEffect(() => {
    if (activeTabId) setSelectedItem({ path: activeTabId, isDirectory: false });
  }, [activeTabId, setSelectedItem]);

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
      fs.readDir(workspacePath)
        .then(data => {
          if (!alive) return;
          setRootFiles(data);
          registerLoadedDir(
            workspacePath,
            data.map((d) => ({ path: d.path, isDirectory: d.isDirectory })),
          );
        })
        .catch(console.error);
    } else {
      setRootFiles([]);
    }
    return () => { alive = false; };
  }, [refreshId, workspacePath, registerLoadedDir]);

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

  return (
    <div
      className={isRootDropTarget ? `ms-tree-root-drop${dragMode === 'copy' ? ' ms-tree-root-drop--copy' : ''}` : undefined}
      data-drop-dir={workspacePath || undefined}
      data-drop-is-dir="true"
      style={{ 
        padding: 0, 
        position: 'relative', 
        flex: 1, 
        display: 'flex', 
        flexDirection: 'column',
        width: workspacePath ? 'max-content' : 'auto', 
        minWidth: '100%'
      }}
      onClick={() => setSelectedItem(null)}
      onContextMenu={e => {
        setSelectedItem(null);
        handleContextMenu(e, undefined, workspacePath || '/');
      }}
      onDragOver={handleRootDragOver}
      onDragLeave={handleRootDragLeave}
      onDrop={handleRootDrop}
    >
      {!workspacePath && !inlineAction && <EmptyWorkspace />}

      {workspacePath && (
        <Collapsible
          defaultExpanded={true}
          showGuideLine={true}
          makeSticky={true}
          stickyTop={0}
          stickyZIndex={40}
          stickyLeft={0} 
          titleStyle={{ fontWeight: 'normal' }}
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
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px' }}>
              {showFolderIcon && (
                <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
                  <FileIcon name={workspaceName || 'PROJECT'} isDir={true} isOpen={true} />
                </div>
              )}
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 'normal' }}>
                {workspaceName || 'PROJECT'}
              </span>
            </div>
          }
          onHeaderClick={e => {
            e.stopPropagation();
            setSelectedItem({ path: workspacePath, isDirectory: true });
          }}
          onHeaderContextMenu={e => {
            setSelectedItem({ path: workspacePath, isDirectory: true });
            handleContextMenu(e, { path: workspacePath, isDirectory: true, name: workspaceName || 'PROJECT' } as FileStat, workspacePath);
          }}
          onHeaderDragOver={handleRootDragOver}
          onHeaderDragLeave={handleRootDragLeave}
          onHeaderDrop={handleRootDrop}
        >
          {inlineAction?.parentPath === workspacePath && inlineAction.type !== 'rename' && (
            <InlineInput action={inlineAction} onSubmit={handleInlineSubmit} onCancel={() => setInlineAction(null)} />
          )}

          {rootFiles.map((file) => (
            <TreeNode
              key={file.path}
              file={file}
              parentPath={workspacePath}
              depth={1}
              onFileClick={handleFileClick}
              onContextMenu={handleContextMenu}
              onInlineSubmit={handleInlineSubmit}
              onLongPress={handleLongPress}
              onDropMoveOrCopy={handleDropMoveOrCopy}
            />
          ))}
        </Collapsible>
      )}

      {draggingPaths.length > 0 && !touchDragPos && (
        <div className={`ms-tree-drag-banner${dragMode === 'copy' ? ' ms-tree-drag-banner--copy' : ''}`}>
          {dragMode === 'copy'
            ? `Copy ${draggingPaths.length} item${draggingPaths.length === 1 ? '' : 's'}`
            : `Move ${draggingPaths.length} item${draggingPaths.length === 1 ? '' : 's'} (hold Alt/Ctrl to copy)`}
        </div>
      )}

      {draggingPaths.length > 0 && touchDragPos && (
        <div
          className="ms-tree-touch-drag-ghost"
          style={{ left: `${touchDragPos.x}px`, top: `${touchDragPos.y}px` }}
        >
          {draggingPaths.length === 1
            ? `Move ${draggingPaths[0]!.split('/').filter(Boolean).pop() || 'item'}`
            : `Move ${draggingPaths.length} items`}
        </div>
      )}
    </div>
  );
  
};