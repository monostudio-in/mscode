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

        // 2. Show setup progress notification
        const notifId = 'term-setup-boot';
        const isProot = execMode === 'proot';
        const label = isProot ? 'Alpine Linux' : 'Native Terminal';
        useNotificationStore.getState().addNotification({
          id: notifId,
          type: 'loading',
          title: label,
          source: 'System',
          message: isProot
            ? 'Alpine minirootfs 3.24.4\nDownloading / extracting rootfs…\nThis may take a minute on first launch.'
            : 'Initializing native terminal runtime…\nThis may take a minute on first launch.',
          progress: 15,
        });

        const res = await ensureTerminalEnvironmentReady({
          runtime: execMode,
          onLog: (line) => {
            if (cancelled) return;
            try {
              const lower = line.toLowerCase();
              const progress = lower.includes('rootfs') || lower.includes('alpine')
                ? 70
                : lower.includes('extract') || lower.includes('install')
                  ? 55
                  : 40;
              useNotificationStore.getState().updateNotification(notifId, {
                progress,
                message: isProot ? `Alpine Linux 3.24.4\n${line}` : line,
              });
            } catch {
              /* ignore */
            }
          },
        });

        if (cancelled) return;

        if (!res.ok) {
          useNotificationStore.getState().updateNotification(notifId, {
            type: 'error',
            title: 'Terminal Setup Failed',
            message: res.error || 'An unknown error occurred during setup.',
          });
          return;
        }

        useNotificationStore.getState().updateNotification(notifId, {
          type: 'success',
          title: isProot ? 'Alpine Linux Ready' : 'Native Terminal Ready',
          message: isProot
            ? 'Alpine 3.24.4 is installed. Linux terminal is ready.'
            : 'Native terminal environment is ready.',
          progress: 100,
        });

        setTimeout(() => {
          useNotificationStore.getState().dismissToast(notifId);
        }, 3000);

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