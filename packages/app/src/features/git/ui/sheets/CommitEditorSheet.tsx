// src/features/git/ui/sheets/CommitEditorSheet.tsx
// Expanded COMMIT_EDITMSG editor modal built on MS Code native Modal + Button.

import React from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useGitStore } from '../../store/gitStore';
import { t, useLocale } from '@/core/l10n';

export const CommitEditorSheet: React.FC = () => {
  useLocale();
  const isOpen = useGitStore((s) => s.commitEditorOpen);
  const setOpen = useGitStore((s) => s.setCommitEditorOpen);
  const commitMessage = useGitStore((s) => s.commitMessage);
  const setCommitMessage = useGitStore((s) => s.setCommitMessage);
  const commitFlags = useGitStore((s) => s.commitFlags);
  const commit = useGitStore((s) => s.commit);
  const loadCommitTemplate = useGitStore((s) => s.loadCommitTemplate);
  const isLoading = useGitStore((s) => s.isLoading);

  const maxLen = Number(useSettingsStore((s) => s.settings['git.inputValidationLength'] ?? 72));
  const firstLine = commitMessage.split('\n')[0] ?? '';
  const isOver = firstLine.length > maxLen;

  const handleLoadTemplate = async () => {
    const tpl = await loadCommitTemplate();
    if (tpl) setCommitMessage(tpl);
  };

  return (
    <Modal
      isOpen={isOpen}
      title={t('COMMIT_EDITMSG')}
      iconName="edit"
      onClose={() => setOpen(false)}
      footerActions={
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', width: '100%' }}>
          <Button variant="ghost" icon={<Icon name="file-text" size={13} />} onClick={() => void handleLoadTemplate()}>
            {t('Load Template')}
          </Button>
          <div style={{ display: 'flex', gap: '8px' }}>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button
              variant="type1"
              disabled={isLoading || (!commitMessage.trim() && !commitFlags.allowEmpty && !commitFlags.amend)}
              icon={<Icon name="check" size={14} />}
              onClick={() => {
                setOpen(false);
                void commit(commitFlags);
              }}
            >
              {t('Commit')}
            </Button>
          </div>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <textarea
          value={commitMessage}
          onChange={(e) => setCommitMessage(e.target.value)}
          placeholder={t('Summary line (<= 72 chars)\n\nDetailed description...')}
          rows={9}
          autoFocus
          style={{
            width: '100%',
            minHeight: '180px',
            resize: 'vertical',
            background: 'var(--ms-bg-main)',
            border: `1px solid ${isOver ? 'var(--ms-error)' : 'var(--ms-border-dark)'}`,
            borderRadius: '4px',
            color: 'var(--ms-text-bright)',
            fontFamily: 'var(--ms-font-mono, monospace)',
            fontSize: '12.5px',
            lineHeight: 1.5,
            padding: '8px 10px',
            outline: 'none',
            boxSizing: 'border-box',
          }}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: isOver ? 'var(--ms-error)' : 'var(--ms-text-faded)' }}>
          <span>{t('Subject line: {0}/{1}', firstLine.length, maxLen)}</span>
          <span>{t('Tip: use Commit Options for --amend / --no-verify / co-authors')}</span>
        </div>
      </div>
    </Modal>
  );
};
