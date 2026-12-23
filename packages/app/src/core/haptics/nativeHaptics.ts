// src/core/haptics/nativeHaptics.ts
// Bridges @monostudio/editor's `haptic()` to Capacitor's native Android/iOS Haptics plugin.

import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { useSettingsStore } from '@/features/settings/store/settingsStore';

type HapticStyle = 'soft' | 'light' | 'medium' | 'selection';

let initialized = false;

function durationForStyle(style: HapticStyle): number {
  if (style === 'medium') return 18;
  if (style === 'selection') return 12;
  if (style === 'soft') return 4;
  return 8;
}

function impactForStyle(style: HapticStyle): ImpactStyle {
  return style === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light;
}

/**
 * Registers MSCode's statically bundled `@capacitor/haptics` bridge onto
 * `globalThis.__monoNativeHaptics` so every `haptic()` call across both
 * `@monostudio/editor` and MSCode UI vibrates natively on Android/iOS APKs
 * and respects the global `#workbench.haptics.enabled#` setting.
 */
export function initNativeHaptics(): void {
  if (initialized) return;
  initialized = true;

  (globalThis as unknown as {
    __monoNativeHaptics?: (style: HapticStyle) => boolean;
  }).__monoNativeHaptics = (style: HapticStyle = 'light'): boolean => {
    if (useSettingsStore.getState().settings['workbench.haptics.enabled'] === false) {
      // Returning true marks the call handled so @monostudio/editor will not fall back to navigator.vibrate
      return true;
    }

    if (!Capacitor.isNativePlatform()) {
      // Let browser/PWA fall through to navigator.vibrate
      return false;
    }

    const duration = durationForStyle(style);
    if (style === 'soft') {
      void Haptics.selectionChanged().catch(() => {
        void Haptics.vibrate({ duration }).catch(() => {
          try {
            navigator.vibrate?.(duration);
          } catch {
            /* ignore */
          }
        });
      });
      return true;
    }

    void Haptics.impact({ style: impactForStyle(style) }).catch(() => {
      void Haptics.vibrate({ duration }).catch(() => {
        try {
          navigator.vibrate?.(duration);
        } catch {
          /* ignore */
        }
      });
    });
    return true;
  };
}
