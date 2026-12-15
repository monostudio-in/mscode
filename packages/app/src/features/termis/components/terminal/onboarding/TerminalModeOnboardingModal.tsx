// src/features/termis/components/terminal/onboarding/TerminalModeOnboardingModal.tsx
//
// First-run non-ignorable Quick Setting modal for choosing the default Terminal
// backend (Alpine Linux vs Android Native) with SVG visual cards.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { SettingItem } from '@/features/settings/components/SettingItem';
import { configRegistry } from '@/core/extensionAPI/registry/configurationRegistry';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useBackButtonStore } from '@/store/backButtonStore';
import { t, useLocale } from '@/core/l10n';
import type { ExecMode } from '../common/config';
import { useTerminalOnboardingStore } from './terminalOnboardingStore';
import './TerminalModeOnboardingModal.css';

const BACK_HANDLER_ID = 'terminal-mode-onboarding-modal';

export const TerminalModeOnboardingModal: React.FC = () => {
  useLocale();
  const isOpen = useTerminalOnboardingStore((s) => s.isOpen);
  const completeOnboarding = useTerminalOnboardingStore((s) => s.completeOnboarding);
  const rawSettingValue = useSettingsStore((s) => s.settings['terminal.defaultExecMode']);
  const chosenMode: ExecMode = rawSettingValue === 'native' ? 'native' : 'proot';

  const [blockedHint, setBlockedHint] = useState(false);
  const [attentionNonce, setAttentionNonce] = useState(0);
  const goBtnWrapRef = useRef<HTMLDivElement>(null);

  const settingDef = useMemo(() => {
    return configRegistry.getSetting('terminal.defaultExecMode') ?? null;
  }, [isOpen]); // re-read once registry is bootstrapped when modal opens

  const handleBlockedDismiss = useCallback(() => {
    setBlockedHint(true);
    goBtnWrapRef.current?.querySelector('button')?.focus();
  }, []);

  // Intercept Android hardware back button while open — shake instead of closing
  useEffect(() => {
    if (!isOpen) {
      setBlockedHint(false);
      return;
    }
    const push = useBackButtonStore.getState().push;
    const remove = useBackButtonStore.getState().remove;
    push(BACK_HANDLER_ID, () => {
      setAttentionNonce((n) => n + 1);
      return true;
    });
    return () => {
      remove(BACK_HANDLER_ID);
    };
  }, [isOpen]);

  const handleGo = () => {
    completeOnboarding(chosenMode);
  };

  if (!isOpen || !settingDef) return null;

  const chosenLabel = chosenMode === 'native' ? t('Android Native') : t('Alpine Linux');

  return (
    <Modal
      isOpen={isOpen}
      title={t('Terminal Setup')}
      iconName="terminal"
      onClose={handleBlockedDismiss}
      closeOnBackdrop={false}
      closeOnEscape={false}
      hideCloseButton={true}
      shakeOnBlockedDismiss={true}
      onBlockedDismiss={handleBlockedDismiss}
      attentionNonce={attentionNonce}
      className="ms-terminal-onboarding-modal"
      footerActions={
        <div className="ms-terminal-onboarding-footer">
          <span
            className={`ms-terminal-onboarding-hint${blockedHint ? ' is-emphasized' : ''}`}
            role={blockedHint ? 'alert' : undefined}
          >
            {blockedHint
              ? t('Select a terminal backend and tap Go to continue.')
              : t('You can change this anytime in Settings.')}
          </span>
          <div ref={goBtnWrapRef}>
            <Button
              variant="type2"
              radius="4px"
              className="ms-terminal-onboarding-go-btn"
              onClick={handleGo}
              aria-label={`${t('Go')} — ${chosenLabel}`}
            >
              {t('Go')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="ms-terminal-onboarding-body">
        <SettingItem setting={settingDef} />
      </div>
    </Modal>
  );
};
