// src/features/git/components/LargeGitImportModal.tsx
// Prompt modal when migrating a large (>50 MB) `.git` folder into Virtual Git storage.

import React, { useEffect, useState } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Checkbox } from '@/ui/components/Checkbox/Checkbox';
import { t, useLocale } from '@/core/l10n';
import {
  DEFAULT_SHALLOW_COMMIT_DEPTH,
  formatGitSizeBytes,
  type VirtualGitMigrationMode,
} from '../core/modules/virtualGitMigration';
import { useVirtualGitPromptStore } from '../store/virtualGitPromptStore';
import './LargeGitImportModal.css';

const DEPTH_PRESETS = [25, 50, 100] as const;

export const LargeGitImportModal: React.FC = () => {
  useLocale();
  const activePrompt = useVirtualGitPromptStore((s) => s.activeLargeGitPrompt);
  const resolveLargeGitPrompt = useVirtualGitPromptStore((s) => s.resolveLargeGitPrompt);

  const [mode, setMode] = useState<VirtualGitMigrationMode>('fresh');
  const [depth, setDepth] = useState<number>(DEFAULT_SHALLOW_COMMIT_DEPTH);
  const [removeOriginal, setRemoveOriginal] = useState(true);
  const [fullConfirmed, setFullConfirmed] = useState(false);

  useEffect(() => {
    if (!activePrompt) return;
    setMode('fresh');
    setDepth(DEFAULT_SHALLOW_COMMIT_DEPTH);
    setRemoveOriginal(true);
    setFullConfirmed(false);
  }, [activePrompt?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!activePrompt) return null;

  const { workspacePath, sizeBytes, summary } = activePrompt;
  const formattedSize = formatGitSizeBytes(sizeBytes);
  const folderName = workspacePath.split('/').filter(Boolean).pop() || workspacePath;
  const remoteLabel =
    summary.remotes.length > 0
      ? summary.remotes.map((r) => `${r.name}: ${r.url}`).join(' · ')
      : t('None');
  const identityLabel = [summary.userName, summary.userEmail].filter(Boolean).join(' · ');

  const confirmDisabled = mode === 'full' && !fullConfirmed;

  const handleConfirm = () => {
    if (confirmDisabled) return;
    resolveLargeGitPrompt({
      mode,
      depth,
      removeOriginal,
    });
  };

  return (
    <Modal
      isOpen={Boolean(activePrompt)}
      title={t('Large Git Repository Detected')}
      iconName="warning"
      onClose={() => resolveLargeGitPrompt(null)}
      closeOnBackdrop={false}
      className="ms-vgit-modal"
      footerActions={
        <div className="ms-vgit-footer">
          <Button variant="type2" onClick={() => resolveLargeGitPrompt(null)}>
            {t('Cancel')}
          </Button>
          <Button variant="type1" onClick={handleConfirm} disabled={confirmDisabled}>
            {mode === 'fresh'
              ? t('Use Fresh Virtual Repo')
              : mode === 'lastN'
                ? t('Import Last {0} Commits', depth)
                : t('Copy Full ({0})', formattedSize)}
          </Button>
        </div>
      }
    >
      <p className="ms-vgit-warning-text">
        {t(
          '"{0}/.git" is {1}. Copying everything into internal phone storage may take time or fill available space.',
          folderName,
          formattedSize,
        )}
      </p>

      <div className="ms-vgit-meta-line">
        {t('Branch')}: {summary.branch || 'main'} · {t('Remotes')}: {remoteLabel}
        {identityLabel ? ` · ${t('User')}: ${identityLabel}` : ''}
      </div>

      <div className="ms-vgit-options" role="radiogroup" aria-label={t('Migration Mode')}>
        {/* 1. Fresh (Recommended Default) */}
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'fresh'}
          className={`ms-vgit-option ${mode === 'fresh' ? 'is-selected' : ''}`}
          onClick={() => setMode('fresh')}
        >
          <div className="ms-vgit-option-head">
            <span className="ms-vgit-option-title">{t('Fresh (Recommended)')}</span>
            <span className="ms-vgit-option-meta">{t('Instant')} · ~100 KB</span>
          </div>
          <div className="ms-vgit-option-desc">
            {t(
              'Preserves remote URLs, user.name/email, and branch tracking without copying old commits. Run git fetch anytime later if needed.',
            )}
          </div>
        </button>

        {/* 2. Last N commits (Shallow local import) */}
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'lastN'}
          className={`ms-vgit-option ${mode === 'lastN' ? 'is-selected' : ''}`}
          onClick={() => setMode('lastN')}
        >
          <div className="ms-vgit-option-head">
            <span className="ms-vgit-option-title">{t('Last {0} Commits (Shallow)', depth)}</span>
            <span className="ms-vgit-option-meta">{t('Offline shallow clone')}</span>
          </div>
          <div className="ms-vgit-option-desc">
            {t(
              'Imports only the most recent commits and active branch tips directly from your local .git folder without needing internet.',
            )}
          </div>
          {mode === 'lastN' && (
            <div
              className="ms-vgit-depth-row"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="ms-vgit-option-meta">{t('Commit depth:')}&nbsp;</span>
              {DEPTH_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`ms-vgit-depth-btn ${depth === preset ? 'is-active' : ''}`}
                  onClick={() => setDepth(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
          )}
        </button>

        {/* 3. Full history */}
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'full'}
          className={`ms-vgit-option ${mode === 'full' ? 'is-selected' : ''}`}
          onClick={() => setMode('full')}
        >
          <div className="ms-vgit-option-head">
            <span className="ms-vgit-option-title">{t('Full History')}</span>
            <span className="ms-vgit-option-meta">{t('Slow')} · {formattedSize}</span>
          </div>
          <div className="ms-vgit-option-desc">
            {t(
              'Copies the entire .git directory (all commits, branches, stashes, and objects) into internal storage.',
            )}
          </div>
        </button>
      </div>

      {mode === 'full' && (
        <div className="ms-vgit-full-confirm-box">
          <div className="ms-vgit-full-confirm-text">
            {t(
              'Extra Confirmation: Copying {0} may fail if phone storage is low. If copying fails, original .git will stay untouched and MS Code will fall back to Fresh mode.',
              formattedSize,
            )}
          </div>
          <Checkbox
            label={t('Confirm full copy ({0}) into internal storage', formattedSize)}
            checked={fullConfirmed}
            onChange={setFullConfirmed}
          />
        </div>
      )}

      <Checkbox
        label={t('Remove original .git folder after migration succeeds')}
        checked={removeOriginal}
        onChange={setRemoveOriginal}
      />
    </Modal>
  );
};
