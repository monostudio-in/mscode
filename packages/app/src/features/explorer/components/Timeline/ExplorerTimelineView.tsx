// src/features/explorer/components/Timeline/ExplorerTimelineView.tsx

import React, { useCallback, useEffect, useState } from 'react';
import { Icon }                from '@/ui/components/Icon/IconRegistry';
import { t, useLocale }        from '@/core/l10n';
import { useTabStore }         from '@/store/tabStore';
import { useExplorerStore }    from '@/features/explorer/store/exploreStore';
import { useGitStore }         from '@/features/git/store/gitStore';
import { GitBackend }          from '@/features/git/core/GitBackend';
import { openFileCommitDiff }  from '@/features/git/utils/openCommitDiff';
import type { GitCommit }      from '@/features/git/types';

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '');
}

function toRelIfInsideWorkspace(cwd: string, filePath: string): string | null {
  const cleanCwd = normalizePath(cwd);
  const cleanFile = normalizePath(filePath);
  if (!cleanCwd || !cleanFile) return null;
  if (cleanFile.startsWith(`${cleanCwd}/`)) {
    return cleanFile.slice(cleanCwd.length + 1);
  }
  // If path is already relative (e.g. from diff tab), return it directly
  if (!cleanFile.startsWith('/')) {
    return cleanFile;
  }
  return null;
}

export const ExplorerTimelineView: React.FC = () => {
  useLocale();

  const workspacePath = useExplorerStore((s) => s.workspacePath);
  const activeTabId   = useTabStore((s) => s.activeTabId);
  const tabs          = useTabStore((s) => s.tabs);
  const isGitRepo     = useGitStore((s) => s.isGitRepo);
  const recentCommits = useGitStore((s) => s.recentCommits);

  const [pinnedFilePath, setPinnedFilePath] = useState<string | null>(null);
  const [commits, setCommits]               = useState<GitCommit[]>([]);
  const [loading, setLoading]               = useState(false);
  const [error, setError]                   = useState<string | null>(null);

  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const activeFilePath = activeTab?.filePath || null;

  // Clear explicit pin whenever active tab changes so Timeline tracks current active editor naturally
  useEffect(() => {
    setPinnedFilePath(null);
  }, [activeTabId]);

  const targetFilePath = pinnedFilePath || activeFilePath;
  const relPath =
    workspacePath && targetFilePath
      ? toRelIfInsideWorkspace(workspacePath, targetFilePath)
      : null;

  const fetchHistory = useCallback(async () => {
    if (!workspacePath || !isGitRepo || !relPath) {
      setCommits([]);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const list = await GitBackend.getFileHistory(workspacePath, relPath, 50);
      setCommits(list);
    } catch (e: any) {
      setError(e?.message ?? t('Could not load file history.'));
      setCommits([]);
    } finally {
      setLoading(false);
    }
  }, [workspacePath, isGitRepo, relPath]);

  useEffect(() => {
    const onShowFile = (e: Event) => {
      const detail = (e as CustomEvent<{ filePath?: string }>).detail;
      if (detail?.filePath) {
        setPinnedFilePath(detail.filePath);
      }
    };
    const onRefresh = () => {
      void fetchHistory();
    };
    window.addEventListener('ms-timeline-show-file', onShowFile);
    window.addEventListener('ms-timeline-refresh', onRefresh);
    return () => {
      window.removeEventListener('ms-timeline-show-file', onShowFile);
      window.removeEventListener('ms-timeline-refresh', onRefresh);
    };
  }, [fetchHistory]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory, recentCommits]);

  if (!targetFilePath) {
    return (
      <div style={{ padding: '10px 16px', color: 'var(--ms-text-faded)', fontSize: '12px' }}>
        {t('Open a file to view its Git timeline.')}
      </div>
    );
  }

  if (!workspacePath || !isGitRepo || !relPath) {
    return (
      <div style={{ padding: '10px 16px', color: 'var(--ms-text-faded)', fontSize: '12px' }}>
        {t('No timeline info.')}
      </div>
    );
  }

  const fileName = relPath.split('/').pop() || relPath;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: '2px 0' }}>
      <div
        style={{
          padding: '4px 12px',
          fontSize: '11px',
          color: 'var(--ms-text-faded)',
          borderBottom: '1px solid var(--ms-border-dark, #242424)',
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
        }}
        title={relPath}
      >
        <Icon name="history" size={12} style={{ opacity: 0.75, flexShrink: 0 }} />
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {fileName}
        </span>
      </div>

      {loading && (
        <div style={{ padding: '10px 16px', color: 'var(--ms-text-faded)', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Icon name="loading" size={12} className="spin-animation" />
          <span>{t('Loading file history...')}</span>
        </div>
      )}

      {!loading && error && (
        <div style={{ padding: '10px 12px', color: '#f44747', fontSize: '12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{error}</span>
          <button
            type="button"
            onClick={() => void fetchHistory()}
            style={{
              background: 'transparent',
              border: '1px solid var(--ms-border-dark, #3a3a3a)',
              color: 'var(--ms-text-bright)',
              borderRadius: '3px',
              padding: '2px 8px',
              fontSize: '11px',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            {t('Retry')}
          </button>
        </div>
      )}

      {!loading && !error && commits.length === 0 && (
        <div style={{ padding: '10px 16px', color: 'var(--ms-text-faded)', fontSize: '12px' }}>
          {t('No commits yet for this file.')}
        </div>
      )}

      {!loading && !error && commits.map((commit) => (
        <div
          key={commit.hash}
          onClick={() => void openFileCommitDiff(workspacePath, relPath, commit)}
          style={{
            padding: '6px 12px',
            borderBottom: '1px solid var(--ms-border-dark, #242424)',
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
            transition: 'background 0.15s',
          }}
          onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ms-menu-hover-bg)')}
          onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          title={`${commit.message} (${commit.hash})`}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Icon name="git-commit" size={12} style={{ flexShrink: 0, color: 'var(--ms-accent)', opacity: 0.75 }} />
            <span style={{
              flex: 1,
              fontSize: '12px',
              color: 'var(--ms-text-bright)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}>
              {commit.message}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', paddingLeft: '18px', alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '10px', color: 'var(--ms-accent)', fontFamily: 'monospace', fontWeight: 600 }}>
              {commit.shortHash}
            </span>
            <span style={{ fontSize: '10px', color: 'var(--ms-text-faded)' }}>{commit.author}</span>
            <span style={{ fontSize: '10px', color: 'var(--ms-text-faded)', opacity: 0.75 }}>{commit.date}</span>
          </div>
        </div>
      ))}
    </div>
  );
};
