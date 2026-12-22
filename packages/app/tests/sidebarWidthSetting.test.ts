import { describe, expect, test } from 'bun:test';
import {
  DESKTOP_DEFAULT_SIDEBAR_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
  getDefaultSidebarWidth,
  resolveRenderedSidebarPanelWidth,
} from '../src/store/sidebarWidth';
import { workbenchSection } from '../src/features/settings/config/branchs/workbench/workbenchSettings';

describe('Sidebar width setting & responsive mobile default', () => {
  test('registers workbench.sidebar.width setting with existing min/max bounds', () => {
    const def = workbenchSection.properties['workbench.sidebar.width'];
    expect(def).toBeDefined();
    expect(def.type).toBe('number');
    expect(def.subCategory).toBe('Sidebar');
    expect(def.minimum).toBe(SIDEBAR_MIN_WIDTH);
    expect(def.maximum).toBe(SIDEBAR_MAX_WIDTH);
  });

  test('computes exact 310px on 424px mobile screen and scales proportionally on other mobile screens', () => {
    expect(getDefaultSidebarWidth(424)).toBe(310);
    expect(getDefaultSidebarWidth(360)).toBe(263);
    expect(getDefaultSidebarWidth(390)).toBe(285);
    expect(getDefaultSidebarWidth(412)).toBe(301);
    expect(getDefaultSidebarWidth(480)).toBe(351);
  });

  test('uses 300px default on tablet/desktop screens (>= 600px)', () => {
    expect(getDefaultSidebarWidth(600)).toBe(DESKTOP_DEFAULT_SIDEBAR_WIDTH);
    expect(getDefaultSidebarWidth(768)).toBe(DESKTOP_DEFAULT_SIDEBAR_WIDTH);
    expect(getDefaultSidebarWidth(1280)).toBe(DESKTOP_DEFAULT_SIDEBAR_WIDTH);
  });

  test('clamps user-configured width to [180, 600] and preserves mobile viewport max cap', () => {
    expect(clampSidebarWidth(100)).toBe(SIDEBAR_MIN_WIDTH);
    expect(clampSidebarWidth(340)).toBe(340);
    expect(clampSidebarWidth(900)).toBe(SIDEBAR_MAX_WIDTH);
    expect(clampSidebarWidth(0, 424)).toBe(310);

    // On 424px mobile with 44px activity bar, max panel width remains 424 - (44 + 8) = 372px
    expect(resolveRenderedSidebarPanelWidth(310, false, 424, 44)).toBe(310);
    expect(resolveRenderedSidebarPanelWidth(500, false, 424, 44)).toBe(372);
    // On desktop, preserves up to 600px max
    expect(resolveRenderedSidebarPanelWidth(500, true, 1280, 44)).toBe(500);
    expect(resolveRenderedSidebarPanelWidth(750, true, 1280, 44)).toBe(600);
  });

  test('internally absorbs activity bar width when Y-axis position is top/bottom/split', () => {
    // Mobile 424px: vertical total drawer = 44 + 310 = 354px; horizontal sidebar absorbs 44px -> 354px
    expect(resolveRenderedSidebarPanelWidth(310, false, 424, 0, 44)).toBe(354);
    // Respects custom activity bar width (e.g. 56px)
    expect(resolveRenderedSidebarPanelWidth(310, false, 424, 0, 56)).toBe(366);
    // Still keeps 8px mobile viewport margin (424 - 8 = 416px)
    expect(resolveRenderedSidebarPanelWidth(400, false, 424, 0, 44)).toBe(416);

    // Desktop: preserves exact total drawer edge (300 + 44 = 344px, and max 600 + 44 = 644px)
    expect(resolveRenderedSidebarPanelWidth(300, true, 1280, 0, 44)).toBe(344);
    expect(resolveRenderedSidebarPanelWidth(600, true, 1280, 0, 44)).toBe(644);
    // Custom activity bar width changes rendered panel width without mutating base setting
    expect(resolveRenderedSidebarPanelWidth(300, true, 1280, 0, 60)).toBe(360);
    // Vertical opposite-side mode passes 0 extra width
    expect(resolveRenderedSidebarPanelWidth(300, true, 1280, 0, 0)).toBe(300);
  });
});
