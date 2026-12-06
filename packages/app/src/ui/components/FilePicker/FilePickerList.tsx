// src/ui/components/FilePicker/FilePickerList.tsx
import React, {
  useRef,
  useEffect,
  useLayoutEffect,
  useState,
  useCallback,
  useMemo,
  useImperativeHandle,
  forwardRef,
} from 'react';
import { haptic } from '@mono/editor';
import { Icon, type IconName } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '../FileIcon/DefaultIconTheme';
import type { FileStat } from '@/core/fileSystem/IFileSystem';
import {
  FolderMetaScheduler,
  folderMetaCache,
  formatByteSize,
  formatFolderCounts,
  formatSmartTimestamp,
  type FolderMetaSummary,
} from './filePickerMeta';
import { t, useLocale } from '@/core/l10n';

const ROOT_STORAGE_LABELS = new Set([
  'Internal Storage',
  'MS Projects',
  'MS System (Data)',
  'External Storage',
  'Storage',
]);

export interface InlineEditState {
  isNew: boolean;
  isFolder: boolean;
  initialName: string;
  targetPath: string;
}

export interface FilePickerListHandle {
  getScrollTop: () => number;
  setScrollTop: (top: number) => void;
}

export interface FilePickerDisplayOptions {
  showFileSize: boolean;
  showTimestamps: boolean;
  showFolderCounts: boolean;
  showFolderSize: boolean;
}

const DEFAULT_DISPLAY_OPTIONS: FilePickerDisplayOptions = {
  showFileSize: true,
  showTimestamps: true,
  showFolderCounts: true,
  showFolderSize: true,
};

interface FileListProps {
  items: FileStat[];
  currentPath: string;
  /** Directory path that `items` currently belong to (ensures async back-scroll restores accurately). */
  itemsLoadedPath?: string;
  /** True when showing the top-level Storage Locations root page. */
  isStorageRootView?: boolean;
  /** User settings controlling which metadata pieces are shown. */
  displayOptions?: FilePickerDisplayOptions;
  mode: 'file' | 'folder' | 'saveAs' | 'multiFile';
  selectedPaths: Set<string>;
  /** Folder path the user just navigated back from — receives a subtle highlight. */
  lastReturnedPath?: string | null;
  /** Incrementing token to force re-scanning visible folder stats (e.g., on manual refresh). */
  refreshVersion?: number;
  /** Desired scroll restoration target when entering (0) or navigating back (saved offset). */
  pendingScrollTop?: { path: string; top: number; nonce: number } | null;
  onScrollRestored?: () => void;
  inlineEdit: InlineEditState | null;
  onItemClick: (item: FileStat) => void;
  onItemDoubleClick: (item: FileStat) => void;
  onContextMenu: (
    e: React.MouseEvent | { clientX: number; clientY: number; preventDefault: () => void },
    item?: FileStat,
  ) => void;
  onInlineEditSubmit: (newName: string) => void;
  onInlineEditCancel: () => void;
  /** Toggle selection without opening folder (checkbox / mark). */
  onToggleSelect?: (item: FileStat) => void;
  /** When true, show mark checkboxes. */
  markMode?: boolean;
}

const LONG_PRESS_MS = 460;
const TOUCH_MOVE_CANCEL_PX = 8;
const ROW_HEIGHT = 56;
const OVERSCAN = 8;

const getRootIcon = (name: string): IconName => {
  if (name.includes('Internal')) return 'folder-android';
  if (name.includes('MS Projects')) return 'folder-active';
  if (name.includes('MS System')) return 'settings';
  if (name.includes('Termux')) return 'folder-linux';
  return 'folder';
};

interface RowProps {
  item: FileStat;
  topPx: number;
  locale: string;
  isRoot: boolean;
  isStorageRootView: boolean;
  displayOptions: FilePickerDisplayOptions;
  isSelected: boolean;
  isLastReturned: boolean;
  isDisabled: boolean;
  isEditing: boolean;
  showCheck: boolean;
  folderMeta?: FolderMetaSummary;
  nowMs: number;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onInlineEditSubmit: (val: string) => void;
  onRowClick: (item: FileStat, isDisabled: boolean) => void;
  onRowDoubleClick: (item: FileStat, isDisabled: boolean) => void;
  onRowContextMenu: (e: React.MouseEvent, item: FileStat) => void;
  onRowTouchStart: (e: React.TouchEvent, item: FileStat) => void;
  onRowTouchMove: (e: React.TouchEvent) => void;
  onRowTouchEnd: () => void;
  onToggleSelect?: (item: FileStat) => void;
}

const FilePickerRow = React.memo<RowProps>(
  ({
    item,
    topPx,
    locale: _locale,
    isRoot,
    isStorageRootView,
    displayOptions,
    isSelected,
    isLastReturned,
    isDisabled,
    isEditing,
    showCheck,
    folderMeta,
    nowMs,
    inputRef,
    onKeyDown,
    onInlineEditSubmit,
    onRowClick,
    onRowDoubleClick,
    onRowContextMenu,
    onRowTouchStart,
    onRowTouchMove,
    onRowTouchEnd,
    onToggleSelect,
  }) => {
    const timestampLabel = displayOptions.showTimestamps
      ? item.isDirectory
        ? formatSmartTimestamp(item.ctime ?? item.mtime, nowMs)
        : formatSmartTimestamp(item.mtime, nowMs)
      : '';

    const fileSizeLabel =
      !item.isDirectory && displayOptions.showFileSize ? formatByteSize(item.size) : '';
    const folderCountsLabel =
      item.isDirectory && folderMeta && displayOptions.showFolderCounts
        ? formatFolderCounts(folderMeta.folderCount, folderMeta.fileCount)
        : '';
    const folderSizeLabel =
      item.isDirectory && folderMeta && displayOptions.showFolderSize
        ? formatByteSize(folderMeta.sizeBytes, folderMeta.truncated)
        : '';

    const storageInlineParts: string[] = [];
    if (isStorageRootView) {
      if (folderCountsLabel) storageInlineParts.push(folderCountsLabel);
      if (folderSizeLabel) storageInlineParts.push(folderSizeLabel);
      if (timestampLabel) storageInlineParts.push(timestampLabel);
      if (storageInlineParts.length === 0 && item.path) {
        storageInlineParts.push(
          item.path.startsWith('content://')
            ? decodeURIComponent(item.path.split('/tree/')[1]?.split('/document/')[0] || item.path)
            : item.path,
        );
      }
    }

    const hasSubRow = isStorageRootView
      ? storageInlineParts.length > 0
      : Boolean(timestampLabel || fileSizeLabel || folderCountsLabel || folderSizeLabel);

    return (
      <div
        className="ms-filepicker-vrow"
        style={{
          height: ROW_HEIGHT,
          transform: `translate3d(0, ${topPx}px, 0)`,
        }}
      >
        <div
          onClick={() => onRowClick(item, isDisabled)}
          onDoubleClick={() => onRowDoubleClick(item, isDisabled)}
          onContextMenu={(e) => onRowContextMenu(e, item)}
          onTouchStart={(e) => onRowTouchStart(e, item)}
          onTouchMove={onRowTouchMove}
          onTouchEnd={onRowTouchEnd}
          onTouchCancel={onRowTouchEnd}
          className={[
            'ms-filepicker-item',
            'ms-touch-item',
            isSelected ? 'selected' : '',
            isLastReturned && !isSelected ? 'last-visited' : '',
            isDisabled ? 'disabled' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {showCheck && (
            <button
              type="button"
              className={`ms-filepicker-check ${isSelected ? 'checked' : ''}`}
              title={isSelected ? t('Unmark') : t('Mark')}
              onClick={(e) => {
                e.stopPropagation();
                haptic('selection');
                if (onToggleSelect) onToggleSelect(item);
              }}
            >
              {isSelected ? <Icon name="check" size={14} /> : <span className="ms-filepicker-check-box" />}
            </button>
          )}

          <div className="ms-filepicker-icon-wrap" aria-hidden="true">
            {isRoot ? (
              <Icon
                name={getRootIcon(item.name)}
                size={23}
                color={item.isDirectory ? '#dcb67a' : 'var(--ms-text-main)'}
              />
            ) : (
              <span className="ms-filepicker-icon-scale">
                <FileIcon name={item.name} isDir={item.isDirectory} isOpen={isSelected && item.isDirectory} filePath={item.path} />
              </span>
            )}
          </div>

          {isEditing ? (
            <div className="ms-filepicker-inline-edit">
              <input
                ref={inputRef}
                className="ms-filepicker-inline-input"
                defaultValue={item.name}
                onKeyDown={onKeyDown}
                onBlur={(e) => onInlineEditSubmit(e.target.value)}
              />
            </div>
          ) : (
            <div className="ms-filepicker-item-body">
              <div className="ms-filepicker-item-name">
                {isRoot && ROOT_STORAGE_LABELS.has(item.name) ? t(item.name) : item.name}
              </div>
              {hasSubRow && isStorageRootView ? (
                <div className="ms-filepicker-item-meta ms-filepicker-item-meta--inline">
                  <span className="ms-filepicker-meta-inline">
                    {storageInlineParts.join(' · ')}
                  </span>
                </div>
              ) : (
                hasSubRow && (
                  <div className="ms-filepicker-item-meta">
                    <span className="ms-filepicker-meta-time">{timestampLabel}</span>
                    {item.isDirectory ? (
                      (folderCountsLabel || folderSizeLabel) && (
                        <span className="ms-filepicker-meta-right">
                          {folderCountsLabel && (
                            <span className="ms-filepicker-meta-counts">{folderCountsLabel}</span>
                          )}
                          {folderCountsLabel && folderSizeLabel && (
                            <span className="ms-filepicker-meta-sep" aria-hidden="true">
                              |
                            </span>
                          )}
                          {folderSizeLabel && (
                            <span className="ms-filepicker-meta-size">{folderSizeLabel}</span>
                          )}
                        </span>
                      )
                    ) : (
                      fileSizeLabel && (
                        <span className="ms-filepicker-meta-right">
                          <span className="ms-filepicker-meta-size">{fileSizeLabel}</span>
                        </span>
                      )
                    )}
                  </div>
                )
              )}
            </div>
          )}
        </div>
      </div>
    );
  },
);

FilePickerRow.displayName = 'FilePickerRow';

export const FilePickerList = forwardRef<FilePickerListHandle, FileListProps>(
  (
    {
      items,
      currentPath,
      itemsLoadedPath,
      isStorageRootView = false,
      displayOptions = DEFAULT_DISPLAY_OPTIONS,
      mode,
      selectedPaths,
      lastReturnedPath = null,
      refreshVersion = 0,
      pendingScrollTop = null,
      onScrollRestored,
      inlineEdit,
      onItemClick,
      onItemDoubleClick,
      onContextMenu,
      onInlineEditSubmit,
      onInlineEditCancel,
      onToggleSelect,
      markMode = false,
    },
    ref,
  ) => {
    const locale = useLocale();
    const scrollRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const longPressFired = useRef(false);
    const touchPos = useRef<{ x: number; y: number } | null>(null);
    const scrollRaf = useRef<number | null>(null);

    const [scrollTop, setScrollTop] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(480);
    const [folderMetaVersion, setFolderMetaVersion] = useState(0);
    const metaRafRef = useRef<number | null>(null);
    const schedulerRef = useRef<FolderMetaScheduler | null>(null);
    const nowMs = useMemo(() => Date.now(), [currentPath, refreshVersion, items.length]);

    if (!schedulerRef.current) {
      schedulerRef.current = new FolderMetaScheduler();
    }

    useImperativeHandle(ref, () => ({
      getScrollTop: () => scrollRef.current?.scrollTop ?? 0,
      setScrollTop: (top: number) => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop = top;
          setScrollTop(top);
        }
      },
    }));

    // Subscribe to background folder metadata updates (rAF-batched to avoid render storms)
    useEffect(() => {
      const scheduler = schedulerRef.current!;
      const unsub = scheduler.subscribe(() => {
        if (metaRafRef.current !== null) return;
        metaRafRef.current = window.requestAnimationFrame(() => {
          metaRafRef.current = null;
          setFolderMetaVersion((v) => v + 1);
        });
      });
      return () => {
        unsub();
        scheduler.reset();
        if (metaRafRef.current !== null) {
          cancelAnimationFrame(metaRafRef.current);
          metaRafRef.current = null;
        }
      };
    }, []);

    // Cancel stale scans when directory or refresh token changes
    useEffect(() => {
      schedulerRef.current?.reset();
    }, [currentPath, refreshVersion]);

    // Measure viewport height for windowing
    useEffect(() => {
      const el = scrollRef.current;
      if (!el) return;
      const update = () => {
        const h = el.clientHeight;
        if (h > 0) setViewportHeight(h);
      };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    // Scroll reset on folder enter / scroll restoration on back navigation
    useLayoutEffect(() => {
      if (!pendingScrollTop || pendingScrollTop.path !== currentPath) return;
      const el = scrollRef.current;
      if (!el) return;

      const target = Math.max(0, pendingScrollTop.top);
      // Immediately snap to 0 when entering a folder so parent offset never flashes
      if (target === 0) {
        el.scrollTop = 0;
        setScrollTop(0);
      }

      // Wait until the target directory's items have actually arrived before restoring non-zero offset
      if (itemsLoadedPath !== undefined && itemsLoadedPath !== currentPath) {
        return;
      }

      el.scrollTop = target;
      setScrollTop(target);

      const raf = window.requestAnimationFrame(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop = target;
          setScrollTop(scrollRef.current.scrollTop);
        }
        onScrollRestored?.();
      });
      return () => cancelAnimationFrame(raf);
    }, [pendingScrollTop, currentPath, itemsLoadedPath, items.length, onScrollRestored]);

    useEffect(() => {
      if (inlineEdit && inputRef.current) {
        inputRef.current.focus();
        const dotIndex = inlineEdit.initialName.lastIndexOf('.');
        if (dotIndex > 0 && !inlineEdit.isFolder) {
          inputRef.current.setSelectionRange(0, dotIndex);
        } else {
          inputRef.current.select();
        }
      }
    }, [inlineEdit]);

    const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
      const nextTop = e.currentTarget.scrollTop;
      if (scrollRaf.current !== null) return;
      scrollRaf.current = window.requestAnimationFrame(() => {
        scrollRaf.current = null;
        setScrollTop(scrollRef.current?.scrollTop ?? nextTop);
      });
    }, []);

    useEffect(() => {
      return () => {
        if (scrollRaf.current !== null) cancelAnimationFrame(scrollRaf.current);
      };
    }, []);

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') onInlineEditSubmit(e.currentTarget.value);
        if (e.key === 'Escape') onInlineEditCancel();
      },
      [onInlineEditSubmit, onInlineEditCancel],
    );

    const clearLongPress = useCallback(() => {
      if (longPressTimer.current) {
        clearTimeout(longPressTimer.current);
        longPressTimer.current = null;
      }
      touchPos.current = null;
    }, []);

    const startLongPress = useCallback(
      (item: FileStat, x: number, y: number) => {
        longPressFired.current = false;
        touchPos.current = { x, y };
        if (longPressTimer.current) clearTimeout(longPressTimer.current);
        longPressTimer.current = setTimeout(() => {
          longPressFired.current = true;
          haptic('selection');
          onContextMenu(
            {
              clientX: x,
              clientY: y,
              preventDefault: () => {},
            },
            item,
          );
        }, LONG_PRESS_MS);
      },
      [onContextMenu],
    );

    const handleRowClick = useCallback(
      (item: FileStat, isDisabled: boolean) => {
        if (longPressFired.current) {
          longPressFired.current = false;
          return;
        }
        if (isDisabled) return;
        haptic('soft');
        onItemClick(item);
      },
      [onItemClick],
    );

    const handleRowDoubleClick = useCallback(
      (item: FileStat, isDisabled: boolean) => {
        if (!isDisabled) onItemDoubleClick(item);
      },
      [onItemDoubleClick],
    );

    const handleRowContextMenu = useCallback(
      (e: React.MouseEvent, item: FileStat) => {
        e.preventDefault();
        e.stopPropagation();
        if (currentPath === 'ROOT') return;
        onContextMenu(e, item);
      },
      [currentPath, onContextMenu],
    );

    const handleRowTouchStart = useCallback(
      (e: React.TouchEvent, item: FileStat) => {
        if (currentPath === 'ROOT') return;
        const t = e.touches[0];
        if (t) startLongPress(item, t.clientX, t.clientY);
      },
      [currentPath, startLongPress],
    );

    const handleRowTouchMove = useCallback(
      (e: React.TouchEvent) => {
        if (!touchPos.current) return;
        const t = e.touches[0];
        if (!t) return;
        const dx = Math.abs(t.clientX - touchPos.current.x);
        const dy = Math.abs(t.clientY - touchPos.current.y);
        if (dx > TOUCH_MOVE_CANCEL_PX || dy > TOUCH_MOVE_CANCEL_PX) {
          clearLongPress();
        }
      },
      [clearLongPress],
    );

    // Virtual window computation
    const totalCount = items.length;
    const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const visibleSlots = Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN * 2;
    const endIndex = Math.min(totalCount, startIndex + visibleSlots);

    // Queue lazy folder stats ONLY for currently visible / overscanned folders (when enabled by settings)
    const needFolderScan = displayOptions.showFolderCounts || displayOptions.showFolderSize;
    const visibleFolderKey = useMemo(() => {
      if (!needFolderScan) return '';
      const paths: string[] = [];
      for (let i = startIndex; i < endIndex; i++) {
        const it = items[i];
        if (it?.isDirectory && it.path) paths.push(it.path);
      }
      return paths.join('\0');
    }, [items, startIndex, endIndex, needFolderScan]);

    useEffect(() => {
      if (!visibleFolderKey) return;
      const paths = visibleFolderKey.split('\0');
      schedulerRef.current?.enqueueVisible(paths);
    }, [visibleFolderKey, refreshVersion]);

    const isRoot = currentPath === 'ROOT';
    const showCheck = (markMode || mode === 'multiFile') && !isRoot;
    const totalHeight = totalCount * ROW_HEIGHT;

    // Trigger read of folderMetaVersion so visible rows refresh when cache updates arrive
    void folderMetaVersion;

    const renderedRows: React.ReactNode[] = [];
    for (let idx = startIndex; idx < endIndex; idx++) {
      const item = items[idx];
      const isEditing = Boolean(inlineEdit && !inlineEdit.isNew && inlineEdit.targetPath === item.path);
      const isSelected = selectedPaths.has(item.path);
      const isLastReturned = Boolean(lastReturnedPath && item.path === lastReturnedPath);
      const isDisabled = mode === 'folder' && !item.isDirectory;
      const folderMeta = item.isDirectory && needFolderScan ? folderMetaCache.get(item.path) : undefined;

      renderedRows.push(
        <FilePickerRow
          key={item.path || idx}
          item={item}
          topPx={idx * ROW_HEIGHT}
          locale={locale}
          isRoot={isRoot}
          isStorageRootView={isStorageRootView}
          displayOptions={displayOptions}
          isSelected={isSelected}
          isLastReturned={isLastReturned}
          isDisabled={isDisabled}
          isEditing={isEditing}
          showCheck={showCheck}
          folderMeta={folderMeta}
          nowMs={nowMs}
          inputRef={inputRef}
          onKeyDown={handleKeyDown}
          onInlineEditSubmit={onInlineEditSubmit}
          onRowClick={handleRowClick}
          onRowDoubleClick={handleRowDoubleClick}
          onRowContextMenu={handleRowContextMenu}
          onRowTouchStart={handleRowTouchStart}
          onRowTouchMove={handleRowTouchMove}
          onRowTouchEnd={clearLongPress}
          onToggleSelect={onToggleSelect}
        />,
      );
    }

    return (
      <div
        ref={scrollRef}
        className="ms-filepicker-list"
        onScroll={handleScroll}
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenu(e);
        }}
      >
        {inlineEdit?.isNew && (
          <div className="ms-filepicker-item ms-filepicker-item--new">
            <div className="ms-filepicker-icon-wrap" aria-hidden="true">
              <span className="ms-filepicker-icon-scale">
                <FileIcon name={inlineEdit.isFolder ? 'folder' : 'file.txt'} isDir={inlineEdit.isFolder} />
              </span>
            </div>
            <div className="ms-filepicker-inline-edit">
              <input
                ref={inputRef}
                className="ms-filepicker-inline-input"
                defaultValue={inlineEdit.initialName}
                onKeyDown={handleKeyDown}
                onBlur={(e) => onInlineEditSubmit(e.target.value)}
              />
            </div>
          </div>
        )}

        {totalCount > 0 && (
          <div className="ms-filepicker-virtual-spacer" style={{ height: totalHeight }}>
            {renderedRows}
          </div>
        )}

        {totalCount === 0 && !inlineEdit?.isNew && (
          <div className="ms-filepicker-empty">{t('No files found')}</div>
        )}
      </div>
    );
  },
);

FilePickerList.displayName = 'FilePickerList';
