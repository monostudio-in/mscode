// src/features/git/ui/scm/SequencerBanner.tsx
// Sticky SCM banner for active merge / rebase / cherry-pick / revert operations.
// Uses MS Code native UI primitives (Button, Icon).

import React from 'react';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useGitStore } from '../../store/gitStore';
import { t, useLocale } from '@/core/l10n';

const KIND_LABELS: Record<string, string> = {
  merge: 'Merge in progress',
  rebase: 'Rebase in progress',
  'cherry-pick': 'Cherry-pick in progress',
  revert: 'Revert in progress',
};

export const SequencerBanner: React.FC = () => {
  useLocale();
  const sequencer = useGitStore((s) => s.sequencer);
  const mergeChanges = useGitStore((s) => s.mergeChanges);
  const isLoading = useGitStore((s) => s.isLoading);
  const sequencerContinue = useGitStore((s) => s.sequencerContinue);
  const sequencerSkip = useGitStore((s) => s.sequencerSkip);
  const sequencerAbort = useGitStore((s) => s.sequencerAbort);

  if (!sequencer?.kind) return null;

  const conflictCount = Math.max(sequencer.conflicts ?? 0, mergeChanges.length);
  const hasConflicts = conflictCount > 0;
  const title = t(KIND_LABELS[sequencer.kind] ?? 'Operation in progress');

  const metaParts: string[] = [];
  if (sequencer.headName) metaParts.push(sequencer.headName);
  if (sequencer.onto) metaParts.push(`→ ${sequencer.onto.slice(0, 7)}`);
  if (sequencer.step && sequencer.total) metaParts.push(`${sequencer.step}/${sequencer.total}`);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        padding: '8px 10px',
        borderBottom: '1px solid var(--ms-border-dark, #333)',
        background: hasConflicts
          ? 'rgba(224, 108, 117, 0.12)'
          : 'rgba(226, 192, 141, 0.12)',
        fontSize: '12px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
        <Icon
          name={hasConflicts ? 'warning' : 'git-merge'}
          size={14}
          style={{
            flexShrink: 0,
            color: hasConflicts ? 'var(--ms-error, #e06c75)' : 'var(--ms-warning, #e2c08d)',
          }}
        />
        <span style={{ fontWeight: 600, color: 'var(--ms-text-bright)' }}>{title}</span>
        {hasConflicts && (
          <span
            style={{
              marginLeft: 'auto',
              fontSize: '10.5px',
              fontWeight: 600,
              color: 'var(--ms-error, #e06c75)',
              flexShrink: 0,
            }}
          >
            {t('{0} conflict(s)', conflictCount)}
          </span>
        )}
      </div>

      {metaParts.length > 0 && (
        <div
          style={{
            fontSize: '11px',
            color: 'var(--ms-text-faded)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {metaParts.join(' · ')}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
        <Button
          variant="type1"
          narrow
          disabled={isLoading || hasConflicts}
          title={hasConflicts ? t('Resolve all conflicts before continuing') : t('Continue')}
          onClick={() => void sequencerContinue()}
          customStyle={{ fontSize: '11.5px', flex: 1 }}
        >
          {t('Continue')}
        </Button>

        {sequencer.kind === 'rebase' && (
          <Button
            variant="type2"
            narrow
            disabled={isLoading}
            onClick={() => void sequencerSkip()}
            customStyle={{ fontSize: '11.5px' }}
          >
            {t('Skip')}
          </Button>
        )}

        <Button
          variant="danger"
          narrow
          disabled={isLoading}
          onClick={() => void sequencerAbort()}
          customStyle={{ fontSize: '11.5px' }}
        >
          {t('Abort')}
        </Button>
      </div>
    </div>
  );
};
