// src/features/git/components/GitGraphView.tsx

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Button } from '@/ui/components/Button/Button';
import { Select } from '@/ui/components/Select/Select';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { t, useLocale } from '@/core/l10n';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { GitBackend } from '../core/GitBackend';
import { useGitStore } from '../store/gitStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { getCwd, notifyError, notifySuccess } from '../store/_helpers';
import { computeCommitGraphLayout, type CommitGraphRowLayout } from '../utils/commitGraphLayout';
import { openCommitFileDiff } from '../utils/openCommitDiff';
import { getCommitRemoteUrl } from '../core/hosting/hostingProvider';
import { MOCK_GRAPH_COMMITS, MOCK_REMOTES } from '../dev/gitMockData';
import type { GitCommitChangedFile, GitGraphCommit } from '../types';

const ROW_HEIGHT = 38;
const LANE_WIDTH = 14;
const LANE_OFFSET = 10;
const LIMIT_STEP = 150;
const MAX_LIMIT = 500;

const STATUS_BADGE_META: Record<
  GitCommitChangedFile['status'],
  { letter: string; color: string; label: string }
> = {
  added: { letter: 'A', color: '#73c991', label: 'Added' },
  modified: { letter: 'M', color: '#e2c08d', label: 'Modified' },
  deleted: { letter: 'D', color: '#f44747', label: 'Deleted' },
  renamed: { letter: 'R', color: '#4fc1ff', label: 'Renamed' },
};

function laneX(lane: number): number {
  return LANE_OFFSET + lane * LANE_WIDTH;
}

function classifyRef(rawRef: string): {
  label: string;
  kind: 'head' | 'tag' | 'remote' | 'branch';
} {
  const trimmed = rawRef.trim();
  if (trimmed.startsWith('HEAD -> ')) {
    return { label: trimmed.slice('HEAD -> '.length).trim(), kind: 'head' };
  }
  if (trimmed === 'HEAD') {
    return { label: 'HEAD', kind: 'head' };
  }
  if (trimmed.startsWith('tag: ')) {
    return { label: trimmed.slice('tag: '.length).trim(), kind: 'tag' };
  }
  if (trimmed.includes('/')) {
    return { label: trimmed, kind: 'remote' };
  }
  return { label: trimmed, kind: 'branch' };
}

function refBadgeStyle(kind: 'head' | 'tag' | 'remote' | 'branch', laneColor: string): React.CSSProperties {
  if (kind === 'head') {
    return {
      background: `color-mix(in srgb, ${laneColor} 18%, transparent)`,
      border: `1px solid ${laneColor}`,
      color: 'var(--ms-text-bright)',
    };
  }
  if (kind === 'tag') {
    return {
      background: 'color-mix(in srgb, var(--ms-accent) 12%, transparent)',
      border: '1px solid color-mix(in srgb, var(--ms-accent) 45%, transparent)',
      color: 'var(--ms-accent)',
    };
  }
  if (kind === 'remote') {
    return {
      background: 'rgba(115, 201, 145, 0.14)',
      border: '1px solid rgba(115, 201, 145, 0.45)',
      color: '#2d8a4e',
    };
  }
  return {
    background: 'var(--ms-bg-surface)',
    border: '1px solid var(--ms-border-light)',
    color: 'var(--ms-text-main)',
  };
}

function edgePath(fromLane: number, toLane: number, yStart: number, yEnd: number): string {
  const x1 = laneX(fromLane);
  const x2 = laneX(toLane);
  if (x1 === x2) {
    return `M ${x1} ${yStart} L ${x2} ${yEnd}`;
  }
  const midY = (yStart + yEnd) / 2;
  return `M ${x1} ${yStart} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${yEnd}`;
}

export const GitGraphView: React.FC = () => {
  useLocale();
  const rootRef = useRef<HTMLDivElement>(null);

  const isGitRepo = useGitStore((s) => s.isGitRepo);
  const currentBranch = useGitStore((s) => s.currentBranch);
  const ahead = useGitStore((s) => s.ahead);
  const behind = useGitStore((s) => s.behind);
  const isGitBusy = useGitStore((s) => s.isLoading);
  const commitFilesCache = useGitStore((s) => s.commitFilesCache);
  const fetchCommitFiles = useGitStore((s) => s.fetchCommitFiles);
  const cherryPickCommit = useGitStore((s) => s.cherryPickCommit);
  const revertCommit = useGitStore((s) => s.revertCommit);
  const resetToCommit = useGitStore((s) => s.resetToCommit);
  const checkoutDetached = useGitStore((s) => s.checkoutDetached);
  const setCompareDiffState = useGitStore((s) => s.setCompareDiffState);
  const fetch = useGitStore((s) => s.fetch);
  const pull = useGitStore((s) => s.pull);
  const push = useGitStore((s) => s.push);
  const sync = useGitStore((s) => s.sync);

  const settings = useSettingsStore((s) => s.settings);
  const pageSize = Number(settings['scm.graph.pageSize'] ?? 50);
  const showIncoming = settings['scm.graph.showIncomingChanges'] ?? true;
  const showOutgoing = settings['scm.graph.showOutgoingChanges'] ?? true;

  const cwd = getCwd();

  const [isWide, setIsWide] = useState(true);
  const [commits, setCommits] = useState<GitGraphCommit[]>([]);
  const [limit, setLimit] = useState(pageSize || 50);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [authorFilter, setAuthorFilter] = useState('');
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);

  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? window.innerWidth;
      setIsWide(w >= 860);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const loadGraph = useCallback(async (targetLimit: number) => {
    if (!Capacitor.isNativePlatform()) {
      setCommits(MOCK_GRAPH_COMMITS);
      setError(null);
      return;
    }
    if (!cwd || !isGitRepo) {
      setCommits([]);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await GitBackend.getCommitGraph(cwd, targetLimit);
      setCommits(list);
      setSelectedHash((prev) => {
        if (prev && list.some((c) => c.hash === prev)) return prev;
        return prev;
      });
    } catch (e: any) {
      setError(e?.message ?? t('Failed to load commit graph.'));
    } finally {
      setLoading(false);
    }
  }, [cwd, isGitRepo]);

  useEffect(() => {
    void loadGraph(limit);
  }, [loadGraph, limit]);

  useEffect(() => {
    const unsub = msEvents.on('onDidChangeGitState', () => {
      void loadGraph(limit);
    });
    return () => unsub();
  }, [loadGraph, limit]);

  const rows = useMemo<CommitGraphRowLayout[]>(() => {
    return computeCommitGraphLayout(commits);
  }, [commits]);

  const authors = useMemo(() => {
    const set = new Set<string>();
    commits.forEach((c) => { if (c.author) set.add(c.author); });
    return Array.from(set).sort();
  }, [commits]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleRows = useMemo(() => {
    return rows.filter(({ commit }) => {
      if (authorFilter && commit.author !== authorFilter) return false;
      if (!normalizedQuery) return true;
      return (
        commit.message.toLowerCase().includes(normalizedQuery) ||
        commit.author.toLowerCase().includes(normalizedQuery) ||
        commit.hash.toLowerCase().includes(normalizedQuery) ||
        commit.shortHash.toLowerCase().includes(normalizedQuery) ||
        commit.refs.some((r) => r.toLowerCase().includes(normalizedQuery))
      );
    });
  }, [rows, normalizedQuery, authorFilter]);

  const selectedRow = useMemo(
    () => (selectedHash ? rows.find((r) => r.commit.hash === selectedHash) ?? null : null),
    [rows, selectedHash],
  );

  const loadSelectedFiles = useCallback(async (hash: string) => {
    setFilesLoading(true);
    setFilesError(null);
    try {
      await fetchCommitFiles(hash);
    } catch (e: any) {
      setFilesError(e?.message ?? t('Failed to load changed files.'));
    } finally {
      setFilesLoading(false);
    }
  }, [fetchCommitFiles]);

  const handleSelectCommit = useCallback((hash: string) => {
    setSelectedHash(hash);
    setCopiedHash(false);
    setFilesError(null);
    if (cwd) {
      const cacheKey = `${cwd}:${hash}`;
      if (!commitFilesCache[cacheKey]) {
        void loadSelectedFiles(hash);
      }
    }
  }, [cwd, commitFilesCache, loadSelectedFiles]);

  const handleCopyHash = useCallback((hash: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(hash).then(() => {
        setCopiedHash(true);
        setTimeout(() => setCopiedHash(false), 1500);
      });
    }
  }, []);

  const selectedFiles = useMemo(() => {
    if (!cwd || !selectedRow) return undefined;
    return commitFilesCache[`${cwd}:${selectedRow.commit.hash}`];
  }, [cwd, selectedRow, commitFilesCache]);

  const svgWidth = useMemo(() => {
    const maxLanes = rows[0]?.maxLaneCount ?? 1;
    return Math.max(28, LANE_OFFSET * 2 + Math.max(0, maxLanes - 1) * LANE_WIDTH);
  }, [rows]);

  return (
    <div
      ref={rootRef}
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: 'var(--ms-bg-main)',
        color: 'var(--ms-text-main)',
        overflow: 'hidden',
      }}
    >
      {/* ── Top Toolbar ──────────────────────────────────────────────────── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '8px 12px',
          borderBottom: '1px solid var(--ms-border-light)',
          background: 'var(--ms-bg-side)',
          flexShrink: 0,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginRight: '4px' }}>
          <Icon name="repo-forked" size={15} style={{ color: 'var(--ms-accent)' }} />
          <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ms-text-bright)' }}>{t('Commit Graph')}</span>
          {isGitRepo && currentBranch && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '1px 7px',
                borderRadius: '3px',
                fontSize: '11px',
                background: 'var(--ms-bg-surface)',
                border: '1px solid var(--ms-border-light)',
                color: 'var(--ms-text-main)',
              }}
            >
              <Icon name="git-branch" size={11} />
              <span>{currentBranch}</span>
            </span>
          )}
        </div>

        <div
          style={{
            flex: 1,
            minWidth: '180px',
            maxWidth: '380px',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px 8px',
            borderRadius: '4px',
            background: 'var(--ms-input-bg)',
            border: '1px solid var(--ms-input-border)',
          }}
        >
          <Icon name="search" size={13} style={{ opacity: 0.65, flexShrink: 0, color: 'var(--ms-input-fg)' }} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('Filter commits, branches, tags, authors, hash...')}
            style={{
              flex: 1,
              minWidth: 0,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--ms-input-fg)',
              fontSize: '12px',
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              title={t('Clear filter')}
              style={{
                background: 'transparent',
                border: 'none',
                padding: '0 2px',
                color: 'var(--ms-text-faded)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              <Icon name="close" size={12} />
            </button>
          )}
        </div>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
          {authors.length > 1 && (
            <Select
              compact
              portal
              ariaLabel={t('Filter by author')}
              value={authorFilter}
              onChange={setAuthorFilter}
              options={[
                { value: '', label: t('All authors') },
                ...authors.map((a) => ({ value: a, label: a })),
              ]}
              style={{ minWidth: '125px', maxWidth: '180px' }}
            />
          )}
          <Button variant="ghost" narrow disabled={isGitBusy} title={t('Fetch')} onClick={() => void fetch()}>
            <Icon name="cloud-download" size={13} />
          </Button>
          <Button variant="ghost" narrow disabled={isGitBusy} title={t('Pull')} onClick={() => void pull()}>
            <Icon name="arrow-down" size={13} />
          </Button>
          <Button variant="ghost" narrow disabled={isGitBusy} title={t('Push')} onClick={() => void push()}>
            <Icon name="arrow-up" size={13} />
          </Button>
          <Button variant="ghost" narrow disabled={isGitBusy} title={t('Sync')} onClick={() => void sync()}>
            <Icon name="sync" size={13} />
          </Button>
          <span style={{ fontSize: '11px', color: 'var(--ms-text-faded)', margin: '0 2px' }}>
            {normalizedQuery || authorFilter
              ? t('{0} / {1}', visibleRows.length, commits.length)
              : t('{0} commits', commits.length)}
          </span>
          <button
            type="button"
            onClick={() => void loadGraph(limit)}
            disabled={loading || !isGitRepo}
            title={t('Refresh Commit Graph')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 9px',
              borderRadius: '4px',
              border: '1px solid var(--ms-border-light)',
              background: 'var(--ms-bg-surface)',
              color: 'var(--ms-text-main)',
              fontSize: '11.5px',
              cursor: loading || !isGitRepo ? 'not-allowed' : 'pointer',
              opacity: loading || !isGitRepo ? 0.6 : 1,
            }}
          >
            <Icon name={loading ? 'loading' : 'refresh'} size={13} className={loading ? 'spin-animation' : ''} />
            <span>{t('Refresh')}</span>
          </button>
        </div>
      </div>

      {/* ── Body ─────────────────────────────────────────────────────────── */}
      {!isGitRepo && Capacitor.isNativePlatform() ? (
        <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--ms-text-faded)', fontSize: '13px' }}>
          {t('Current folder is not a Git repository.')}
        </div>
      ) : error ? (
        <div style={{ padding: '24px 16px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', color: '#f44747', fontSize: '12.5px' }}>
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadGraph(limit)}
            style={{
              padding: '3px 10px',
              borderRadius: '4px',
              border: '1px solid var(--ms-border-light)',
              background: 'transparent',
              color: 'var(--ms-text-main)',
              cursor: 'pointer',
            }}
          >
            {t('Retry')}
          </button>
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: isWide ? 'row' : 'column',
            overflow: 'hidden',
          }}
        >
          {/* ── Commit Graph Stream ───────────────────────────────────────── */}
          <div
            className="git-panel-body"
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              overflowY: 'auto',
              overflowX: 'hidden',
            }}
          >
            {loading && commits.length === 0 ? (
              <div style={{ padding: '28px 16px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', color: 'var(--ms-text-faded)', fontSize: '12.5px' }}>
                <Icon name="loading" size={14} className="spin-animation" />
                <span>{t('Loading commit graph...')}</span>
              </div>
            ) : visibleRows.length === 0 ? (
              <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--ms-text-faded)', fontSize: '12.5px' }}>
                {normalizedQuery ? t('No matching commits found.') : t('No commits in repository yet.')}
              </div>
            ) : (
              <div>
                {showIncoming && behind > 0 && (
                  <div
                    onClick={() => void pull()}
                    style={{
                      height: '32px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '0 12px',
                      cursor: 'pointer',
                      borderBottom: '1px solid var(--ms-border-light)',
                      background: 'color-mix(in srgb, var(--ms-accent) 10%, transparent)',
                      fontSize: '11.5px',
                      color: 'var(--ms-accent)',
                    }}
                  >
                    <Icon name="arrow-down" size={13} />
                    <span style={{ fontWeight: 600 }}>{t('Incoming Changes ({0})', behind)}</span>
                    <span style={{ color: 'var(--ms-text-faded)', marginLeft: 'auto' }}>{t('Pull')}</span>
                  </div>
                )}
                {showOutgoing && ahead > 0 && (
                  <div
                    onClick={() => void push()}
                    style={{
                      height: '32px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '0 12px',
                      cursor: 'pointer',
                      borderBottom: '1px solid var(--ms-border-light)',
                      background: 'rgba(115, 201, 145, 0.10)',
                      fontSize: '11.5px',
                      color: '#2d8a4e',
                    }}
                  >
                    <Icon name="arrow-up" size={13} />
                    <span style={{ fontWeight: 600 }}>{t('Outgoing Changes ({0})', ahead)}</span>
                    <span style={{ color: 'var(--ms-text-faded)', marginLeft: 'auto' }}>{t('Push')}</span>
                  </div>
                )}
                {visibleRows.map((row) => {
                  const { commit, lane, color, isHead, incomingEdges, outgoingEdges } = row;
                  const isSelected = commit.hash === selectedHash;
                  const cy = ROW_HEIGHT / 2;
                  const cx = normalizedQuery ? LANE_OFFSET : laneX(lane);

                  return (
                    <div
                      key={commit.hash}
                      onClick={() => handleSelectCommit(commit.hash)}
                      style={{
                        height: `${ROW_HEIGHT}px`,
                        display: 'flex',
                        alignItems: 'center',
                        paddingRight: '12px',
                        paddingLeft: '4px',
                        cursor: 'pointer',
                        borderBottom: '1px solid var(--ms-border-light)',
                        background: isSelected
                          ? 'color-mix(in srgb, var(--ms-accent) 16%, transparent)'
                          : 'transparent',
                      }}
                      onMouseEnter={(e) => {
                        if (!isSelected) e.currentTarget.style.background = 'var(--ms-icon-hover-bg)';
                      }}
                      onMouseLeave={(e) => {
                        if (!isSelected) e.currentTarget.style.background = 'transparent';
                      }}
                    >
                      {/* Lane SVG */}
                      <svg
                        width={normalizedQuery ? 24 : svgWidth}
                        height={ROW_HEIGHT}
                        style={{ flexShrink: 0, display: 'block' }}
                      >
                        {!normalizedQuery &&
                          incomingEdges.map((edge, idx) => (
                            <path
                              key={`in-${idx}`}
                              d={edgePath(edge.fromLane, edge.toLane, 0, cy)}
                              fill="none"
                              stroke={edge.color}
                              strokeWidth={2}
                              strokeLinecap="round"
                            />
                          ))}
                        {!normalizedQuery &&
                          outgoingEdges.map((edge, idx) => (
                            <path
                              key={`out-${idx}`}
                              d={edgePath(edge.fromLane, edge.toLane, cy, ROW_HEIGHT)}
                              fill="none"
                              stroke={edge.color}
                              strokeWidth={2}
                              strokeLinecap="round"
                            />
                          ))}
                        {isHead ? (
                          <>
                            <circle
                              cx={cx}
                              cy={cy}
                              r={6.2}
                              fill="var(--ms-bg-main)"
                              stroke={color}
                              strokeWidth={2.2}
                            />
                            <circle cx={cx} cy={cy} r={2.5} fill={color} />
                          </>
                        ) : (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={4.2}
                            fill={color}
                            stroke="var(--ms-bg-main)"
                            strokeWidth={1.5}
                          />
                        )}
                      </svg>

                      {/* Refs + Commit Subject */}
                      <div
                        style={{
                          flex: 1,
                          minWidth: 0,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          paddingLeft: '4px',
                        }}
                      >
                        {commit.refs.length > 0 && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0, maxWidth: '42%', overflow: 'hidden' }}>
                            {commit.refs.slice(0, 3).map((r) => {
                              const { label, kind } = classifyRef(r);
                              return (
                                <span
                                  key={r}
                                  title={r}
                                  style={{
                                    ...refBadgeStyle(kind, color),
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    padding: '1px 5px',
                                    borderRadius: '3px',
                                    fontSize: '10.5px',
                                    fontWeight: 600,
                                    whiteSpace: 'nowrap',
                                    maxWidth: '130px',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                  }}
                                >
                                  {kind === 'tag' && <Icon name="tag" size={10} />}
                                  {(kind === 'branch' || kind === 'head') && <Icon name="git-branch" size={10} />}
                                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
                                </span>
                              );
                            })}
                          </div>
                        )}

                        <span
                          style={{
                            flex: 1,
                            minWidth: 0,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            fontSize: '12.5px',
                            color: 'var(--ms-text-bright)',
                            fontWeight: isHead ? 600 : 400,
                          }}
                        >
                          {commit.message}
                        </span>
                      </div>

                      {/* Metadata: Author, Hash, Relative Date */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                          marginLeft: '10px',
                          flexShrink: 0,
                          fontSize: '11px',
                          color: 'var(--ms-text-faded)',
                        }}
                      >
                        {isWide && (
                          <span style={{ maxWidth: '120px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {commit.author}
                          </span>
                        )}
                        <span style={{ fontFamily: 'monospace', color: 'var(--ms-accent)', fontWeight: 600 }}>
                          {commit.shortHash}
                        </span>
                        <span style={{ minWidth: isWide ? '72px' : '54px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {commit.date}
                        </span>
                      </div>
                    </div>
                  );
                })}

                {!normalizedQuery && commits.length >= limit && limit < MAX_LIMIT && (
                  <div style={{ padding: '12px', display: 'flex', justifyContent: 'center' }}>
                    <button
                      type="button"
                      onClick={() => setLimit((prev) => Math.min(MAX_LIMIT, prev + LIMIT_STEP))}
                      disabled={loading}
                      style={{
                        padding: '5px 14px',
                        borderRadius: '4px',
                        border: '1px solid var(--ms-border-light)',
                        background: 'var(--ms-bg-side)',
                        color: 'var(--ms-text-main)',
                        fontSize: '12px',
                        cursor: loading ? 'not-allowed' : 'pointer',
                      }}
                    >
                      {loading ? t('Loading...') : t('Load More ({0})', LIMIT_STEP)}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ── Commit Inspector Pane ────────────────────────────────────── */}
          {selectedRow && (
            <div
              className="git-panel-body"
              style={{
                width: isWide ? '350px' : '100%',
                height: isWide ? '100%' : '46%',
                flexShrink: 0,
                borderLeft: isWide ? '1px solid var(--ms-border-light)' : 'none',
                borderTop: isWide ? 'none' : '1px solid var(--ms-border-light)',
                background: 'var(--ms-bg-side)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
              }}
            >
              {/* Inspector Header */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 12px',
                  borderBottom: '1px solid var(--ms-border-light)',
                  flexShrink: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Icon name="git-commit" size={14} style={{ color: selectedRow.color }} />
                  <span style={{ fontFamily: 'monospace', fontSize: '12px', fontWeight: 700, color: 'var(--ms-accent)' }}>
                    {selectedRow.commit.shortHash}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyHash(selectedRow.commit.hash)}
                    title={t('Copy full commit hash')}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      padding: '2px 4px',
                      color: copiedHash ? '#73c991' : 'var(--ms-text-faded)',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                    }}
                  >
                    <Icon name={copiedHash ? 'check' : 'copy'} size={12} />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedHash(null)}
                  title={t('Close Details')}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    padding: '2px',
                    color: 'var(--ms-text-faded)',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                  }}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>

              {/* Inspector Content */}
              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ms-text-bright)', lineHeight: 1.4, wordBreak: 'break-word' }}>
                    {selectedRow.commit.message}
                  </div>
                  <div style={{ marginTop: '4px', fontSize: '11.5px', color: 'var(--ms-text-faded)' }}>
                    {selectedRow.commit.author} · {selectedRow.commit.date}
                  </div>
                  <div style={{ marginTop: '3px', fontSize: '10.5px', fontFamily: 'monospace', color: 'var(--ms-text-faded)', opacity: 0.75, wordBreak: 'break-all' }}>
                    {selectedRow.commit.hash}
                  </div>
                </div>

                {selectedRow.commit.refs.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                    {selectedRow.commit.refs.map((r) => {
                      const { label, kind } = classifyRef(r);
                      return (
                        <span
                          key={r}
                          style={{
                            ...refBadgeStyle(kind, selectedRow.color),
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                            padding: '1px 6px',
                            borderRadius: '3px',
                            fontSize: '10.5px',
                            fontWeight: 600,
                          }}
                        >
                          {label}
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* Action buttons: Cherry-pick & Revert */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={isGitBusy}
                    onClick={() => void cherryPickCommit(selectedRow.commit.hash)}
                    style={{
                      flex: 1,
                      minWidth: '110px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '5px',
                      padding: '5px 10px',
                      borderRadius: '4px',
                      border: '1px solid var(--ms-border-light)',
                      background: 'var(--ms-bg-surface)',
                      color: 'var(--ms-text-main)',
                      fontSize: '12px',
                      cursor: isGitBusy ? 'not-allowed' : 'pointer',
                      opacity: isGitBusy ? 0.6 : 1,
                    }}
                  >
                    <Icon name="git-pull-request" size={13} />
                    <span>{t('Cherry-pick')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isGitBusy}
                    onClick={() => void revertCommit(selectedRow.commit.hash)}
                    style={{
                      flex: 1,
                      minWidth: '110px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '5px',
                      padding: '5px 10px',
                      borderRadius: '4px',
                      border: '1px solid var(--ms-border-light)',
                      background: 'var(--ms-bg-surface)',
                      color: 'var(--ms-text-main)',
                      fontSize: '12px',
                      cursor: isGitBusy ? 'not-allowed' : 'pointer',
                      opacity: isGitBusy ? 0.6 : 1,
                    }}
                  >
                    <Icon name="discard" size={13} />
                    <span>{t('Revert Commit')}</span>
                  </button>
                  <Button
                    variant="type2"
                    narrow
                    disabled={isGitBusy}
                    icon={<Icon name="git-commit" size={13} />}
                    onClick={() => void checkoutDetached(selectedRow.commit.hash)}
                    customStyle={{ flex: '1 1 46%', fontSize: '11.5px', justifyContent: 'center' }}
                  >
                    {t('Checkout')}
                  </Button>
                  <Button
                    variant="type2"
                    narrow
                    disabled={!selectedFiles || selectedFiles.length === 0}
                    icon={<Icon name="diff" size={13} />}
                    onClick={() => {
                      if (!selectedFiles) return;
                      setCompareDiffState({
                        title: `Commit ${selectedRow.commit.shortHash}`,
                        files: selectedFiles,
                        cwd: cwd || '/workspace',
                        baseRef: `${selectedRow.commit.hash}^`,
                        targetRef: selectedRow.commit.hash,
                      });
                    }}
                    customStyle={{ flex: '1 1 46%', fontSize: '11.5px', justifyContent: 'center' }}
                  >
                    {t('Review All')}
                  </Button>
                  <Button
                    variant="type2"
                    narrow
                    disabled={isGitBusy}
                    icon={<Icon name="link-external" size={13} />}
                    onClick={async () => {
                      const remoteUrl = !Capacitor.isNativePlatform()
                        ? MOCK_REMOTES[0]?.fetchUrl || ''
                        : cwd ? (await GitBackend.listRemotesDetailed(cwd))[0]?.fetchUrl || '' : '';
                      const commitUrl = getCommitRemoteUrl(remoteUrl, selectedRow.commit.hash);
                      if (!commitUrl) {
                        notifyError(t('Open on Remote'), t('No supported remote URL found (GitHub/GitLab).'));
                        return;
                      }
                      if (navigator.clipboard?.writeText) {
                        await navigator.clipboard.writeText(commitUrl).catch(() => {});
                      }
                      notifySuccess(t('Copied remote commit link: {0}', commitUrl));
                    }}
                    customStyle={{ flex: '1 1 46%', fontSize: '11.5px', justifyContent: 'center' }}
                  >
                    {t('Copy Remote Link')}
                  </Button>
                  <Button
                    variant="type2"
                    narrow
                    disabled={isGitBusy}
                    icon={<Icon name="history" size={13} />}
                    onClick={() => void resetToCommit(selectedRow.commit.hash)}
                    customStyle={{ flex: '1 1 100%', fontSize: '12px', justifyContent: 'center' }}
                  >
                    {t('Reset Current Branch Here…')}
                  </Button>
                </div>

                {/* Changed Files List */}
                <div style={{ borderTop: '1px solid var(--ms-border-light)', paddingTop: '8px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ms-text-faded)', marginBottom: '6px' }}>
                    {selectedFiles
                      ? t('Changed Files ({0})', selectedFiles.length)
                      : t('Changed Files')}
                  </div>

                  {filesLoading && (
                    <div style={{ padding: '8px 0', fontSize: '12px', color: 'var(--ms-text-faded)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Icon name="loading" size={13} className="spin-animation" />
                      <span>{t('Loading changed files...')}</span>
                    </div>
                  )}

                  {!filesLoading && filesError && (
                    <div style={{ padding: '6px 0', fontSize: '12px', color: '#f44747', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                      <span>{filesError}</span>
                      <button
                        type="button"
                        onClick={() => void loadSelectedFiles(selectedRow.commit.hash)}
                        style={{
                          padding: '2px 7px',
                          borderRadius: '3px',
                          border: '1px solid var(--ms-border-light)',
                          background: 'transparent',
                          color: 'var(--ms-text-main)',
                          fontSize: '11px',
                          cursor: 'pointer',
                        }}
                      >
                        {t('Retry')}
                      </button>
                    </div>
                  )}

                  {!filesLoading && !filesError && selectedFiles && selectedFiles.length === 0 && (
                    <div style={{ padding: '6px 0', fontSize: '12px', color: 'var(--ms-text-faded)' }}>
                      {t('No file changes in this commit.')}
                    </div>
                  )}

                  {!filesLoading && !filesError && selectedFiles && selectedFiles.map((file) => {
                    const meta = STATUS_BADGE_META[file.status] ?? STATUS_BADGE_META.modified;
                    const dirPart = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
                    return (
                      <div
                        key={file.path}
                        onClick={() => {
                          if (cwd) void openCommitFileDiff(cwd, selectedRow.commit, file);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '5px 6px',
                          borderRadius: '3px',
                          cursor: 'pointer',
                          fontSize: '12px',
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ms-icon-hover-bg)')}
                        onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                        title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                      >
                        <span style={{ width: '14px', height: '14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <FileIcon name={file.name} isDir={false} />
                        </span>
                        <span
                          style={{
                            color: file.status === 'deleted' ? 'var(--ms-text-faded)' : 'var(--ms-text-bright)',
                            textDecoration: file.status === 'deleted' ? 'line-through' : 'none',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            flexShrink: 0,
                            maxWidth: '58%',
                          }}
                        >
                          {file.name}
                        </span>
                        {dirPart ? (
                          <span
                            style={{
                              flex: 1,
                              minWidth: 0,
                              fontSize: '10.5px',
                              color: 'var(--ms-text-faded)',
                              opacity: 0.75,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {dirPart}
                          </span>
                        ) : (
                          <span style={{ flex: 1 }} />
                        )}
                        <span
                          title={t(meta.label)}
                          style={{
                            fontSize: '10.5px',
                            fontWeight: 700,
                            fontFamily: 'monospace',
                            color: meta.color,
                            flexShrink: 0,
                          }}
                        >
                          {meta.letter}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
