// packages/app/src/features/explorer/components/RecentAndBookmarks/ExplorerQuickSections.tsx

import React, { useMemo } from 'react';
import { useTabStore, type Tab } from '@/store/tabStore';
import { useExplorerStore, type BookmarkedFile } from '@/features/explorer/store/exploreStore';
import { useMenuStore } from '@/store/menuStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { isTrackableFilePath } from '@/core/services/fileMetadataService';
import { t, useLocale } from '@/core/l10n';
import { resolveExplorerMetrics } from '../FileTree/constant/constants';
import { toRelativePath } from '../../utils/explorerTreeCopy';
import { isUntitledPath } from '@/core/services/fileSaveService';
import {
  formatFriendlyPath,
  getDisplayBaseName,
} from '@/features/workspace/workspacePathResolver';

function getBaseName(filePath: string, fallback: string): string {
  return getDisplayBaseName(filePath, fallback);
}

function getParentHint(filePath: string, workspacePath: string | null): string {
  const friendly = formatFriendlyPath(filePath).replace(/\\/g, '/');
  if (workspacePath) {
    const rel = toRelativePath(filePath, workspacePath).replace(/\\/g, '/').replace(/^\/+/, '');
    if (rel && rel !== friendly) {
      const slash = rel.lastIndexOf('/');
      return slash > 0 ? rel.slice(0, slash) : '';
    }
    if (rel === '') return '';
  }
  const slash = friendly.lastIndexOf('/');
  if (slash <= 0) return '';
  const parts = friendly.slice(0, slash).split('/').filter(Boolean);
  return parts.length > 2 ? parts.slice(-2).join('/') : parts.join('/');
}

function openFileByPath(path: string, name: string): void {
  const tabStore = useTabStore.getState();
  const existing = tabStore.tabs.find((tab) => tab.filePath === path || tab.id === path);
  if (existing) {
    tabStore.setActiveTab(existing.id);
    return;
  }
  tabStore.addTab({
    id: path,
    type: 'code',
    title: name,
    filePath: path,
  });
}

export const RecentOpenedSection: React.FC = () => {
  useLocale();
  const tabs = useTabStore((s) => s.tabs);
  const recentTabIds = useTabStore((s) => s.recentTabIds);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const workspacePath = useExplorerStore((s) => s.workspacePath);
  const settings = useSettingsStore((s) => s.settings);
  const showFileIcon = settings['workbench.explorer.showFileIcons'] ?? true;
  const metrics = useMemo(() => resolveExplorerMetrics(settings), [settings]);

  const recentFiles = useMemo(() => {
    const byId = new Map<string, Tab>();
    for (const tab of tabs) {
      byId.set(tab.id, tab);
    }

    const ordered: Tab[] = [];
    const seen = new Set<string>();

    // Most recently activated first
    const ids = [...recentTabIds].reverse();
    for (const id of ids) {
      const tab = byId.get(id);
      if (!tab) continue;
      const targetPath = tab.filePath || tab.id;
      if (!targetPath || isUntitledPath(targetPath) || !isTrackableFilePath(targetPath)) continue;
      if (seen.has(targetPath)) continue;
      seen.add(targetPath);
      ordered.push(tab);
    }

    // Include remaining open code tabs not yet in recentTabIds
    for (const tab of tabs) {
      const targetPath = tab.filePath || tab.id;
      if (!targetPath || isUntitledPath(targetPath) || !isTrackableFilePath(targetPath)) continue;
      if (seen.has(targetPath)) continue;
      seen.add(targetPath);
      ordered.push(tab);
    }

    return ordered.slice(0, 15);
  }, [tabs, recentTabIds]);

  if (recentFiles.length === 0) {
    return (
      <div
        style={{
          padding: '10px 12px',
          fontSize: '12px',
          color: 'var(--ms-text-faded)',
          fontStyle: 'italic',
        }}
      >
        {t('No recently opened files')}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: '2px 0' }}>
      {recentFiles.map((tab) => {
        const targetPath = tab.filePath || tab.id;
        const name = tab.title || getBaseName(targetPath, tab.id);
        const hint = getParentHint(targetPath, workspacePath);
        const isActive = tab.id === activeTabId;

        return (
          <div
            key={tab.id}
            className="ms-file-item ms-touch-item"
            onClick={() => useTabStore.getState().setActiveTab(tab.id)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: `${metrics.rowPaddingY}px 8px ${metrics.rowPaddingY}px 12px`,
              minHeight: `${metrics.rowHeight}px`,
              boxSizing: 'border-box',
              cursor: 'pointer',
              backgroundColor: isActive ? 'var(--ms-menu-hover-bg)' : undefined,
            }}
            title={formatFriendlyPath(targetPath)}
          >
            {showFileIcon && (
              <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
                <FileIcon name={name} isDir={false} filePath={targetPath} scale={metrics.fileScale} />
              </div>
            )}
            <span
              className="ms-tree-label--open"
              style={{
                fontSize: `${metrics.fontSize}px`,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {name}
            </span>
            {hint && (
              <span
                style={{
                  fontSize: '10.5px',
                  color: 'var(--ms-text-faded)',
                  opacity: 0.72,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  marginLeft: '4px',
                  flexShrink: 1,
                }}
              >
                {hint}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
};

const BookmarkedRow: React.FC<{
  item: BookmarkedFile;
  workspacePath: string | null;
  activePath: string | null;
  showFileIcon: boolean;
  metrics: ReturnType<typeof resolveExplorerMetrics>;
}> = ({ item, workspacePath, activePath, showFileIcon, metrics }) => {
  const removeBookmarkFile = useExplorerStore((s) => s.removeBookmarkFile);
  const openMenu = useMenuStore((s) => s.openMenu);
  const lpTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = React.useRef(false);

  const displayName = item.name || getBaseName(item.path, item.path);
  const hint = getParentHint(item.path, workspacePath);
  const isActive = activePath === item.path;

  const openRemoveMenu = (x: number, y: number) => {
    openMenu('sidebar/explorer/bookmarked/item', x, y, [
      {
        options: [
          {
            id: 'open-bookmarked',
            label: t('Open File'),
            icon: 'go-to-file',
            onClick: () => openFileByPath(item.path, displayName),
          },
          {
            id: 'remove-bookmark',
            label: t('Remove Bookmark'),
            icon: 'trash',
            onClick: () => removeBookmarkFile(item.path),
          },
        ],
      },
    ]);
  };

  return (
    <div
      className="ms-file-item ms-touch-item"
      title={formatFriendlyPath(item.path)}
      onClick={() => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        openFileByPath(item.path, displayName);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openRemoveMenu(e.clientX, e.clientY);
      }}
      onTouchStart={(e) => {
        const touch = e.touches[0];
        if (!touch) return;
        const startX = touch.clientX;
        const startY = touch.clientY;
        if (lpTimerRef.current) clearTimeout(lpTimerRef.current);
        lpTimerRef.current = setTimeout(() => {
          lpTimerRef.current = null;
          suppressClickRef.current = true;
          openRemoveMenu(startX, startY);
        }, 460);
      }}
      onTouchMove={() => {
        if (lpTimerRef.current) {
          clearTimeout(lpTimerRef.current);
          lpTimerRef.current = null;
        }
      }}
      onTouchEnd={() => {
        if (lpTimerRef.current) {
          clearTimeout(lpTimerRef.current);
          lpTimerRef.current = null;
        }
      }}
      onTouchCancel={() => {
        if (lpTimerRef.current) {
          clearTimeout(lpTimerRef.current);
          lpTimerRef.current = null;
        }
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: `${metrics.rowPaddingY}px 8px ${metrics.rowPaddingY}px 12px`,
        minHeight: `${metrics.rowHeight}px`,
        boxSizing: 'border-box',
        cursor: 'pointer',
        backgroundColor: isActive ? 'var(--ms-menu-hover-bg)' : undefined,
      }}
    >
      {showFileIcon && (
        <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
          <FileIcon name={displayName} isDir={false} filePath={item.path} scale={metrics.fileScale} />
        </div>
      )}
      <span
        style={{
          fontSize: `${metrics.fontSize}px`,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {displayName}
      </span>
      {hint && (
        <span
          style={{
            fontSize: '10.5px',
            color: 'var(--ms-text-faded)',
            opacity: 0.72,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            marginLeft: '4px',
            flexShrink: 1,
          }}
        >
          {hint}
        </span>
      )}
      <Icon
        name="star"
        size={11}
        style={{
          marginLeft: 'auto',
          flexShrink: 0,
          opacity: 0.48,
          color: 'var(--ms-text-faded)',
        }}
      />
    </div>
  );
};

export const BookmarkedFilesSection: React.FC = () => {
  useLocale();
  const bookmarkedFiles = useExplorerStore((s) => s.bookmarkedFiles);
  const workspacePath = useExplorerStore((s) => s.workspacePath);
  const tabs = useTabStore((s) => s.tabs);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const settings = useSettingsStore((s) => s.settings);
  const showFileIcon = settings['workbench.explorer.showFileIcons'] ?? true;
  const metrics = useMemo(() => resolveExplorerMetrics(settings), [settings]);

  const activePath = useMemo(() => {
    const active = tabs.find((tab) => tab.id === activeTabId);
    return active?.filePath ?? active?.id ?? null;
  }, [tabs, activeTabId]);

  if (bookmarkedFiles.length === 0) {
    return (
      <div
        style={{
          padding: '10px 12px',
          fontSize: '12px',
          color: 'var(--ms-text-faded)',
          fontStyle: 'italic',
        }}
      >
        {t('No bookmarked files')}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: '2px 0' }}>
      {bookmarkedFiles.map((item) => (
        <BookmarkedRow
          key={item.path}
          item={item}
          workspacePath={workspacePath}
          activePath={activePath}
          showFileIcon={showFileIcon}
          metrics={metrics}
        />
      ))}
    </div>
  );
};
