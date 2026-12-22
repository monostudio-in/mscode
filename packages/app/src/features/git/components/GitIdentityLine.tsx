// src/features/git/components/GitIdentityLine.tsx
// Compact one-line author identity readout inside CommitBox (tap to change).

import React from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useGitStore } from '../store/gitStore';
import { t, useLocale } from '@/core/l10n';

export const GitIdentityLine: React.FC = () => {
  useLocale();
  const identity = useGitStore((s) => s.authorIdentity);
  const isIdentityLoading = useGitStore((s) => s.isIdentityLoading);
  const changeIdentity = useGitStore((s) => s.changeIdentity);

  const label = identity.name && identity.email
    ? `${identity.name} <${identity.email}>`
    : isIdentityLoading
      ? t('Loading Git identity…')
      : t('Set Git Author Identity…');

  const scopeBadge = identity.scope === 'local'
    ? t('local')
    : identity.scope === 'global'
      ? t('global')
      : '';

  return (
    <button
      type="button"
      disabled={isIdentityLoading}
      onClick={() => void changeIdentity()}
      title={t('Click to change Git author identity ({0})', scopeBadge || t('unset'))}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '5px',
        width: '100%',
        padding: '2px 4px',
        background: 'transparent',
        border: 'none',
        outline: 'none',
        cursor: isIdentityLoading ? 'wait' : 'pointer',
        color: identity.name ? 'var(--ms-text-faded)' : 'var(--ms-warning, #e2c08d)',
        fontSize: '10.5px',
        textAlign: 'left',
        borderRadius: '2px',
        minWidth: 0,
      }}
    >
      <Icon
        name={isIdentityLoading ? 'loading' : 'account'}
        size={11}
        className={isIdentityLoading ? 'spin-animation' : undefined}
        style={{ flexShrink: 0, opacity: 0.85 }}
      />
      <span
        style={{
          flex: 1,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </span>
      {scopeBadge && (
        <span
          style={{
            flexShrink: 0,
            fontSize: '9.5px',
            fontWeight: 600,
            textTransform: 'uppercase',
            color: identity.scope === 'local' ? 'var(--ms-warning, #e2c08d)' : 'var(--ms-text-faded)',
            opacity: 0.9,
          }}
        >
          {scopeBadge}
        </span>
      )}
    </button>
  );
};
