// src/core/theme/touchEffects.ts
// Single centralized Android touch-feedback & button tactile feedback controller
// shared across the entire Mono Studio workbench. Zero sticky `:hover` effects.

import { haptic } from '@monostudio/editor';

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

const TOUCH_ROW_SELECTOR = [
  '.ms-touch-item',
  '.ms-debug-row',
  '.ms-select-option',
  '.ms-select-trigger',
  '.ms-keybindings-row',
  '.ms-problems-marker-row',
  '.ms-problems-related-row',
  '.ms-statusbar-item',
  '.ms-bookmark-tab',
  '.ms-group-tab',
  '.ms-panel-tab',
  '.ms-debug-sheet-tab',
  '.ms-terminal-sidebar-item',
  '.ms-pm-tab',
  '.ms-pm-card',
  '.ms-pm-cache-row',
  '.ms-status-hub-git-card',
  '.ms-status-hub-diag-card',
  '.ms-status-hub-terminal-card',
  '.ms-status-hub-metro-tile',
  '.ms-browser-menu-row',
  '.ms-outline-row',
  '.ms-explorer-suggest-row',
  '.ms-search-editor-mode-item',
  '.ms-theme-swatch-card',
  '.ms-suggest-demo-row',
  '.ms-mi-sidebar-item',
  '.ms-menu-node',
  '.ms-ext-detail-tab-btn',
].join(', ');

const BUTTON_TARGET_SELECTOR = [
  'button',
  '[role="button"]',
  '.action-icon',
  '.more-tools',
  '.toptitle-icon-btn',
  '.ms-sidebar-action-icon',
  '.hamburger-menu',
  '.ms-group-tab-close',
  '.ms-bookmark-close',
  '.ms-debug-sheet-tab',
  '.ms-panel-tab',
  '.ms-ext-filter-icon',
  '.ms-ext-action-icon',
  '.ms-mi-action-icon',
  '.ms-mi-folder-toggle',
  '.ms-mi-mobile-toggle',
  '.ms-bc-twisty.is-clickable',
  '.ms-outline-twisty.is-clickable',
  '.ms-statusbar-more-btn',
].join(', ');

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
 * Installs a single lightweight document-level pointer delegate for:
 *  1. `.ms-touch-item` & all interactive list/card/tab surfaces (driven by `workbench.list.touchEffect`)
 *  2. All clickable buttons/triggers across MS Code (light haptic + tactile scale-up feedback)
 * with zero sticky `:hover` reliance and zero per-row listener overhead.
 */
export function initTouchEffectDelegate(): () => void {
  if (typeof document === 'undefined') return () => {};
  if (!document.documentElement.getAttribute('data-touch-effect')) {
    document.documentElement.setAttribute('data-touch-effect', DEFAULT_TOUCH_EFFECT);
  }
  if (delegateInstalled) return () => {};
  delegateInstalled = true;

  let activeEl: HTMLElement | null = null;
  let activeBtnEl: HTMLElement | null = null;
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
    if (activeBtnEl) {
      activeBtnEl.classList.remove('ms-btn-press-active');
      activeBtnEl = null;
    }
  };

  const activateElement = (item: HTMLElement, isButton: boolean) => {
    if (isButton) {
      activeBtnEl = item;
      item.classList.add('ms-touch-btn', 'ms-btn-press-active');
      try {
        if (typeof getComputedStyle === 'function' && getComputedStyle(item).position === 'static') {
          item.classList.add('ms-touch-item');
        }
      } catch {
        /* ignore */
      }
    } else {
      item.classList.add('ms-touch-item');
    }

    activeEl = item;
    item.style.setProperty('--ms-touch-x', pendingRx);
    item.style.setProperty('--ms-touch-y', pendingRy);
    item.classList.add('ms-touch-active');
    if (pendingIsRipple && item.classList.contains('ms-touch-item')) {
      triggerRipple(item);
    }
  };

  const isDisabledEl = (el: HTMLElement): boolean =>
    Boolean(
      (el as HTMLButtonElement).disabled ||
        el.classList.contains('disabled') ||
        el.classList.contains('not-collapsible') ||
        el.getAttribute('aria-disabled') === 'true',
    );

  const isInsideScrollable = (el: HTMLElement): boolean => {
    return Boolean(
      el.closest(
        '.ms-settings-scroll, .ms-filetree-container, .ms-scrollable, .ms-palette-list, [data-scrollable="true"], .fp-list, .ms-search-results',
      ),
    );
  };

  // Momentum-scroll guard: touching a list while scrolling (or during recent inertia)
  // must produce zero highlight/ripple effect.
  const SCROLL_GUARD_MS = 220;
  let lastGlobalScrollAt = 0;
  const lastContainerScrollAt = new WeakMap<EventTarget, number>();

  const isRecentlyScrolling = (el: HTMLElement): boolean => {
    const now = performance.now();
    if (now - lastGlobalScrollAt < SCROLL_GUARD_MS) {
      return true;
    }
    let cur: HTMLElement | null = el;
    while (cur) {
      const ts = lastContainerScrollAt.get(cur);
      if (ts !== undefined && now - ts < SCROLL_GUARD_MS) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as Element | null;
    if (!target) return;

    // 1. Check button tactile feedback first (works immediately on press for crisp haptic + scale-up)
    const btn = target.closest(BUTTON_TARGET_SELECTOR) as HTMLElement | null;
    if (btn && !isDisabledEl(btn) && btn.dataset.msNoFeedback !== 'true') {
      if (e.pointerType !== 'mouse' && isInsideScrollable(btn) && isRecentlyScrolling(btn)) {
        clearActive();
        return;
      }
      clearActive();
      startX = e.clientX;
      startY = e.clientY;
      if (btn.dataset.msHaptic !== 'handled' && btn.dataset.msHaptic !== 'none') {
        haptic('soft');
      }
      const rect = btn.getBoundingClientRect();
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
      activateElement(btn, true);
      return;
    }

    // 2. Otherwise check list / card / row / tree touch-effect target
    const item = target.closest(TOUCH_ROW_SELECTOR) as HTMLElement | null;
    if (!item || isDisabledEl(item)) return;

    // Never show touch effects when tapping a list that is currently scrolling / coasting
    if (isRecentlyScrolling(item)) {
      clearActive();
      return;
    }

    // Avoid firing row press when interacting with nested inputs/selects/buttons inside Settings or Cards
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
        if (el && el.isConnected && !isRecentlyScrolling(el)) {
          activateElement(el, false);
        }
      }, 120);
      return;
    }

    activateElement(item, false);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!activeEl && !activeBtnEl && !pendingEl) return;
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 6) {
      clearActive();
    }
  };

  const onPointerEnd = () => {
    clearActive();
  };

  const onScroll = (e: Event) => {
    const now = performance.now();
    lastGlobalScrollAt = now;
    if (e.target) {
      lastContainerScrollAt.set(e.target, now);
    }
    if (activeEl || activeBtnEl || pendingEl) {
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
