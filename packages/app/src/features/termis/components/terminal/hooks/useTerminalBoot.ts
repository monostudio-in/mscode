// src/features/termis/components/terminal/hooks/useTerminalBoot.ts

import { useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { useNotificationStore } from '@/store/notificationStore';
import { NativeTerminal } from '../core/TerminalProcess';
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
        const { isReady } = await NativeTerminal.checkSetup();
        if (cancelled) return;

        if (isReady) {
          scheduleAlpineUpdateCheck();
          return;
        }

        // 2. Alpine-branded setup status (version + progress-style loading)
        const notifId = 'term-setup-boot';
        useNotificationStore.getState().addNotification({
          id: notifId,
          type: 'loading',
          title: 'Alpine Linux',
          source: 'System',
          message:
            'Alpine minirootfs 3.24.4\n' +
            'Downloading / extracting rootfs…\n' +
            'This may take a minute on first launch.',
          progress: 15,
        });

        try {
          useNotificationStore.getState().updateNotification(notifId, {
            progress: 40,
            message: 'Alpine Linux 3.24.4\nInstalling root filesystem…',
          });
        } catch {
          /* ignore */
        }

        await NativeTerminal.initSetup();
        if (cancelled) return;

        try {
          useNotificationStore.getState().updateNotification(notifId, {
            progress: 75,
            message: 'Alpine Linux 3.24.4\nFinishing setup…',
          });
          await NativeTerminal.ensureProotRootfs?.({});
        } catch {
          /* initSetup may already cover native bootstrap */
        }

        if (cancelled) return;
        useNotificationStore.getState().updateNotification(notifId, {
          type: 'success',
          title: 'Alpine Linux Ready',
          message: 'Alpine 3.24.4 is installed. Linux terminal is ready.',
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
  }, [onboardingCompleted]);
}