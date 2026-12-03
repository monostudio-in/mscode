// src/features/git/components/GitIdentityModal.tsx

import React, { useEffect, useState } from 'react';
import { create } from 'zustand';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';

export interface GitIdentityResult {
  name: string;
  email: string;
  scope: 'local' | 'global';
}

interface IdentityPromptState {
  isOpen: boolean;
  initialName: string;
  initialEmail: string;
  repoName: string;
  resolver: ((res: GitIdentityResult | null) => void) | null;
  open: (opts: { initialName?: string; initialEmail?: string; cwd: string }) => Promise<GitIdentityResult | null>;
  closeWith: (res: GitIdentityResult | null) => void;
}

export const useGitIdentityPromptStore = create<IdentityPromptState>((set, get) => ({
  isOpen: false,
  initialName: '',
  initialEmail: '',
  repoName: '',
  resolver: null,
  open: ({ initialName = '', initialEmail = '', cwd }) => {
    const prev = get().resolver;
    if (prev) prev(null);
    return new Promise<GitIdentityResult | null>((resolve) => {
      const repoName = cwd.split('/').filter(Boolean).pop() || cwd;
      set({
        isOpen: true,
        initialName,
        initialEmail,
        repoName,
        resolver: resolve,
      });
    });
  },
  closeWith: (res) => {
    const resolver = get().resolver;
    set({ isOpen: false, resolver: null });
    resolver?.(res);
  },
}));

export function promptGitUserIdentity(opts: {
  initialName?: string;
  initialEmail?: string;
  cwd: string;
}): Promise<GitIdentityResult | null> {
  return useGitIdentityPromptStore.getState().open(opts);
}

export const GitIdentityModal: React.FC = () => {
  useLocale();
  const { isOpen, initialName, initialEmail, repoName, closeWith } = useGitIdentityPromptStore();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [localOnly, setLocalOnly] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setName(initialName);
      setEmail(initialEmail);
      setLocalOnly(false);
      setError('');
    }
  }, [isOpen, initialName, initialEmail]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanEmail = email.trim();
    if (!cleanName) {
      setError(t('Please enter a name for Git commits.'));
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError(t('Please enter a valid email address.'));
      return;
    }
    closeWith({
      name: cleanName,
      email: cleanEmail,
      scope: localOnly ? 'local' : 'global',
    });
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(0, 0, 0, 0.5)',
        padding: '16px',
      }}
      onClick={() => closeWith(null)}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '380px',
          background: 'var(--ms-bg-side, #252526)',
          border: '1px solid var(--ms-border-dark, #3c3c3c)',
          borderRadius: '4px',
          padding: '14px 16px',
          color: 'var(--ms-text-bright, #e0e0e0)',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          boxShadow: '0 8px 28px rgba(0, 0, 0, 0.45)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Icon name="account" size={16} style={{ color: 'var(--ms-accent)' }} />
          <span style={{ fontSize: '13px', fontWeight: 600, flex: 1 }}>
            {t('Configure Git Author Identity')}
          </span>
          <button
            type="button"
            onClick={() => closeWith(null)}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--ms-text-faded)',
              cursor: 'pointer',
              padding: '2px',
              display: 'flex',
            }}
            aria-label={t('Close')}
          >
            <Icon name="close" size={14} />
          </button>
        </div>

        <p style={{ margin: 0, fontSize: '11.5px', lineHeight: 1.45, color: 'var(--ms-text-faded)' }}>
          {t('Set your commit author name and email. This only needs to be entered once.')}
        </p>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '11.5px' }}>
          <span style={{ color: 'var(--ms-text-main)' }}>{t('Author Name')}</span>
          <input
            type="text"
            value={name}
            onChange={(e) => { setName(e.target.value); setError(''); }}
            placeholder={t('Your Name')}
            autoFocus
            style={inputStyle}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '11.5px' }}>
          <span style={{ color: 'var(--ms-text-main)' }}>{t('Author Email')}</span>
          <input
            type="email"
            value={email}
            onChange={(e) => { setEmail(e.target.value); setError(''); }}
            placeholder="you@example.com"
            style={inputStyle}
          />
        </label>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '7px',
            fontSize: '11.5px',
            color: 'var(--ms-text-main)',
            cursor: 'pointer',
            userSelect: 'none',
            paddingTop: '2px',
          }}
        >
          <input
            type="checkbox"
            checked={localOnly}
            onChange={(e) => setLocalOnly(e.target.checked)}
            style={{ accentColor: 'var(--ms-accent)' }}
          />
          <span>{t('Only for this repo ({0})', repoName)}</span>
        </label>

        {error && (
          <div style={{ fontSize: '11px', color: 'var(--ms-error, #f48771)' }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
          <button
            type="button"
            onClick={() => closeWith(null)}
            style={{
              background: 'transparent',
              border: '1px solid var(--ms-border-dark)',
              color: 'var(--ms-text-main)',
              padding: '5px 12px',
              fontSize: '12px',
              borderRadius: '3px',
              cursor: 'pointer',
            }}
          >
            {t('Cancel')}
          </button>
          <button
            type="submit"
            style={{
              background: 'var(--ms-accent, #007acc)',
              border: '1px solid transparent',
              color: '#fff',
              padding: '5px 14px',
              fontSize: '12px',
              fontWeight: 500,
              borderRadius: '3px',
              cursor: 'pointer',
            }}
          >
            {t('Save & Commit')}
          </button>
        </div>
      </form>
    </div>
  );
};

const inputStyle: React.CSSProperties = {
  background: 'var(--ms-bg-main, #1e1e1e)',
  border: '1px solid var(--ms-border-dark, #3c3c3c)',
  color: 'var(--ms-text-bright, #e0e0e0)',
  padding: '6px 8px',
  fontSize: '12px',
  borderRadius: '3px',
  outline: 'none',
  fontFamily: 'inherit',
};
