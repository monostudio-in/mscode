// packages/app/src/features/templates/components/TemplatePreferencesModal.tsx
// One-time Preferences picker reusing SettingItem for PREFERENCE_KEYS (hides workbench.settings.layout).

import React, { useMemo } from 'react';
import { PREFERENCE_KEYS } from '../types';
import { useTemplateStore } from '../templateStore';
import { configRegistry } from '@/core/extensionAPI/registry/configurationRegistry';
import { SettingItem } from '@/features/settings/components/SettingItem';
import { t } from '@/core/l10n';
import './TemplatePage.css';

export const TemplatePreferencesModal: React.FC = () => {
  const isOpen = useTemplateStore((s) => s.preferencesOpen);
  const setPreferencesOpen = useTemplateStore((s) => s.setPreferencesOpen);
  const markPreferencesShown = useTemplateStore((s) => s.markPreferencesShown);

  const settingsToShow = useMemo(() => {
    const all = configRegistry.getAllSettings?.() || [];
    const byId = new Map(all.map((s) => [s.id, s]));
    const picked = [];
    for (const key of PREFERENCE_KEYS) {
      if (key === 'workbench.settings.layout') continue;
      const found = byId.get(key);
      if (found) picked.push(found);
    }
    return picked;
  }, [isOpen]);

  if (!isOpen) return null;

  const handleClose = () => {
    markPreferencesShown();
    setPreferencesOpen(false);
  };

  return (
    <div className="ms-tpl-modal-backdrop" onClick={handleClose}>
      <div
        className="ms-tpl-modal-card ms-tpl-modal-card--wide"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('Choose your preferences')}
      >
        <div className="ms-tpl-modal-title">{t('Choose your preferences')}</div>
        <div className="ms-tpl-prefs-list">
          {settingsToShow.map((setting) => (
            <SettingItem key={setting.id} setting={setting} />
          ))}
        </div>
        <div className="ms-tpl-modal-actions">
          <button type="button" className="ms-tpl-btn" onClick={handleClose}>
            {t('Skip')}
          </button>
          <button
            type="button"
            className="ms-tpl-btn ms-tpl-btn--primary"
            onClick={handleClose}
          >
            {t('Done')}
          </button>
        </div>
      </div>
    </div>
  );
};
