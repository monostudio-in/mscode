// src/features/termis/components/terminal/hooks/useTerminalBoot.ts

import { useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import {
  ensureTerminalEnvironmentReady,
  isTerminalEnvironmentReady,
} from '../core/terminalSetupManager';
import { checkForAlpineUpdate } from '../proot/alpineUpdateService';
import {
  hasCompletedTerminalOnboarding,
  useTerminalOnboardingStore,
} from '../onboarding/terminalOnboardingStore';

/**
 * Custom hook managing the terminal environment lifecycle during application boot.
 * Waits until first-run Terminal onboarding has been confirmed by the user so Alpine
 * is never silently downloaded/initialized in the background before confirmation.
 */
export function useTerminalBoot(): void {
  const onboardingCompleted = useTerminalOnboardingStore((s) => s.completed);
  const defaultExecModeSetting = useSettingsStore(
    (s) => s.userOverrides?.['terminal.defaultExecMode'] ?? s.settings?.['terminal.defaultExecMode'],
  );
  const execMode = defaultExecModeSetting === 'native' ? 'native' : 'proot';

  useEffect(() => {
    // Initialization routines are exclusively required for native device platform hosts
    if (!Capacitor.isNativePlatform()) return;
    if (!onboardingCompleted && !hasCompletedTerminalOnboarding()) return;

    let cancelled = false;
    let updateTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleAlpineUpdateCheck = () => {
      if (cancelled) return;
      if (updateTimer) clearTimeout(updateTimer);
      updateTimer = setTimeout(() => {
        if (!cancelled) {
          void checkForAlpineUpdate({ force: false, silent: true });
        }
      }, 6000);
    };

    const bootSetup = async (): Promise<void> => {
      try {
        // 1. Verify if the system root environment is already staged
        const ready = await isTerminalEnvironmentReady(execMode);
        if (cancelled) return;

        if (ready) {
          scheduleAlpineUpdateCheck();
          return;
        }

        // 2. Run shared bootstrap (displays the global Terminal Setup modal with live progress)
        const res = await ensureTerminalEnvironmentReady({
          runtime: execMode,
        });

        if (cancelled) return;

        if (!res.ok) {
          useNotificationStore.getState().addNotification({
            type: 'error',
            title: 'Terminal Setup Failed',
            source: 'System',
            message: res.error || 'An unknown error occurred during setup.',
          });
          return;
        }

        scheduleAlpineUpdateCheck();
      } catch (error: any) {
        if (cancelled) return;
        console.error('❌ [Terminal] Boot setup failed:', error);
        useNotificationStore.getState().addNotification({
          type: 'error',
          title: 'Terminal Setup Failed',
          source: 'System',
          message: error.message || 'An unknown error occurred during setup.',
        });
      }
    };

    void bootSetup();

    return () => {
      cancelled = true;
      if (updateTimer) clearTimeout(updateTimer);
    };
  }, [onboardingCompleted, execMode]);
}