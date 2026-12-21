import { describe, expect, test } from 'bun:test';
import {
  ACTIVITY_BAR_DEFAULT_ICON_SIZE,
  ACTIVITY_BAR_DEFAULT_WIDTH,
  computeActivityBarPopupOrigin,
  getActivityBarHorizontalLayout,
  isActivityBarHorizontal,
  isActivityBarInsideSidebar,
  normalizeActivityBarPosition,
  normalizeActivityBarYAxisPosition,
  normalizeHamburgerOnOpen,
  normalizeSidebarPosition,
  resolveActivityBarIconSize,
  resolveActivityBarSize,
  resolveHamburgerIconSize,
  resolveHamburgerSide,
  shouldDockActivityBarSeparately,
  shouldShowActivityBarHamburger,
} from '../src/ui/layouts/components/ActivityBar/activityBarLayout';

describe('sidebar & activity bar layout settings', () => {
  test('normalizes sidebar and activity bar positions with left default', () => {
    expect(normalizeSidebarPosition(undefined)).toBe('left');
    expect(normalizeSidebarPosition('left')).toBe('left');
    expect(normalizeSidebarPosition('right')).toBe('right');
    expect(normalizeSidebarPosition('center')).toBe('left');

    expect(normalizeActivityBarPosition(undefined)).toBe('left');
    expect(normalizeActivityBarPosition('left')).toBe('left');
    expect(normalizeActivityBarPosition('right')).toBe('right');
    expect(normalizeActivityBarPosition('top')).toBe('left');
  });

  test('normalizes activity bar Y-axis modes and horizontal slot mapping', () => {
    expect(normalizeActivityBarYAxisPosition(undefined)).toBe('side');
    expect(normalizeActivityBarYAxisPosition('invalid')).toBe('side');
    expect(normalizeActivityBarYAxisPosition('split-top-bottom')).toBe('split-top-bottom');
    expect(normalizeActivityBarYAxisPosition('split-bottom-top')).toBe('split-bottom-top');
    expect(normalizeActivityBarYAxisPosition('top')).toBe('top');
    expect(normalizeActivityBarYAxisPosition('bottom')).toBe('bottom');

    expect(isActivityBarHorizontal('side')).toBe(false);
    expect(isActivityBarHorizontal('split-top-bottom')).toBe(true);
    expect(isActivityBarHorizontal('split-bottom-top')).toBe(true);
    expect(isActivityBarHorizontal('top')).toBe(true);
    expect(isActivityBarHorizontal('bottom')).toBe(true);

    expect(getActivityBarHorizontalLayout('split-top-bottom')).toEqual({
      top: 'primary',
      bottom: 'secondary',
      reverseSecondary: false,
      hamburgerSlot: 'top',
    });

    expect(getActivityBarHorizontalLayout('split-bottom-top')).toEqual({
      top: 'secondary',
      bottom: 'primary',
      reverseSecondary: true,
      hamburgerSlot: 'bottom',
    });

    expect(getActivityBarHorizontalLayout('top')).toEqual({
      top: 'all',
      bottom: 'none',
      reverseSecondary: false,
      hamburgerSlot: 'top',
    });

    expect(getActivityBarHorizontalLayout('bottom')).toEqual({
      top: 'none',
      bottom: 'all',
      reverseSecondary: false,
      hamburgerSlot: 'bottom',
    });
  });

  test('clamps activity bar width/height and icon sizes with current defaults', () => {
    expect(resolveActivityBarSize(undefined)).toBe(ACTIVITY_BAR_DEFAULT_WIDTH);
    expect(resolveActivityBarSize(0)).toBe(44);
    expect(resolveActivityBarSize(10)).toBe(28);
    expect(resolveActivityBarSize(120)).toBe(72);
    expect(resolveActivityBarSize(52.4)).toBe(52);

    expect(resolveActivityBarIconSize(undefined)).toBe(ACTIVITY_BAR_DEFAULT_ICON_SIZE);
    expect(resolveActivityBarIconSize(8)).toBe(12);
    expect(resolveActivityBarIconSize(48)).toBe(32);
    expect(resolveActivityBarIconSize(20)).toBe(20);

    expect(resolveHamburgerIconSize(16)).toBe(20);
    expect(resolveHamburgerIconSize(24)).toBe(30);
    expect(resolveHamburgerIconSize(30)).toBe(32);
  });

  test('handles hamburger visibility on open sidebar', () => {
    expect(normalizeHamburgerOnOpen(undefined)).toBe('show');
    expect(normalizeHamburgerOnOpen('hide')).toBe('hide');
    expect(normalizeHamburgerOnOpen('other')).toBe('show');

    expect(shouldShowActivityBarHamburger('expanded', 'show')).toBe(true);
    expect(shouldShowActivityBarHamburger('expanded', 'hide')).toBe(false);
    expect(shouldShowActivityBarHamburger('collapsed', 'hide')).toBe(true);
    expect(shouldShowActivityBarHamburger('hidden', 'hide')).toBe(true);
  });

  test('docks vertical activity bar separately only when opposite from sidebar', () => {
    expect(shouldDockActivityBarSeparately('left', 'left', 'side')).toBe(false);
    expect(shouldDockActivityBarSeparately('right', 'right', 'side')).toBe(false);
    expect(shouldDockActivityBarSeparately('left', 'right', 'side')).toBe(true);
    expect(shouldDockActivityBarSeparately('right', 'left', 'side')).toBe(true);
    expect(shouldDockActivityBarSeparately('left', 'right', 'split-top-bottom')).toBe(false);
  });

  test('computes popup origin for all four edges', () => {
    expect(computeActivityBarPopupOrigin({ left: 10, width: 32, top: 700, height: 32 }, 400, 800)).toBe('bottom-left');
    expect(computeActivityBarPopupOrigin({ left: 360, width: 32, top: 700, height: 32 }, 400, 800)).toBe('bottom-right');
    expect(computeActivityBarPopupOrigin({ left: 10, width: 32, top: 10, height: 32 }, 400, 800)).toBe('top-left');
    expect(computeActivityBarPopupOrigin({ left: 360, width: 32, top: 10, height: 32 }, 400, 800)).toBe('top-right');
  });

  test('enables inside-sidebar activity bar only in horizontal Y-axis modes', () => {
    expect(isActivityBarInsideSidebar('side', true)).toBe(false);
    expect(isActivityBarInsideSidebar('side', false)).toBe(false);
    expect(isActivityBarInsideSidebar('top', false)).toBe(false);
    expect(isActivityBarInsideSidebar('top', undefined)).toBe(false);
    expect(isActivityBarInsideSidebar('top', true)).toBe(true);
    expect(isActivityBarInsideSidebar('bottom', true)).toBe(true);
    expect(isActivityBarInsideSidebar('split-top-bottom', true)).toBe(true);
    expect(isActivityBarInsideSidebar('split-bottom-top', true)).toBe(true);
    expect(isActivityBarInsideSidebar('top', 'true')).toBe(false);
  });

  test('shifts hamburger to bottom and aligns it to active sidebar edge when topBar is at bottom', () => {
    expect(getActivityBarHorizontalLayout('split-top-bottom', 'bottom').hamburgerSlot).toBe('bottom');
    expect(getActivityBarHorizontalLayout('split-bottom-top', 'bottom').hamburgerSlot).toBe('bottom');
    expect(getActivityBarHorizontalLayout('bottom', 'bottom').hamburgerSlot).toBe('bottom');
    expect(getActivityBarHorizontalLayout('side', 'bottom').hamburgerSlot).toBe('bottom');
    expect(getActivityBarHorizontalLayout('top', 'bottom').hamburgerSlot).toBe('top');

    // When top bar is on top, follow activityBarPosition
    expect(resolveHamburgerSide('left', 'right', 'top')).toBe('right');
    expect(resolveHamburgerSide('right', 'left', 'top')).toBe('left');

    // When top bar is on bottom, align strictly with sidebarPosition (most left / most right)
    expect(resolveHamburgerSide('left', 'right', 'bottom')).toBe('left');
    expect(resolveHamburgerSide('right', 'left', 'bottom')).toBe('right');
  });
});
