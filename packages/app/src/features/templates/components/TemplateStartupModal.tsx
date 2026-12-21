// packages/app/src/features/templates/components/TemplateStartupModal.tsx
// Returning-user launch modal offering Starter Templates when no workspace was restored.

import React, { useState } from 'react';
import { useTemplateStore } from '../templateStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Checkbox } from '@/ui/components/Checkbox/Checkbox';
import { t } from '@/core/l10n';

export const TemplateStartupModal: React.FC = () => {
  const isOpen = useTemplateStore((s) => s.startupPromptOpen);
  const setStartupPromptOpen = useTemplateStore((s) => s.setStartupPromptOpen);
  const openTemplates = useTemplateStore((s) => s.openTemplates);
  const [neverShow, setNeverShow] = useState(false);

  const persistNeverShowIfChecked = () => {
    if (neverShow) {
      useSettingsStore.getState().updateSetting('templates.startupPrompt', 'never', 'user');
    }
  };

  const handleDismiss = () => {
    persistNeverShowIfChecked();
    setNeverShow(false);
    setStartupPromptOpen(false);
  };

  const handleOpenTemplates = () => {
    persistNeverShowIfChecked();
    setNeverShow(false);
    openTemplates({ tab: 'templates' });
  };

  return (
    <Modal
      isOpen={isOpen}
      title={t('Start from a template?')}
      iconName="layers"
      onClose={handleDismiss}
      footerActions={
        <>
          <Button variant="type1" onClick={handleDismiss}>
            {t('Not now')}
          </Button>
          <Button variant="type2" onClick={handleOpenTemplates}>
            {t('Open Templates')}
          </Button>
        </>
      }
    >
      <div style={{ padding: '15px', lineHeight: 1.5 }}>
        <div style={{ fontSize: '13px', color: 'var(--ms-text-main)' }}>
          {t('Pick a starter project and set up your workspace in one tap.')}
        </div>
        <div
          style={{
            marginTop: '14px',
            paddingTop: '10px',
            borderTop: '1px solid var(--ms-border-light)',
          }}
        >
          <Checkbox
            checked={neverShow}
            onChange={setNeverShow}
            label={t('Never show at startup')}
          />
        </div>
      </div>
    </Modal>
  );
};
