// src/features/git/components/GitHistorySection.tsx

import React, { useCallback, useState } from 'react';
import { Icon }                 from '@/ui/components/Icon/IconRegistry';
import { FileIcon }             from '@/ui/components/FileIcon/DefaultIconTheme';
import { t, useLocale }         from '@/core/l10n';
import { useGitStore }          from '../store/gitStore';
import { getCwd }               from '../store/_helpers';
import { openCommitFileDiff }   from '../utils/openCommitDiff';
import type { GitCommit, GitCommitChangedFile } from '../types';

const STATUS_BADGE_META: Record<
  GitCommitChangedFile['status'],
  { letter: string; color: string; label: string }
> = {
  added:    { letter: 'A', color: '#73c991', label: 'Added' },
  modified: { letter: 'M', color: '#e2c08d', label: 'Modified' },
  deleted:  { letter: 'D', color: '#f44747', label: 'Deleted' },
  renamed:  { letter: 'R', color: '#4fc1ff', label: 'Renamed' },
};

export const GitHistorySection: React.FC = () => {
  useLocale();
  const { recentCommits, commitFilesCache, fetchCommitFiles } = useGitStore();
  const cwd = getCwd();

  const [expandedHashes, setExpandedHashes] = useState<Record<string, boolean>>({});
  const [loadingHashes, setLoadingHashes]   = useState<Record<string, boolean>>({});
  const [errorHashes, setErrorHashes]       = useState<Record<string, string>>({});

  const loadCommitFiles = useCallback(async (hash: string) => {
    setLoadingHashes(prev => ({ ...prev, [hash]: true }));
    setErrorHashes(prev => {
      if (!prev[hash]) return prev;
      const next = { ...prev };
      delete next[hash];
      return next;
    });
    try {
      await fetchCommitFiles(hash);
    } catch (e: any) {
      setErrorHashes(prev => ({
        ...prev,
        [hash]: e?.message ?? t('Failed to load changed files.'),
      }));
    } finally {
      setLoadingHashes(prev => ({ ...prev, [hash]: false }));
    }
  }, [fetchCommitFiles]);

  const toggleCommit = useCallback((commit: GitCommit) => {
    const hash = commit.hash;
    const nextExpanded = !expandedHashes[hash];
    setExpandedHashes(prev => ({ ...prev, [hash]: nextExpanded }));

    if (nextExpanded && cwd) {
      const cacheKey = `${cwd}:${hash}`;
      if (!commitFilesCache[cacheKey] && !loadingHashes[hash]) {
        void loadCommitFiles(hash);
      }
    }
  }, [expandedHashes, cwd, commitFilesCache, loadingHashes, loadCommitFiles]);

  if (recentCommits.length === 0) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: '4px 0' }}>
      {recentCommits.map(commit => {
        const isExpanded = Boolean(expandedHashes[commit.hash]);
        const isLoading  = Boolean(loadingHashes[commit.hash]);
        const errMsg     = errorHashes[commit.hash];
        const cacheKey   = cwd ? `${cwd}:${commit.hash}` : '';
        const files      = cacheKey ? commitFilesCache[cacheKey] : undefined;

        return (
          <div
            key={commit.hash}
            style={{ borderBottom: '1px solid var(--ms-border-dark, #242424)' }}
          >
            <div
              onClick={() => toggleCommit(commit)}
              style={{
                padding: '7px 10px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
                background: isExpanded ? 'var(--ms-list-inactive-selection, rgba(255,255,255,0.03))' : 'transparent',
                transition: 'background 0.15s',
              }}
              onMouseEnter={e => (e.currentTarget.style.background = 'var(--ms-menu-hover-bg)')}
              onMouseLeave={e => (e.currentTarget.style.background = isExpanded ? 'var(--ms-list-inactive-selection, rgba(255,255,255,0.03))' : 'transparent')}
              title={t('Full Hash: {0}', commit.hash)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Icon
                  name={isExpanded ? 'chevron-down' : 'chevron-right'}
                  size={12}
                  style={{ flexShrink: 0, opacity: 0.7 }}
                />
                <Icon name="git-commit" size={12} style={{ flexShrink: 0, opacity: 0.65, color: 'var(--ms-accent)' }} />
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '12.5px', color: 'var(--ms-text-bright)' }}>
                  {commit.message}
                </span>
              </div>
              <div style={{ display: 'flex', gap: '8px', paddingLeft: '36px', alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '10px', color: 'var(--ms-accent)', fontFamily: 'monospace', fontWeight: 600 }}>{commit.shortHash}</span>
                <span style={{ fontSize: '10px', color: 'var(--ms-text-faded)' }}>{commit.author}</span>
                <span style={{ fontSize: '10px', color: 'var(--ms-text-faded)', opacity: 0.7 }}>{commit.date}</span>
              </div>
            </div>

            {isExpanded && (
              <div
                style={{
                  paddingLeft: '22px',
                  paddingBottom: '6px',
                  paddingTop: '2px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '1px',
                  background: 'rgba(0, 0, 0, 0.12)',
                }}
              >
                {isLoading && (
                  <div style={{ padding: '6px 10px', fontSize: '11.5px', color: 'var(--ms-text-faded)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Icon name="loading" size={12} className="spin-animation" />
                    <span>{t('Loading changed files...')}</span>
                  </div>
                )}

                {!isLoading && errMsg && (
                  <div style={{ padding: '6px 10px', fontSize: '11.5px', color: '#f44747', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{errMsg}</span>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); void loadCommitFiles(commit.hash); }}
                      style={{
                        background: 'transparent',
                        border: '1px solid var(--ms-border-dark, #3a3a3a)',
                        color: 'var(--ms-text-bright)',
                        borderRadius: '3px',
                        padding: '1px 6px',
                        fontSize: '11px',
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      {t('Retry')}
                    </button>
                  </div>
                )}

                {!isLoading && !errMsg && files && files.length === 0 && (
                  <div style={{ padding: '6px 10px', fontSize: '11.5px', color: 'var(--ms-text-faded)' }}>
                    {t('No file changes in this commit.')}
                  </div>
                )}

                {!isLoading && !errMsg && files && files.map(file => {
                  const meta = STATUS_BADGE_META[file.status] ?? STATUS_BADGE_META.modified;
                  const dirPart = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';

                  return (
                    <div
                      key={`${commit.hash}:${file.path}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (cwd) void openCommitFileDiff(cwd, commit, file);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '4px 10px',
                        cursor: 'pointer',
                        fontSize: '12px',
                        borderRadius: '3px',
                      }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--ms-menu-hover-bg)')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                      title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                    >
                      <span style={{ width: '14px', height: '14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <FileIcon name={file.name} isDir={false} />
                      </span>
                      <span style={{
                        color: file.status === 'deleted' ? 'var(--ms-text-faded)' : 'var(--ms-text-bright)',
                        textDecoration: file.status === 'deleted' ? 'line-through' : 'none',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        flexShrink: 0,
                        maxWidth: '55%',
                      }}>
                        {file.name}
                      </span>
                      {dirPart && (
                        <span style={{
                          flex: 1,
                          fontSize: '10.5px',
                          color: 'var(--ms-text-faded)',
                          opacity: 0.75,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}>
                          {dirPart}
                        </span>
                      )}
                      {!dirPart && <span style={{ flex: 1 }} />}
                      <span
                        title={t(meta.label)}
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 700,
                          fontFamily: 'monospace',
                          color: meta.color,
                          flexShrink: 0,
                          minWidth: '12px',
                          textAlign: 'center',
                        }}
                      >
                        {meta.letter}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};