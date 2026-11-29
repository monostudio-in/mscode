/**
 * Light tap feedback for editor chrome (icons, teardrop, etc.).
 * - Browser: navigator.vibrate
 * - Capacitor Android: @capacitor/haptics when available (optional peer)
 */
export type HapticStyle = 'soft' | 'light' | 'medium' | 'selection';

type NativeHapticBridge = (style: HapticStyle) => boolean | void | Promise<boolean | void>;

interface CapacitorHapticsPlugin {
  impact?: (opts: { style: 'LIGHT' | 'MEDIUM' | 'HEAVY' }) => Promise<void>;
  selectionChanged?: () => Promise<void>;
  vibrate?: (opts?: { duration?: number }) => Promise<void>;
}

function durationForStyle(style: HapticStyle): number {
  if (style === 'soft') return 4;
  return style === 'medium' ? 18 : style === 'selection' ? 12 : 8;
}

function vibrateWeb(style: HapticStyle): void {
  try {
    navigator.vibrate?.(durationForStyle(style));
  } catch {
    /* WebView or browser may block vibrate without user activation */
  }
}

export function haptic(style: HapticStyle = 'light'): void {
  const g = globalThis as unknown as {
    __monoNativeHaptics?: NativeHapticBridge;
    Capacitor?: {
      isNativePlatform?: () => boolean;
      Plugins?: { Haptics?: CapacitorHapticsPlugin };
    };
  };

  // 1. Host-registered native bridge (e.g. MSCode's statically bundled @capacitor/haptics)
  if (typeof g.__monoNativeHaptics === 'function') {
    try {
      const handled = g.__monoNativeHaptics(style);
      if (handled !== false) return;
    } catch {
      /* fall through */
    }
  }

  // 2. Direct Capacitor global plugin bridge (uses uppercase ImpactStyle enum values)
  const capHaptics = g.Capacitor?.Plugins?.Haptics;
  if (capHaptics) {
    if (style === 'soft') {
      if (typeof capHaptics.selectionChanged === 'function') {
        void Promise.resolve(capHaptics.selectionChanged()).catch(() => {
          if (typeof capHaptics.vibrate === 'function') {
            void Promise.resolve(capHaptics.vibrate({ duration: durationForStyle(style) })).catch(() => vibrateWeb(style));
          } else {
            vibrateWeb(style);
          }
        });
        return;
      }
      if (typeof capHaptics.vibrate === 'function') {
        void Promise.resolve(capHaptics.vibrate({ duration: durationForStyle(style) })).catch(() => vibrateWeb(style));
        return;
      }
    }
    const impactMap = { soft: 'LIGHT', light: 'LIGHT', medium: 'MEDIUM', selection: 'LIGHT' } as const;
    if (typeof capHaptics.impact === 'function') {
      void Promise.resolve(capHaptics.impact({ style: impactMap[style] })).catch(() => {
        if (typeof capHaptics.vibrate === 'function') {
          void Promise.resolve(capHaptics.vibrate({ duration: durationForStyle(style) })).catch(() => vibrateWeb(style));
        } else {
          vibrateWeb(style);
        }
      });
      return;
    }
    if (typeof capHaptics.vibrate === 'function') {
      void Promise.resolve(capHaptics.vibrate({ duration: durationForStyle(style) })).catch(() => vibrateWeb(style));
      return;
    }
  }

  // 3. Browser / PWA fallback
  vibrateWeb(style);
}

/** Press scale animation — Android-like “zoom drop” */
export function attachPressFeedback(
  el: HTMLElement,
  opts?: { scale?: number; hapticOn?: boolean },
): void {
  const scale = opts?.scale ?? 0.86;
  const doHaptic = opts?.hapticOn !== false;

  const down = (e: Event) => {
    if ((e as PointerEvent).pointerType === 'mouse' && (e as PointerEvent).button !== 0) return;
    el.style.transition = 'transform 90ms cubic-bezier(0.2, 0.9, 0.3, 1.2)';
    el.style.transform = `scale(${scale})`;
    if (doHaptic) haptic('light');
  };
  const up = () => {
    el.style.transition = 'transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1)';
    el.style.transform = 'scale(1)';
  };

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', up);
  // Kill sticky CSS :hover on touch
  el.addEventListener('touchend', up, { passive: true });
}
