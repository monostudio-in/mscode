// src/ui/components/FilePicker/FilePickerToolbar.tsx
import React, { useMemo, useState } from 'react';
import { Icon } from '../Icon/IconRegistry';
import { InputAction } from '../InputBox/InputBox';
import { rectToMenuAnchor, useMenuStore, type MenuAnchorRect, type MenuItem } from '@/store/menuStore';
import type { BookmarkFolder } from '@/store/recentStore';
import { t, useLocale } from '@/core/l10n';

/** Decode SAF / normal paths for display — last `maxSegments` parts only. */
export function formatPickerPath(path: string, maxSegments = 3): string {
  if (!path || path === 'ROOT') return t('Computer / Workspaces');

  let raw = path;
  if (path.startsWith('content://')) {
    try {
      const doc = path.match(/\/document\/([^?#]+)/);
      if (doc) {
        raw = decodeURIComponent(doc[1]);
      } else {
        const tree = path.match(/\/tree\/([^/?#]+)/);
        if (tree) raw = decodeURIComponent(tree[1]);
      }
    } catch {
      raw = path;
    }
  }

  // Strip leading noise
  const parts = raw.split('/').filter(Boolean);
  if (parts.length === 0) return raw;
  if (parts.length <= maxSegments) return parts.join('/');
  return parts.slice(-maxSegments).join('/');
}

export type SortMode = 'time' | 'size' | 'name-asc' | 'name-desc' | 'type';

interface ToolbarProps {
  currentPath: string;
  allowCreate: boolean;
  onGoUp: () => void;
  onCreateFile: () => void;
  onCreateFolder: () => void;
  onRefresh: () => void;
  onAddStorage?: () => void;
  /** Breadcrumb segment limit (default 3). */
  pathSegments?: number;
  showHidden: boolean;
  onToggleHidden: () => void;
  sortMode: SortMode;
  onSortMode: (m: SortMode) => void;
  searchQuery: string;
  onSearchQuery: (q: string) => void;
  selectedCount: number;
  totalCount: number;
  onSelectAll: () => void;
  onClearSelection: () => void;
  /** Mark mode active (selection bar handles batch actions below toolbar). */
  markMode?: boolean;
  onCancelMark?: () => void;
  /** Bookmarks rendered as a star icon opening mscode-menu (hidden when empty). */
  bookmarks?: BookmarkFolder[];
  showBookmarksButton?: boolean;
  onNavigateBookmark?: (path: string) => void;
  onRemoveBookmark?: (path: string) => void;
  /** Max regular icons before overflow into ⋮ menu (default 3). */
  maxOverflow?: number;
}

type ActionDef = {
  id: string;
  icon: string;
  title: string;
  onClick: (e?: React.MouseEvent) => void;
  show: boolean;
};

export const FilePickerToolbar: React.FC<ToolbarProps> = ({
  currentPath,
  allowCreate,
  onGoUp,
  onCreateFile,
  onCreateFolder,
  onRefresh,
  onAddStorage,
  pathSegments = 3,
  showHidden,
  onToggleHidden,
  sortMode,
  onSortMode,
  searchQuery,
  onSearchQuery,
  selectedCount,
  totalCount,
  onSelectAll,
  onClearSelection,
  bookmarks = [],
  showBookmarksButton = true,
  onNavigateBookmark,
  onRemoveBookmark,
  maxOverflow = 3,
}) => {
  const locale = useLocale();
  const openMenu = useMenuStore((s) => s.openMenuDirect);
  const [searchOpen, setSearchOpen] = useState(false);

  const breadcrumb = formatPickerPath(currentPath, pathSegments);

  /** Sort options as proper MenuItem children (menu engine pattern). */
  const sortChildren: MenuItem[] = [
    {
      id: 'sort-time',
      label: t('Time (Newest first)'),
      checked: sortMode === 'time',
      onClick: () => onSortMode('time'),
    },
    {
      id: 'sort-size',
      label: t('Size (Largest first)'),
      checked: sortMode === 'size',
      onClick: () => onSortMode('size'),
    },
    {
      id: 'sort-name-asc',
      label: t('Name (A → Z)'),
      checked: sortMode === 'name-asc',
      onClick: () => onSortMode('name-asc'),
    },
    {
      id: 'sort-name-desc',
      label: t('Name (Z → A)'),
      checked: sortMode === 'name-desc',
      onClick: () => onSortMode('name-desc'),
    },
    {
      id: 'sort-type',
      label: t('Type (folders first)'),
      checked: sortMode === 'type',
      onClick: () => onSortMode('type'),
    },
  ];

  const anchorFromEvent = (e?: React.MouseEvent | React.SyntheticEvent) => {
    let x = Math.round(window.innerWidth / 2 - 110);
    let y = 72;
    let anchorRect: MenuAnchorRect | undefined;
    const target = (e?.currentTarget || e?.target) as HTMLElement | null;
    if (target && typeof target.getBoundingClientRect === 'function') {
      const r = target.getBoundingClientRect();
      x = r.left;
      y = r.top;
      anchorRect = rectToMenuAnchor(r);
    } else if (e && 'clientX' in e && typeof (e as React.MouseEvent).clientX === 'number') {
      x = (e as React.MouseEvent).clientX;
      y = (e as React.MouseEvent).clientY;
    }
    return { x, y, anchorRect };
  };

  /**
   * Open sort as a flat menu of the children themselves.
   */
  const openSortMenu = (e?: React.MouseEvent | React.SyntheticEvent) => {
    e?.stopPropagation?.();
    const { x, y, anchorRect } = anchorFromEvent(e);
    openMenu(x, y, sortChildren, 'top-left', { anchorRect });
  };

  /**
   * Open saved bookmarks inside the global mscode-menu.
   */
  const openBookmarksMenu = (e?: React.MouseEvent | React.SyntheticEvent) => {
    e?.stopPropagation?.();
    if (!bookmarks.length) return;
    const { x, y, anchorRect } = anchorFromEvent(e);
    const items: MenuItem[] = bookmarks.map((bm, idx) => ({
      id: `fp-bm-${idx}`,
      label: bm.name,
      description: formatPickerPath(bm.path, 2),
      icon: 'star',
      checked: currentPath === bm.path,
      onClick: () => onNavigateBookmark?.(bm.path),
    }));

    if (onRemoveBookmark) {
      const currentBm = bookmarks.find((b) => b.path === currentPath);
      items.push({ type: 'separator', id: 'fp-bm-sep' });
      if (currentBm) {
        items.push({
          id: 'fp-bm-remove-current',
          label: t('Remove Bookmark'),
          icon: 'trash',
          onClick: () => onRemoveBookmark(currentBm.path),
        });
      } else {
        items.push({
          id: 'fp-bm-manage-remove',
          label: t('Remove Bookmark'),
          icon: 'trash',
          children: bookmarks.map((bm, idx) => ({
            id: `fp-bm-rm-${idx}`,
            label: bm.name,
            icon: 'close',
            onClick: () => onRemoveBookmark(bm.path),
          })),
        });
      }
    }

    openMenu(x, y, items, 'top-right', { anchorRect });
  };

  const actions: ActionDef[] = useMemo(() => {
    const list: ActionDef[] = [];
    if (allowCreate && currentPath !== 'ROOT') {
      list.push(
        {
          id: 'new-file',
          icon: 'new-file',
          title: t('New File'),
          onClick: () => onCreateFile(),
          show: true,
        },
        {
          id: 'new-folder',
          icon: 'new-folder',
          title: t('New Folder'),
          onClick: () => onCreateFolder(),
          show: true,
        },
      );
    }
    if (currentPath !== 'ROOT') {
      list.push(
        {
          id: 'search',
          icon: 'search',
          title: t('Search in list'),
          onClick: () => setSearchOpen((v) => !v),
          show: true,
        },
        {
          id: 'select-all',
          icon: 'checklist',
          title: selectedCount > 0 && selectedCount === totalCount ? t('Clear selection') : t('Select all'),
          onClick: () => {
            if (selectedCount > 0 && selectedCount === totalCount) onClearSelection();
            else onSelectAll();
          },
          show: totalCount > 0,
        },
        {
          id: 'toggle-hidden',
          icon: showHidden ? 'eye' : 'eye-closed',
          title: showHidden ? t('Hide hidden files') : t('Show hidden files'),
          onClick: () => onToggleHidden(),
          show: true,
        },
        {
          id: 'sort',
          icon: 'filter',
          title: t('Sort'),
          onClick: (e) => openSortMenu(e as React.MouseEvent),
          show: true,
        },
      );
    }
    return list.filter((a) => a.show);
  }, [
    locale,
    currentPath,
    allowCreate,
    selectedCount,
    totalCount,
    showHidden,
    sortMode,
  ]);

  const primary = actions.slice(0, maxOverflow);
  const overflow = actions.slice(maxOverflow);
  const hasVisibleBookmarksBtn = Boolean(showBookmarksButton && bookmarks.length > 0);

  const openOverflow = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!overflow.length) return;
    const { x, y, anchorRect } = anchorFromEvent(e);
    const items: MenuItem[] = overflow.map((a) => {
      if (a.id === 'sort') {
        return {
          id: 'sort',
          label: 'Sort',
          icon: 'filter',
          children: sortChildren,
        };
      }
      return {
        id: a.id,
        label: a.title,
        icon: a.icon,
        onClick: () => a.onClick(e),
      };
    });
    openMenu(x, y, items, 'top-right', { anchorRect });
  };

  return (
    <div className="ms-filepicker-toolbar-wrap">
      <div className="ms-filepicker-toolbar">
        <div
          onClick={onGoUp}
          style={{
            cursor: currentPath === 'ROOT' ? 'not-allowed' : 'pointer',
            opacity: currentPath === 'ROOT' ? 0.4 : 1,
            padding: '4px',
            borderRadius: '4px',
            flexShrink: 0,
            display: 'inline-flex',
            alignItems: 'center',
          }}
          title={t('Go Up')}
        >
          <Icon name="arrow-up" size={18} />
        </div>

        <div className="ms-filepicker-breadcrumb" title={currentPath === 'ROOT' ? '' : currentPath}>
          {breadcrumb}
        </div>

        <div className="ms-filepicker-toolbar-actions" style={{ display: 'flex', gap: '6px', alignItems: 'center', flexShrink: 0 }}>
          {primary.map((a) => (
            <div key={a.id} title={a.title} style={{ display: 'inline-flex' }}>
              <InputAction
                icon={<Icon name={a.icon as any} size={18} />}
                onClick={(e) => a.onClick(e as any)}
              />
            </div>
          ))}
          {/* Pinned order: Bookmark (star, only when bookmarks exist) → Open Document (Add Storage) → Refresh */}
          {hasVisibleBookmarksBtn && (
            <div title={t('Bookmarks')} style={{ display: 'inline-flex' }}>
              <InputAction
                icon={<Icon name="star" size={18} color="#dcb67a" />}
                onClick={(e) => openBookmarksMenu(e as any)}
              />
            </div>
          )}
          {currentPath === 'ROOT' && onAddStorage && (
            <div title={t('Add Storage')} style={{ display: 'inline-flex' }}>
              <InputAction
                icon={<Icon name="root-folder-opened" size={18} />}
                onClick={() => onAddStorage()}
              />
            </div>
          )}
          <div title={t('Refresh')} style={{ display: 'inline-flex' }}>
            <InputAction
              icon={<Icon name="refresh" size={18} />}
              onClick={() => onRefresh()}
            />
          </div>
          {overflow.length > 0 && (
            <div title={t('More')} style={{ display: 'inline-flex' }}>
              <InputAction
                icon={<Icon name="ellipsis" size={18} />}
                onClick={(e) => openOverflow(e as any)}
              />
            </div>
          )}
        </div>
      </div>

      {searchOpen && currentPath !== 'ROOT' && (
        <div className="ms-filepicker-search">
          <Icon name="search" size={14} />
          <input
            className="ms-filepicker-search-input"
            placeholder={t('Filter files…')}
            value={searchQuery}
            autoFocus
            onChange={(e) => onSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <span
              className="ms-filepicker-search-clear"
              onClick={() => onSearchQuery('')}
              title={t('Clear')}
            >
              <Icon name="close" size={12} />
            </span>
          )}
        </div>
      )}
    </div>
  );
};
