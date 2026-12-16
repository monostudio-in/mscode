// src/core/theme/touchEffects.ts
// Single centralized Android touch-feedback controller shared across all workbench lists.

export type TouchEffectVariant = 'android' | 'ripple' | 'highlight' | 'bounce';

export const DEFAULT_TOUCH_EFFECT: TouchEffectVariant = 'android';

export const TOUCH_EFFECT_VALUES: readonly TouchEffectVariant[] = [
  'android',
  'ripple',
  'highlight',
  'bounce',
] as const;

export const TOUCH_EFFECT_OPTIONS: ReadonlyArray<{
  value: TouchEffectVariant;
  label: string;
  description: string;
}> = [
  {
    value: 'android',
    label: 'Android Native (Default)',
    description: 'Subtle tactile press scale and soft neutral surface tint matching native Android settings lists.',
  },
  {
    value: 'ripple',
    label: 'Material Ripple',
    description: 'Expanding circular Material You radial highlight radiating from your exact touch point.',
  },
  {
    value: 'highlight',
    label: 'Clean Surface Highlight',
    description: 'Crisp flat Android/One UI surface press flash without any scale shift.',
  },
  {
    value: 'bounce',
    label: 'Spring Accent Bounce',
    description: 'Playful spring press-in and rebound with a subtle theme-accent tint.',
  },
];

export function normalizeTouchEffect(raw: unknown): TouchEffectVariant {
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (
      lower === 'android' ||
      lower === 'ripple' ||
      lower === 'highlight' ||
      lower === 'bounce'
    ) {
      return lower;
    }
  }
  return DEFAULT_TOUCH_EFFECT;
}

export function applyTouchEffectSetting(raw: unknown): TouchEffectVariant {
  const variant = normalizeTouchEffect(raw);
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute('data-touch-effect', variant);
  }
  return variant;
}

let delegateInstalled = false;

/**
 * Installs a single lightweight document-level pointer delegate for `.ms-touch-item`
 * so all list surfaces get consistent Android active-press & ripple coordinates
 * with zero per-row event listener overhead.
 */
export function initTouchEffectDelegate(): () => void {
  if (typeof document === 'undefined') return () => {};
  if (!document.documentElement.getAttribute('data-touch-effect')) {
    document.documentElement.setAttribute('data-touch-effect', DEFAULT_TOUCH_EFFECT);
  }
  if (delegateInstalled) return () => {};
  delegateInstalled = true;

  let activeEl: HTMLElement | null = null;
  let pendingEl: HTMLElement | null = null;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingRx = '50%';
  let pendingRy = '50%';
  let pendingIsRipple = false;
  let startX = 0;
  let startY = 0;
  const rippleTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

  const triggerRipple = (item: HTMLElement) => {
    const prevTimer = rippleTimers.get(item);
    if (prevTimer) clearTimeout(prevTimer);
    item.classList.remove('ms-touch-rippling');
    void item.offsetWidth;
    item.classList.add('ms-touch-rippling');
    rippleTimers.set(
      item,
      setTimeout(() => {
        item.classList.remove('ms-touch-rippling');
        rippleTimers.delete(item);
      }, 360),
    );
  };

  const clearPendingTimer = () => {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    pendingEl = null;
  };

  const clearActive = () => {
    clearPendingTimer();
    if (activeEl) {
      activeEl.classList.remove('ms-touch-active');
      activeEl = null;
    }
  };

  const activateElement = (item: HTMLElement) => {
    activeEl = item;
    item.style.setProperty('--ms-touch-x', pendingRx);
    item.style.setProperty('--ms-touch-y', pendingRy);
    item.classList.add('ms-touch-active');
    if (pendingIsRipple) {
      triggerRipple(item);
    }
  };

  const isInsideScrollable = (el: HTMLElement): boolean => {
    return Boolean(
      el.closest('.ms-settings-scroll, .ms-filetree-container, .ms-scrollable, .ms-palette-list, [data-scrollable="true"]'),
    );
  };

  const onPointerDown = (e: PointerEvent) => {
    // Only primary button / touch contact
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as Element | null;
    if (!target) return;

    const item = target.closest('.ms-touch-item') as HTMLElement | null;
    if (!item) return;
    if (
      item.classList.contains('disabled') ||
      item.classList.contains('not-collapsible') ||
      item.getAttribute('aria-disabled') === 'true'
    ) {
      return;
    }

    // Avoid firing row press when interacting with nested buttons/inputs/selects inside Settings or Extension cards
    const interactiveChild = target.closest(
      'button, input, textarea, select, a, label, .ms-select-trigger, .ms-select-dropdown, .ms-select-option, [role="option"], .ms-ext-card__actions, .ms-collapsible-actions, .ms-notif-close, .ms-notif-actions, .ms-checkbox-wrapper',
    );
    if (interactiveChild && interactiveChild !== item && item.contains(interactiveChild)) {
      return;
    }

    clearActive();
    startX = e.clientX;
    startY = e.clientY;

    const rect = item.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const rx = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
      const ry = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
      pendingRx = `${rx.toFixed(1)}%`;
      pendingRy = `${ry.toFixed(1)}%`;
    } else {
      pendingRx = '50%';
      pendingRy = '50%';
    }
    pendingIsRipple = document.documentElement.getAttribute('data-touch-effect') === 'ripple';

    // Wait briefly for touch inside scrollable containers so slow/hold scrolling never flashes press state.
    const shouldDefer = e.pointerType !== 'mouse' && isInsideScrollable(item);
    if (shouldDefer) {
      pendingEl = item;
      pendingTimer = setTimeout(() => {
        pendingTimer = null;
        const el = pendingEl;
        pendingEl = null;
        if (el && el.isConnected) {
          activateElement(el);
        }
      }, 120);
      return;
    }

    activateElement(item);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!activeEl && !pendingEl) return;
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 5) {
      clearActive();
    }
  };

  const onPointerEnd = () => {
    clearActive();
  };

  const onScroll = () => {
    if (activeEl || pendingEl) {
      clearActive();
    }
  };

  document.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
  document.addEventListener('pointermove', onPointerMove, { passive: true, capture: true });
  document.addEventListener('pointerup', onPointerEnd, { passive: true, capture: true });
  document.addEventListener('pointercancel', onPointerEnd, { passive: true, capture: true });
  window.addEventListener('scroll', onScroll, { passive: true, capture: true });

  return () => {
    delegateInstalled = false;
    clearActive();
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('pointermove', onPointerMove, true);
    document.removeEventListener('pointerup', onPointerEnd, true);
    document.removeEventListener('pointercancel', onPointerEnd, true);
    window.removeEventListener('scroll', onScroll, true);
  };
}
