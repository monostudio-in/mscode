/**
 * Shared Sidebar width constants and responsive default/clamping helpers.
 *
 * Kept dependency-free so both `workbenchSettings.ts` and `sidebarStore.ts`
 * can import it without introducing circular dependencies.
 */

export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 600;
export const DESKTOP_DEFAULT_SIDEBAR_WIDTH = 300;
export const MOBILE_VIEWPORT_BREAKPOINT = 600;

/**
 * Mobile reference calibration:
 * On a 424px mobile screen, 310px panel width fits best (~73.11% of screen width).
 * Other compact mobile widths scale proportionally from this ratio.
 */
export const MOBILE_REFERENCE_SCREEN_WIDTH = 424;
export const MOBILE_REFERENCE_SIDEBAR_WIDTH = 310;
export const MOBILE_SIDEBAR_WIDTH_RATIO =
  MOBILE_REFERENCE_SIDEBAR_WIDTH / MOBILE_REFERENCE_SCREEN_WIDTH;

export function getCurrentViewportWidth(): number {
  if (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0) {
    return window.innerWidth;
  }
  return 0;
}

/**
 * Computes the automatic first-time sidebar panel width for the given viewport width.
 * - Mobile (`viewportWidth < 600`): proportional to 310px @ 424px, clamped to [180, 600].
 * - Tablet / Desktop (`viewportWidth >= 600` or unknown): 300px.
 */
export function getDefaultSidebarWidth(viewportWidth?: number): number {
  const vw =
    typeof viewportWidth === 'number' && Number.isFinite(viewportWidth) && viewportWidth > 0
      ? viewportWidth
      : getCurrentViewportWidth();

  if (vw > 0 && vw < MOBILE_VIEWPORT_BREAKPOINT) {
    const proportional = Math.round(vw * MOBILE_SIDEBAR_WIDTH_RATIO);
    return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, proportional));
  }

  return DESKTOP_DEFAULT_SIDEBAR_WIDTH;
}

/**
 * Clamps any configured sidebar panel width to the supported bounds [180, 600].
 */
export function clampSidebarWidth(width: unknown, fallbackViewportWidth?: number): number {
  const parsed = typeof width === 'number' ? width : Number(width);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return getDefaultSidebarWidth(fallbackViewportWidth);
  }
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(parsed)));
}

/**
 * Resolves the effective rendered sidebar panel width while preserving
 * existing mobile and desktop maximum width caps.
 *
 * When the Activity Bar is horizontal (`top`, `bottom`, `split-top-bottom`, `split-bottom-top`),
 * `extraActivityWidth` internally adds the freed vertical rail width to the sidebar panel
 * without mutating the user's configured `workbench.sidebar.width`.
 */
export function resolveRenderedSidebarPanelWidth(
  panelWidth: number,
  isLargeScreen: boolean,
  viewportWidth: number,
  activityWidth: number,
  extraActivityWidth = 0,
): number {
  const bonus =
    Number.isFinite(extraActivityWidth) && extraActivityWidth > 0
      ? Math.round(extraActivityWidth)
      : 0;
  const baseWidth = clampSidebarWidth(panelWidth, viewportWidth) + bonus;
  if (!isLargeScreen && viewportWidth > 0) {
    const mobileMaxPanelWidth = Math.max(240, viewportWidth - (activityWidth + 8));
    return Math.min(baseWidth, mobileMaxPanelWidth);
  }
  return baseWidth;
}
