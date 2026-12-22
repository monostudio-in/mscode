// src/features/git/ui/sheets/ForcePushSheet.tsx
// Confirmation sheet for force push (`--force-with-lease`) built on MS Code native Modal + Button.

import React from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import { useGitP0PromptStore } from '../../store/gitP0PromptStore';

export const ForcePushSheet: React.FC = () => {
  useLocale();
  const state = useGitP0PromptStore((s) => s.forcePush);
  const closeForcePushPrompt = useGitP0PromptStore((s) => s.closeForcePushPrompt);

  return (
    <Modal
      isOpen={state.isOpen}
      title={state.withLease ? t('Force Push (--force-with-lease)') : t('Force Push (--force)')}
      iconName="warning"
      onClose={() => closeForcePushPrompt(false)}
      footerActions={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', width: '100%' }}>
          <Button variant="ghost" onClick={() => closeForcePushPrompt(false)}>
            {t('Cancel')}
          </Button>
          <Button
            variant="danger"
            icon={<Icon name="cloud-upload" size={14} />}
            onClick={() => closeForcePushPrompt(true)}
          >
            {state.withLease ? t('Force Push (Lease)') : t('Force Push')}
          </Button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '12.5px', lineHeight: 1.45 }}>
        <div style={{ color: 'var(--ms-text-bright)' }}>
          {t(
            'Overwrite remote history on {0} from local branch {1}?',
            state.upstream || 'origin',
            state.branch || 'HEAD',
          )}
        </div>
        <div style={{ color: 'var(--ms-text-faded)', fontSize: '11.5px' }}>
          {t(
            'Local is ahead by {0} commit(s) and behind by {1} commit(s).',
            state.ahead,
            state.behind,
          )}
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '8px',
            padding: '8px 10px',
            borderRadius: '4px',
            background: 'rgba(211, 47, 47, 0.12)',
            border: '1px solid rgba(211, 47, 47, 0.45)',
            color: '#f48771',
            fontSize: '11.5px',
          }}
        >
          <Icon name="warning" size={14} style={{ flexShrink: 0, marginTop: '1px' }} />
          <span>
            {state.withLease
              ? t('Using --force-with-lease protects against overwriting new commits pushed by others.')
              : t('Plain --force can permanently overwrite remote commits pushed by others.')}
          </span>
        </div>
      </div>
    </Modal>
  );
};
