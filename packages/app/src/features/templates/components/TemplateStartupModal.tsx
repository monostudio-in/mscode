// packages/app/src/features/templates/components/TemplateStartupModal.tsx
// Returning-user launch modal offering Starter Templates when no workspace was restored.

import React, { useState } from 'react';
import { useTemplateStore } from '../templateStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { Checkbox } from '@/ui/components/Checkbox/Checkbox';
import { t } from '@/core/l10n';
import './TemplatePage.css';

export const TemplateStartupModal: React.FC = () => {
  const isOpen = useTemplateStore((s) => s.startupPromptOpen);
  const setStartupPromptOpen = useTemplateStore((s) => s.setStartupPromptOpen);
  const openTemplates = useTemplateStore((s) => s.openTemplates);
  const [neverShow, setNeverShow] = useState(false);

  if (!isOpen) return null;

  const persistNeverShowIfChecked = () => {
    if (neverShow) {
      useSettingsStore.getState().updateSetting('templates.startupPrompt', 'never', 'user');
    }
  };

  return (
    <div
      className="ms-tpl-modal-backdrop"
      onClick={() => {
        persistNeverShowIfChecked();
        setStartupPromptOpen(false);
      }}
    >
      <div
        className="ms-tpl-modal-card"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('Start from a template?')}
      >
        <div className="ms-tpl-modal-title">{t('Start from a template?')}</div>
        <div style={{ fontSize: '13px', color: 'var(--ms-text-faded)', lineHeight: 1.45 }}>
          {t('Pick a starter project and set up your workspace in one tap.')}
        </div>
        <div
          style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}
          onClick={() => setNeverShow((v) => !v)}
        >
          <Checkbox checked={neverShow} onChange={setNeverShow} />
          <span style={{ fontSize: '12.5px', color: 'var(--ms-text-faded)' }}>
            {t('Never show at startup')}
          </span>
        </div>
        <div className="ms-tpl-modal-actions">
          <button
            type="button"
            className="ms-tpl-btn"
            onClick={() => {
              persistNeverShowIfChecked();
              setStartupPromptOpen(false);
            }}
          >
            {t('Not now')}
          </button>
          <button
            type="button"
            className="ms-tpl-btn ms-tpl-btn--primary"
            onClick={() => {
              persistNeverShowIfChecked();
              openTemplates({ tab: 'templates' });
            }}
          >
            {t('Open Templates')}
          </button>
        </div>
      </div>
    </div>
  );
};
