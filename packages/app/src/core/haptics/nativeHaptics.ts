// src/core/haptics/nativeHaptics.ts
// Bridges @mono/editor's `haptic()` to Capacitor's native Android/iOS Haptics plugin.

import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

type HapticStyle = 'light' | 'medium' | 'selection';

let initialized = false;

function durationForStyle(style: HapticStyle): number {
  return style === 'medium' ? 18 : style === 'selection' ? 12 : 8;
}

function impactForStyle(style: HapticStyle): ImpactStyle {
  return style === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light;
}

/**
 * Registers MSCode's statically bundled `@capacitor/haptics` bridge onto
 * `globalThis.__monoNativeHaptics` so every `haptic()` call across both
 * `@mono/editor` and MSCode UI vibrates natively on Android/iOS APKs.
 */
export function initNativeHaptics(): void {
  if (initialized) return;
  initialized = true;

  (globalThis as unknown as {
    __monoNativeHaptics?: (style: HapticStyle) => boolean;
  }).__monoNativeHaptics = (style: HapticStyle = 'light'): boolean => {
    if (!Capacitor.isNativePlatform()) {
      // Let browser/PWA fall through to navigator.vibrate
      return false;
    }

    const duration = durationForStyle(style);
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
