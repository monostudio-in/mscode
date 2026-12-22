// src/features/git/ui/sheets/SshKeysSheet.tsx
// P4: SSH Key Manager modal — list keys, generate ed25519 key, copy public key.

import React, { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useGitStore } from '../../store/gitStore';
import { GitBackend } from '../../core/GitBackend';
import type { SshKeyInfo } from '../../core/ops/sshKeys';
import { notifyError, notifySuccess } from '../../store/_helpers';
import { MOCK_SSH_KEYS } from '../../dev/gitMockData';
import { t, useLocale } from '@/core/l10n';

function errMsg(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export const SshKeysSheet: React.FC = () => {
  useLocale();
  const isOpen = useGitStore((s) => s.sshSheetOpen);
  const setOpen = useGitStore((s) => s.setSshSheetOpen);
  const authorEmail = useGitStore((s) => s.authorIdentity.email);
  const isNative = Capacitor.isNativePlatform();

  const [keys, setKeys] = useState<SshKeyInfo[]>(() => (isNative ? [] : MOCK_SSH_KEYS));
  const [loaded, setLoaded] = useState(!isNative);
  const [keyName, setKeyName] = useState('id_ed25519_mscode');
  const [commentInput, setCommentInput] = useState<string | null>(null);
  const comment = commentInput ?? (authorEmail || 'mscode@android');

  const reloadNative = useCallback(async () => {
    if (!isNative) return;
    try {
      const list = await GitBackend.listSshKeys();
      setKeys(list);
    } catch (e: unknown) {
      notifyError(t('SSH Keys'), errMsg(e, t('Could not list SSH keys.')));
    } finally {
      setLoaded(true);
    }
  }, [isNative]);

  useEffect(() => {
    if (!isOpen || !isNative) return;
    let cancelled = false;
    void GitBackend.listSshKeys()
      .then((list) => {
        if (!cancelled) {
          setKeys(list);
          setLoaded(true);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setLoaded(true);
          notifyError(t('SSH Keys'), errMsg(e, t('Could not list SSH keys.')));
        }
      });
    return () => { cancelled = true; };
  }, [isOpen, isNative]);

  const loading = isOpen && isNative && !loaded;

  const handleGenerate = async () => {
    const cleanName = keyName.trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'id_ed25519_mscode';
    if (!isNative) {
      const mockKey: SshKeyInfo = {
        name: cleanName,
        path: `~/.ssh/${cleanName}`,
        type: 'ed25519',
        publicKey: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockGenerated${Date.now()} ${comment || 'mscode@android'}`,
      };
      setKeys((prev) => [...prev, mockKey]);
      notifySuccess(t('Generated ed25519 key "{0}" (mock).', cleanName));
      return;
    }
    try {
      await GitBackend.generateEd25519Key(comment || 'mscode@android', cleanName);
      notifySuccess(t('Generated ed25519 SSH key "{0}".', cleanName));
      await reloadNative();
    } catch (e: unknown) {
      notifyError(t('Generate Key Failed'), errMsg(e, t('Could not generate SSH key.')));
    }
  };

  const handleCopy = async (pubKey: string) => {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(pubKey).catch(() => {});
    }
    notifySuccess(t('Public SSH key copied to clipboard.'));
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => { setCommentInput(null); setOpen(false); }}
      title={t('SSH Keys')}
      iconName="key"
      footerActions={<Button variant="type1" narrow onClick={() => setOpen(false)}>{t('Done')}</Button>}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <p style={{ margin: 0, fontSize: '11.5px', color: 'var(--ms-text-faded)', lineHeight: 1.45 }}>
          {t('Generate an ed25519 key pair in ~/.ssh and copy the public key to GitHub → Settings → SSH and GPG keys.')}
        </p>

        {loading && <div style={{ fontSize: '12px', color: 'var(--ms-text-faded)' }}>{t('Loading keys…')}</div>}

        {!loading && keys.length === 0 && (
          <div style={{ fontSize: '12px', color: 'var(--ms-text-faded)' }}>{t('No SSH keys found in ~/.ssh.')}</div>
        )}

        {keys.map((k) => (
          <div
            key={k.path}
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
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Icon name="key" size={14} style={{ color: 'var(--ms-accent)', flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ms-text-bright)' }}>
                  {k.name} <span style={{ fontSize: '10.5px', color: 'var(--ms-text-faded)', fontWeight: 400 }}>({k.type})</span>
                </div>
                <div style={{ fontSize: '10.5px', color: 'var(--ms-text-faded)' }}>{k.path}</div>
              </div>
              <Button variant="type2" narrow icon={<Icon name="copy" size={12} />} onClick={() => void handleCopy(k.publicKey)}>
                {t('Copy')}
              </Button>
            </div>
            <div
              style={{
                fontFamily: 'monospace',
                fontSize: '10.5px',
                color: 'var(--ms-text-faded)',
                wordBreak: 'break-all',
                background: 'rgba(255,255,255,0.03)',
                padding: '5px 7px',
                borderRadius: '3px',
              }}
            >
              {k.publicKey}
            </div>
          </div>
        ))}

        <div style={{ borderTop: '1px solid var(--ms-border-dark, #2d2d2d)', paddingTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--ms-text-bright)' }}>
            {t('Generate New ed25519 Key')}
          </span>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <input
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder="id_ed25519"
              style={{ ...inputStyle, width: '150px' }}
            />
            <input
              value={comment}
              onChange={(e) => setCommentInput(e.target.value)}
              placeholder="you@example.com"
              style={{ ...inputStyle, flex: 1, minWidth: '170px' }}
            />
            <Button variant="type2" narrow icon={<Icon name="add" size={12} />} onClick={() => void handleGenerate()}>
              {t('Generate')}
            </Button>
          </div>
        </div>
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
