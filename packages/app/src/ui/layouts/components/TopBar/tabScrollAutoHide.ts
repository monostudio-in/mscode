/**
 * Mobile TopBar tab-scroll auto-hide state machine.
 *
 * Behavior:
 * - Only active when `enabled` is true (compact/mobile screens + setting enabled).
 * - Hides side controls (hamburger + right action buttons) when the user scrolls
 *   tabs or drags horizontally on the tab strip.
 * - Keeps controls hidden for as long as the user's finger stays touching the screen
 *   after scrolling starts.
 * - Once the finger is released AND scroll momentum settles, waits `revealDelayMs`
 *   (default 400ms) before smoothly revealing controls again.
 * - Suppresses synthetic `scroll` events fired by layout reflow when controls
 *   collapse or expand, avoiding hide/show feedback loops.
 */

export const TAB_SCROLL_REVEAL_DELAY_MS = 400;
export const TAB_SCROLL_LAYOUT_COOLDOWN_MS = 280;
export const TAB_SCROLL_DRAG_THRESHOLD_PX = 5;

export interface TabControlOverlap {
  leading: boolean;
  trailing: boolean;
}

export interface TabControlOverlapParams {
  firstTabStart: number;
  lastTabEnd: number;
  leadingEnd: number;
  trailingStart: number;
  hasLeadingControl: boolean;
  hasTrailingControl: boolean;
  thresholdPx?: number;
}

/**
 * Checks whether any tab actually extends underneath the leading (hamburger)
 * or trailing (TopTitle actions) control. Controls with no tab underneath
 * never need to hide.
 */
export function computeTabControlOverlap(
  params: TabControlOverlapParams,
): TabControlOverlap {
  const threshold = params.thresholdPx ?? 1;
  return {
    leading:
      params.hasLeadingControl &&
      params.firstTabStart < params.leadingEnd - threshold,
    trailing:
      params.hasTrailingControl &&
      params.lastTabEnd > params.trailingStart + threshold,
  };
}

export function resolveHiddenControlsForOverlap(
  autoHideActive: boolean,
  overlap: TabControlOverlap,
): TabControlOverlap {
  if (!autoHideActive) {
    return { leading: false, trailing: false };
  }
  return {
    leading: overlap.leading,
    trailing: overlap.trailing,
  };
}

export function canScrollInTouchDelta(params: {
  deltaX: number;
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
  isRtl?: boolean;
}): boolean {
  const maxScroll = params.scrollWidth - params.clientWidth;
  if (maxScroll <= 1) return false;
  if (params.isRtl) return true;
  if (params.deltaX < 0) return params.scrollLeft < maxScroll - 1;
  if (params.deltaX > 0) return params.scrollLeft > 1;
  return false;
}

export interface TabScrollAutoHideOptions {
  revealDelayMs?: number;
  layoutCooldownMs?: number;
  now?: () => number;
  scheduleTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  cancelTimer?: (id: ReturnType<typeof setTimeout>) => void;
  onChange: (hidden: boolean) => void;
}

export interface TabScrollAutoHideController {
  setEnabled: (enabled: boolean) => void;
  onTouchStart: (clientX: number, clientY: number) => void;
  onTouchMove: (clientX: number, clientY: number, isScrollable: boolean) => void;
  onTouchEnd: () => void;
  onScroll: (isScrollable: boolean) => void;
  reset: () => void;
  dispose: () => void;
  isHidden: () => boolean;
}

export function createTabScrollAutoHideController(
  options: TabScrollAutoHideOptions,
): TabScrollAutoHideController {
  const revealDelayMs = options.revealDelayMs ?? TAB_SCROLL_REVEAL_DELAY_MS;
  const layoutCooldownMs = options.layoutCooldownMs ?? TAB_SCROLL_LAYOUT_COOLDOWN_MS;
  const now = options.now ?? (() => Date.now());
  const scheduleTimer = options.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const cancelTimer = options.cancelTimer ?? ((id) => clearTimeout(id));

  let enabled = false;
  let hidden = false;
  let isTouching = false;
  let touchStartX = 0;
  let touchStartY = 0;
  let lastTouchEndAt = 0;
  let suppressScrollUntil = 0;
  let revealTimer: ReturnType<typeof setTimeout> | null = null;

  const clearRevealTimer = () => {
    if (revealTimer != null) {
      cancelTimer(revealTimer);
      revealTimer = null;
    }
  };

  const setHidden = (next: boolean) => {
    if (hidden === next) return;
    hidden = next;
    if (!next) {
      // Expanding side controls back can slightly shift tab container scrollLeft
      suppressScrollUntil = now() + layoutCooldownMs;
    }
    options.onChange(next);
  };

  const scheduleReveal = () => {
    clearRevealTimer();
    if (!hidden || isTouching) return;
    revealTimer = scheduleTimer(() => {
      revealTimer = null;
      if (!isTouching) {
        setHidden(false);
      }
    }, revealDelayMs);
  };

  const reset = () => {
    clearRevealTimer();
    isTouching = false;
    suppressScrollUntil = 0;
    setHidden(false);
  };

  return {
    setEnabled(nextEnabled: boolean) {
      enabled = nextEnabled;
      if (!enabled) {
        reset();
      }
    },

    onTouchStart(clientX: number, clientY: number) {
      if (!enabled) return;
      isTouching = true;
      touchStartX = clientX;
      touchStartY = clientY;
      // Keep controls hidden if finger touches down again before reveal finishes
      clearRevealTimer();
    },

    onTouchMove(clientX: number, clientY: number, isScrollable: boolean) {
      if (!enabled || !isTouching) return;
      const dx = Math.abs(clientX - touchStartX);
      const dy = Math.abs(clientY - touchStartY);
      if (isScrollable && dx >= TAB_SCROLL_DRAG_THRESHOLD_PX && dx >= dy) {
        clearRevealTimer();
        setHidden(true);
      }
    },

    onTouchEnd() {
      if (!isTouching) return;
      isTouching = false;
      lastTouchEndAt = now();
      if (hidden) {
        scheduleReveal();
      }
    },

    onScroll(isScrollable: boolean) {
      if (!enabled || !isScrollable) return;
      const ts = now();
      if (!isTouching && ts < suppressScrollUntil) {
        return;
      }
      // Accept scroll while touching, while already hidden (momentum), or right after touch release
      const withinMomentumWindow = ts - lastTouchEndAt <= 1200;
      if (!isTouching && !hidden && !withinMomentumWindow) {
        return;
      }

      setHidden(true);
      if (isTouching) {
        clearRevealTimer();
      } else {
        scheduleReveal();
      }
    },

    reset,

    dispose() {
      clearRevealTimer();
      isTouching = false;
      hidden = false;
    },

    isHidden() {
      return hidden;
    },
  };
}
