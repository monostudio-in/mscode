// packages/app/tests/monoBrowserOverhaul.test.ts
import { beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface TestGlobal {
  window?: Window;
  document?: unknown;
  localStorage?: Storage;
}

const g = globalThis as unknown as TestGlobal;

if (typeof g.window === 'undefined') {
  g.window = globalThis as unknown as Window;
}
if (typeof g.document === 'undefined') {
  g.document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    getElementById: () => null,
    createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, style: {} }),
    head: { appendChild: () => {} },
    visibilityState: 'visible',
    documentElement: {
      setAttribute: () => {},
      getAttribute: () => null,
      dataset: {} as Record<string, string>,
      style: { setProperty: () => {}, removeProperty: () => {} },
      classList: { contains: () => false, add: () => {}, remove: () => {} },
    },
    body: { setAttribute: () => {}, style: {} },
  };
}
if (typeof g.localStorage === 'undefined') {
  const store = new Map<string, string>();
  g.localStorage = {
    get length() {
      return store.size;
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    getItem(k: string) {
      return store.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
    removeItem(k: string) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };
}

const { useBrowserStore } = await import('@/features/browser/store/browserStore');
const { computeDeviceFitScale } = await import('@/features/browser/components/BrowserView');
const { clampDeviceDimension } = await import('@/features/browser/components/BrowserDeviceBar');

const REPO_ROOT = join(import.meta.dir, '../../..');

describe('Mono Browser UI overhaul, Suger DevTool, & Device Mode scaling', () => {
  beforeEach(() => {
    useBrowserStore.setState({
      tabs: [],
      activeTabId: null,
      bookmarks: [],
      globalHistory: [],
      siteZooms: {},
      devtoolsOpen: false,
    });
  });

  test('isolates Device Mode zoom at 100% reset while remembering page zoom after exiting Device Mode', () => {
    const store = useBrowserStore.getState();
    const tab = store.newTab({ url: 'http://127.0.0.1:8080/' });
    store.setZoom(tab.id, 135);
    expect(useBrowserStore.getState().tabs[0].zoom).toBe(135);

    // Entering Device Mode resets Device Mode scale to 100% without overwriting page zoom
    store.setDeviceMode(tab.id, { enabled: true });
    let cur = useBrowserStore.getState().tabs[0];
    expect(cur.deviceMode.enabled).toBe(true);
    expect(cur.deviceMode.deviceZoom).toBe(100);
    expect(cur.zoom).toBe(135);

    // Zooming in/out during Device Mode updates deviceZoom and resets to 100%
    store.setZoom(tab.id, 160);
    cur = useBrowserStore.getState().tabs[0];
    expect(cur.deviceMode.deviceZoom).toBe(160);
    expect(cur.zoom).toBe(135);

    store.stepZoom(tab.id, -1);
    expect(useBrowserStore.getState().tabs[0].deviceMode.deviceZoom).toBe(150);

    store.resetZoom(tab.id);
    expect(useBrowserStore.getState().tabs[0].deviceMode.deviceZoom).toBe(100);

    // Canceling Device Mode preserves/restores remembered page zoom (135%)
    store.setDeviceMode(tab.id, { enabled: false });
    cur = useBrowserStore.getState().tabs[0];
    expect(cur.deviceMode.enabled).toBe(false);
    expect(cur.zoom).toBe(135);
  });

  test('fits oversized desktop viewports cleanly inside small mobile browser stage and clamps dims', () => {
    const desktopScale = computeDeviceFitScale(360, 600, 1280, 800, 24);
    expect(desktopScale).toBeCloseTo(336 / 1280, 4);
    expect(1280 * desktopScale).toBeLessThanOrEqual(336);
    expect(800 * desktopScale).toBeLessThanOrEqual(576);

    const mobileScale = computeDeviceFitScale(1000, 1000, 412, 915, 24);
    expect(mobileScale).toBe(1);

    expect(clampDeviceDimension(100)).toBe(240);
    expect(clampDeviceDimension(9000)).toBe(3840);
    expect(clampDeviceDimension(320.4)).toBe(320);
  });

  test('bundles Suger DevTool, keeps iframe stable, updates toolbar/devicebar/sheet/select styles', () => {
    const sugerAsset = readFileSync(join(REPO_ROOT, 'packages/app/public/suger-dev.min.js'), 'utf8');
    expect(sugerAsset).toContain('window.suger');

    const sugerSvc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/browser/services/sugerDevtools.ts'),
      'utf8',
    );
    expect(sugerSvc).toContain('/suger-dev.min.js');
    expect(sugerSvc).toContain('openSugerDevtools');
    expect(sugerSvc).toContain('hideSugerDevtools');

    const browserViewSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/browser/components/BrowserView.tsx'),
      'utf8',
    );
    expect(browserViewSrc).not.toContain('BrowserDevTools');
    expect(browserViewSrc).toContain('ms-browser-device-slot');
    expect(browserViewSrc).toContain('key={activeTab.id}');
    expect(browserViewSrc).toContain('topNavBeforeDeviceRef');

    const toolbarSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/browser/components/BrowserToolbar.tsx'),
      'utf8',
    );
    expect(toolbarSrc).toContain("fullscreen ? 'screen-normal' : 'screen-full'");
    expect(toolbarSrc).not.toContain('name="inspect"');
    expect(toolbarSrc).toContain('onSwipeTopNav?.(dy > 0)');

    const deviceBarSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/browser/components/BrowserDeviceBar.tsx'),
      'utf8',
    );
    expect(deviceBarSrc).toContain('<Select');
    expect(deviceBarSrc).toContain('ms-browser-device-dims-box');
    expect(deviceBarSrc).toContain('ms-browser-dim-scrub-overlay');
    expect(deviceBarSrc).not.toContain('name="close"');

    const menuSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/browser/components/BrowserMenu.tsx'),
      'utf8',
    );
    expect(menuSrc).toContain('MIN_SHEET_HEIGHT = 150');
    expect(menuSrc).toContain('CLOSE_THRESHOLD_PX = 20');
    expect(menuSrc).toContain('ms-browser-sheet-drag-zone');

    const browserCss = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/browser/components/BrowserView.css'),
      'utf8',
    );
    expect(browserCss).toContain('height: auto;\n  min-height: auto;');
    expect(browserCss).toContain('border-radius: 0;\n  background-color: var(--ms-input-bg);\n  border: none;');
    expect(browserCss).toContain('padding: 2px 8px;');
    expect(browserCss).toContain('.ms-browser-menu-sheet--dragging');
  });
});
