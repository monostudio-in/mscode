// src/features/explorer/components/Timeline/ExplorerTimelineView.tsx

import React, { useCallback, useEffect, useState } from 'react';
import { Capacitor }           from '@capacitor/core';
import { Icon }                from '@/ui/components/Icon/IconRegistry';
import { t, useLocale }        from '@/core/l10n';
import { useTabStore }         from '@/store/tabStore';
import { useMenuStore }        from '@/store/menuStore';
import { useSettingsStore }    from '@/features/settings/store/settingsStore';
import { useExplorerStore }    from '@/features/explorer/store/exploreStore';
import { useGitStore }         from '@/features/git/store/gitStore';
import { GitBackend }          from '@/features/git/core/GitBackend';
import { openFileCommitDiff }  from '@/features/git/utils/openCommitDiff';
import { openDiffTab }         from '@/features/git/ui/diff/openDiffTab';
import { MOCK_COMMITS }        from '@/features/git/dev/gitMockData';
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
  const stagedFiles   = useGitStore((s) => s.stagedFiles);
  const unstagedFiles = useGitStore((s) => s.unstagedFiles);
  const settings      = useSettingsStore((s) => s.settings);

  const showAuthor = settings['git.timeline.showAuthor'] ?? true;
  const showUncommitted = settings['git.timeline.showUncommitted'] ?? false;

  const [pinnedFilePath, setPinnedFilePath] = useState<string | null>(null);
  const [commits, setCommits]               = useState<GitCommit[]>([]);
  const [selectedForCompare, setSelectedForCompare] = useState<GitCommit | null>(null);
  const [loading, setLoading]               = useState(false);
  const [error, setError]                   = useState<string | null>(null);

  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const activeFilePath = activeTab?.filePath || null;

  useEffect(() => {
    setPinnedFilePath(null);
    setSelectedForCompare(null);
  }, [activeTabId]);

  const targetFilePath = pinnedFilePath || activeFilePath || (!Capacitor.isNativePlatform() ? '/workspace/src/App.tsx' : null);
  const effectiveWs = workspacePath || (!Capacitor.isNativePlatform() ? '/workspace' : null);
  const relPath =
    effectiveWs && targetFilePath
      ? toRelIfInsideWorkspace(effectiveWs, targetFilePath)
      : null;

  const fetchHistory = useCallback(async () => {
    if (!Capacitor.isNativePlatform()) {
      setCommits(MOCK_COMMITS);
      setError(null);
      setLoading(false);
      return;
    }
    if (!effectiveWs || !isGitRepo || !relPath) {
      setCommits([]);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const list = await GitBackend.getFileHistory(effectiveWs, relPath, 50);
      setCommits(list);
    } catch (e: any) {
      setError(e?.message ?? t('Could not load file history.'));
      setCommits([]);
    } finally {
      setLoading(false);
    }
  }, [effectiveWs, isGitRepo, relPath]);

  useEffect(() => {
    const onShowFile = (e: Event) => {
      const detail = (e as CustomEvent<{ filePath?: string }>).detail;
      if (detail?.filePath) setPinnedFilePath(detail.filePath);
    };
    const onRefresh = () => void fetchHistory();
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

  const handleCompareWithSelected = async (target: GitCommit) => {
    if (!selectedForCompare || !effectiveWs || !relPath) return;
    const fileName = relPath.split('/').pop() || relPath;
    if (!Capacitor.isNativePlatform()) {
      openDiffTab({
        id: `timeline-compare-${selectedForCompare.shortHash}-${target.shortHash}-${relPath}`,
        title: `${fileName} (${selectedForCompare.shortHash} ↔ ${target.shortHash})`,
        filePath: relPath,
        originalContent: `// ${relPath} @ ${selectedForCompare.shortHash}\nexport const v = '${selectedForCompare.shortHash}';`,
        modifiedContent: `// ${relPath} @ ${target.shortHash}\nexport const v = '${target.shortHash}';`,
        readOnly: true,
      });
      setSelectedForCompare(null);
      return;
    }
    const [orig, mod] = await Promise.all([
      GitBackend.getFileContent(effectiveWs, selectedForCompare.hash, relPath).catch(() => ''),
      GitBackend.getFileContent(effectiveWs, target.hash, relPath).catch(() => ''),
    ]);
    openDiffTab({
      id: `timeline-compare-${selectedForCompare.shortHash}-${target.shortHash}-${relPath}`,
      title: `${fileName} (${selectedForCompare.shortHash} ↔ ${target.shortHash})`,
      filePath: relPath,
      originalContent: orig,
      modifiedContent: mod,
      readOnly: true,
    });
    setSelectedForCompare(null);
  };

  const openRowMenu = (e: React.MouseEvent, commit: GitCommit) => {
    e.preventDefault();
    e.stopPropagation();
    const items = [
      {
        id: 'open-changes',
        label: t('Open Changes'),
        icon: 'diff',
        onClick: () => {
          if (effectiveWs && relPath) void openFileCommitDiff(effectiveWs, relPath, commit);
        },
      },
      {
        id: 'select-compare',
        label: t('Select for Compare'),
        icon: 'git-compare',
        onClick: () => setSelectedForCompare(commit),
      },
      ...(selectedForCompare && selectedForCompare.hash !== commit.hash ? [{
        id: 'compare-selected',
        label: t('Compare with {0}', selectedForCompare.shortHash),
        icon: 'diff',
        onClick: () => void handleCompareWithSelected(commit),
      }] : []),
      { id: 'sep', type: 'separator' as const },
      {
        id: 'copy-hash',
        label: t('Copy Commit Hash'),
        icon: 'copy',
        onClick: () => { void navigator.clipboard?.writeText(commit.hash); },
      },
    ];
    useMenuStore.getState().openMenuDirect(e.clientX, e.clientY, items, 'top-left');
  };

  if (!targetFilePath) {
    return (
      <div style={{ padding: '10px 16px', color: 'var(--ms-text-faded)', fontSize: '12px' }}>
        {t('Open a file to view its Git timeline.')}
      </div>
    );
  }

  if ((!effectiveWs || !isGitRepo || !relPath) && Capacitor.isNativePlatform()) {
    return (
      <div style={{ padding: '10px 16px', color: 'var(--ms-text-faded)', fontSize: '12px' }}>
        {t('No timeline info.')}
      </div>
    );
  }

  const fileName = (relPath || targetFilePath).split('/').pop() || targetFilePath;
  const isDirty = targetFilePath
    ? [...stagedFiles, ...unstagedFiles].some((f) => f.path === targetFilePath || f.path.endsWith(`/${relPath}`))
    : false;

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
        title={relPath || targetFilePath}
      >
        <Icon name="history" size={12} style={{ opacity: 0.75, flexShrink: 0 }} />
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {fileName}
        </span>
        {selectedForCompare && (
          <span
            onClick={() => setSelectedForCompare(null)}
            title={t('Cancel compare selection')}
            style={{ fontSize: '10px', color: 'var(--ms-accent)', cursor: 'pointer', flexShrink: 0 }}
          >
            {t('vs {0} ×', selectedForCompare.shortHash)}
          </span>
        )}
      </div>

      {showUncommitted && isDirty && (
        <div
          style={{
            padding: '6px 12px',
            borderBottom: '1px solid var(--ms-border-dark, #242424)',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '11.5px',
            color: '#e2c08d',
            background: 'rgba(226, 192, 141, 0.08)',
          }}
        >
          <Icon name="edit" size={12} />
          <span>{t('Uncommitted changes')}</span>
        </div>
      )}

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

      {!loading && !error && commits.map((commit) => {
        const isCompareSrc = selectedForCompare?.hash === commit.hash;
        return (
          <div
            key={commit.hash}
            onClick={() => {
              if (selectedForCompare && selectedForCompare.hash !== commit.hash) {
                void handleCompareWithSelected(commit);
              } else if (effectiveWs && relPath) {
                void openFileCommitDiff(effectiveWs, relPath, commit);
              }
            }}
            onContextMenu={(e) => openRowMenu(e, commit)}
            style={{
              padding: '6px 12px',
              borderBottom: '1px solid var(--ms-border-dark, #242424)',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
              background: isCompareSrc ? 'rgba(79, 193, 255, 0.14)' : 'transparent',
            }}
            onMouseEnter={(e) => { if (!isCompareSrc) e.currentTarget.style.background = 'var(--ms-menu-hover-bg)'; }}
            onMouseLeave={(e) => { if (!isCompareSrc) e.currentTarget.style.background = 'transparent'; }}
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
              {showAuthor && (
                <span style={{ fontSize: '10px', color: 'var(--ms-text-faded)' }}>{commit.author}</span>
              )}
              <span style={{ fontSize: '10px', color: 'var(--ms-text-faded)', opacity: 0.75 }}>{commit.date}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
};
