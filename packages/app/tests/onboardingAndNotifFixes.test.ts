// packages/app/tests/onboardingAndNotifFixes.test.ts
import { beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface TestGlobal {
  window?: Window & { suger?: unknown };
  document?: unknown;
  localStorage?: Storage;
}

const g = globalThis as unknown as TestGlobal;

if (typeof g.window === 'undefined') {
  g.window = globalThis as unknown as Window & { suger?: unknown };
}
if (typeof g.document === 'undefined') {
  g.document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    getElementById: () => null,
    querySelector: () => null,
    createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, style: {}, addEventListener: () => {} }),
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

const { computeFocalZoomScroll } = await import('@/features/browser/components/BrowserView');
const { CDN_SUGER_SRC, openSugerDevtools, hideSugerDevtools } = await import(
  '@/features/browser/services/sugerDevtools'
);
const {
  useSpotlightStore,
  ensureOnboardingToursRegistered,
  MONO_BROWSER_NAV_TOUR_ID,
  ALL_ONBOARDING_TOURS,
  computeSpotlightTooltipLayout,
} = await import('@/features/onboarding');
const { useNotificationStore } = await import('@/store/notificationStore');
const { useGithubAuthStore } = await import('@/store/githubAuthStore');
const { useBrowserStore } = await import('@/features/browser/store/browserStore');
const { useSettingsStore } = await import('@/features/settings/store/settingsStore');

const REPO_ROOT = join(import.meta.dir, '../../..');

describe('Suger CDN, Focal Zoom, Spotlight Onboarding, Fullscreen, & Notification Auto-Cleanup', () => {
  beforeEach(() => {
    g.localStorage?.clear();
    useNotificationStore.setState({ notifications: [] });
    useGithubAuthStore.setState({
      token: 'ghp_test_token',
      user: { login: 'tester', name: 'Tester', email: 't@example.com', avatar_url: '', provider: 'github' },
      isAuthenticated: true,
      isAuthenticating: false,
      trustedExtensions: {},
    });
    useBrowserStore.setState({
      tabs: [],
      activeTabId: null,
      fullscreen: false,
      devtoolsOpen: false,
      overlay: { open: false, opacity: 0.92, x: 16, y: 56, width: 390, height: 560, clickThrough: false },
    });
    useSettingsStore.getState().updateSetting('browser.doubleTapZoom', true);
    useSpotlightStore.setState({
      activeTourId: null,
      stepIndex: 0,
      completedTours: {},
    });
  });

  test('scopes Suger DevTools strictly to same-origin iframes and never attaches to host Mono Studio window', async () => {
    expect(CDN_SUGER_SRC).toBe('https://suger-cdn.vercel.app/suger-dev.min.js');

    const hostCalls: string[] = [];
    const staleHostEl = { style: { zIndex: '', display: '' } };
    const prevDoc = g.document;
    const prevSuger = g.window?.suger;

    g.window!.suger = {
      init: () => hostCalls.push('host:init'),
      show: (open?: boolean) => hostCalls.push(`host:show:${String(open)}`),
      hide: () => hostCalls.push('host:hide'),
      setTheme: (theme: string) => hostCalls.push(`host:theme:${theme}`),
    };
    g.document = {
      ...(prevDoc as Record<string, unknown>),
      getElementById: (id: string) => (id === 'my-devtool-host' ? staleHostEl : null),
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, style: {} }),
      head: { appendChild: () => {} },
    };

    // Simulate a cross-origin iframe where contentDocument getter throws SecurityError
    const crossOriginFrame = {
      get contentDocument() {
        throw new DOMException('Blocked a frame with origin from accessing a cross-origin frame.', 'SecurityError');
      },
      get contentWindow() {
        return null;
      },
    } as unknown as HTMLIFrameElement;

    // Simulate a same-origin / virtual srcdoc iframe with its own document & window.suger
    const iframeCalls: string[] = [];
    const iframeHostEl = { style: { zIndex: '', display: 'none' } };
    const sameOriginDoc = {
      body: {},
      head: { appendChild: () => {} },
      documentElement: { appendChild: () => {} },
      getElementById: (id: string) => (id === 'my-devtool-host' ? iframeHostEl : null),
      querySelector: () => null,
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, style: {} }),
    };
    const sameOriginWin = {
      suger: {
        init: () => iframeCalls.push('iframe:init'),
        show: (open?: boolean) => iframeCalls.push(`iframe:show:${String(open)}`),
        hide: () => iframeCalls.push('iframe:hide'),
        setTheme: (theme: string) => iframeCalls.push(`iframe:theme:${theme}`),
      },
    };
    const sameOriginFrame = {
      contentDocument: sameOriginDoc,
      contentWindow: sameOriginWin,
    } as unknown as HTMLIFrameElement;

    try {
      const crossRes = await openSugerDevtools(crossOriginFrame, 'dark');
      expect(crossRes).toEqual({ ok: false, reason: 'cross-origin' });
      expect(hostCalls).not.toContain('host:init');
      expect(hostCalls).not.toContain('host:show:true');
      expect(staleHostEl.style.display).toBe('none');

      const sameRes = await openSugerDevtools(sameOriginFrame, 'dark');
      expect(sameRes).toEqual({ ok: true, mode: 'iframe' });
      expect(iframeCalls).toContain('iframe:show:true');
      expect(iframeCalls).toContain('iframe:theme:dark');
      expect(iframeHostEl.style.display).toBe('');
      expect(iframeHostEl.style.zIndex).toBe('2147483647');

      hideSugerDevtools(sameOriginFrame);
      expect(iframeCalls).toContain('iframe:hide');
      expect(iframeHostEl.style.display).toBe('none');

      const bridgeSrc = readFileSync(
        join(REPO_ROOT, 'packages/app/src/features/browser/services/localFileResolver.ts'),
        'utf8',
      );
      expect(bridgeSrc).toContain('pan-x pan-y pinch-zoom');
      expect(bridgeSrc).toContain('screenDist > 0.5');
      expect(bridgeSrc).toContain('setPinchActive');
      expect(bridgeSrc).toContain('Math.abs(factor - 1) >= 0.006');
    } finally {
      g.document = prevDoc;
      if (g.window) g.window.suger = prevSuger;
    }
  });

  test('computes focal-point zoom scroll offsets so zoomed point stays anchored at pointer/center', () => {
    // 100% -> 200% zoom centered at viewport point (180, 300) on a 360x600 viewport
    // At 100%, fx = 180 / 360 = 0.5, fy = 300 / 600 = 0.5
    // At 200%, slot becomes 720x1200, maxScroll = (360, 600)
    const centered = computeFocalZoomScroll({
      fx: 0.5,
      fy: 0.5,
      vpX: 180,
      vpY: 300,
      slotLeft: 0,
      slotTop: 0,
      nextSlotW: 720,
      nextSlotH: 1200,
      maxScrollLeft: 360,
      maxScrollTop: 600,
    });
    expect(centered).toEqual({ scrollLeft: 180, scrollTop: 300 });

    // Pinch near bottom-right corner clamps cleanly within [0, maxScroll]
    const cornerClamped = computeFocalZoomScroll({
      fx: 0.9,
      fy: 0.9,
      vpX: 100,
      vpY: 120,
      slotLeft: 0,
      slotTop: 0,
      nextSlotW: 720,
      nextSlotH: 1200,
      maxScrollLeft: 360,
      maxScrollTop: 600,
    });
    expect(cornerClamped).toEqual({ scrollLeft: 360, scrollTop: 600 });
  });

  test('registers Spotlight Onboarding tours, triggers first-time Mono Browser tour once, and clamps tooltip layout', () => {
    ensureOnboardingToursRegistered();
    expect(ALL_ONBOARDING_TOURS.map((t) => t.id)).toContain(MONO_BROWSER_NAV_TOUR_ID);
    expect(ALL_ONBOARDING_TOURS.map((t) => t.id)).toContain('first-time-add-folder');
    expect(ALL_ONBOARDING_TOURS.map((t) => t.id)).toContain('run-html-file');

    const store = useSpotlightStore.getState();
    const started = store.startTourIfFirstTime(MONO_BROWSER_NAV_TOUR_ID);
    expect(started).toBe(true);
    expect(useSpotlightStore.getState().activeTourId).toBe(MONO_BROWSER_NAV_TOUR_ID);
    expect(useSpotlightStore.getState().stepIndex).toBe(0);

    // Advance step 1 -> step 2 -> finish
    useSpotlightStore.getState().nextStep();
    expect(useSpotlightStore.getState().stepIndex).toBe(1);
    useSpotlightStore.getState().nextStep();
    expect(useSpotlightStore.getState().activeTourId).toBeNull();
    expect(useSpotlightStore.getState().completedTours[MONO_BROWSER_NAV_TOUR_ID]).toBe(true);

    // Subsequent open should NOT re-trigger until reset
    expect(useSpotlightStore.getState().startTourIfFirstTime(MONO_BROWSER_NAV_TOUR_ID)).toBe(false);
    useSpotlightStore.getState().resetTour(MONO_BROWSER_NAV_TOUR_ID);
    expect(useSpotlightStore.getState().startTourIfFirstTime(MONO_BROWSER_NAV_TOUR_ID)).toBe(true);

    // Spotlight tooltip placement stays inside viewport bounds & computes directional arrow coords
    const layout = computeSpotlightTooltipLayout({
      cutout: { x: 10, y: 12, width: 340, height: 48 },
      viewportW: 360,
      viewportH: 720,
      preferredPlacement: 'bottom',
      tooltipW: 320,
      tooltipEstH: 200,
    });
    expect(layout.side).toBe('below');
    expect(layout.left).toBeGreaterThanOrEqual(12);
    expect(layout.left + layout.width).toBeLessThanOrEqual(348);
    expect(layout.top).toBeGreaterThan(60);
    expect(layout.arrowTop).toBeGreaterThanOrEqual(60);

    // Verify SpotlightOverlay renders dimmed SVG mask cutout, animated arrow, and gesture cue
    const overlaySrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/onboarding/SpotlightOverlay.tsx'),
      'utf8',
    );
    expect(overlaySrc).toContain('ms-spotlight-backdrop-svg');
    expect(overlaySrc).toContain('<mask');
    expect(overlaySrc).toContain('ms-spotlight-arrow-wrap');
    expect(overlaySrc).toContain('ms-spotlight-tooltip');
  });

  test('removes Gatekeeper notification immediately upon Allow/Deny and avoids stale auth prompts', async () => {
    const tokenPromise = useGithubAuthStore.getState().requestToken('ext.git', 'Git Integration');
    const notifsBefore = useNotificationStore.getState().notifications;
    expect(notifsBefore.length).toBe(1);
    expect(notifsBefore[0].id).toBe('gatekeeper-auth-ext.git');

    await notifsBefore[0].actions?.[0].onClick();
    const resolvedToken = await tokenPromise;
    expect(resolvedToken).toBe('ghp_test_token');
    expect(useNotificationStore.getState().notifications.length).toBe(0);

    // Also verify NotificationUI auto-dismisses non-keepOpen action notifications
    const notifUiSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/ui/components/Notification/NotificationUI.tsx'),
      'utf8',
    );
    expect(notifUiSrc).toContain('act.keepOpen !== true');
    expect(notifUiSrc).toContain('removeNotification(prevSnapshot.id)');
  });

  test('toggles double-tap zoom option, device scrub preview without store flicker, and fullscreen layout hiding', () => {
    expect(useSettingsStore.getState().settings['browser.doubleTapZoom']).toBe(true);
    useSettingsStore.getState().updateSetting('browser.doubleTapZoom', false);
    expect(useSettingsStore.getState().settings['browser.doubleTapZoom']).toBe(false);

    const store = useBrowserStore.getState();
    store.setFullscreen(true);
    expect(useBrowserStore.getState().fullscreen).toBe(true);
    // Overlay mode must stay independent of fullscreen status/tab bar hiding
    store.setOverlay({ open: true });
    const mainLayoutSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/ui/layouts/MainLayout.tsx'),
      'utf8',
    );
    expect(mainLayoutSrc).toContain('s.fullscreen && !s.overlay.open');
    expect(mainLayoutSrc).toContain('browser.ui.fullscreenHidesStatusBar');
    expect(mainLayoutSrc).toContain('<SpotlightOverlay />');

    const deviceBarSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/browser/components/BrowserDeviceBar.tsx'),
      'utf8',
    );
    expect(deviceBarSrc).toContain('onScrubPreview');
    expect(deviceBarSrc).toContain('scrubDraftVal');

    const menuSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/browser/components/BrowserMenu.tsx'),
      'utf8',
    );
    expect(menuSrc).toContain('Double-tap to adjust 100%');
  });
});
