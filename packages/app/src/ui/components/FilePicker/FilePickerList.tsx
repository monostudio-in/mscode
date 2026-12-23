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
import { haptic } from '@monostudio/editor';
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

export interface FilePickerNavTransition {
  dir: 'forward' | 'back' | 'none';
  seq: number;
}

export interface FilePickerOutgoingPage {
  items: FileStat[];
  scrollTop: number;
  isRoot: boolean;
  isStorageRootView: boolean;
  mode: 'file' | 'folder' | 'saveAs' | 'multiFile' | 'multiFolder';
  selectedPaths: Set<string>;
  lastReturnedPath: string | null;
  showCheckBase: boolean;
  dir: 'forward' | 'back';
  seq: number;
}

interface FileListProps {
  items: FileStat[];
  currentPath: string;
  /** Directory path that `items` currently belong to (ensures async back-scroll restores accurately). */
  itemsLoadedPath?: string;
  /** True when showing the top-level Storage Locations root page. */
  isStorageRootView?: boolean;
  /** User settings controlling which metadata pieces are shown. */
  displayOptions?: FilePickerDisplayOptions;
  mode: 'file' | 'folder' | 'saveAs' | 'multiFile' | 'multiFolder';
  selectedPaths: Set<string>;
  disabledPaths?: string[];
  disabledBadge?: string;
  /** Storage/folder paths that appear faded with a lock icon until unlocked in Settings. */
  lockedPaths?: string[];
  /** Called when the user taps a locked row (e.g. to explain how to unlock it). */
  onLockedItemClick?: (item: FileStat) => void;
  /** Folder path the user just navigated back from — receives a subtle highlight. */
  lastReturnedPath?: string | null;
  /** Incrementing token to force re-scanning visible folder stats (e.g., on manual refresh). */
  refreshVersion?: number;
  /** Desired scroll restoration target when entering (0) or navigating back (saved offset). */
  pendingScrollTop?: { path: string; top: number; nonce: number } | null;
  onScrollRestored?: () => void;
  /** Android page-stack folder transition state (forward push / back pop). */
  navTransition?: FilePickerNavTransition;
  /** Snapshot of departing folder view rendered underneath/over incoming page during transition. */
  outgoingPage?: FilePickerOutgoingPage | null;
  onNavTransitionEnd?: () => void;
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
  isLocked: boolean;
  disabledBadge?: string;
  isEditing: boolean;
  showCheck: boolean;
  folderMeta?: FolderMetaSummary;
  nowMs: number;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onInlineBlur: (e: React.FocusEvent<HTMLInputElement>) => void;
  onInlineEditSubmit: (val: string) => void;
  onInlineEditCancel: () => void;
  onRowClick: (item: FileStat, isDisabled: boolean, isLocked: boolean) => void;
  onRowDoubleClick: (item: FileStat, isDisabled: boolean, isLocked: boolean) => void;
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
    isLocked,
    disabledBadge,
    isEditing,
    showCheck,
    folderMeta,
    nowMs,
    inputRef,
    onKeyDown,
    onInlineBlur,
    onInlineEditSubmit,
    onInlineEditCancel,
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
          onClick={() => {
            if (!isEditing) onRowClick(item, isDisabled, isLocked);
          }}
          onDoubleClick={() => {
            if (!isEditing) onRowDoubleClick(item, isDisabled, isLocked);
          }}
          onContextMenu={(e) => {
            if (!isEditing) onRowContextMenu(e, item);
          }}
          onTouchStart={(e) => {
            if (!isEditing) onRowTouchStart(e, item);
          }}
          onTouchMove={isEditing ? undefined : onRowTouchMove}
          onTouchEnd={isEditing ? undefined : onRowTouchEnd}
          onTouchCancel={isEditing ? undefined : onRowTouchEnd}
          className={[
            'ms-filepicker-item',
            'ms-touch-item',
            isSelected ? 'selected' : '',
            isLastReturned && !isSelected ? 'last-visited' : '',
            isDisabled ? 'disabled' : '',
            isLocked ? 'locked' : '',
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
            <div
              className="ms-filepicker-inline-edit"
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.stopPropagation()}
            >
              <input
                ref={inputRef}
                className="ms-filepicker-inline-input"
                defaultValue={item.name}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                onKeyDown={onKeyDown}
                onBlur={onInlineBlur}
              />
              <button
                type="button"
                className="ms-filepicker-inline-btn ms-filepicker-inline-btn--confirm"
                title={t('Confirm')}
                aria-label={t('Confirm')}
                onMouseDown={(e) => e.preventDefault()}
                onPointerDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  onInlineEditSubmit(inputRef.current?.value ?? item.name);
                }}
              >
                <Icon name="check" size={15} />
              </button>
              <button
                type="button"
                className="ms-filepicker-inline-btn"
                title={t('Cancel')}
                aria-label={t('Cancel')}
                onMouseDown={(e) => e.preventDefault()}
                onPointerDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  onInlineEditCancel();
                }}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          ) : (
            <div className="ms-filepicker-item-body">
              <div className="ms-filepicker-item-name" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {isRoot && ROOT_STORAGE_LABELS.has(item.name) ? t(item.name) : item.name}
                </span>
                {isLocked && (
                  <span className="ms-filepicker-lock-icon" aria-label={t('Locked')}>
                    <Icon name="lock" size={13} />
                  </span>
                )}
                {isDisabled && disabledBadge && (
                  <span
                    style={{
                      fontSize: '10px',
                      color: 'var(--ms-text-faded)',
                      opacity: 0.85,
                      border: '1px solid var(--ms-border-color, #454545)',
                      borderRadius: '3px',
                      padding: '1px 5px',
                      flexShrink: 0,
                      lineHeight: 1.2,
                    }}
                  >
                    {disabledBadge}
                  </span>
                )}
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
      disabledPaths,
      disabledBadge,
      lockedPaths,
      onLockedItemClick,
      lastReturnedPath = null,
      refreshVersion = 0,
      pendingScrollTop = null,
      onScrollRestored,
      navTransition,
      outgoingPage = null,
      onNavTransitionEnd,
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
    const lastAnimatedSeqRef = useRef(0);
    const animTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [scrollTop, setScrollTop] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(480);
    const [folderMetaVersion, setFolderMetaVersion] = useState(0);
    const [activeAnim, setActiveAnim] = useState<{ dir: 'forward' | 'back'; seq: number } | null>(null);
    const metaRafRef = useRef<number | null>(null);
    const schedulerRef = useRef<FolderMetaScheduler | null>(null);
    const inlineEditReadyAtRef = useRef<number>(0);
    const inlineEditFinishedRef = useRef<boolean>(false);
    const nowMs = useMemo(() => Date.now(), [currentPath, refreshVersion, items.length]);

    if (!schedulerRef.current) {
      schedulerRef.current = new FolderMetaScheduler();
    }

    const finishPageTransition = useCallback(() => {
      if (animTimerRef.current) {
        clearTimeout(animTimerRef.current);
        animTimerRef.current = null;
      }
      setActiveAnim(null);
      onNavTransitionEnd?.();
    }, [onNavTransitionEnd]);

    // Scroll reset on folder enter / scroll restoration on back navigation.
    // Runs BEFORE activeAnim starts so the incoming list is already positioned at its exact scrollTop on frame 0.
    useLayoutEffect(() => {
      if (!pendingScrollTop || pendingScrollTop.path !== currentPath) return;
      const el = scrollRef.current;
      if (!el) return;

      const target = Math.max(0, pendingScrollTop.top);
      if (target === 0) {
        el.scrollTop = 0;
        setScrollTop(0);
      }

      if (itemsLoadedPath !== undefined && itemsLoadedPath !== currentPath) {
        return;
      }

      el.scrollTop = target;
      setScrollTop(el.scrollTop);
      onScrollRestored?.();
    }, [pendingScrollTop, currentPath, itemsLoadedPath, items.length, onScrollRestored]);

    // Trigger Android page-stack transition once the target folder's items have arrived.
    // Uses alternating parity animation classes so both incoming & outgoing layers launch on the exact same frame
    // without forced layout reflow.
    useLayoutEffect(() => {
      if (!navTransition || navTransition.dir === 'none' || navTransition.seq === 0) {
        lastAnimatedSeqRef.current = 0;
        if (animTimerRef.current) {
          clearTimeout(animTimerRef.current);
          animTimerRef.current = null;
        }
        setActiveAnim(null);
        return;
      }
      if (itemsLoadedPath !== undefined && itemsLoadedPath !== currentPath) {
        return;
      }
      if (lastAnimatedSeqRef.current === navTransition.seq) {
        return;
      }
      lastAnimatedSeqRef.current = navTransition.seq;
      const dir = navTransition.dir;
      const seq = navTransition.seq;
      setActiveAnim({ dir, seq });
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
      animTimerRef.current = setTimeout(() => {
        animTimerRef.current = null;
        setActiveAnim((curr) => (curr && curr.seq === seq ? null : curr));
        onNavTransitionEnd?.();
      }, 380);
    }, [navTransition, currentPath, itemsLoadedPath, onNavTransitionEnd]);

    useEffect(() => {
      return () => {
        if (animTimerRef.current) {
          clearTimeout(animTimerRef.current);
          animTimerRef.current = null;
        }
      };
    }, []);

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

    // Guard inline edit focus against stray blurs caused by ContextMenu closing immediately after selecting Rename / New
    useEffect(() => {
      if (!inlineEdit) {
        inlineEditFinishedRef.current = false;
        inlineEditReadyAtRef.current = 0;
        return;
      }

      inlineEditFinishedRef.current = false;
      inlineEditReadyAtRef.current = Date.now() + 420;

      const focusAndSelect = () => {
        const el = inputRef.current;
        if (!el) return;
        el.focus({ preventScroll: false });
        const dotIndex = inlineEdit.initialName.lastIndexOf('.');
        if (dotIndex > 0 && !inlineEdit.isFolder) {
          el.setSelectionRange(0, dotIndex);
        } else {
          el.select();
        }
      };

      const rafId = window.requestAnimationFrame(focusAndSelect);
      const retryTimer = window.setTimeout(() => {
        if (!inlineEditFinishedRef.current && inputRef.current && document.activeElement !== inputRef.current) {
          focusAndSelect();
        }
      }, 120);

      return () => {
        window.cancelAnimationFrame(rafId);
        window.clearTimeout(retryTimer);
      };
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

    const handleInlineCommit = useCallback(
      (val: string) => {
        if (inlineEditFinishedRef.current) return;
        inlineEditFinishedRef.current = true;
        onInlineEditSubmit(val);
      },
      [onInlineEditSubmit],
    );

    const handleInlineCancel = useCallback(() => {
      if (inlineEditFinishedRef.current) return;
      inlineEditFinishedRef.current = true;
      onInlineEditCancel();
    }, [onInlineEditCancel]);

    const handleInlineBlur = useCallback(
      (e: React.FocusEvent<HTMLInputElement>) => {
        if (inlineEditFinishedRef.current) return;
        if (Date.now() < inlineEditReadyAtRef.current) {
          // Stray blur triggered by ContextMenu close / focus restoration — keep input open and re-focus
          window.requestAnimationFrame(() => {
            if (!inlineEditFinishedRef.current && inputRef.current) {
              inputRef.current.focus();
            }
          });
          return;
        }
        handleInlineCommit(e.target.value);
      },
      [handleInlineCommit],
    );

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLInputElement>) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          handleInlineCommit(e.currentTarget.value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          handleInlineCancel();
        }
      },
      [handleInlineCommit, handleInlineCancel],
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
      (item: FileStat, isDisabled: boolean, isLocked: boolean) => {
        if (longPressFired.current) {
          longPressFired.current = false;
          return;
        }
        if (isLocked) {
          haptic('soft');
          onLockedItemClick?.(item);
          return;
        }
        if (isDisabled) return;
        haptic('soft');
        onItemClick(item);
      },
      [onItemClick, onLockedItemClick],
    );

    const handleRowDoubleClick = useCallback(
      (item: FileStat, isDisabled: boolean, isLocked: boolean) => {
        if (isLocked) return;
        if (!isDisabled) onItemDoubleClick(item);
      },
      [onItemDoubleClick],
    );

    const handleRowContextMenu = useCallback(
      (e: React.MouseEvent, item: FileStat) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(e, item);
      },
      [onContextMenu],
    );

    const handleRowTouchStart = useCallback(
      (e: React.TouchEvent, item: FileStat) => {
        const t = e.touches[0];
        if (t) startLongPress(item, t.clientX, t.clientY);
      },
      [startLongPress],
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

    // Virtual window computation — use pendingScrollTop immediately once the target directory arrives
    // so back-navigation never renders top rows for 1 frame and snaps mid-animation.
    const totalCount = items.length;
    const isPendingRestoreReady = Boolean(
      pendingScrollTop &&
      pendingScrollTop.path === currentPath &&
      (itemsLoadedPath === undefined || itemsLoadedPath === currentPath),
    );
    const effectiveScrollTop = isPendingRestoreReady ? Math.max(0, pendingScrollTop!.top) : scrollTop;
    const startIndex = Math.max(0, Math.floor(effectiveScrollTop / ROW_HEIGHT) - OVERSCAN);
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
    const disabledSet = useMemo(() => {
      if (!disabledPaths || disabledPaths.length === 0) return null;
      return new Set(
        disabledPaths.map((p) => {
          const clean = p.replace(/\\/g, '/').replace(/\/+$/, '');
          return clean === '/sdcard' || clean.startsWith('/sdcard/')
            ? `/storage/emulated/0${clean.slice('/sdcard'.length)}`
            : clean;
        }),
      );
    }, [disabledPaths]);
    const lockedSet = useMemo(() => {
      if (!lockedPaths || lockedPaths.length === 0) return null;
      return new Set(
        lockedPaths.map((p) => {
          const clean = p.replace(/\\/g, '/').replace(/\/+$/, '');
          return clean === '/sdcard' || clean.startsWith('/sdcard/')
            ? `/storage/emulated/0${clean.slice('/sdcard'.length)}`
            : clean;
        }),
      );
    }, [lockedPaths]);
    const showCheckBase = (markMode || mode === 'multiFile' || mode === 'multiFolder') && !isRoot;
    const totalHeight = totalCount * ROW_HEIGHT;

    // Trigger read of folderMetaVersion so visible rows refresh when cache updates arrive
    void folderMetaVersion;

    const renderedRows: React.ReactNode[] = [];
    for (let idx = startIndex; idx < endIndex; idx++) {
      const item = items[idx];
      const normItemPath = item.path.replace(/\\/g, '/').replace(/\/+$/, '');
      const canonicalItemPath =
        normItemPath === '/sdcard' || normItemPath.startsWith('/sdcard/')
          ? `/storage/emulated/0${normItemPath.slice('/sdcard'.length)}`
          : normItemPath;
      const isAlreadyInWorkspace = Boolean(disabledSet && disabledSet.has(canonicalItemPath));
      const isLocked = Boolean(lockedSet && lockedSet.has(canonicalItemPath));
      const isEditing = Boolean(inlineEdit && !inlineEdit.isNew && inlineEdit.targetPath === item.path);
      const isSelected = selectedPaths.has(item.path);
      const isLastReturned = Boolean(lastReturnedPath && item.path === lastReturnedPath);
      const isDisabled =
        ((mode === 'folder' || mode === 'multiFolder') && !item.isDirectory) ||
        isAlreadyInWorkspace;
      const showCheck =
        showCheckBase &&
        (mode !== 'multiFolder' || (item.isDirectory && !isAlreadyInWorkspace));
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
          isLocked={isLocked}
          disabledBadge={isAlreadyInWorkspace ? (disabledBadge || t('In workspace')) : undefined}
          isEditing={isEditing}
          showCheck={showCheck}
          folderMeta={folderMeta}
          nowMs={nowMs}
          inputRef={inputRef}
          onKeyDown={handleKeyDown}
          onInlineBlur={handleInlineBlur}
          onInlineEditSubmit={handleInlineCommit}
          onInlineEditCancel={handleInlineCancel}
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

    const showOutgoingGhost = Boolean(activeAnim && outgoingPage && outgoingPage.seq === activeAnim.seq);
    const ghostSlice = useMemo(() => {
      if (!showOutgoingGhost || !outgoingPage) return null;
      const gStart = Math.max(0, Math.floor(outgoingPage.scrollTop / ROW_HEIGHT) - 1);
      const gCount = Math.ceil(viewportHeight / ROW_HEIGHT) + 3;
      const gEnd = Math.min(outgoingPage.items.length, gStart + gCount);
      return {
        offsetY: gStart * ROW_HEIGHT - outgoingPage.scrollTop,
        rows: outgoingPage.items.slice(gStart, gEnd),
      };
    }, [showOutgoingGhost, outgoingPage, viewportHeight]);

    const animParity = activeAnim ? (activeAnim.seq % 2 === 0 ? 'a' : 'b') : 'a';
    const enterAnimClass = activeAnim
      ? activeAnim.dir === 'forward'
        ? `ms-fp-page-enter--forward-${animParity}`
        : `ms-fp-page-enter--back-${animParity}`
      : '';

    const exitAnimClass = activeAnim
      ? activeAnim.dir === 'forward'
        ? 'ms-fp-page-exit--forward'
        : 'ms-fp-page-exit--back'
      : '';

    return (
      <div className="ms-filepicker-stage">
        {showOutgoingGhost && outgoingPage && ghostSlice && (
          <div
            key={`ghost-${outgoingPage.seq}`}
            className={`ms-filepicker-page-ghost ${exitAnimClass}`}
            aria-hidden="true"
          >
            <div
              className="ms-filepicker-ghost-inner"
              style={{ transform: `translate3d(0, ${ghostSlice.offsetY}px, 0)` }}
            >
              {ghostSlice.rows.map((gItem, idx) => {
                const gFolderMeta = gItem.isDirectory && needFolderScan ? folderMetaCache.get(gItem.path) : undefined;
                const gTimestamp = displayOptions.showTimestamps
                  ? gItem.isDirectory
                    ? formatSmartTimestamp(gItem.ctime ?? gItem.mtime, nowMs)
                    : formatSmartTimestamp(gItem.mtime, nowMs)
                  : '';
                const gFileSize = !gItem.isDirectory && displayOptions.showFileSize ? formatByteSize(gItem.size) : '';
                const gFolderCounts =
                  gItem.isDirectory && gFolderMeta && displayOptions.showFolderCounts
                    ? formatFolderCounts(gFolderMeta.folderCount, gFolderMeta.fileCount)
                    : '';
                const gFolderSize =
                  gItem.isDirectory && gFolderMeta && displayOptions.showFolderSize
                    ? formatByteSize(gFolderMeta.sizeBytes, gFolderMeta.truncated)
                    : '';
                const gStorageParts: string[] = [];
                if (outgoingPage.isStorageRootView) {
                  if (gFolderCounts) gStorageParts.push(gFolderCounts);
                  if (gFolderSize) gStorageParts.push(gFolderSize);
                  if (gTimestamp) gStorageParts.push(gTimestamp);
                  if (gStorageParts.length === 0 && gItem.path) {
                    gStorageParts.push(
                      gItem.path.startsWith('content://')
                        ? decodeURIComponent(gItem.path.split('/tree/')[1]?.split('/document/')[0] || gItem.path)
                        : gItem.path,
                    );
                  }
                }
                const gHasSubRow = outgoingPage.isStorageRootView
                  ? gStorageParts.length > 0
                  : Boolean(gTimestamp || gFileSize || gFolderCounts || gFolderSize);

                const gNormPath = gItem.path.replace(/\\/g, '/').replace(/\/+$/, '');
                const gCanonicalPath =
                  gNormPath === '/sdcard' || gNormPath.startsWith('/sdcard/')
                    ? `/storage/emulated/0${gNormPath.slice('/sdcard'.length)}`
                    : gNormPath;
                const gAlreadyInWorkspace = Boolean(disabledSet && disabledSet.has(gCanonicalPath));
                const gIsLocked = Boolean(lockedSet && lockedSet.has(gCanonicalPath));
                const gIsSelected = outgoingPage.selectedPaths.has(gItem.path);
                const gIsLastReturned = Boolean(
                  outgoingPage.lastReturnedPath && gItem.path === outgoingPage.lastReturnedPath,
                );
                const gIsDisabled =
                  ((outgoingPage.mode === 'folder' || outgoingPage.mode === 'multiFolder') &&
                    !gItem.isDirectory) ||
                  gAlreadyInWorkspace;
                const gShowCheck =
                  outgoingPage.showCheckBase &&
                  (outgoingPage.mode !== 'multiFolder' || (gItem.isDirectory && !gAlreadyInWorkspace));

                return (
                  <div key={gItem.path || idx} className="ms-filepicker-ghost-row" style={{ height: ROW_HEIGHT }}>
                    <div
                      className={[
                        'ms-filepicker-item',
                        gIsSelected ? 'selected' : '',
                        gIsLastReturned && !gIsSelected ? 'last-visited' : '',
                        gIsDisabled ? 'disabled' : '',
                        gIsLocked ? 'locked' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      {gShowCheck && (
                        <span className={`ms-filepicker-check ${gIsSelected ? 'checked' : ''}`}>
                          {gIsSelected ? (
                            <Icon name="check" size={14} />
                          ) : (
                            <span className="ms-filepicker-check-box" />
                          )}
                        </span>
                      )}
                      <div className="ms-filepicker-icon-wrap">
                        {outgoingPage.isRoot ? (
                          <Icon
                            name={getRootIcon(gItem.name)}
                            size={23}
                            color={gItem.isDirectory ? '#dcb67a' : 'var(--ms-text-main)'}
                          />
                        ) : (
                          <span className="ms-filepicker-icon-scale">
                            <FileIcon
                              name={gItem.name}
                              isDir={gItem.isDirectory}
                              isOpen={gIsSelected && gItem.isDirectory}
                              filePath={gItem.path}
                            />
                          </span>
                        )}
                      </div>
                      <div className="ms-filepicker-item-body">
                        <div className="ms-filepicker-item-name" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {outgoingPage.isRoot && ROOT_STORAGE_LABELS.has(gItem.name) ? t(gItem.name) : gItem.name}
                          </span>
                          {gIsLocked && (
                            <span className="ms-filepicker-lock-icon" aria-label={t('Locked')}>
                              <Icon name="lock" size={13} />
                            </span>
                          )}
                          {gIsDisabled && gAlreadyInWorkspace && (
                            <span
                              style={{
                                fontSize: '10px',
                                color: 'var(--ms-text-faded)',
                                opacity: 0.85,
                                border: '1px solid var(--ms-border-color, #454545)',
                                borderRadius: '3px',
                                padding: '1px 5px',
                                flexShrink: 0,
                                lineHeight: 1.2,
                              }}
                            >
                              {disabledBadge || t('In workspace')}
                            </span>
                          )}
                        </div>
                        {gHasSubRow && outgoingPage.isStorageRootView ? (
                          <div className="ms-filepicker-item-meta ms-filepicker-item-meta--inline">
                            <span className="ms-filepicker-meta-inline">{gStorageParts.join(' · ')}</span>
                          </div>
                        ) : (
                          gHasSubRow && (
                            <div className="ms-filepicker-item-meta">
                              <span className="ms-filepicker-meta-time">{gTimestamp}</span>
                              {gItem.isDirectory ? (
                                (gFolderCounts || gFolderSize) && (
                                  <span className="ms-filepicker-meta-right">
                                    {gFolderCounts && <span className="ms-filepicker-meta-counts">{gFolderCounts}</span>}
                                    {gFolderCounts && gFolderSize && (
                                      <span className="ms-filepicker-meta-sep" aria-hidden="true">|</span>
                                    )}
                                    {gFolderSize && <span className="ms-filepicker-meta-size">{gFolderSize}</span>}
                                  </span>
                                )
                              ) : (
                                gFileSize && (
                                  <span className="ms-filepicker-meta-right">
                                    <span className="ms-filepicker-meta-size">{gFileSize}</span>
                                  </span>
                                )
                              )}
                            </div>
                          )
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div
          ref={scrollRef}
          className={`ms-filepicker-list${enterAnimClass ? ` ${enterAnimClass}` : ''}`}
          data-fp-anim-seq={activeAnim ? activeAnim.seq : undefined}
          onAnimationEnd={(e) => {
            if (activeAnim && e.target === e.currentTarget && e.animationName.startsWith('ms-fp-')) {
              finishPageTransition();
            }
          }}
          onScroll={handleScroll}
          onContextMenu={(e) => {
            e.preventDefault();
            onContextMenu(e);
          }}
        >
          {inlineEdit?.isNew && (
            <div
              className="ms-filepicker-item ms-filepicker-item--new"
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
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
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  onKeyDown={handleKeyDown}
                  onBlur={handleInlineBlur}
                />
                <button
                  type="button"
                  className="ms-filepicker-inline-btn ms-filepicker-inline-btn--confirm"
                  title={t('Confirm')}
                  aria-label={t('Confirm')}
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleInlineCommit(inputRef.current?.value ?? inlineEdit.initialName);
                  }}
                >
                  <Icon name="check" size={15} />
                </button>
                <button
                  type="button"
                  className="ms-filepicker-inline-btn"
                  title={t('Cancel')}
                  aria-label={t('Cancel')}
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleInlineCancel();
                  }}
                >
                  <Icon name="close" size={14} />
                </button>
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
      </div>
    );
  },
);

FilePickerList.displayName = 'FilePickerList';
