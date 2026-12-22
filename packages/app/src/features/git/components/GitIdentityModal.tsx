// src/features/git/components/GitIdentityModal.tsx
// Reusable modal for configuring OR changing Git author identity with clear Global vs Local scope.

import React, { useState } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import {
  useGitIdentityPromptStore,
  type GitIdentityResult,
} from './gitIdentityPromptStore';

interface FormProps {
  initialName: string;
  initialEmail: string;
  initialScope: 'local' | 'global';
  hasLocalOverride: boolean;
  globalName: string;
  globalEmail: string;
  mode: 'configure' | 'change';
  repoName: string;
  isOpen: boolean;
  closeWith: (res: GitIdentityResult | null) => void;
}

const GitIdentityModalInner: React.FC<FormProps> = ({
  initialName,
  initialEmail,
  initialScope,
  hasLocalOverride,
  globalName,
  globalEmail,
  mode,
  repoName,
  isOpen,
  closeWith,
}) => {
  const [name, setName] = useState(initialName);
  const [email, setEmail] = useState(initialEmail);
  const [scope, setScope] = useState<'local' | 'global'>(initialScope);
  const [error, setError] = useState('');

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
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
      scope,
    });
  };

  const handleResetToGlobal = () => {
    closeWith({
      name: globalName || name.trim(),
      email: globalEmail || email.trim(),
      scope: 'global',
      clearLocalOverride: true,
    });
  };

  const title = mode === 'change'
    ? t('Change Git Author Identity')
    : t('Configure Git Author Identity');

  const submitLabel = mode === 'change'
    ? t('Save Identity')
    : t('Save & Commit');

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => closeWith(null)}
      title={title}
      iconName="account"
      footerActions={
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%' }}>
          {hasLocalOverride && (globalName || globalEmail) && (
            <Button
              variant="ghost"
              narrow
              onClick={handleResetToGlobal}
              customStyle={{ marginRight: 'auto', fontSize: '11.5px' }}
              title={t('Remove local override and inherit global identity')}
            >
              {t('Reset to Global')}
            </Button>
          )}
          <div style={{ marginLeft: hasLocalOverride && (globalName || globalEmail) ? 0 : 'auto', display: 'flex', gap: '8px' }}>
            <Button variant="type2" narrow onClick={() => closeWith(null)}>
              {t('Cancel')}
            </Button>
            <Button
              variant="type1"
              narrow
              icon={<Icon name="check" size={13} />}
              onClick={() => handleSubmit()}
            >
              {submitLabel}
            </Button>
          </div>
        </div>
      }
    >
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <p style={{ margin: 0, fontSize: '12px', lineHeight: 1.45, color: 'var(--ms-text-faded)' }}>
          {mode === 'change'
            ? t('Update the author name and email recorded on new Git commits.')
            : t('Set your commit author name and email. This only needs to be entered once.')}
        </p>

        {hasLocalOverride && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 9px',
              borderRadius: '4px',
              fontSize: '11.5px',
              background: 'rgba(226, 192, 141, 0.12)',
              border: '1px solid rgba(226, 192, 141, 0.35)',
              color: 'var(--ms-warning, #e2c08d)',
            }}
          >
            <Icon name="info" size={13} style={{ flexShrink: 0 }} />
            <span>
              {t('This repo ({0}) currently has a local identity override.', repoName)}
            </span>
          </div>
        )}

        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '11.5px' }}>
          <span style={{ color: 'var(--ms-text-main)', fontWeight: 500 }}>{t('Author Name')}</span>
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
          <span style={{ color: 'var(--ms-text-main)', fontWeight: 500 }}>{t('Author Email')}</span>
          <input
            type="email"
            value={email}
            onChange={(e) => { setEmail(e.target.value); setError(''); }}
            placeholder="you@example.com"
            style={inputStyle}
          />
        </label>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '11.5px', color: 'var(--ms-text-main)', fontWeight: 500 }}>
            {t('Apply Scope')}
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <button
              type="button"
              onClick={() => setScope('global')}
              style={scopeCardStyle(scope === 'global')}
            >
              <Icon name="globe" size={14} style={{ flexShrink: 0 }} />
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', minWidth: 0 }}>
                <span style={{ fontSize: '12px', fontWeight: 600 }}>{t('Global')}</span>
                <span style={{ fontSize: '10px', color: 'var(--ms-text-faded)' }}>{t('All repositories')}</span>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setScope('local')}
              style={scopeCardStyle(scope === 'local')}
            >
              <Icon name="repo" size={14} style={{ flexShrink: 0 }} />
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', minWidth: 0 }}>
                <span style={{ fontSize: '12px', fontWeight: 600 }}>{t('Only this repo')}</span>
                <span style={{
                  fontSize: '10px',
                  color: 'var(--ms-text-faded)',
                  maxWidth: '120px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}>
                  {repoName}
                </span>
              </div>
            </button>
          </div>
        </div>

        {error && (
          <div style={{ fontSize: '11.5px', color: 'var(--ms-error, #f48771)' }}>
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
};

export const GitIdentityModal: React.FC = () => {
  useLocale();
  const state = useGitIdentityPromptStore();
  if (!state.isOpen) return null;
  return (
    <GitIdentityModalInner
      key={state.sessionId}
      isOpen={state.isOpen}
      initialName={state.initialName}
      initialEmail={state.initialEmail}
      initialScope={state.initialScope}
      hasLocalOverride={state.hasLocalOverride}
      globalName={state.globalName}
      globalEmail={state.globalEmail}
      mode={state.mode}
      repoName={state.repoName}
      closeWith={state.closeWith}
    />
  );
};

const inputStyle: React.CSSProperties = {
  background: 'var(--ms-bg-main, #1e1e1e)',
  border: '1px solid var(--ms-border-dark, #3c3c3c)',
  color: 'var(--ms-text-bright, #e0e0e0)',
  padding: '7px 9px',
  fontSize: '12.5px',
  borderRadius: '3px',
  outline: 'none',
  fontFamily: 'inherit',
};

function scopeCardStyle(active: boolean): React.CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: '7px',
    padding: '8px 9px',
    borderRadius: '4px',
    border: active
      ? '1px solid var(--ms-accent, #007acc)'
      : '1px solid var(--ms-border-dark, #3c3c3c)',
    background: active
      ? 'rgba(0, 122, 204, 0.14)'
      : 'var(--ms-bg-main, #1e1e1e)',
    color: 'var(--ms-text-bright, #e0e0e0)',
    cursor: 'pointer',
    outline: 'none',
    fontFamily: 'inherit',
  };
}
