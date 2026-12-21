// src/ui/layouts/components/ActivityBar/activityBarLayout.ts
// Pure layout normalization & geometry helpers for Sidebar & Activity Bar settings.

export type SidebarPosition = 'left' | 'right';
export type ActivityBarPosition = 'left' | 'right';
export type ActivityBarYAxisPosition =
  | 'side'
  | 'split-top-bottom'
  | 'split-bottom-top'
  | 'top'
  | 'bottom';
export type HamburgerOnOpenMode = 'show' | 'hide';

export type ActivityBarHorizontalSlot = 'none' | 'primary' | 'secondary' | 'all';

export interface ActivityBarHorizontalLayout {
  top: ActivityBarHorizontalSlot;
  bottom: ActivityBarHorizontalSlot;
  /** Reverses secondary items (e.g. Settings, Accounts: `2 1` vs `1 2`) when split bottom-to-top. */
  reverseSecondary: boolean;
  hamburgerSlot: 'top' | 'bottom';
}

export const ACTIVITY_BAR_DEFAULT_WIDTH = 44;
export const ACTIVITY_BAR_MIN_WIDTH = 28;
export const ACTIVITY_BAR_MAX_WIDTH = 72;

export const ACTIVITY_BAR_DEFAULT_ICON_SIZE = 16;
export const ACTIVITY_BAR_MIN_ICON_SIZE = 12;
export const ACTIVITY_BAR_MAX_ICON_SIZE = 32;

export function normalizeSidebarPosition(raw: unknown): SidebarPosition {
  return raw === 'right' ? 'right' : 'left';
}

export function normalizeActivityBarPosition(raw: unknown): ActivityBarPosition {
  return raw === 'right' ? 'right' : 'left';
}

export function normalizeActivityBarYAxisPosition(raw: unknown): ActivityBarYAxisPosition {
  if (
    raw === 'split-top-bottom' ||
    raw === 'split-bottom-top' ||
    raw === 'top' ||
    raw === 'bottom' ||
    raw === 'side'
  ) {
    return raw;
  }
  return 'side';
}

export function normalizeHamburgerOnOpen(raw: unknown): HamburgerOnOpenMode {
  return raw === 'hide' ? 'hide' : 'show';
}

export function resolveActivityBarSize(
  raw: unknown,
  fallback = ACTIVITY_BAR_DEFAULT_WIDTH,
): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(ACTIVITY_BAR_MIN_WIDTH, Math.min(ACTIVITY_BAR_MAX_WIDTH, Math.round(num)));
}

export function resolveActivityBarIconSize(
  raw: unknown,
  fallback = ACTIVITY_BAR_DEFAULT_ICON_SIZE,
): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(
    ACTIVITY_BAR_MIN_ICON_SIZE,
    Math.min(ACTIVITY_BAR_MAX_ICON_SIZE, Math.round(num)),
  );
}

/** Keeps the hamburger icon balanced relative to activity bar icon size (16px → 20px). */
export function resolveHamburgerIconSize(iconSize: number): number {
  return Math.min(32, Math.max(14, Math.round(iconSize * 1.25)));
}

export function isActivityBarHorizontal(yAxis: ActivityBarYAxisPosition): boolean {
  return yAxis !== 'side';
}

export function isActivityBarInsideSidebar(
  yAxis: ActivityBarYAxisPosition,
  rawInsideSidebar: unknown,
): boolean {
  return isActivityBarHorizontal(yAxis) && rawInsideSidebar === true;
}

export function resolveHamburgerSide(
  sidebarPosition: SidebarPosition,
  activityBarPosition: ActivityBarPosition,
  topBarPosition: 'top' | 'bottom' = 'top',
): ActivityBarPosition {
  return topBarPosition === 'bottom' ? sidebarPosition : activityBarPosition;
}

export function getActivityBarHorizontalLayout(
  yAxis: ActivityBarYAxisPosition,
  topBarPosition: 'top' | 'bottom' = 'top',
): ActivityBarHorizontalLayout {
  const isBottomBar = topBarPosition === 'bottom';
  switch (yAxis) {
    case 'split-top-bottom':
      return {
        top: 'primary',
        bottom: 'secondary',
        reverseSecondary: false,
        hamburgerSlot: isBottomBar ? 'bottom' : 'top',
      };
    case 'split-bottom-top':
      return {
        top: 'secondary',
        bottom: 'primary',
        reverseSecondary: true,
        hamburgerSlot: 'bottom',
      };
    case 'top':
      return {
        top: 'all',
        bottom: 'none',
        reverseSecondary: false,
        hamburgerSlot: 'top',
      };
    case 'bottom':
      return {
        top: 'none',
        bottom: 'all',
        reverseSecondary: false,
        hamburgerSlot: 'bottom',
      };
    case 'side':
    default:
      return {
        top: 'none',
        bottom: 'none',
        reverseSecondary: false,
        hamburgerSlot: isBottomBar ? 'bottom' : 'top',
      };
  }
}

export function shouldShowActivityBarHamburger(
  sidebarState: 'expanded' | 'collapsed' | 'hidden',
  hamburgerOnOpen: HamburgerOnOpenMode,
): boolean {
  if (sidebarState === 'expanded' && hamburgerOnOpen === 'hide') {
    return false;
  }
  return true;
}

/**
 * When vertical and positioned on the opposite side from the primary sidebar,
 * the Activity Bar docks as its own dedicated rail so it always stays on its configured edge.
 */
export function shouldDockActivityBarSeparately(
  sidebarPosition: SidebarPosition,
  activityBarPosition: ActivityBarPosition,
  yAxis: ActivityBarYAxisPosition,
): boolean {
  return yAxis === 'side' && sidebarPosition !== activityBarPosition;
}

export function computeActivityBarPopupOrigin(
  anchorRect: { left: number; width: number; top: number; height: number } | null | undefined,
  viewportW: number,
  viewportH: number,
): 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' {
  if (!anchorRect) return 'bottom-left';
  const cx = anchorRect.left + anchorRect.width / 2;
  const cy = anchorRect.top + anchorRect.height / 2;
  const xPart = cx > viewportW / 2 ? 'right' : 'left';
  const yPart = cy < viewportH / 2 ? 'top' : 'bottom';
  return `${yPart}-${xPart}`;
}
