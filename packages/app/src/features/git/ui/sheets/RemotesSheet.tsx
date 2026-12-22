// src/features/git/ui/sheets/RemotesSheet.tsx
// Remotes Manager modal: list, add, rename, edit URL, and remove Git remotes.

import React, { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useGitStore } from '../../store/gitStore';
import { GitBackend } from '../../core/GitBackend';
import type { GitRemoteInfo } from '../../core/ops/remotesMgmt';
import { getCwd, notifyError, notifySuccess } from '../../store/_helpers';
import { MOCK_REMOTES } from '../../dev/gitMockData';
import { t, useLocale } from '@/core/l10n';

function errMsg(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export const RemotesSheet: React.FC = () => {
  useLocale();
  const isOpen = useGitStore((s) => s.remotesSheetOpen);
  const setOpen = useGitStore((s) => s.setRemotesSheetOpen);
  const isNative = Capacitor.isNativePlatform();

  const [remotes, setRemotes] = useState<GitRemoteInfo[]>(() => (isNative ? [] : MOCK_REMOTES));
  const [loaded, setLoaded] = useState(!isNative);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [editing, setEditing] = useState<{ oldName: string; name: string; url: string } | null>(null);

  const reloadNative = useCallback(async () => {
    if (!isNative) return;
    const cwd = getCwd();
    if (!cwd) return;
    try {
      const list = await GitBackend.listRemotesDetailed(cwd);
      setRemotes(list);
    } catch (e: unknown) {
      notifyError(t('Remotes'), errMsg(e, t('Failed to list remotes.')));
    } finally {
      setLoaded(true);
    }
  }, [isNative]);

  useEffect(() => {
    if (!isOpen || !isNative) return;
    const cwd = getCwd();
    if (!cwd) return;
    let cancelled = false;
    void GitBackend.listRemotesDetailed(cwd)
      .then((list) => {
        if (!cancelled) {
          setRemotes(list);
          setLoaded(true);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setLoaded(true);
          notifyError(t('Remotes'), errMsg(e, t('Failed to list remotes.')));
        }
      });
    return () => { cancelled = true; };
  }, [isOpen, isNative]);

  const loading = isOpen && isNative && !loaded;

  const handleAdd = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const name = newName.trim();
    const url = newUrl.trim();
    if (!name || !url) return;
    if (!isNative) {
      setRemotes((prev) => [...prev.filter((r) => r.name !== name), { name, fetchUrl: url, pushUrl: url }]);
      setNewName('');
      setNewUrl('');
      notifySuccess(t('Added remote "{0}" (mock).', name));
      return;
    }
    const cwd = getCwd();
    if (!cwd) return;
    try {
      await GitBackend.addRemote(cwd, url, name);
      setNewName('');
      setNewUrl('');
      notifySuccess(t('Added remote "{0}".', name));
      await reloadNative();
    } catch (err: unknown) {
      notifyError(t('Add Remote Failed'), errMsg(err, t('Could not add remote.')));
    }
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    const nextName = editing.name.trim();
    const nextUrl = editing.url.trim();
    if (!nextName || !nextUrl) return;
    if (!isNative) {
      setRemotes((prev) => prev.map((r) => (
        r.name === editing.oldName ? { name: nextName, fetchUrl: nextUrl, pushUrl: nextUrl } : r
      )));
      setEditing(null);
      notifySuccess(t('Updated remote "{0}" (mock).', nextName));
      return;
    }
    const cwd = getCwd();
    if (!cwd) return;
    try {
      if (nextName !== editing.oldName) {
        await GitBackend.renameRemote(cwd, editing.oldName, nextName);
      }
      await GitBackend.setRemoteUrl(cwd, nextName, nextUrl);
      setEditing(null);
      notifySuccess(t('Updated remote "{0}".', nextName));
      await reloadNative();
    } catch (err: unknown) {
      notifyError(t('Update Remote Failed'), errMsg(err, t('Could not update remote.')));
    }
  };

  const handleRemove = async (name: string) => {
    if (!isNative) {
      setRemotes((prev) => prev.filter((r) => r.name !== name));
      notifySuccess(t('Removed remote "{0}" (mock).', name));
      return;
    }
    const cwd = getCwd();
    if (!cwd) return;
    try {
      await GitBackend.removeRemote(cwd, name);
      notifySuccess(t('Removed remote "{0}".', name));
      await reloadNative();
    } catch (err: unknown) {
      notifyError(t('Remove Remote Failed'), errMsg(err, t('Could not remove remote.')));
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => { setEditing(null); setOpen(false); }}
      title={t('Manage Git Remotes')}
      iconName="globe"
      footerActions={
        <Button variant="type1" narrow onClick={() => setOpen(false)}>
          {t('Done')}
        </Button>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {loading && (
          <div style={{ fontSize: '12px', color: 'var(--ms-text-faded)' }}>{t('Loading remotes…')}</div>
        )}

        {!loading && remotes.length === 0 && (
          <div style={{ fontSize: '12px', color: 'var(--ms-text-faded)' }}>{t('No remotes configured.')}</div>
        )}

        {remotes.map((r) => (
          <div
            key={r.name}
            style={{
              border: '1px solid var(--ms-border-dark, #333)',
              borderRadius: '4px',
              padding: '8px 10px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              background: 'var(--ms-bg-main, #1e1e1e)',
            }}
          >
            {editing?.oldName === r.name ? (
              <>
                <input
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  placeholder={t('Remote name')}
                  style={inputStyle}
                />
                <input
                  value={editing.url}
                  onChange={(e) => setEditing({ ...editing, url: e.target.value })}
                  placeholder="https://github.com/user/repo.git"
                  style={inputStyle}
                />
                <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                  <Button variant="type2" narrow onClick={() => setEditing(null)}>{t('Cancel')}</Button>
                  <Button variant="type1" narrow onClick={() => void handleSaveEdit()}>{t('Save')}</Button>
                </div>
              </>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="globe" size={14} style={{ color: 'var(--ms-accent)', flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ms-text-bright)' }}>{r.name}</div>
                  <div style={{ fontSize: '11px', color: 'var(--ms-text-faded)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {r.fetchUrl}
                  </div>
                </div>
                <Button variant="ghost" narrow onClick={() => setEditing({ oldName: r.name, name: r.name, url: r.fetchUrl })}>
                  <Icon name="edit" size={13} />
                </Button>
                <Button variant="ghost" narrow onClick={() => void handleRemove(r.name)} title={t('Remove remote')}>
                  <Icon name="trash" size={13} />
                </Button>
              </div>
            )}
          </div>
        ))}

        <form
          onSubmit={handleAdd}
          style={{
            borderTop: '1px solid var(--ms-border-dark, #2d2d2d)',
            paddingTop: '10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--ms-text-bright)' }}>
            {t('Add New Remote')}
          </span>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={t('name (e.g. upstream)')}
              style={{ ...inputStyle, width: '130px' }}
            />
            <input
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              placeholder="https://github.com/org/repo.git"
              style={{ ...inputStyle, flex: 1, minWidth: '180px' }}
            />
            <Button variant="type2" narrow onClick={() => void handleAdd()} icon={<Icon name="plus" size={13} />}>
              {t('Add')}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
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
