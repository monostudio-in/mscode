// src/features/git/ui/merge/MergeEditorView.tsx
// P3: 3-way Merge Editor custom tab.
// Phone / narrow: tabs [Incoming] [Current] [Result].
// Tablet / wide: 3-pane side-by-side layout.
// Per-conflict Accept Ours / Theirs / Both / Both-Reversed / Ignore + editable Result + Complete Merge.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useTabStore } from '@/store/tabStore';
import { useGitStore } from '../../store/gitStore';
import { GitBackend } from '../../core/GitBackend';
import {
  applyMergeBlockChoice,
  parseConflictBlocks,
  type ConflictChoice,
} from '../../core/ops/mergeEditor';
import { getCwd, notifyError, notifySuccess } from '../../store/_helpers';
import { MOCK_CONFLICT_FILE_CONTENT } from '../../dev/gitMockData';
import { t, useLocale } from '@/core/l10n';

type MobilePane = 'incoming' | 'current' | 'result';

function errMsg(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

function getMockStages() {
  const parsed = parseConflictBlocks(MOCK_CONFLICT_FILE_CONTENT);
  return {
    ours: parsed.map((b) => `// Conflict #${b.id} (${b.oursLabel})\n${b.ours}`).join('\n\n'),
    theirs: parsed.map((b) => `// Conflict #${b.id} (${b.theirsLabel})\n${b.theirs}`).join('\n\n'),
    result: MOCK_CONFLICT_FILE_CONTENT,
  };
}

export const MergeEditorView: React.FC = () => {
  useLocale();
  const rootRef = useRef<HTMLDivElement>(null);
  const mergeEditorFile = useGitStore((s) => s.mergeEditorFile);
  const mergeChanges = useGitStore((s) => s.mergeChanges);
  const markConflictResolved = useGitStore((s) => s.markConflictResolved);
  const activeTab = useTabStore((s) => s.tabs.find((tab) => tab.id === s.activeTabId));
  const closeTab = useTabStore((s) => s.closeTab);

  const filePath = activeTab?.filePath || mergeEditorFile || mergeChanges[0]?.path || '';
  const fileName = filePath.split('/').pop() || filePath || t('Conflict File');
  const isNative = Capacitor.isNativePlatform();

  const [reloadTick, setReloadTick] = useState(0);
  const [isWide, setIsWide] = useState(true);
  const [mobilePane, setMobilePane] = useState<MobilePane>('result');
  const [loadedState, setLoadedState] = useState<{
    key: string;
    ours: string;
    theirs: string;
    result: string;
  }>(() => {
    if (!isNative && filePath) {
      const m = getMockStages();
      return { key: `${filePath}:0`, ours: m.ours, theirs: m.theirs, result: m.result };
    }
    return { key: '', ours: '', theirs: '', result: '' };
  });
  const [activeBlockIdx, setActiveBlockIdx] = useState(0);
  const [loadingKey, setLoadingKey] = useState('');

  const loadKey = `${filePath}:${reloadTick}`;
  const loading = isNative && Boolean(filePath) && loadingKey === loadKey;

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      setIsWide((entries[0]?.contentRect.width ?? window.innerWidth) >= 780);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!filePath || !isNative) return;
    const cwd = getCwd();
    if (!cwd) return;
    let cancelled = false;
    void (async () => {
      setLoadingKey(loadKey);
      try {
        const stages = await GitBackend.getConflictStages(cwd, filePath);
        if (!cancelled) {
          setLoadedState({
            key: loadKey,
            ours: stages.ours,
            theirs: stages.theirs,
            result: stages.working || stages.ours,
          });
          setActiveBlockIdx(0);
        }
      } catch (e: unknown) {
        if (!cancelled) {
          notifyError(t('Merge Editor'), errMsg(e, t('Could not load conflict stages.')));
        }
      } finally {
        if (!cancelled) setLoadingKey('');
      }
    })();
    return () => { cancelled = true; };
  }, [filePath, isNative, loadKey]);

  const effectiveStages = useMemo(() => {
    if (!isNative && filePath && loadedState.key !== loadKey) {
      const m = getMockStages();
      return { ours: m.ours, theirs: m.theirs, result: m.result };
    }
    return loadedState;
  }, [isNative, filePath, loadedState, loadKey]);

  const oursText = effectiveStages.ours;
  const theirsText = effectiveStages.theirs;
  const resultText = effectiveStages.result;

  const setResultText = (next: string) => {
    setLoadedState({
      key: loadKey,
      ours: oursText,
      theirs: theirsText,
      result: next,
    });
  };

  const handleReload = () => {
    setReloadTick((n) => n + 1);
    setActiveBlockIdx(0);
  };

  const blocks = useMemo(() => parseConflictBlocks(resultText), [resultText]);
  const currentBlock = blocks[Math.min(activeBlockIdx, Math.max(0, blocks.length - 1))] ?? null;

  const handleChoice = (blockId: number, choice: ConflictChoice) => {
    const updated = applyMergeBlockChoice(resultText, blockId, choice);
    setResultText(updated);
    setActiveBlockIdx(0);
  };

  const handleCompleteMerge = async () => {
    if (!filePath) return;
    if (blocks.length > 0) {
      notifyError(t('Unresolved Conflicts'), t('{0} conflict block(s) remain in Result.', blocks.length));
      return;
    }
    if (!isNative) {
      await markConflictResolved(filePath);
      if (activeTab?.id) closeTab(activeTab.id);
      return;
    }
    const cwd = getCwd();
    if (!cwd) return;
    try {
      const rel = filePath.startsWith(`${cwd}/`) ? filePath.slice(cwd.length + 1) : filePath;
      const encoded = btoa(unescape(encodeURIComponent(resultText)));
      await GitBackend.runShellOutput(
        `printf '%s' ${GitBackend.shellQuote(encoded)} | base64 -d > ${GitBackend.shellQuote(`${cwd}/${rel}`)}`,
        cwd,
      );
      await GitBackend.stage(cwd, rel);
      await useGitStore.getState().refresh({ userInitiated: true });
      notifySuccess(t('Resolved and staged "{0}".', fileName));
      if (activeTab?.id) closeTab(activeTab.id);
    } catch (e: unknown) {
      notifyError(t('Complete Merge Failed'), errMsg(e, t('Could not save merged file.')));
    }
  };

  if (!filePath) {
    return (
      <div style={{ padding: '32px', textAlign: 'center', color: 'var(--ms-text-faded)', fontSize: '13px' }}>
        {t('Select a conflicted file from Merge Changes to resolve it here.')}
      </div>
    );
  }

  const paneHeader = (label: string, color: string) => (
    <div
      style={{
        padding: '6px 10px',
        fontSize: '11px',
        fontWeight: 700,
        textTransform: 'uppercase',
        letterSpacing: '0.04em',
        color,
        borderBottom: '1px solid var(--ms-border-dark, #2d2d2d)',
        background: 'var(--ms-bg-sidebar, #252526)',
      }}
    >
      {label}
    </div>
  );

  return (
    <div
      ref={rootRef}
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: 'var(--ms-bg-editor, #1e1e1e)',
        color: 'var(--ms-text-bright)',
        overflow: 'hidden',
      }}
    >
      {/* Top toolbar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '8px 12px',
          borderBottom: '1px solid var(--ms-border-dark, #2d2d2d)',
          background: 'var(--ms-bg-sidebar, #252526)',
          flexWrap: 'wrap',
          flexShrink: 0,
        }}
      >
        <Icon name="git-merge" size={15} style={{ color: 'var(--ms-accent)' }} />
        <span style={{ fontSize: '12.5px', fontWeight: 600 }}>{fileName}</span>
        <span
          style={{
            fontSize: '11px',
            fontWeight: 600,
            padding: '1px 7px',
            borderRadius: '3px',
            color: blocks.length > 0 ? '#e06c75' : '#73c991',
            background: blocks.length > 0 ? 'rgba(224,108,117,0.14)' : 'rgba(115,201,145,0.14)',
          }}
        >
          {blocks.length > 0 ? t('{0} unresolved', blocks.length) : t('All resolved')}
        </span>

        {blocks.length > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <Button variant="ghost" narrow onClick={() => setActiveBlockIdx((i) => Math.max(0, i - 1))}>
              <Icon name="chevron-up" size={13} />
            </Button>
            <Button variant="ghost" narrow onClick={() => setActiveBlockIdx((i) => Math.min(blocks.length - 1, i + 1))}>
              <Icon name="chevron-down" size={13} />
            </Button>
          </div>
        )}

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Button variant="type2" narrow onClick={handleReload} icon={<Icon name="refresh" size={12} />}>
            {t('Reload')}
          </Button>
          <Button
            variant="type1"
            narrow
            disabled={blocks.length > 0 || loading}
            icon={<Icon name="check" size={13} />}
            onClick={() => void handleCompleteMerge()}
          >
            {t('Complete Merge')}
          </Button>
        </div>
      </div>

      {/* Conflict quick-action strip */}
      {currentBlock && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '6px 12px',
            borderBottom: '1px solid var(--ms-border-dark, #2d2d2d)',
            background: 'rgba(226, 192, 141, 0.08)',
            flexWrap: 'wrap',
            flexShrink: 0,
          }}
        >
          <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#e2c08d', marginRight: '4px' }}>
            {t('Conflict #{0} (line {1})', currentBlock.id, currentBlock.startLine + 1)}
          </span>
          <Button variant="type2" narrow onClick={() => handleChoice(currentBlock.id, 'ours')}>{t('Accept Current')}</Button>
          <Button variant="type2" narrow onClick={() => handleChoice(currentBlock.id, 'theirs')}>{t('Accept Incoming')}</Button>
          <Button variant="type2" narrow onClick={() => handleChoice(currentBlock.id, 'both')}>{t('Accept Both')}</Button>
          <Button variant="type2" narrow onClick={() => handleChoice(currentBlock.id, 'both-reversed')}>{t('Both (Reversed)')}</Button>
          <Button variant="ghost" narrow onClick={() => handleChoice(currentBlock.id, 'ignore')}>{t('Ignore')}</Button>
        </div>
      )}

      {/* Mobile pane selector */}
      {!isWide && (
        <div style={{ display: 'flex', borderBottom: '1px solid var(--ms-border-dark, #2d2d2d)', flexShrink: 0 }}>
          {(['incoming', 'current', 'result'] as MobilePane[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setMobilePane(p)}
              style={{
                flex: 1,
                padding: '7px 6px',
                fontSize: '11.5px',
                fontWeight: mobilePane === p ? 600 : 400,
                background: mobilePane === p ? 'rgba(79,193,255,0.12)' : 'transparent',
                color: mobilePane === p ? 'var(--ms-accent)' : 'var(--ms-text-faded)',
                border: 'none',
                borderBottom: mobilePane === p ? '2px solid var(--ms-accent)' : '2px solid transparent',
                cursor: 'pointer',
              }}
            >
              {p === 'incoming' ? t('Incoming') : p === 'current' ? t('Current') : t('Result')}
            </button>
          ))}
        </div>
      )}

      {/* Panes */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: isWide ? '1fr 1fr 1.2fr' : '1fr',
          overflow: 'hidden',
        }}
      >
        {(isWide || mobilePane === 'incoming') && (
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderRight: isWide ? '1px solid var(--ms-border-dark, #2d2d2d)' : 'none' }}>
            {paneHeader(t('Incoming (Theirs)'), '#73c991')}
            <pre style={readonlyPreStyle}>{theirsText || t('(empty)')}</pre>
          </div>
        )}
        {(isWide || mobilePane === 'current') && (
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderRight: isWide ? '1px solid var(--ms-border-dark, #2d2d2d)' : 'none' }}>
            {paneHeader(t('Current (Ours)'), '#4fc1ff')}
            <pre style={readonlyPreStyle}>{oursText || t('(empty)')}</pre>
          </div>
        )}
        {(isWide || mobilePane === 'result') && (
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            {paneHeader(t('Result (Editable)'), '#e2c08d')}
            <textarea
              value={resultText}
              onChange={(e) => setResultText(e.target.value)}
              spellCheck={false}
              style={{
                flex: 1,
                minHeight: 0,
                width: '100%',
                border: 'none',
                outline: 'none',
                resize: 'none',
                padding: '10px',
                background: 'var(--ms-bg-main, #1e1e1e)',
                color: 'var(--ms-text-bright, #e0e0e0)',
                fontFamily: 'monospace',
                fontSize: '12px',
                lineHeight: 1.5,
                boxSizing: 'border-box',
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
};

const readonlyPreStyle: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
  margin: 0,
  padding: '10px',
  overflow: 'auto',
  fontFamily: 'monospace',
  fontSize: '12px',
  lineHeight: 1.5,
  whiteSpace: 'pre-wrap',
  color: 'var(--ms-text-main, #d4d4d4)',
  background: 'var(--ms-bg-main, #1e1e1e)',
};
