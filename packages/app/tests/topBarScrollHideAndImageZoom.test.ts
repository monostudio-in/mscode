import { describe, expect, test } from 'bun:test';
import {
  TAB_SCROLL_REVEAL_DELAY_MS,
  canScrollInTouchDelta,
  computeTabControlOverlap,
  createTabScrollAutoHideController,
  resolveHiddenControlsForOverlap,
} from '../src/ui/layouts/components/TopBar/tabScrollAutoHide';
import {
  DOUBLE_TAP_ZOOM_SCALE,
  INITIAL_IMAGE_TRANSFORM,
  MAX_IMAGE_SCALE,
  MIN_IMAGE_SCALE,
  clampPan,
  clampScale,
  computeDoubleTapTarget,
  zoomAtPoint,
} from '../src/ui/previewer/ImagePreviewer/imageZoomMath';
import { workbenchSection } from '../src/features/settings/config/branchs/workbench/workbenchSettings';

describe('TopBar mobile tab-scroll auto-hide', () => {
  test('workbench.topBar.hideControlsOnTabScroll setting defaults to true', () => {
    const def = workbenchSection.properties['workbench.topBar.hideControlsOnTabScroll'];
    expect(def).toBeDefined();
    expect(def.type).toBe('boolean');
    expect(def.defaultValue).toBe(true);
  });

  test('hides while scrolling/holding finger and reveals 400ms after release', () => {
    let clock = 1000;
    const timers = new Map<number, { fn: () => void; at: number }>();
    let nextId = 1;
    const states: boolean[] = [];

    const controller = createTabScrollAutoHideController({
      now: () => clock,
      scheduleTimer: (fn, ms) => {
        const id = nextId++;
        timers.set(id, { fn, at: clock + ms });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      cancelTimer: (id) => {
        timers.delete(id as unknown as number);
      },
      onChange: (hidden) => states.push(hidden),
    });

    const advance = (ms: number) => {
      clock += ms;
      for (const [id, t] of Array.from(timers.entries())) {
        if (t.at <= clock) {
          timers.delete(id);
          t.fn();
        }
      }
    };

    controller.setEnabled(true);

    // Touch down and drag horizontally on scrollable tab strip
    controller.onTouchStart(100, 15);
    controller.onTouchMove(80, 16, true);
    expect(controller.isHidden()).toBe(true);
    expect(states).toEqual([true]);

    // Finger remains down for 2 seconds without moving -> stays hidden!
    advance(2000);
    expect(controller.isHidden()).toBe(true);
    expect(timers.size).toBe(0);

    // Finger released -> still hidden for 399ms, revealed at 400ms
    controller.onTouchEnd();
    advance(TAB_SCROLL_REVEAL_DELAY_MS - 1);
    expect(controller.isHidden()).toBe(true);
    advance(1);
    expect(controller.isHidden()).toBe(false);
    expect(states).toEqual([true, false]);

    // Synthetic scroll right after reveal (layout expansion cooldown) does NOT re-hide
    controller.onScroll(true);
    expect(controller.isHidden()).toBe(false);
  });

  test('touching down again before 400ms cancels reveal and keeps controls hidden', () => {
    let clock = 5000;
    const timers = new Map<number, { fn: () => void; at: number }>();
    let nextId = 1;

    const controller = createTabScrollAutoHideController({
      now: () => clock,
      scheduleTimer: (fn, ms) => {
        const id = nextId++;
        timers.set(id, { fn, at: clock + ms });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      cancelTimer: (id) => {
        timers.delete(id as unknown as number);
      },
      onChange: () => {},
    });

    const advance = (ms: number) => {
      clock += ms;
      for (const [id, t] of Array.from(timers.entries())) {
        if (t.at <= clock) {
          timers.delete(id);
          t.fn();
        }
      }
    };

    controller.setEnabled(true);
    controller.onTouchStart(100, 10);
    controller.onScroll(true);
    expect(controller.isHidden()).toBe(true);

    controller.onTouchEnd();
    advance(200);
    expect(controller.isHidden()).toBe(true);

    // Re-touch before 400ms elapses
    controller.onTouchStart(120, 10);
    advance(1000);
    expect(controller.isHidden()).toBe(true);

    // Lift finger again -> reveals after 400ms
    controller.onTouchEnd();
    advance(400);
    expect(controller.isHidden()).toBe(false);
  });

  test('disabled on large screens or when setting is off', () => {
    const states: boolean[] = [];
    const controller = createTabScrollAutoHideController({
      onChange: (hidden) => states.push(hidden),
    });

    controller.setEnabled(false);
    controller.onTouchStart(100, 10);
    controller.onTouchMove(40, 10, true);
    controller.onScroll(true);
    expect(controller.isHidden()).toBe(false);
    expect(states).toEqual([]);

    // If enabled then disabled while hidden, resets immediately to visible
    controller.setEnabled(true);
    controller.onTouchStart(100, 10);
    controller.onTouchMove(40, 10, true);
    expect(controller.isHidden()).toBe(true);

    controller.setEnabled(false);
    expect(controller.isHidden()).toBe(false);
    expect(states).toEqual([true, false]);
  });

  test('mobile autohide overlays side controls over full-width tabs and turns transparent when hidden', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const css = fs.readFileSync(
      path.resolve(import.meta.dir, '../src/ui/layouts/components/TopBar/TopBar.css'),
      'utf8',
    );
    const hamburgerSrc = fs.readFileSync(
      path.resolve(import.meta.dir, '../src/ui/layouts/components/TopBar/components/HamburgerMenu.tsx'),
      'utf8',
    );
    const topBarSrc = fs.readFileSync(
      path.resolve(import.meta.dir, '../src/ui/layouts/components/TopBar/TopBar.tsx'),
      'utf8',
    );

    // Tab container uses full-width flex with leading/trailing insets so tabs extend edge-to-edge under overlaid controls
    expect(css).toContain('.top-bar.top-bar--mobile-autohide .tab-container');
    expect(css).toContain('padding-inline-start: var(--ms-topbar-leading-inset, 0px);');
    expect(css).toContain('padding-inline-end: calc(var(--ms-topbar-trailing-inset, 0px) + 10px);');

    // Both side controls sit as overlays and fade out to opacity: 0 + pointer-events: none when hidden
    expect(css).toContain('.top-bar.top-bar--mobile-autohide .hamburger-menu');
    expect(css).toContain('inset-inline-start: 0;');
    expect(css).toContain('.top-bar.top-bar--mobile-autohide .toptitle-container');
    expect(css).toContain('inset-inline-end: 0;');
    expect(css).toMatch(/\.top-bar\.top-bar--mobile-autohide\.top-bar--trailing-hidden \.toptitle-container\s*\{[^}]*opacity:\s*0;[^}]*pointer-events:\s*none;/);

    // TopBar measures .toptitle-container width into --ms-topbar-trailing-inset
    expect(topBarSrc).toContain('--ms-topbar-trailing-inset');
    expect(topBarSrc).toContain("querySelector('.toptitle-container')");

    // HamburgerMenu lets CSS control its background so mobile overlay backing fades cleanly to transparent
    expect(hamburgerSrc).not.toContain("background: 'transparent'");
  });

  test('only hides controls that actually have tabs underneath them', () => {
    // Tabs fit cleanly between hamburger (0..44) and topTitle (316..390) -> hide neither
    expect(
      computeTabControlOverlap({
        firstTabStart: 44,
        lastTabEnd: 310,
        leadingEnd: 44,
        trailingStart: 316,
        hasLeadingControl: true,
        hasTrailingControl: true,
      }),
    ).toEqual({ leading: false, trailing: false });

    // At scrollLeft = 0 with overflowing tabs -> only trailing topTitle has tabs underneath
    expect(
      computeTabControlOverlap({
        firstTabStart: 44,
        lastTabEnd: 420,
        leadingEnd: 44,
        trailingStart: 316,
        hasLeadingControl: true,
        hasTrailingControl: true,
      }),
    ).toEqual({ leading: false, trailing: true });

    // Scrolled to middle -> tabs extend underneath both controls
    expect(
      computeTabControlOverlap({
        firstTabStart: 12,
        lastTabEnd: 380,
        leadingEnd: 44,
        trailingStart: 316,
        hasLeadingControl: true,
        hasTrailingControl: true,
      }),
    ).toEqual({ leading: true, trailing: true });

    // Scrolled all the way to the end -> only leading hamburger has tabs underneath
    expect(
      computeTabControlOverlap({
        firstTabStart: -80,
        lastTabEnd: 306,
        leadingEnd: 44,
        trailingStart: 316,
        hasLeadingControl: true,
        hasTrailingControl: true,
      }),
    ).toEqual({ leading: true, trailing: false });

    // Sidebar collapsed (no TopBar hamburger) -> never marks leading hidden
    expect(
      computeTabControlOverlap({
        firstTabStart: -20,
        lastTabEnd: 380,
        leadingEnd: 0,
        trailingStart: 316,
        hasLeadingControl: false,
        hasTrailingControl: true,
      }),
    ).toEqual({ leading: false, trailing: true });

    // Inactive auto-hide always reveals both regardless of overlap
    expect(resolveHiddenControlsForOverlap(false, { leading: true, trailing: true })).toEqual({
      leading: false,
      trailing: false,
    });
  });

  test('canScrollInTouchDelta ignores drags that cannot scroll at scroll boundaries', () => {
    // At scrollLeft=0, dragging right (+deltaX) cannot scroll further left
    expect(
      canScrollInTouchDelta({ deltaX: 20, scrollLeft: 0, scrollWidth: 600, clientWidth: 390 }),
    ).toBe(false);
    // At scrollLeft=0, dragging left (-deltaX) scrolls forward
    expect(
      canScrollInTouchDelta({ deltaX: -20, scrollLeft: 0, scrollWidth: 600, clientWidth: 390 }),
    ).toBe(true);
    // At maxScroll, dragging left (-deltaX) cannot scroll further right
    expect(
      canScrollInTouchDelta({ deltaX: -20, scrollLeft: 210, scrollWidth: 600, clientWidth: 390 }),
    ).toBe(false);
    // At maxScroll, dragging right (+deltaX) scrolls back
    expect(
      canScrollInTouchDelta({ deltaX: 20, scrollLeft: 210, scrollWidth: 600, clientWidth: 390 }),
    ).toBe(true);
  });
});

describe('ImagePreviewer zoom & pan math', () => {
  const viewport = { width: 400, height: 600 };
  const baseFit = { width: 360, height: 360 };

  test('clamps scale cleanly within [MIN_IMAGE_SCALE, MAX_IMAGE_SCALE]', () => {
    expect(clampScale(0.2)).toBe(MIN_IMAGE_SCALE);
    expect(clampScale(1)).toBe(1);
    expect(clampScale(3.5)).toBe(3.5);
    expect(clampScale(20)).toBe(MAX_IMAGE_SCALE);
    expect(clampScale(Number.NaN)).toBe(MIN_IMAGE_SCALE);
  });

  test('clamps pan to image bounds and centers at 1x fit', () => {
    expect(clampPan(100, -80, 1, viewport, baseFit)).toEqual({ x: 0, y: 0 });
    // At 2x: scaled is 720x720, viewport is 400x600 => maxX = 160, maxY = 60
    expect(clampPan(300, -200, 2, viewport, baseFit)).toEqual({ x: 160, y: -60 });
    expect(clampPan(-50, 25, 2, viewport, baseFit)).toEqual({ x: -50, y: 25 });
  });

  test('zoomAtPoint preserves the image point under the focal cursor / pinch midpoint', () => {
    // Focal point 40px right, 20px down from center when zooming 1x -> 2x
    const result = zoomAtPoint(INITIAL_IMAGE_TRANSFORM, 2, { x: 40, y: 20 }, viewport, baseFit);
    expect(result.scale).toBe(2);
    // Point (40, 20) in 1x image space should remain at (40, 20) after scaling by 2 => tx = -40, ty = -20
    expect(result.tx).toBeCloseTo(-40, 5);
    expect(result.ty).toBeCloseTo(-20, 5);

    // Zooming back down to 1x resets pan cleanly to 0,0
    const backToFit = zoomAtPoint(result, 0.8, { x: 40, y: 20 }, viewport, baseFit);
    expect(backToFit).toEqual(INITIAL_IMAGE_TRANSFORM);
  });

  test('computeDoubleTapTarget toggles between zoomed-in at tap point and fit', () => {
    const zoomed = computeDoubleTapTarget(
      INITIAL_IMAGE_TRANSFORM,
      { x: 50, y: -30 },
      viewport,
      baseFit,
    );
    expect(zoomed.scale).toBe(DOUBLE_TAP_ZOOM_SCALE);
    // At 2.5x, scaled is 900x900 => maxX = 250, maxY = 150
    // Expected rawTx = 50 - 50*2.5 = -75, rawTy = -30 - (-30)*2.5 = 45
    expect(zoomed.tx).toBeCloseTo(-75, 5);
    expect(zoomed.ty).toBeCloseTo(45, 5);

    const fit = computeDoubleTapTarget(zoomed, { x: 0, y: 0 }, viewport, baseFit);
    expect(fit).toEqual(INITIAL_IMAGE_TRANSFORM);
  });
});
