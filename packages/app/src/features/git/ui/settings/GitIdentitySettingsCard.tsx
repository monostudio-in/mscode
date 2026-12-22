// src/features/git/ui/settings/GitIdentitySettingsCard.tsx
// Settings card showing current Git author name, email, scope (Global / Local override), and Change button.

import React, { useEffect } from 'react';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useGitStore } from '../../store/gitStore';
import { t, useLocale } from '@/core/l10n';

export const GitIdentitySettingsCard: React.FC = () => {
  useLocale();
  const identity = useGitStore((s) => s.authorIdentity);
  const refreshIdentity = useGitStore((s) => s.refreshAuthorIdentity);
  const changeIdentity = useGitStore((s) => s.changeIdentity);

  useEffect(() => {
    void refreshIdentity();
  }, [refreshIdentity]);

  const scopeLabel = identity.scope === 'local'
    ? t('Local override (this repo)')
    : identity.scope === 'global'
      ? t('Global (all repos)')
      : t('Not configured');

  const scopeColor = identity.scope === 'local'
    ? 'var(--ms-warning, #e2c08d)'
    : identity.scope === 'global'
      ? 'var(--ms-accent, #4fc1ff)'
      : 'var(--ms-error, #f48771)';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '12px',
        borderRadius: '4px',
        border: '1px solid var(--ms-border-dark, #333)',
        background: 'var(--ms-bg-main, #1e1e1e)',
        maxWidth: '520px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <div
          style={{
            width: '34px',
            height: '34px',
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(79, 193, 255, 0.14)',
            color: 'var(--ms-accent, #4fc1ff)',
            flexShrink: 0,
          }}
        >
          <Icon name="account" size={18} />
        </div>

        <div style={{ flex: 1, minWidth: '160px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ms-text-bright)' }}>
            {identity.name || t('No author name set')}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--ms-text-faded)' }}>
            {identity.email || t('No author email set')}
          </div>
        </div>

        <Button
          variant="type2"
          narrow
          icon={<Icon name="edit" size={13} />}
          onClick={() => void changeIdentity()}
        >
          {t('Change')}
        </Button>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          fontSize: '11.5px',
          paddingTop: '8px',
          borderTop: '1px solid var(--ms-border-dark, #2d2d2d)',
          flexWrap: 'wrap',
        }}
      >
        <span style={{ color: 'var(--ms-text-faded)' }}>{t('Scope:')}</span>
        <span style={{ color: scopeColor, fontWeight: 600 }}>{scopeLabel}</span>
        {identity.hasLocalOverride && (identity.globalName || identity.globalEmail) && (
          <span style={{ color: 'var(--ms-text-faded)', marginLeft: 'auto', fontSize: '11px' }}>
            {t('Global fallback: {0}', `${identity.globalName || '?'} <${identity.globalEmail || '?'}>`)}
          </span>
        )}
      </div>
    </div>
  );
};
