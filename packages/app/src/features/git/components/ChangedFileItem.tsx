// src/features/git/components/ChangedFileItem.tsx
// Styled like explorer FileTree leaf rows (ms-file-item + ROW_HEIGHT).

import React, { useEffect, useRef, useState } from 'react';
import { Icon }       from '@/ui/components/Icon/IconRegistry';
import { FileIcon }   from '@/ui/components/FileIcon/DefaultIconTheme';
import { Checkbox }   from '@/ui/components/Checkbox/Checkbox';
import { GIT_STATUS_META } from '../store/gitStore';
import type { GitChangedFile } from '../store/gitStore';
import { resolveExplorerMetrics } from '@/features/explorer/components/FileTree/constant/constants';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { t, useLocale } from '@/core/l10n';

const LONG_PRESS_MS = 450;

interface ChangedFileItemProps {
  file:        GitChangedFile;
  /** Nesting depth when rendered inside a folder tree (0 = root). */
  depth?:      number;
  /** Honour git / explorer icon settings. Default true. */
  showFileIcon?: boolean;
  /** Whether multi-select mode is currently active (any row selected). */
  multiSelectActive?: boolean;
  /** Whether this row is currently selected in multi-select mode. */
  selected?: boolean;
  /** Toggle this row's selection state. */
  onToggleSelect?: (path: string) => void;
  /** Open rich context menu at screen coordinates. */
  onOpenMenu?: (x: number, y: number, file: GitChangedFile) => void;
  actionIcon:  string;
  actionTitle: string;
  actionLoading?: boolean;
  onAction:    (path: string) => void;
  action2Icon?:  string;
  action2Title?: string;
  action2Loading?: boolean;
  onAction2?:    (path: string) => void;
  onClick?:    (file: GitChangedFile) => void;
}

export const ChangedFileItem: React.FC<ChangedFileItemProps> = ({
  file,
  depth = 0,
  showFileIcon = true,
  multiSelectActive = false,
  selected = false,
  onToggleSelect,
  onOpenMenu,
  actionIcon, actionTitle, actionLoading = false, onAction,
  action2Icon, action2Title, action2Loading = false, onAction2,
  onClick,
}) => {
  useLocale();
  const [hovered, setHovered] = useState(false);
  const [isTouchActive, setIsTouchActive] = useState(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = useRef(false);
  const settings = useSettingsStore(s => s.settings);
  const multiSelectEnabled = settings['git.multiSelect'] ?? true;
  const metrics = resolveExplorerMetrics(settings);
  const meta = GIT_STATUS_META[file.status];

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => clearLongPress, []);

  // Nested under Collapsible guide-line — only flat (depth 0) shows path hint
  const showPathLabel = depth === 0;
  const parts      = file.path.split('/');
  const folderPath = parts.slice(1, -1).join('/');

  const handleRowClick = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    if (multiSelectActive && onToggleSelect) {
      onToggleSelect(file.path);
      return;
    }
    onClick?.(file);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (!onOpenMenu) return;
    e.preventDefault();
    e.stopPropagation();
    onOpenMenu(e.clientX, e.clientY, file);
  };

  return (
    <div
      className={`ms-file-item${isTouchActive ? ' ms-touch-active' : ''}`}
      onClick={handleRowClick}
      onContextMenu={handleContextMenu}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onTouchStart={(e) => {
        if (e.touches.length === 1) {
          const pt = e.touches[0]!;
          touchStartRef.current = { x: pt.clientX, y: pt.clientY };
          longPressTriggeredRef.current = false;
          setIsTouchActive(true);
          if (multiSelectEnabled && onToggleSelect) {
            clearLongPress();
            longPressTimerRef.current = setTimeout(() => {
              longPressTimerRef.current = null;
              longPressTriggeredRef.current = true;
              setIsTouchActive(false);
              onToggleSelect(file.path);
            }, LONG_PRESS_MS);
          }
        }
      }}
      onTouchMove={(e) => {
        if (touchStartRef.current && e.touches.length === 1) {
          const pt = e.touches[0]!;
          if (Math.hypot(pt.clientX - touchStartRef.current.x, pt.clientY - touchStartRef.current.y) > 8) {
            touchStartRef.current = null;
            setIsTouchActive(false);
            clearLongPress();
          }
        }
      }}
      onTouchEnd={() => {
        touchStartRef.current = null;
        setIsTouchActive(false);
        clearLongPress();
      }}
      onTouchCancel={() => {
        touchStartRef.current = null;
        setIsTouchActive(false);
        clearLongPress();
      }}
      style={{
        minHeight:   `${metrics.rowHeight}px`,
        display:     'flex',
        alignItems:  'center',
        gap:         '6px',
        padding:     `${metrics.rowPaddingY}px 8px ${metrics.rowPaddingY}px 4px`,
        cursor:      'pointer',
        backgroundColor: selected
          ? 'var(--ms-list-active-selection-bg, rgba(0, 122, 204, 0.22))'
          : isTouchActive
            ? undefined
            : hovered
              ? 'var(--ms-menu-hover-bg)'
              : undefined,
        userSelect:  'none',
        width:       '100%',
        boxSizing:   'border-box',
      }}
    >
      {multiSelectActive && onToggleSelect && (
        <div
          onClick={e => e.stopPropagation()}
          style={{ flexShrink: 0, display: 'flex', alignItems: 'center', marginLeft: '2px' }}
        >
          <Checkbox
            checked={selected}
            onChange={() => onToggleSelect(file.path)}
          />
        </div>
      )}

      {showFileIcon && (
        <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
          <FileIcon
            name={file.name}
            isDir={!!file.isDirectory}
            scale={file.isDirectory ? metrics.folderScale : metrics.fileScale}
          />
        </div>
      )}

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0, lineHeight: 1.15 }}>
        <span style={{
          fontSize:       `${metrics.fontSize}px`,
          whiteSpace:     'nowrap',
          overflow:       'hidden',
          textOverflow:   'ellipsis',
          color:          meta.color,
          textDecoration: meta.decoration,
          fontStyle:      meta.style,
        }}>
          {file.name}
        </span>
        {showPathLabel && folderPath ? (
          <span style={{
            fontSize:     '9px',
            color:        'var(--ms-text-faded)',
            whiteSpace:   'nowrap',
            overflow:     'hidden',
            textOverflow: 'ellipsis',
            fontStyle:    'italic',
          }}>
            {folderPath}
          </span>
        ) : null}
      </div>

      <div
        className="git-item-actions"
        style={{
          display:    'flex',
          alignItems: 'center',
          gap:        '4px',
          flexShrink: 0,
        }}
      >
        {action2Icon && onAction2 && (
          <span
            className="git-file-action"
            title={action2Title ? t(action2Title) : undefined}
            aria-busy={action2Loading || undefined}
            onClick={e => {
              e.stopPropagation();
              if (!action2Loading) onAction2(file.path);
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '3px',
              color: 'var(--ms-text-faded)',
              borderRadius: '3px',
              cursor: action2Loading ? 'wait' : 'pointer',
              opacity: action2Loading ? 0.85 : 1,
            }}
          >
            <Icon
              name={(action2Loading ? 'loading' : action2Icon) as any}
              size={16}
              className={action2Loading ? 'spin-animation' : undefined}
            />
          </span>
        )}
        <span
          className="git-file-action"
          title={t(actionTitle)}
          aria-busy={actionLoading || undefined}
          onClick={e => {
            e.stopPropagation();
            if (!actionLoading) onAction(file.path);
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: '3px',
            color: 'var(--ms-text-faded)',
            borderRadius: '3px',
            cursor: actionLoading ? 'wait' : 'pointer',
            opacity: actionLoading ? 0.85 : 1,
          }}
        >
          <Icon
            name={(actionLoading ? 'loading' : actionIcon) as any}
            size={16}
            className={actionLoading ? 'spin-animation' : undefined}
          />
        </span>
        {onOpenMenu && (
          <span
            className="git-file-action"
            title={t('More Actions...')}
            onClick={e => {
              e.stopPropagation();
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
              onOpenMenu(rect.left, rect.bottom + 2, file);
            }}
            style={{ display: 'flex', alignItems: 'center', padding: '3px', color: 'var(--ms-text-faded)', borderRadius: '3px' }}
          >
            <Icon name="ellipsis" size={16} />
          </span>
        )}
      </div>

      <span
        title={t(meta.label)}
        style={{
          fontSize:   '11px',
          fontWeight: 700,
          color:      meta.color,
          flexShrink: 0,
          minWidth:   '12px',
          textAlign:  'right',
        }}
      >
        {meta.badge}
      </span>
    </div>
  );
};