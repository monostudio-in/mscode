// src/features/git/ui/sheets/WorktreesSheet.tsx
// P3: Manage Git Worktrees and Submodules in one native Modal sheet.

import React, { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useGitStore } from '../../store/gitStore';
import { GitBackend } from '../../core/GitBackend';
import type { GitSubmoduleEntry, GitWorktreeEntry } from '../../core/parse/p3Parsers';
import { getCwd, notifyError, notifySuccess } from '../../store/_helpers';
import { MOCK_SUBMODULES, MOCK_WORKTREES } from '../../dev/gitMockData';
import { t, useLocale } from '@/core/l10n';

function errMsg(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export const WorktreesSheet: React.FC = () => {
  useLocale();
  const isOpen = useGitStore((s) => s.worktreesSheetOpen);
  const setOpen = useGitStore((s) => s.setWorktreesSheetOpen);
  const isNative = Capacitor.isNativePlatform();

  const [tab, setTab] = useState<'worktrees' | 'submodules'>('worktrees');
  const [worktrees, setWorktrees] = useState<GitWorktreeEntry[]>(() => (isNative ? [] : MOCK_WORKTREES));
  const [submodules, setSubmodules] = useState<GitSubmoduleEntry[]>(() => (isNative ? [] : MOCK_SUBMODULES));
  const [loaded, setLoaded] = useState(!isNative);
  const [newPath, setNewPath] = useState('');
  const [newBranch, setNewBranch] = useState('');

  const reloadNative = useCallback(async () => {
    if (!isNative) return;
    const cwd = getCwd();
    if (!cwd) return;
    try {
      const [wt, sm] = await Promise.all([
        GitBackend.listWorktrees(cwd),
        GitBackend.listSubmodules(cwd),
      ]);
      setWorktrees(wt);
      setSubmodules(sm);
    } catch (e: unknown) {
      notifyError(t('Worktrees & Submodules'), errMsg(e, t('Failed to load list.')));
    } finally {
      setLoaded(true);
    }
  }, [isNative]);

  useEffect(() => {
    if (!isOpen || !isNative) return;
    const cwd = getCwd();
    if (!cwd) return;
    let cancelled = false;
    void Promise.all([
      GitBackend.listWorktrees(cwd),
      GitBackend.listSubmodules(cwd),
    ])
      .then(([wt, sm]) => {
        if (!cancelled) {
          setWorktrees(wt);
          setSubmodules(sm);
          setLoaded(true);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setLoaded(true);
          notifyError(t('Worktrees & Submodules'), errMsg(e, t('Failed to load list.')));
        }
      });
    return () => { cancelled = true; };
  }, [isOpen, isNative]);

  const loading = isOpen && isNative && !loaded;

  const handleAddWorktree = async () => {
    const p = newPath.trim();
    const b = newBranch.trim();
    if (!p || !b) return;
    if (!isNative) {
      setWorktrees((prev) => [...prev, { path: p, head: 'HEAD', branch: b, isDetached: false, isBare: false }]);
      setNewPath('');
      setNewBranch('');
      notifySuccess(t('Added worktree "{0}" (mock).', p));
      return;
    }
    const cwd = getCwd();
    if (!cwd) return;
    try {
      await GitBackend.addWorktree(cwd, p, b, { createBranch: true });
      setNewPath('');
      setNewBranch('');
      notifySuccess(t('Created worktree at "{0}".', p));
      await reloadNative();
    } catch (e: unknown) {
      notifyError(t('Add Worktree Failed'), errMsg(e, t('Could not create worktree.')));
    }
  };

  const handleRemoveWorktree = async (targetPath: string) => {
    if (!isNative) {
      setWorktrees((prev) => prev.filter((w) => w.path !== targetPath));
      notifySuccess(t('Removed worktree "{0}" (mock).', targetPath));
      return;
    }
    const cwd = getCwd();
    if (!cwd) return;
    try {
      await GitBackend.removeWorktree(cwd, targetPath);
      notifySuccess(t('Removed worktree.'));
      await reloadNative();
    } catch (e: unknown) {
      notifyError(t('Remove Worktree Failed'), errMsg(e, t('Could not remove worktree.')));
    }
  };

  const handleUpdateSubmodules = async (subPath?: string) => {
    if (!isNative) {
      notifySuccess(t('Updated submodules (mock).'));
      return;
    }
    const cwd = getCwd();
    if (!cwd) return;
    try {
      await GitBackend.updateSubmodules(cwd, subPath);
      notifySuccess(t('Submodules updated.'));
      await reloadNative();
    } catch (e: unknown) {
      notifyError(t('Submodule Update Failed'), errMsg(e, t('Could not update submodules.')));
    }
  };

  const handleSyncSubmodules = async () => {
    if (!isNative) {
      notifySuccess(t('Synced submodules (mock).'));
      return;
    }
    const cwd = getCwd();
    if (!cwd) return;
    try {
      await GitBackend.syncSubmodules(cwd);
      notifySuccess(t('Submodules synced.'));
      await reloadNative();
    } catch (e: unknown) {
      notifyError(t('Submodule Sync Failed'), errMsg(e, t('Could not sync submodules.')));
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => setOpen(false)}
      title={t('Worktrees & Submodules')}
      iconName="folder-library"
      footerActions={<Button variant="type1" narrow onClick={() => setOpen(false)}>{t('Done')}</Button>}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', gap: '6px' }}>
          <Button variant={tab === 'worktrees' ? 'type1' : 'type2'} narrow onClick={() => setTab('worktrees')}>
            {t('Worktrees ({0})', worktrees.length)}
          </Button>
          <Button variant={tab === 'submodules' ? 'type1' : 'type2'} narrow onClick={() => setTab('submodules')}>
            {t('Submodules ({0})', submodules.length)}
          </Button>
        </div>

        {loading && <div style={{ fontSize: '12px', color: 'var(--ms-text-faded)' }}>{t('Loading…')}</div>}

        {tab === 'worktrees' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {worktrees.map((wt, i) => (
              <div key={wt.path} style={rowCardStyle}>
                <Icon name="folder-library" size={14} style={{ color: 'var(--ms-accent)', flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ms-text-bright)', wordBreak: 'break-all' }}>
                    {wt.path}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--ms-text-faded)' }}>
                    {wt.branch || t('detached')} · {wt.head.slice(0, 7)}
                  </div>
                </div>
                {i > 0 && (
                  <Button variant="ghost" narrow onClick={() => void handleRemoveWorktree(wt.path)} title={t('Remove worktree')}>
                    <Icon name="trash" size={13} />
                  </Button>
                )}
              </div>
            ))}
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', paddingTop: '6px', borderTop: '1px solid var(--ms-border-dark, #2d2d2d)' }}>
              <input value={newPath} onChange={(e) => setNewPath(e.target.value)} placeholder={t('path (e.g. ../wt-hotfix)')} style={{ ...inputStyle, flex: 1, minWidth: '150px' }} />
              <input value={newBranch} onChange={(e) => setNewBranch(e.target.value)} placeholder={t('branch name')} style={{ ...inputStyle, width: '140px' }} />
              <Button variant="type2" narrow icon={<Icon name="plus" size={12} />} onClick={() => void handleAddWorktree()}>
                {t('Add')}
              </Button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ display: 'flex', gap: '6px' }}>
              <Button variant="type2" narrow icon={<Icon name="cloud-download" size={12} />} onClick={() => void handleUpdateSubmodules()}>
                {t('Update All')}
              </Button>
              <Button variant="type2" narrow icon={<Icon name="sync" size={12} />} onClick={() => void handleSyncSubmodules()}>
                {t('Sync')}
              </Button>
            </div>
            {submodules.length === 0 ? (
              <div style={{ fontSize: '12px', color: 'var(--ms-text-faded)' }}>{t('No submodules in this repository.')}</div>
            ) : (
              submodules.map((sm) => (
                <div key={sm.path} style={rowCardStyle}>
                  <Icon name="repo-forked" size={14} style={{ color: sm.state === 'modified' ? '#e2c08d' : '#73c991', flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ms-text-bright)' }}>{sm.path}</div>
                    <div style={{ fontSize: '11px', color: 'var(--ms-text-faded)' }}>
                      {sm.state} · {sm.commit.slice(0, 7)} {sm.describe ? `(${sm.describe})` : ''}
                    </div>
                  </div>
                  <Button variant="ghost" narrow onClick={() => void handleUpdateSubmodules(sm.path)} title={t('Update submodule')}>
                    <Icon name="refresh" size={13} />
                  </Button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};

const rowCardStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  padding: '8px 10px',
  borderRadius: '4px',
  border: '1px solid var(--ms-border-dark, #333)',
  background: 'var(--ms-bg-main, #1e1e1e)',
};

const inputStyle: React.CSSProperties = {
  background: 'var(--ms-bg-input, #1e1e1e)',
  border: '1px solid var(--ms-border-dark, #3c3c3c)',
  color: 'var(--ms-text-bright, #e0e0e0)',
  padding: '6px 8px',
  fontSize: '12px',
  borderRadius: '3px',
  outline: 'none',
  fontFamily: 'inherit',
};
