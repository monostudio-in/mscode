// src/features/git/components/ChangedFileItem.tsx
// Styled like explorer FileTree leaf rows (ms-file-item + ROW_HEIGHT).

import React, { useRef, useState } from 'react';
import { Icon }       from '@/ui/components/Icon/IconRegistry';
import { FileIcon }   from '@/ui/components/FileIcon/DefaultIconTheme';
import { GIT_STATUS_META } from '../store/gitStore';
import type { GitChangedFile } from '../store/gitStore';
import { resolveExplorerMetrics } from '@/features/explorer/components/FileTree/constant/constants';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { t, useLocale } from '@/core/l10n';

interface ChangedFileItemProps {
  file:        GitChangedFile;
  /** Nesting depth when rendered inside a folder tree (0 = root). */
  depth?:      number;
  /** Honour git / explorer icon settings. Default true. */
  showFileIcon?: boolean;
  actionIcon:  string;
  actionTitle: string;
  onAction:    (path: string) => void;
  action2Icon?:  string;
  action2Title?: string;
  onAction2?:    (path: string) => void;
  onClick?:    (file: GitChangedFile) => void;
}

export const ChangedFileItem: React.FC<ChangedFileItemProps> = ({
  file,
  depth = 0,
  showFileIcon = true,
  actionIcon, actionTitle, onAction,
  action2Icon, action2Title, onAction2,
  onClick,
}) => {
  useLocale();
  const [hovered, setHovered] = useState(false);
  const [isTouchActive, setIsTouchActive] = useState(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const settings = useSettingsStore(s => s.settings);
  const metrics = resolveExplorerMetrics(settings);
  const meta = GIT_STATUS_META[file.status];

  // Nested under Collapsible guide-line — only flat (depth 0) shows path hint
  const showPathLabel = depth === 0;
  const parts      = file.path.split('/');
  const folderPath = parts.slice(1, -1).join('/');

  return (
    <div
      className={`ms-file-item${isTouchActive ? ' ms-touch-active' : ''}`}
      onClick={() => onClick?.(file)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onTouchStart={(e) => {
        if (e.touches.length === 1) {
          const pt = e.touches[0]!;
          touchStartRef.current = { x: pt.clientX, y: pt.clientY };
          setIsTouchActive(true);
        }
      }}
      onTouchMove={(e) => {
        if (touchStartRef.current && e.touches.length === 1) {
          const pt = e.touches[0]!;
          if (Math.hypot(pt.clientX - touchStartRef.current.x, pt.clientY - touchStartRef.current.y) > 8) {
            touchStartRef.current = null;
            setIsTouchActive(false);
          }
        }
      }}
      onTouchEnd={() => {
        touchStartRef.current = null;
        setIsTouchActive(false);
      }}
      onTouchCancel={() => {
        touchStartRef.current = null;
        setIsTouchActive(false);
      }}
      style={{
        minHeight:   `${metrics.rowHeight}px`,
        display:     'flex',
        alignItems:  'center',
        gap:         '6px',
        padding:     `${metrics.rowPaddingY}px 8px ${metrics.rowPaddingY}px 4px`,
        cursor:      'pointer',
        backgroundColor: isTouchActive ? undefined : hovered ? 'var(--ms-menu-hover-bg)' : undefined,
        userSelect:  'none',
        width:       '100%',
        boxSizing:   'border-box',
      }}
    >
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
          gap:        '6px',
          flexShrink: 0,
        }}
      >
        {action2Icon && onAction2 && (
          <span
            className="git-file-action"
            title={action2Title ? t(action2Title) : undefined}
            onClick={e => { e.stopPropagation(); onAction2(file.path); }}
            style={{ display: 'flex', alignItems: 'center', padding: '3px', color: 'var(--ms-text-faded)', borderRadius: '3px' }}
          >
            <Icon name={action2Icon as any} size={16} />
          </span>
        )}
        <span
          className="git-file-action"
          title={t(actionTitle)}
          onClick={e => { e.stopPropagation(); onAction(file.path); }}
          style={{ display: 'flex', alignItems: 'center', padding: '3px', color: 'var(--ms-text-faded)', borderRadius: '3px' }}
        >
          <Icon name={actionIcon as any} size={16} />
        </span>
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