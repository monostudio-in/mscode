// src/features/git/ui/sheets/ReflogSheet.tsx
// P3: Git Reflog (Undo History) sheet with safe Restore to Point (creates backup ref).

import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useGitStore } from '../../store/gitStore';
import { GitBackend } from '../../core/GitBackend';
import type { GitReflogEntry } from '../../core/parse/p3Parsers';
import { getCwd, notifyError, notifySuccess } from '../../store/_helpers';
import { MOCK_REFLOG } from '../../dev/gitMockData';
import { t, useLocale } from '@/core/l10n';

function errMsg(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export const ReflogSheet: React.FC = () => {
  useLocale();
  const isOpen = useGitStore((s) => s.reflogSheetOpen);
  const setOpen = useGitStore((s) => s.setReflogSheetOpen);
  const isNative = Capacitor.isNativePlatform();

  const [entries, setEntries] = useState<GitReflogEntry[]>(() => (isNative ? [] : MOCK_REFLOG));
  const [loaded, setLoaded] = useState(!isNative);

  useEffect(() => {
    if (!isOpen || !isNative) return;
    const cwd = getCwd();
    if (!cwd) return;
    let cancelled = false;
    void GitBackend.getReflog(cwd, 50)
      .then((list) => {
        if (!cancelled) {
          setEntries(list);
          setLoaded(true);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setLoaded(true);
          notifyError(t('Reflog'), errMsg(e, t('Failed to load reflog.')));
        }
      });
    return () => { cancelled = true; };
  }, [isOpen, isNative]);

  const loading = isOpen && isNative && !loaded;

  const handleRestore = async (entry: GitReflogEntry) => {
    if (!isNative) {
      notifySuccess(t('Restored HEAD to {0} (mock, backup ref saved).', entry.shortHash));
      setOpen(false);
      return;
    }
    const cwd = getCwd();
    if (!cwd) return;
    try {
      const { backupRef } = await GitBackend.restoreReflogEntry(cwd, entry.hash);
      if (backupRef) {
        useGitStore.setState({ lastResetBackupRef: backupRef });
      }
      await useGitStore.getState().refresh({ userInitiated: true });
      notifySuccess(t('Restored to {0}. Backup ref saved.', entry.shortHash));
      setOpen(false);
    } catch (e: unknown) {
      notifyError(t('Restore Failed'), errMsg(e, t('Could not restore reflog entry.')));
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => setOpen(false)}
      title={t('Reflog (Undo History)')}
      iconName="history"
      footerActions={<Button variant="type1" narrow onClick={() => setOpen(false)}>{t('Close')}</Button>}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '60vh', overflowY: 'auto' }}>
        <p style={{ margin: 0, fontSize: '11.5px', color: 'var(--ms-text-faded)' }}>
          {t('Recover lost commits or undo resets/rebases safely. A backup ref is created before restoring.')}
        </p>

        {loading && <div style={{ fontSize: '12px', color: 'var(--ms-text-faded)' }}>{t('Loading reflog…')}</div>}

        {!loading && entries.length === 0 && (
          <div style={{ fontSize: '12px', color: 'var(--ms-text-faded)' }}>{t('No reflog entries available.')}</div>
        )}

        {entries.map((entry, idx) => (
          <div
            key={`${entry.selector}-${entry.hash}-${idx}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 10px',
              borderRadius: '4px',
              border: '1px solid var(--ms-border-dark, #333)',
              background: 'var(--ms-bg-main, #1e1e1e)',
            }}
          >
            <Icon name="history" size={14} style={{ color: 'var(--ms-accent)', flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ms-text-bright)', wordBreak: 'break-word' }}>
                {entry.message || entry.action}
              </div>
              <div style={{ fontSize: '10.5px', color: 'var(--ms-text-faded)', fontFamily: 'monospace' }}>
                {entry.selector} · {entry.shortHash} · {entry.action} · {entry.date}
              </div>
            </div>
            {idx > 0 && (
              <Button variant="type2" narrow onClick={() => void handleRestore(entry)}>
                {t('Restore')}
              </Button>
            )}
          </div>
        ))}
      </div>
    </Modal>
  );
};
