// src/ui/components/FilePicker/FilePickerToolbar.tsx
import React, { useMemo, useState } from 'react';
import { Icon } from '../Icon/IconRegistry';
import { InputAction } from '../InputBox/InputBox';
import { rectToMenuAnchor, useMenuStore, type MenuAnchorRect, type MenuItem } from '@/store/menuStore';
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
  /** Mark mode active — show Cancel mark. */
  markMode?: boolean;
  onCancelMark?: () => void;
  /** Compress selected items (mark mode). */
  onCompress?: () => void;
  /** Max icons before overflow into ⋮ menu (default 4). */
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
  markMode = false,
  onCancelMark,
  onCompress,
  maxOverflow = 4,
}) => {
  const locale = useLocale();
  const openMenu = useMenuStore((s) => s.openMenuDirect);
  const [searchOpen, setSearchOpen] = useState(false);

  const breadcrumb = formatPickerPath(currentPath, pathSegments);

  /** Sort options as proper MenuItem children (menu engine pattern). */
  const sortChildren: MenuItem[] = [
    {
      id: 'sort-time',
      label: 'Time (Newest first)',
      checked: sortMode === 'time',
      onClick: () => onSortMode('time'),
    },
    {
      id: 'sort-size',
      label: 'Size (Largest first)',
      checked: sortMode === 'size',
      onClick: () => onSortMode('size'),
    },
    {
      id: 'sort-name-asc',
      label: 'Name (A → Z)',
      checked: sortMode === 'name-asc',
      onClick: () => onSortMode('name-asc'),
    },
    {
      id: 'sort-name-desc',
      label: 'Name (Z → A)',
      checked: sortMode === 'name-desc',
      onClick: () => onSortMode('name-desc'),
    },
    {
      id: 'sort-type',
      label: 'Type (folders first)',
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
   * Menu engine: leaf items use onClick (no children) so a click runs the action.
   * Parent+children pattern is used when Sort sits inside the overflow ⋮ menu.
   */
  const openSortMenu = (e?: React.MouseEvent | React.SyntheticEvent) => {
    e?.stopPropagation?.();
    const { x, y, anchorRect } = anchorFromEvent(e);
    // Pass children as top-level items — each is a leaf with onClick
    openMenu(x, y, sortChildren, 'top-left', { anchorRect });
  };

  const actions: ActionDef[] = useMemo(() => {
    const list: ActionDef[] = [];
    if (markMode && onCancelMark) {
      list.push({
        id: 'cancel-mark',
        icon: 'close',
        title: t('Cancel mark'),
        onClick: () => onCancelMark(),
        show: true,
      });
    }
    if (markMode && onCompress && selectedCount > 0) {
      list.push({
        id: 'compress',
        icon: 'file-zip',
        title: t('Compress…'),
        onClick: () => onCompress(),
        show: true,
      });
    }
    if (currentPath === 'ROOT' && onAddStorage) {
      list.push({
        id: 'add-storage',
        icon: 'root-folder-opened',
        title: t('Add Storage'),
        onClick: () => onAddStorage(),
        show: true,
      });
    }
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
    list.push({
      id: 'refresh',
      icon: 'refresh',
      title: t('Refresh'),
      onClick: () => onRefresh(),
      show: true,
    });
    return list.filter((a) => a.show);
  }, [
    locale,
    currentPath,
    allowCreate,
    onAddStorage,
    selectedCount,
    totalCount,
    showHidden,
    sortMode,
    markMode,
    onCompress,
  ]);

  // Primary icons (maxOverflow) + overflow ⋮ for the rest
  // Keep refresh always visible at the end of primary when possible
  const primary = actions.slice(0, maxOverflow);
  const overflow = actions.slice(maxOverflow);

  const openOverflow = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!overflow.length) return;
    const { x, y, anchorRect } = anchorFromEvent(e);
    const items: MenuItem[] = overflow.map((a) => {
      // Sort → parent with children (submenu). Do NOT put onClick on parent.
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

        <div className="ms-filepicker-toolbar-actions" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexShrink: 0 }}>
          {primary.map((a) => (
            <div key={a.id} title={a.title} style={{ display: 'inline-flex' }}>
              <InputAction
                icon={<Icon name={a.icon as any} size={18} />}
                onClick={(e) => a.onClick(e as any)}
              />
            </div>
          ))}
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
