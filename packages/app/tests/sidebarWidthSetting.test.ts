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
});
