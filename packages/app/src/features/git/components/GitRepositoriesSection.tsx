// src/features/git/components/GitRepositoriesSection.tsx
//
// Content-only — sidebarRegistry owns the "REPOSITORIES" header + sort action.

import React, { useState, useEffect } from 'react';
import { Icon }        from '@/ui/components/Icon/IconRegistry';
import { sidebarRegistry } from '@/core/extensionAPI/registry/sidebarRegistry';
import { useGitStore } from '../store/gitStore';
import type { GitRepository } from '../store/gitStore';
import { t, useLocale } from '@/core/l10n';

// ─── Single repo row ──────────────────────────────────────────────────────────

const RepoItem: React.FC<{ repo: GitRepository; multiRepo: boolean }> = ({ repo, multiRepo }) => {
  useLocale();
  const [hovered, setHovered] = useState(false);
  const { refresh, isLoading, openBranchPalette, selectRepository } = useGitStore();

  const handleRowClick = () => {
    if (multiRepo && !repo.isActive) {
      void selectRepository(repo.path);
    } else {
      openBranchPalette();
    }
  };

  return (
    <div
      title={repo.path}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={handleRowClick}
      style={{
        display:         'flex',
        alignItems:      'center',
        gap:             '6px',
        padding:         '4px 8px 4px 16px',
        minHeight:       '28px',
        cursor:          'pointer',
        userSelect:      'none',
        backgroundColor: hovered
          ? 'var(--ms-menu-hover-bg)'
          : (multiRepo && repo.isActive ? 'var(--ms-list-inactive-selection-bg, rgba(255,255,255,0.05))' : 'transparent'),
      }}
    >
      <Icon name="repo" size={14} style={{ flexShrink: 0, opacity: repo.isActive ? 0.95 : 0.65 }} />

      <div style={{
        flex:         1,
        minWidth:     0,
        display:      'flex',
        alignItems:   'center',
        gap:          '6px',
      }}>
        <span style={{
          fontSize:     '13px',
          fontWeight:   repo.isActive ? 600 : 500,
          overflow:     'hidden',
          textOverflow: 'ellipsis',
          whiteSpace:   'nowrap',
          color:        'var(--ms-text-bright)',
        }}>
          {repo.name}
        </span>

        {repo.isParent && (
          <span style={{
            flexShrink:   0,
            fontSize:     '10px',
            fontWeight:   500,
            color:        'var(--ms-text-faded)',
            opacity:      0.85,
          }}>
            ({t('parent')})
          </span>
        )}
      </div>

      {/* Branch + ahead/behind */}
      <div style={{
        display:    'flex',
        alignItems: 'center',
        gap:        '3px',
        flexShrink: 0,
        fontSize:   '11px',
        color:      'var(--ms-text-faded)',
      }}>
        <Icon name="git-branch" size={11} style={{ opacity: 0.7 }} />
        <span style={{ fontWeight: 500 }}>
          {repo.branch}
          {!repo.branch.includes('/') && '*'}
        </span>
        {repo.behind > 0 && (
          <span style={{ display: 'flex', alignItems: 'center', gap: '1px' }}>
            <Icon name="arrow-down" size={10} />{repo.behind}
          </span>
        )}
        {repo.ahead > 0 && (
          <span style={{ display: 'flex', alignItems: 'center', gap: '1px' }}>
            <Icon name="arrow-up" size={10} />{repo.ahead}
          </span>
        )}
      </div>

      {/* Refresh — visible on hover */}
      <span
        title={t('Refresh')}
        onClick={e => { e.stopPropagation(); void refresh({ userInitiated: true }); }}
        style={{
          display:    'flex',
          alignItems: 'center',
          padding:    '2px',
          opacity:    hovered ? 1 : 0,
          transition: 'opacity 0.1s',
          color:      'var(--ms-text-faded)',
          animation:  isLoading ? 'spin 1s linear infinite' : 'none',
        }}
      >
        <Icon name="refresh" size={13} />
      </span>
    </div>
  );
};

// ─── Section content ──────────────────────────────────────────────────────────

export const GitRepositoriesSection: React.FC = () => {
  useLocale();
  const {
    repositories,
    sortMode,
    setSortMode,
    isParentRepo,
    hasLocalRepo,
    initRepo,
    busyActions,
    setWorktreesSheetOpen,
    setReflogSheetOpen,
  } = useGitStore();
  const isInitializing = Boolean(busyActions['init']);

  // Sync sort actions with the menu so ticks update instantly inside SidebarEngine
  useEffect(() => {
    sidebarRegistry.updateSection('git', 'repositories', {
      actions: [
        {
          id: 'discovery',
          label: 'Sort by Discovery Time',
          checked: sortMode === 'discovery',
          onClick: () => setSortMode('discovery'),
        },
        {
          id: 'name',
          label: 'Sort by Name',
          checked: sortMode === 'name',
          onClick: () => setSortMode('name'),
        },
        {
          id: 'path',
          label: 'Sort by Path',
          checked: sortMode === 'path',
          onClick: () => setSortMode('path'),
        },
      ]
    });
  }, [sortMode, setSortMode]);

  const sorted = [...repositories].sort((a, b) => {
    if (sortMode === 'name') return a.name.localeCompare(b.name);
    if (sortMode === 'path') return a.path.localeCompare(b.path);
    return 0; // discovery
  });

  if (sorted.length === 0) {
    return (
      <div style={{ padding: '6px 16px', fontSize: '12px', color: 'var(--ms-text-faded)' }}>
        {t('No repositories detected.')}
      </div>
    );
  }

  const multiRepo = sorted.length > 1;

  return (
    <>
      {sorted.map(repo => <RepoItem key={repo.id} repo={repo} multiRepo={multiRepo} />)}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '4px',
          padding: '4px 10px 4px 14px',
          borderTop: '1px solid var(--ms-border-subtle, rgba(255,255,255,0.06))',
          fontSize: '11px',
        }}
      >
        <button
          type="button"
          onClick={() => setWorktreesSheetOpen(true)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            background: 'transparent',
            border: 'none',
            color: 'var(--ms-text-faded)',
            cursor: 'pointer',
            padding: '2px 5px',
            borderRadius: '3px',
            fontSize: '11px',
          }}
        >
          <Icon name="folder-library" size={12} />
          <span>{t('Worktrees')}</span>
        </button>
        <button
          type="button"
          onClick={() => setReflogSheetOpen(true)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            background: 'transparent',
            border: 'none',
            color: 'var(--ms-text-faded)',
            cursor: 'pointer',
            padding: '2px 5px',
            borderRadius: '3px',
            fontSize: '11px',
          }}
        >
          <Icon name="history" size={12} />
          <span>{t('Reflog')}</span>
        </button>
      </div>
      {isParentRepo && !hasLocalRepo && (
        <div
          onClick={() => { if (!isInitializing) void initRepo(); }}
          title={t('Initialize a separate Git repository inside the currently opened folder')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '5px 12px 5px 16px',
            fontSize: '12px',
            color: 'var(--ms-accent, #58a6ff)',
            cursor: isInitializing ? 'wait' : 'pointer',
            opacity: isInitializing ? 0.65 : 1,
            userSelect: 'none',
            borderTop: '1px solid var(--ms-border-subtle, rgba(255,255,255,0.06))',
          }}
        >
          <Icon
            name={isInitializing ? 'loading' : 'add'}
            size={13}
            className={isInitializing ? 'spin-animation' : undefined}
            style={{ flexShrink: 0 }}
          />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {isInitializing ? t('Initializing…') : t('Initialize Repository in Current Folder')}
          </span>
        </div>
      )}
    </>
  );
};
