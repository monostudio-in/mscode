// src/features/git/ui/sheets/CommitOptionsSheet.tsx
// Commit options sheet built with MS Code native Modal, Checkbox, and Button components.

import React, { useState } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Checkbox } from '@/ui/components/Checkbox/Checkbox';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useGitStore } from '../../store/gitStore';
import { t, useLocale } from '@/core/l10n';

export const CommitOptionsSheet: React.FC = () => {
  useLocale();
  const isOpen = useGitStore((s) => s.commitOptionsOpen);
  const setOpen = useGitStore((s) => s.setCommitOptionsOpen);
  const commitFlags = useGitStore((s) => s.commitFlags);
  const setCommitFlags = useGitStore((s) => s.setCommitFlags);
  const resetCommitFlags = useGitStore((s) => s.resetCommitFlags);
  const commitMessage = useGitStore((s) => s.commitMessage);
  const setCommitMessage = useGitStore((s) => s.setCommitMessage);
  const recentCommits = useGitStore((s) => s.recentCommits);
  const commit = useGitStore((s) => s.commit);

  const defaultCoAuthor = String(useSettingsStore((s) => s.settings['git.addCoAuthorTrailer'] ?? '')).trim();
  const [coAuthorInput, setCoAuthorInput] = useState('');

  const handleToggleAmend = (checked: boolean) => {
    setCommitFlags({ amend: checked });
    if (checked && !commitMessage.trim() && recentCommits[0]?.message) {
      setCommitMessage(recentCommits[0].message);
    }
  };

  const coAuthors = commitFlags.coAuthors ?? [];

  const handleAddCoAuthor = () => {
    const val = (coAuthorInput || defaultCoAuthor).trim();
    if (!val) return;
    if (!coAuthors.includes(val)) {
      setCommitFlags({ coAuthors: [...coAuthors, val] });
    }
    setCoAuthorInput('');
  };

  const handleRemoveCoAuthor = (entry: string) => {
    setCommitFlags({ coAuthors: coAuthors.filter((c) => c !== entry) });
  };

  return (
    <Modal
      isOpen={isOpen}
      title={t('Commit Options')}
      iconName="settings-gear"
      onClose={() => setOpen(false)}
      footerActions={
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', width: '100%' }}>
          <Button variant="ghost" onClick={resetCommitFlags}>
            {t('Reset')}
          </Button>
          <div style={{ display: 'flex', gap: '8px' }}>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('Done')}
            </Button>
            <Button
              variant="type1"
              icon={<Icon name="check" size={14} />}
              onClick={() => {
                setOpen(false);
                void commit(commitFlags);
              }}
            >
              {t('Commit Now')}
            </Button>
          </div>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '12.5px' }}>
        <Checkbox
          checked={Boolean(commitFlags.signoff)}
          onChange={(v) => setCommitFlags({ signoff: v })}
          label={t('Sign off commit (--signoff)')}
        />
        <Checkbox
          checked={Boolean(commitFlags.amend)}
          onChange={handleToggleAmend}
          label={t('Amend previous commit (--amend)')}
        />
        <Checkbox
          checked={Boolean(commitFlags.noVerify)}
          onChange={(v) => setCommitFlags({ noVerify: v })}
          label={t('Bypass commit hooks (--no-verify)')}
        />
        <Checkbox
          checked={Boolean(commitFlags.allowEmpty)}
          onChange={(v) => setCommitFlags({ allowEmpty: v })}
          label={t('Allow empty commit (--allow-empty)')}
        />
        <Checkbox
          checked={Boolean(commitFlags.verbose)}
          onChange={(v) => setCommitFlags({ verbose: v })}
          label={t('Verbose commit (--verbose)')}
        />

        <div style={{ borderTop: '1px solid var(--ms-border-dark)', paddingTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--ms-text-bright)' }}>
            {t('Co-authored-by trailers')}
          </span>
          <div style={{ display: 'flex', gap: '6px' }}>
            <input
              type="text"
              value={coAuthorInput}
              onChange={(e) => setCoAuthorInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddCoAuthor();
                }
              }}
              placeholder={defaultCoAuthor || t('Name <email@example.com>')}
              style={{
                flex: 1,
                minWidth: 0,
                background: 'var(--ms-bg-main)',
                border: '1px solid var(--ms-border-dark)',
                borderRadius: '3px',
                color: 'var(--ms-text-bright)',
                fontSize: '12px',
                padding: '6px 8px',
                outline: 'none',
              }}
            />
            <Button variant="type2" narrow onClick={handleAddCoAuthor}>
              {t('Add')}
            </Button>
          </div>
          {coAuthors.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {coAuthors.map((entry) => (
                <div
                  key={entry}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 8px',
                    borderRadius: '3px',
                    background: 'var(--ms-bg-surface, var(--ms-icon-hover-bg))',
                    fontSize: '11.5px',
                  }}
                >
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {entry}
                  </span>
                  <span
                    style={{ cursor: 'pointer', color: 'var(--ms-text-faded)', display: 'inline-flex' }}
                    onClick={() => handleRemoveCoAuthor(entry)}
                    title={t('Remove')}
                  >
                    <Icon name="close" size={12} />
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
