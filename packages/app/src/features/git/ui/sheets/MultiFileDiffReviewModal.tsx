// src/features/git/ui/sheets/MultiFileDiffReviewModal.tsx
// Multi-file diff review modal with prev/next file pager and file list.
// Reuses MS Code's Modal, Button, Icon, and FileIcon.

import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { useGitStore } from '../../store/gitStore';
import { GitBackend } from '../../core/GitBackend';
import { openDiffTab } from '../diff/openDiffTab';
import { t, useLocale } from '@/core/l10n';

const STATUS_META = {
  added: { letter: 'A', color: '#73c991', label: 'Added' },
  modified: { letter: 'M', color: '#e2c08d', label: 'Modified' },
  deleted: { letter: 'D', color: '#f44747', label: 'Deleted' },
  renamed: { letter: 'R', color: '#4fc1ff', label: 'Renamed' },
} as const;

export const MultiFileDiffReviewModal: React.FC = () => {
  useLocale();
  const state = useGitStore((s) => s.compareDiffState);
  const setCompareDiffState = useGitStore((s) => s.setCompareDiffState);

  const [selection, setSelection] = useState<{ stateRef: typeof state; idx: number }>({
    stateRef: null,
    idx: 0,
  });
  const [nativePreview, setNativePreview] = useState<{
    key: string;
    original: string;
    modified: string;
  }>({ key: '', original: '', modified: '' });

  const isNative = Capacitor.isNativePlatform();
  const files = state?.files ?? [];
  const activeIdx = selection.stateRef === state ? Math.min(selection.idx, Math.max(0, files.length - 1)) : 0;
  const activeFile = files[activeIdx] ?? null;
  const previewKey = state && activeFile ? `${state.cwd}:${state.baseRef}:${state.targetRef}:${activeFile.path}` : '';

  const setActiveIdx = (updater: number | ((prev: number) => number)) => {
    setSelection((prev) => {
      const current = prev.stateRef === state ? prev.idx : 0;
      const next = typeof updater === 'function' ? updater(current) : updater;
      return { stateRef: state, idx: next };
    });
  };

  useEffect(() => {
    if (!state || !activeFile || !isNative) return;
    let cancelled = false;
    const key = previewKey;
    Promise.all([
      state.baseRef ? GitBackend.getFileContent(state.cwd, state.baseRef, activeFile.path).catch(() => '') : Promise.resolve(''),
      state.targetRef ? GitBackend.getFileContent(state.cwd, state.targetRef, activeFile.path).catch(() => '') : Promise.resolve(''),
    ]).then(([orig, mod]) => {
      if (!cancelled) {
        setNativePreview({ key, original: orig, modified: mod });
      }
    });
    return () => { cancelled = true; };
  }, [state, activeFile, isNative, previewKey]);

  const loading = Boolean(isNative && state && activeFile && nativePreview.key !== previewKey);
  const previewOriginal = !state || !activeFile
    ? ''
    : !isNative
      ? `// ${activeFile.path} (${state.baseRef || 'before'})\nexport const demo = true;\n// previous value`
      : nativePreview.key === previewKey
        ? nativePreview.original
        : '';
  const previewModified = !state || !activeFile
    ? ''
    : !isNative
      ? `// ${activeFile.path} (${state.targetRef || 'after'})\nexport const demo = true;\n// updated value for review`
      : nativePreview.key === previewKey
        ? nativePreview.modified
        : '';

  const handleOpenInDiffTab = () => {
    if (!state || !activeFile) return;
    openDiffTab({
      id: `review-${activeFile.path}-${state.baseRef || 'base'}-${state.targetRef || 'head'}`,
      title: `${activeFile.name} (${state.title})`,
      filePath: activeFile.path,
      originalContent: previewOriginal,
      modifiedContent: previewModified,
      readOnly: true,
    });
  };

  return (
    <Modal
      isOpen={Boolean(state)}
      onClose={() => setCompareDiffState(null)}
      title={state ? `${state.title} (${files.length})` : t('Diff Review')}
      iconName="diff"
      size="large"
      footerActions={
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%' }}>
          <Button
            variant="type2"
            narrow
            disabled={activeIdx <= 0}
            icon={<Icon name="chevron-left" size={13} />}
            onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
          >
            {t('Prev')}
          </Button>
          <span style={{ fontSize: '11.5px', color: 'var(--ms-text-faded)' }}>
            {files.length > 0 ? `${activeIdx + 1} / ${files.length}` : '0 / 0'}
          </span>
          <Button
            variant="type2"
            narrow
            disabled={activeIdx >= files.length - 1}
            icon={<Icon name="chevron-right" size={13} />}
            onClick={() => setActiveIdx((i) => Math.min(files.length - 1, i + 1))}
          >
            {t('Next')}
          </Button>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: '8px' }}>
            <Button
              variant="type2"
              narrow
              disabled={!activeFile}
              icon={<Icon name="diff" size={13} />}
              onClick={handleOpenInDiffTab}
            >
              {t('Open in Tab')}
            </Button>
            <Button variant="type1" narrow onClick={() => setCompareDiffState(null)}>
              {t('Done')}
            </Button>
          </div>
        </div>
      }
    >
      {files.length === 0 ? (
        <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--ms-text-faded)', fontSize: '12.5px' }}>
          {t('No changed files to review.')}
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(160px, 230px) 1fr', gap: '10px', minHeight: '280px', maxHeight: '60vh' }}>
          {/* File list */}
          <div style={{ border: '1px solid var(--ms-border-dark, #333)', borderRadius: '4px', overflowY: 'auto' }}>
            {files.map((file, idx) => {
              const meta = STATUS_META[file.status] ?? STATUS_META.modified;
              const selected = idx === activeIdx;
              return (
                <div
                  key={`${file.path}-${idx}`}
                  onClick={() => setActiveIdx(idx)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 8px',
                    cursor: 'pointer',
                    fontSize: '12px',
                    background: selected ? 'var(--ms-list-active-selection, rgba(79,193,255,0.16))' : 'transparent',
                    borderBottom: '1px solid var(--ms-border-dark, #252525)',
                  }}
                >
                  <span style={{ width: 14, height: 14, display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
                    <FileIcon name={file.name} isDir={false} />
                  </span>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {file.name}
                  </span>
                  <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '10.5px', color: meta.color }}>
                    {meta.letter}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Preview pane */}
          <div style={{ border: '1px solid var(--ms-border-dark, #333)', borderRadius: '4px', padding: '8px', overflow: 'auto', background: 'var(--ms-bg-main, #1e1e1e)' }}>
            {activeFile && (
              <div style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--ms-accent)', marginBottom: '6px', wordBreak: 'break-all' }}>
                {activeFile.path}
              </div>
            )}
            {loading ? (
              <div style={{ fontSize: '12px', color: 'var(--ms-text-faded)' }}>{t('Loading diff preview…')}</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontFamily: 'monospace', fontSize: '11.5px', whiteSpace: 'pre-wrap' }}>
                {previewOriginal && (
                  <div style={{ padding: '6px 8px', borderRadius: '3px', background: 'rgba(244,71,71,0.10)', borderLeft: '3px solid #f44747' }}>
                    {previewOriginal.slice(0, 1200)}
                  </div>
                )}
                {previewModified && (
                  <div style={{ padding: '6px 8px', borderRadius: '3px', background: 'rgba(115,201,145,0.10)', borderLeft: '3px solid #73c991' }}>
                    {previewModified.slice(0, 1200)}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};
