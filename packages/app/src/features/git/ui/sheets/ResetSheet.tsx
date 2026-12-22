// src/features/git/ui/sheets/ResetSheet.tsx
// Reset mode selector & destructive hard-reset confirmation sheet built on MS Code native Modal + Button.

import React, { useState } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import type { GitResetMode } from '../../types';
import { useGitP0PromptStore } from '../../store/gitP0PromptStore';

const MODE_OPTIONS: Array<{
  mode: GitResetMode;
  title: string;
  desc: string;
  danger?: boolean;
}> = [
  {
    mode: 'soft',
    title: 'Soft (--soft)',
    desc: 'Move HEAD only. All changes remain staged.',
  },
  {
    mode: 'mixed',
    title: 'Mixed (--mixed)',
    desc: 'Move HEAD and unstage changes. Working files are kept.',
  },
  {
    mode: 'hard',
    title: 'Hard (--hard)',
    desc: 'Discard all uncommitted changes and move HEAD. A backup ref is created automatically.',
    danger: true,
  },
];

export const ResetSheet: React.FC = () => {
  useLocale();
  const state = useGitP0PromptStore((s) => s.reset);
  const closeResetPrompt = useGitP0PromptStore((s) => s.closeResetPrompt);
  const [override, setOverride] = useState<GitResetMode | null>(null);

  const selected: GitResetMode = override ?? state.initialMode;
  const setSelected = (mode: GitResetMode) => setOverride(mode);
  const handleClose = (mode: GitResetMode | null) => {
    setOverride(null);
    closeResetPrompt(mode);
  };

  const isHard = selected === 'hard';

  return (
    <Modal
      isOpen={state.isOpen}
      title={t('Reset Current Branch')}
      iconName={isHard ? 'warning' : 'discard'}
      onClose={() => handleClose(null)}
      footerActions={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', width: '100%' }}>
          <Button variant="ghost" onClick={() => handleClose(null)}>
            {t('Cancel')}
          </Button>
          <Button
            variant={isHard ? 'danger' : 'type1'}
            icon={<Icon name={isHard ? 'warning' : 'check'} size={14} />}
            onClick={() => handleClose(selected)}
          >
            {isHard ? t('Reset Hard') : t('Reset ({0})', selected)}
          </Button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '12.5px' }}>
        <div style={{ color: 'var(--ms-text-main)', lineHeight: 1.45 }}>
          {t('Reset current branch to')}{' '}
          <code
            style={{
              padding: '1px 5px',
              borderRadius: '3px',
              background: 'var(--ms-bg-surface, var(--ms-icon-hover-bg))',
              color: 'var(--ms-text-bright)',
            }}
          >
            {state.targetLabel}
          </code>
          .
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {MODE_OPTIONS.map((opt) => {
            const active = selected === opt.mode;
            return (
              <button
                key={opt.mode}
                type="button"
                onClick={() => setSelected(opt.mode)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  textAlign: 'left',
                  padding: '9px 10px',
                  borderRadius: '4px',
                  border: `1px solid ${
                    active
                      ? opt.danger
                        ? '#d32f2f'
                        : 'var(--ms-accent)'
                      : 'var(--ms-border-dark)'
                  }`,
                  background: active
                    ? opt.danger
                      ? 'rgba(211, 47, 47, 0.12)'
                      : 'rgba(0, 122, 204, 0.12)'
                    : 'transparent',
                  color: 'var(--ms-text-bright)',
                  cursor: 'pointer',
                  minHeight: '44px',
                }}
              >
                <span style={{ fontWeight: 600, fontSize: '12.5px', color: opt.danger ? '#f48771' : 'var(--ms-text-bright)' }}>
                  {t(opt.title)}
                </span>
                <span style={{ fontSize: '11.5px', color: 'var(--ms-text-faded)', lineHeight: 1.35 }}>
                  {t(opt.desc)}
                </span>
              </button>
            );
          })}
        </div>

        {isHard && (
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
              lineHeight: 1.4,
            }}
          >
            <Icon name="warning" size={14} style={{ flexShrink: 0, marginTop: '1px' }} />
            <span>
              {t(
                '{0} uncommitted file(s) and {1} commit(s) will be moved away. A backup ref (refs/mscode/backup/...) will be saved so you can undo this reset.',
                state.uncommittedCount,
                state.commitsDropped,
              )}
            </span>
          </div>
        )}
      </div>
    </Modal>
  );
};
