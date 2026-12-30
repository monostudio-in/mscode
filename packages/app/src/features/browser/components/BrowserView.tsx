// src/features/browser/components/BrowserView.tsx

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t, useLocale } from '@/core/l10n';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { fs } from '@/core/fileSystem';
import { toast } from '@/store/toastStore';
import { useTabStore } from '@/store/tabStore';
import { useBackButtonStore } from '@/store/backButtonStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { MONO_BROWSER_TAB_ID, useBrowserStore } from '../store/browserStore';
import { IframeEngine } from '../engine/iframeEngine';
import { getServerRootUrl, isInternalBrowserUrl } from '../utils/urlUtils';
import {
  buildMonoBridgeScript,
  buildVirtualPreviewHtml,
  injectMonoBridgeIntoFrame,
} from '../services/localFileResolver';
import {
  canAccessIframeDocument,
  hideSugerDevtools,
  isSugerVisible,
  openSugerDevtools,
  setSugerTheme,
  type SugerTheme,
} from '../services/sugerDevtools';
import type { BrowserGestureEvent } from '../types';
import { BrowserTabStrip } from './BrowserTabStrip';
import { BrowserToolbar } from './BrowserToolbar';
import { BrowserFindBar } from './BrowserFindBar';
import { BrowserDeviceBar } from './BrowserDeviceBar';
import { BrowserMenu } from './BrowserMenu';
import { BrowserInternalPages } from './BrowserInternalPages';
import {
  ensureOnboardingToursRegistered,
  MONO_BROWSER_NAV_TOUR_ID,
  useSpotlightStore,
} from '@/features/onboarding';
import './BrowserView.css';

export function computeDeviceFitScale(
  stageWidth: number,
  stageHeight: number,
  deviceWidth: number,
  deviceHeight: number,
  paddingPx = 24,
): number {
  if (!stageWidth || !stageHeight || !deviceWidth || !deviceHeight) return 1;
  const availW = Math.max(80, stageWidth - paddingPx);
  const availH = Math.max(80, stageHeight - paddingPx);
  return Math.min(1, availW / deviceWidth, availH / deviceHeight);
}

export interface FocalScrollParams {
  fx: number;
  fy: number;
  vpX: number;
  vpY: number;
  slotLeft: number;
  slotTop: number;
  nextSlotW: number;
  nextSlotH: number;
  maxScrollLeft: number;
  maxScrollTop: number;
}

/**
 * Computes new stage scroll offsets so the focal content point (fx, fy) remains
 * anchored at the same viewport position (vpX, vpY) after a zoom change.
 */
export function computeFocalZoomScroll(p: FocalScrollParams): {
  scrollLeft: number;
  scrollTop: number;
} {
  const rawLeft = p.slotLeft + p.fx * p.nextSlotW - p.vpX;
  const rawTop = p.slotTop + p.fy * p.nextSlotH - p.vpY;
  return {
    scrollLeft: Math.max(0, Math.min(Math.max(0, p.maxScrollLeft), rawLeft)),
    scrollTop: Math.max(0, Math.min(Math.max(0, p.maxScrollTop), rawTop)),
  };
}

interface BrowserViewProps {
  tabId?: string;
  isOverlay?: boolean;
}

export const BrowserView: React.FC<BrowserViewProps> = ({ isOverlay = false }) => {
  useLocale();
  const {
    tabs,
    activeTabId,
    bookmarks,
    globalHistory,
    overlay,
    fullscreen,
    devtoolsOpen,
    reloadTokens,
    errorActions,
    homeWidgets,
    newTab,
    duplicateTab,
    closeTab,
    closeOtherTabs,
    setActiveTab,
    navigate,
    goBack,
    goForward,
    reloadTab,
    setTabMeta,
    setTabError,
    setZoom,
    stepZoom,
    resetZoom,
    setFindState,
    setDeviceMode,
    selectDevicePreset,
    toggleBookmark,
    removeBookmark,
    removeHistoryEntry,
    clearHistory,
    setOverlay,
    setFullscreen,
    toggleDevtools,
    pushConsoleEntry,
    pushNetworkEntry,
    setDomSnapshot,
  } = useBrowserStore();

  const settings = useSettingsStore((s) => s.settings);
  const updateSetting = useSettingsStore((s) => s.updateSetting);

  const [menuOpen, setMenuOpen] = useState(false);
  // Top URL/tab navigation bar starts hidden by default; revealed via swipe-down on toolbar
  const [topNavOpen, setTopNavOpen] = useState(false);
  const topNavBeforeDeviceRef = useRef<boolean | null>(null);
  const [scrubPreviewDims, setScrubPreviewDims] = useState<{ width: number; height: number } | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const slotRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const engineRef = useRef<IframeEngine | null>(null);
  const addressInputRef = useRef<HTMLInputElement | null>(null);
  const pinchStateRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);
  const pinchFloatZoomRef = useRef<{ tabId: string; zoom: number; lastAt: number } | null>(null);
  const sugerReqIdRef = useRef(0);
  const sugerLoadingSnapshotRef = useRef(false);
  const restoredVirtualTabRef = useRef<string | null>(null);
  const stageLastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingZoomAnchorRef = useRef<{
    fx: number;
    fy: number;
    vpX: number;
    vpY: number;
  } | null>(null);

  // Ensure at least one browser tab exists whenever BrowserView mounts
  useEffect(() => {
    if (tabs.length === 0) {
      newTab();
    }
  }, [tabs.length, newTab]);

  // Track stage dimensions continuously for fit-to-viewport & centered scaling
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setStageSize((prev) =>
        prev.width === Math.round(rect.width) && prev.height === Math.round(rect.height)
          ? prev
          : { width: Math.round(rect.width), height: Math.round(rect.height) },
      );
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => updateSize());
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const activeTab = tabs.find((tb) => tb.id === activeTabId) ?? tabs[0] ?? null;
  const activeTabReloadToken = activeTab ? reloadTokens[activeTab.id] || 0 : 0;

  // Settings derivations
  const compactToolbar = settings['browser.ui.toolbarDensity'] === 'compact';
  const showBookmarkBarMode = String(settings['browser.ui.showBookmarkBar'] ?? 'never');
  const showBookmarkBar =
    showBookmarkBarMode === 'always' ||
    (showBookmarkBarMode === 'newTabOnly' && activeTab?.url === 'mono://newtab');
  const showProgressBar = settings['browser.ui.showProgressBar'] !== false;
  const showSecurityIcon = settings['browser.ui.showSecurityIcon'] !== false;
  const showBookmarkStar = settings['browser.ui.showBookmarkStar'] !== false;
  const showQuickToolbar = settings['browser.ui.showQuickToolbar'] !== false;
  const showHomeBtn = showQuickToolbar && settings['browser.ui.buttons.home'] !== false;
  const showDeviceBtn = showQuickToolbar && settings['browser.ui.buttons.deviceMode'] !== false;
  const pinchZoomEnabled = settings['browser.pinchZoom'] !== false;
  const doubleTapZoomEnabled = settings['browser.doubleTapZoom'] !== false;
  const menuStyle = (settings['browser.menu.style'] as 'auto' | 'dropdown' | 'sheet') || 'auto';
  const sandboxLevel = (settings['browser.security.sandbox'] as 'strict' | 'relaxed' | 'off') || 'relaxed';
  const pageBg = settings['browser.ui.pageBackground'] === 'theme' ? 'bg-theme' : '';
  const forceDark = settings['browser.ui.forceDarkPages'] === true;
  const showDeviceFrame = settings['browser.device.showFrame'] !== false;

  const colorThemeName = String(settings['workbench.colorTheme'] || '').toLowerCase();
  const sugerTheme: SugerTheme = colorThemeName.includes('light') ? 'light' : 'dark';

  const activeTabIdVal = activeTab?.id;
  const activeTabUrl = activeTab?.url;
  const activeTabVirtualHtml = activeTab?.virtualHtml;
  const activeTabSourceFilePath = activeTab?.sourceFilePath;
  const activeTabErrorPage = activeTab?.errorPage;
  const activeTabZoom = activeTab?.zoom ?? 100;
  const activeTabDeviceZoom = activeTab?.deviceMode.deviceZoom ?? 100;
  const activeTabDeviceEnabled = Boolean(activeTab?.deviceMode.enabled);
  const activeTabBridgeNonce = React.useMemo(() => {
    const m = activeTabVirtualHtml?.match(/var NONCE = "([^"]+)"/);
    return m?.[1] || (activeTabIdVal ? `mb_${activeTabIdVal}` : undefined);
  }, [activeTabVirtualHtml, activeTabIdVal]);

  // Restore topNavOpen cleanly if active tab changes or deviceMode disables externally
  useEffect(() => {
    if (!activeTabDeviceEnabled) {
      setScrubPreviewDims(null);
      if (topNavBeforeDeviceRef.current !== null) {
        setTopNavOpen(topNavBeforeDeviceRef.current);
        topNavBeforeDeviceRef.current = null;
      }
    }
  }, [activeTabDeviceEnabled]);

  // Exit browser fullscreen via Android hardware Back button (when not overlay)
  useEffect(() => {
    if (!fullscreen || isOverlay) return;
    const handlerId = 'mono-browser-fullscreen-exit';
    useBackButtonStore.getState().push(handlerId, () => {
      setFullscreen(false);
      return true;
    });
    return () => {
      useBackButtonStore.getState().remove(handlerId);
    };
  }, [fullscreen, isOverlay, setFullscreen]);

  // First-time guided onboarding spotlight for swipe-down/up Top Nav gesture
  useEffect(() => {
    if (isOverlay) return;
    ensureOnboardingToursRegistered();
    const timer = window.setTimeout(() => {
      useSpotlightStore.getState().startTourIfFirstTime(MONO_BROWSER_NAV_TOUR_ID);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [isOverlay]);

  const handleSetDeviceModeEnabled = useCallback(
    (enabled: boolean) => {
      if (!activeTabIdVal) return;
      setScrubPreviewDims(null);
      if (enabled) {
        if (topNavBeforeDeviceRef.current === null) {
          topNavBeforeDeviceRef.current = topNavOpen;
        }
        if (topNavOpen) {
          setTopNavOpen(false);
        }
        setDeviceMode(activeTabIdVal, { enabled: true });
      } else {
        setDeviceMode(activeTabIdVal, { enabled: false });
        if (topNavBeforeDeviceRef.current !== null) {
          setTopNavOpen(topNavBeforeDeviceRef.current);
          topNavBeforeDeviceRef.current = null;
        }
      }
    },
    [activeTabIdVal, setDeviceMode, topNavOpen],
  );

  // Capture focal content point before zooming so scroll position stays focused on target
  const applyZoomWithFocus = useCallback(
    (nextZoomPct: number, clientVpX?: number, clientVpY?: number) => {
      if (!activeTabIdVal) return;
      const stage = stageRef.current;
      const slot = slotRef.current;
      if (stage && slot) {
        const vpX = clientVpX !== undefined ? clientVpX : stage.clientWidth / 2;
        const vpY = clientVpY !== undefined ? clientVpY : stage.clientHeight / 2;
        const slotW = slot.offsetWidth || stage.clientWidth || 1;
        const slotH = slot.offsetHeight || stage.clientHeight || 1;
        const relX = stage.scrollLeft + vpX - slot.offsetLeft;
        const relY = stage.scrollTop + vpY - slot.offsetTop;
        pendingZoomAnchorRef.current = {
          fx: Math.max(0, Math.min(1, relX / slotW)),
          fy: Math.max(0, Math.min(1, relY / slotH)),
          vpX,
          vpY,
        };
      }
      setZoom(activeTabIdVal, nextZoomPct);
    },
    [activeTabIdVal, setZoom],
  );

  const stepZoomWithFocus = useCallback(
    (deltaDir: 1 | -1) => {
      if (!activeTabIdVal) return;
      const step = Number(settings['browser.zoom.step'] ?? 10) || 10;
      const cur = activeTabDeviceEnabled ? activeTabDeviceZoom : activeTabZoom;
      applyZoomWithFocus(cur + deltaDir * step);
    },
    [activeTabIdVal, activeTabDeviceEnabled, activeTabDeviceZoom, activeTabZoom, settings, applyZoomWithFocus],
  );

  const resetZoomWithFocus = useCallback(
    (vpX?: number, vpY?: number) => {
      if (!activeTabIdVal) return;
      const target = activeTabDeviceEnabled
        ? 100
        : Number(settings['browser.zoom.default'] ?? 100) || 100;
      applyZoomWithFocus(target, vpX, vpY);
    },
    [activeTabIdVal, activeTabDeviceEnabled, settings, applyZoomWithFocus],
  );

  // Apply buffered focal scroll synchronously after zoomed slot dimensions render
  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    if (!anchor) return;
    pendingZoomAnchorRef.current = null;
    const stage = stageRef.current;
    const slot = slotRef.current;
    if (!stage || !slot) return;
    const computed = computeFocalZoomScroll({
      fx: anchor.fx,
      fy: anchor.fy,
      vpX: anchor.vpX,
      vpY: anchor.vpY,
      slotLeft: slot.offsetLeft,
      slotTop: slot.offsetTop,
      nextSlotW: slot.offsetWidth || stage.clientWidth || 1,
      nextSlotH: slot.offsetHeight || stage.clientHeight || 1,
      maxScrollLeft: stage.scrollWidth - stage.clientWidth,
      maxScrollTop: stage.scrollHeight - stage.clientHeight,
    });
    stage.scrollLeft = Math.round(computed.scrollLeft);
    stage.scrollTop = Math.round(computed.scrollTop);
  }, [activeTabZoom, activeTabDeviceZoom, activeTabDeviceEnabled, stageSize.width, stageSize.height]);

  // Sync Suger DevTool visibility & theme strictly for the active HTML page inside the iframe
  const syncSugerDevtools = useCallback(
    async (open: boolean) => {
      const reqId = ++sugerReqIdRef.current;
      if (!open) {
        hideSugerDevtools(iframeRef.current, activeTabBridgeNonce);
        return;
      }
      if (!activeTabIdVal || !activeTabUrl || isInternalBrowserUrl(activeTabUrl) || activeTabErrorPage) {
        toast.info(t('Open a web page or HTML preview to inspect'));
        toggleDevtools(false);
        return;
      }
      const result = await openSugerDevtools(iframeRef.current, sugerTheme, {
        url: activeTabUrl,
        sourceFilePath: activeTabSourceFilePath,
        hasVirtualHtml: activeTabVirtualHtml !== undefined,
        bridgeNonce: activeTabBridgeNonce,
        tabId: activeTabIdVal,
        sandboxLevel,
        buildBridgeScript: buildMonoBridgeScript,
        readLocalFileHtml: async (fp) => {
          const raw = await fs.readFile(fp);
          return buildVirtualPreviewHtml(
            raw,
            fp,
            activeTabBridgeNonce || `mb_${activeTabIdVal}`,
            activeTabIdVal,
          );
        },
        onSnapshotStart: () => {
          sugerLoadingSnapshotRef.current = true;
        },
        onSnapshotEnd: () => {
          sugerLoadingSnapshotRef.current = false;
        },
      });
      if (reqId !== sugerReqIdRef.current) return;
      if (!result.ok) {
        if (result.reason === 'cross-origin') {
          toast.info(t('Suger DevTool can only inspect local or same-origin HTML pages'));
        } else {
          toast.error(t('Failed to load Suger DevTool'));
        }
        toggleDevtools(false);
      }
    },
    [
      activeTabIdVal,
      activeTabUrl,
      activeTabSourceFilePath,
      activeTabVirtualHtml,
      activeTabBridgeNonce,
      activeTabErrorPage,
      sandboxLevel,
      sugerTheme,
      toggleDevtools,
    ],
  );

  useEffect(() => {
    void syncSugerDevtools(devtoolsOpen);
  }, [devtoolsOpen, syncSugerDevtools]);

  useEffect(() => {
    return () => {
      hideSugerDevtools(iframeRef.current);
    };
  }, []);

  const handleToggleSugerDevtools = useCallback(
    (explicitOpen?: boolean) => {
      if (
        explicitOpen === undefined &&
        devtoolsOpen &&
        canAccessIframeDocument(iframeRef.current) &&
        !isSugerVisible(iframeRef.current)
      ) {
        // User hid or collapsed Suger from inside the tool itself; re-open/expand it cleanly.
        void syncSugerDevtools(true);
        return;
      }
      const next = explicitOpen !== undefined ? explicitOpen : !devtoolsOpen;
      toggleDevtools(next);
    },
    [devtoolsOpen, toggleDevtools, syncSugerDevtools],
  );

  useEffect(() => {
    if (devtoolsOpen) {
      setSugerTheme(iframeRef.current, sugerTheme, activeTabBridgeNonce);
    }
  }, [devtoolsOpen, sugerTheme, activeTabBridgeNonce]);

  // Ref holding live gesture handler so IframeEngine always uses latest settings/zoom
  const frameGestureHandlerRef = useRef<(gesture: BrowserGestureEvent) => void>(() => {});
  frameGestureHandlerRef.current = (gesture: BrowserGestureEvent) => {
    const stage = stageRef.current;
    const iframe = iframeRef.current;
    let vpX: number | undefined;
    let vpY: number | undefined;

    if (stage && iframe) {
      const stageRect = stage.getBoundingClientRect();
      const frameRect = iframe.getBoundingClientRect();
      const frameW = iframe.clientWidth || frameRect.width || 1;
      const frameScale = frameRect.width / Math.max(1, frameW);
      vpX = frameRect.left - stageRect.left + gesture.clientX * frameScale;
      vpY = frameRect.top - stageRect.top + gesture.clientY * frameScale;
    }

    const storeTab = useBrowserStore.getState().tabs.find((tb) => tb.id === activeTabIdVal);
    const curZoom = storeTab?.deviceMode.enabled
      ? (storeTab.deviceMode.deviceZoom ?? 100)
      : (storeTab?.zoom ?? 100);

    if (gesture.kind === 'pinch') {
      if (!pinchZoomEnabled || !activeTabIdVal) return;
      const clampedFactor = Math.max(0.75, Math.min(1.35, gesture.factor));
      if (Math.abs(clampedFactor - 1) < 0.006) return;
      const now = Date.now();
      const prev = pinchFloatZoomRef.current;
      const baseZoom =
        prev &&
        prev.tabId === activeTabIdVal &&
        now - prev.lastAt < 280 &&
        Math.abs(prev.zoom - curZoom) <= 2
          ? prev.zoom
          : curZoom;
      const minZ = Number(settings['browser.zoom.min'] ?? 25) || 25;
      const maxZ = Number(settings['browser.zoom.max'] ?? 500) || 500;
      const nextFloat = Math.max(minZ, Math.min(maxZ, baseZoom * clampedFactor));
      pinchFloatZoomRef.current = { tabId: activeTabIdVal, zoom: nextFloat, lastAt: now };
      applyZoomWithFocus(nextFloat, vpX, vpY);
    } else if (gesture.kind === 'wheel') {
      if (!pinchZoomEnabled) return;
      const factor = Math.exp(-gesture.deltaY * 0.0025);
      pinchFloatZoomRef.current = null;
      applyZoomWithFocus(curZoom * factor, vpX, vpY);
    } else if (gesture.kind === 'doubleTap') {
      if (!doubleTapZoomEnabled) return;
      pinchFloatZoomRef.current = null;
      resetZoomWithFocus(vpX, vpY);
    }
  };

  // Rebuild virtualHtml for persisted https://mono.local/* tabs after app restart
  // (virtualHtml is stripped from localStorage persistence to keep storage small).
  useEffect(() => {
    if (
      !activeTabIdVal ||
      !activeTabUrl?.startsWith('https://mono.local/') ||
      activeTabVirtualHtml !== undefined ||
      !activeTabSourceFilePath
    ) {
      return;
    }
    const key = `${activeTabIdVal}:${activeTabUrl}`;
    if (restoredVirtualTabRef.current === key) return;
    restoredVirtualTabRef.current = key;
    let cancelled = false;
    (async () => {
      try {
        const raw = await fs.readFile(activeTabSourceFilePath);
        const nonce = `mb_${activeTabIdVal}_${Date.now().toString(36)}`;
        const rebuilt = await buildVirtualPreviewHtml(raw, activeTabSourceFilePath, nonce, activeTabIdVal);
        if (!cancelled) {
          navigate(activeTabIdVal, activeTabUrl, rebuilt, activeTabSourceFilePath);
        }
      } catch {
        /* file may have been moved/deleted */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTabIdVal, activeTabUrl, activeTabVirtualHtml, activeTabSourceFilePath, navigate]);

  // Bind IframeEngine for the active tab when rendering external / virtual HTML.
  // Note: activeTabDeviceEnabled is intentionally NOT in dependencies and the <iframe>
  // stays mounted at the exact same tree position so toggling Device Mode never reloads or blanks HTML!
  useEffect(() => {
    if (!activeTabIdVal || !activeTabUrl || isInternalBrowserUrl(activeTabUrl) || activeTabErrorPage) {
      engineRef.current?.dispose();
      engineRef.current = null;
      return;
    }
    const iframe = iframeRef.current;
    if (!iframe) return;

    const nonceMatch = activeTabVirtualHtml?.match(/var NONCE = "([^"]+)"/);
    const nonce = nonceMatch?.[1] || `mb_${activeTabIdVal}`;
    const engine = new IframeEngine({
      iframe,
      tabId: activeTabIdVal,
      nonce,
      sandboxLevel,
      events: {
        onTitle: (title) => setTabMeta(activeTabIdVal, { title }),
        onFavicon: (favicon) => setTabMeta(activeTabIdVal, { favicon }),
        onLoadState: (loading, progress) => setTabMeta(activeTabIdVal, { loading, progress }),
        onConsole: (entry) => pushConsoleEntry(activeTabIdVal, entry),
        onNetwork: (entry) => pushNetworkEntry(activeTabIdVal, entry),
        onDomSnapshot: (tree) => setDomSnapshot(activeTabIdVal, tree),
        onFindResult: (count, index) => setFindState(activeTabIdVal, { matchCount: count, activeIndex: index }),
        onError: (err) => setTabError(activeTabIdVal, err),
        onGesture: (g) => frameGestureHandlerRef.current(g),
      },
    });
    if (/^https?:\/\/(127\.0\.0\.1|localhost):3306(\/|$)/i.test(activeTabUrl)) {
      setTabError(activeTabIdVal, {
        code: 'NON_HTTP_DATABASE_PORT',
        title: t('MySQL / MariaDB TCP Port (:3306)'),
        description: t(
          'Port 3306 uses the MariaDB/MySQL binary protocol, not HTTP. Open the SQL Client to run queries, or visit Apache on port 8080 for web pages.',
        ),
        url: activeTabUrl,
      });
      return () => {
        engine.dispose();
        if (engineRef.current === engine) engineRef.current = null;
      };
    }

    engineRef.current = engine;
    engine.load(activeTabUrl, activeTabVirtualHtml);
    const currentTab = useBrowserStore.getState().tabs.find((tb) => tb.id === activeTabIdVal);
    const initZoom = currentTab?.deviceMode.enabled
      ? 100
      : (currentTab?.zoom ?? 100) <= 100
        ? (currentTab?.zoom ?? 100)
        : 100;
    engine.setZoom(initZoom);

    return () => {
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, [
    activeTabIdVal,
    activeTabUrl,
    activeTabVirtualHtml,
    activeTabErrorPage,
    activeTabReloadToken,
    sandboxLevel,
    setTabMeta,
    pushConsoleEntry,
    pushNetworkEntry,
    setDomSnapshot,
    setFindState,
    setTabError,
  ]);

  // Apply live zoom changes without reloading the iframe.
  // In Device Mode or magnified >100% normal mode (when stage size is measured),
  // iframe internal scale stays 100% while the outer frame scales cleanly inside .ms-browser-stage.
  useEffect(() => {
    if (!activeTabIdVal || !engineRef.current) return;
    if (activeTabDeviceEnabled) {
      engineRef.current.setZoom(100);
      return;
    }
    const usesStageMagnify = activeTabZoom > 100 && stageSize.width > 0 && stageSize.height > 0;
    engineRef.current.setZoom(usesStageMagnify ? 100 : activeTabZoom);
  }, [activeTabZoom, activeTabDeviceEnabled, activeTabIdVal, stageSize.width, stageSize.height]);

  // Listen for global focus-address custom event
  useEffect(() => {
    const onFocusAddress = () => {
      addressInputRef.current?.focus();
      addressInputRef.current?.select();
    };
    window.addEventListener('mono-browser:focus-address', onFocusAddress);
    return () => window.removeEventListener('mono-browser:focus-address', onFocusAddress);
  }, []);

  // Reload-on-save + Hot CSS swap for local workspace previews
  useEffect(() => {
    const dispose = msEvents.on('onDidSaveTextDocument', (doc: unknown) => {
      const cfg = useSettingsStore.getState().settings;
      if (cfg['browser.preview.reloadOnSave'] === false) return;
      const docObj = doc && typeof doc === 'object' ? (doc as { filePath?: string; path?: string }) : null;
      const savedPath = typeof doc === 'string' ? doc : docObj?.filePath || docObj?.path || '';
      if (!savedPath) return;

      const state = useBrowserStore.getState();
      const tab = state.tabs.find((tb) => tb.id === state.activeTabId);
      if (!tab || !tab.sourceFilePath) return;

      if (cfg['browser.preview.hotCss'] !== false && savedPath.toLowerCase().endsWith('.css') && engineRef.current) {
        const cssName = savedPath.split('/').pop() || '';
        void fs
          .readFile(savedPath)
          .then((cssText) => {
            engineRef.current?.hotSwapCss(cssName, cssText);
          })
          .catch(() => {});
        return;
      }

      const delay = Math.max(0, Number(cfg['browser.preview.reloadDelay'] ?? 300));
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
      reloadTimerRef.current = setTimeout(() => {
        reloadTimerRef.current = null;
        useBrowserStore.getState().reloadTab(tab.id);
      }, delay);
    });
    return () => {
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
      if (typeof dispose === 'function') dispose();
    };
  }, []);

  const handleOpenExternal = useCallback((url: string) => {
    if (!url || isInternalBrowserUrl(url)) return;
    try {
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
    } catch {
      toast.info(t('External URL: {0}', url));
    }
  }, []);

  const handleViewSource = useCallback(async () => {
    if (!activeTab) return;
    let source = '';
    if (activeTab.sourceFilePath) {
      try {
        source = await fs.readFile(activeTab.sourceFilePath);
      } catch {
        source = '';
      }
    }
    if (!source && engineRef.current) {
      source = await engineRef.current.getSource();
    }
    if (!source) {
      source = `<!-- No source available for ${activeTab.url} -->`;
    }
    const sourceTabId = `view-source:${activeTab.url}`;
    useTabStore.getState().addTab({
      id: sourceTabId,
      type: 'code',
      title: `source: ${activeTab.title || 'page'}.html`,
      filePath: activeTab.sourceFilePath,
    });
    toast.info(t('Opened page source in editor tab'));
  }, [activeTab]);

  const handleCopyUrl = useCallback(async () => {
    if (!activeTab) return;
    try {
      await navigator.clipboard?.writeText(activeTab.url);
      toast.success(t('Copied URL to clipboard'));
    } catch {
      toast.info(activeTab.url);
    }
  }, [activeTab]);

  const handleCloseBrowser = useCallback(() => {
    setFullscreen(false);
    if (isOverlay) {
      setOverlay({ open: false });
      return;
    }
    const tabStore = useTabStore.getState();
    const browserWsTab = tabStore.tabs.find((tb) => tb.id === MONO_BROWSER_TAB_ID || tb.type === 'browser');
    if (browserWsTab) tabStore.closeTab(browserWsTab.id);
  }, [isOverlay, setFullscreen, setOverlay]);

  const isInternalTab = activeTab ? isInternalBrowserUrl(activeTab.url) || Boolean(activeTab.errorPage) : true;
  const hasActiveTab = Boolean(activeTab);

  // Keep latest zoom/gesture values in a ref for native non-passive touch/wheel listeners
  const stageGestureCtxRef = useRef({
    pinchZoomEnabled,
    isInternal: isInternalTab,
    zoom: activeTab?.zoom ?? 100,
    deviceEnabled: Boolean(activeTab?.deviceMode.enabled),
    deviceZoom: activeTab?.deviceMode.deviceZoom ?? 100,
    applyZoomWithFocus,
  });
  useEffect(() => {
    stageGestureCtxRef.current = {
      pinchZoomEnabled,
      isInternal: isInternalTab,
      zoom: activeTab?.zoom ?? 100,
      deviceEnabled: Boolean(activeTab?.deviceMode.enabled),
      deviceZoom: activeTab?.deviceMode.deviceZoom ?? 100,
      applyZoomWithFocus,
    };
  }, [pinchZoomEnabled, isInternalTab, activeTab?.zoom, activeTab?.deviceMode.enabled, activeTab?.deviceMode.deviceZoom, applyZoomWithFocus]);

  useEffect(() => {
    if (!hasActiveTab) return;
    const root = rootRef.current;
    const stage = stageRef.current;
    if (!stage) return;

    const isPointInsidePage = (clientX: number, clientY: number): boolean => {
      const slot = slotRef.current;
      if (!slot) return false;
      const r = slot.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
    };

    const getTouchDistance = (t0: Touch, t1: Touch): number => {
      const useScreen =
        Number.isFinite(t0.screenX) &&
        Number.isFinite(t1.screenX) &&
        Number.isFinite(t0.screenY) &&
        Number.isFinite(t1.screenY);
      if (useScreen) {
        const screenDist = Math.hypot(t0.screenX - t1.screenX, t0.screenY - t1.screenY);
        if (screenDist > 0.5) return screenDist;
      }
      return Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
    };

    const onStageTouchStart = (e: TouchEvent) => {
      const ctx = stageGestureCtxRef.current;
      if (e.touches.length !== 2) {
        if (e.touches.length > 2) pinchStateRef.current = null;
        return;
      }
      if (e.cancelable) e.preventDefault();
      if (!ctx.pinchZoomEnabled || ctx.isInternal) {
        pinchStateRef.current = null;
        return;
      }
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const midClientX = (t0.clientX + t1.clientX) / 2;
      const midClientY = (t0.clientY + t1.clientY) / 2;
      if (!isPointInsidePage(midClientX, midClientY)) {
        pinchStateRef.current = null;
        return;
      }
      const rect = stage.getBoundingClientRect();
      pinchStateRef.current = {
        dist: getTouchDistance(t0, t1),
        midX: midClientX - rect.left,
        midY: midClientY - rect.top,
      };
    };

    const onStageTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const ctx = stageGestureCtxRef.current;
      if (!ctx.pinchZoomEnabled || ctx.isInternal) return;
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = getTouchDistance(t0, t1);
      const rect = stage.getBoundingClientRect();
      const midClientX = (t0.clientX + t1.clientX) / 2;
      const midClientY = (t0.clientY + t1.clientY) / 2;
      const vpX = midClientX - rect.left;
      const vpY = midClientY - rect.top;

      if (!pinchStateRef.current) {
        if (!isPointInsidePage(midClientX, midClientY)) return;
        pinchStateRef.current = { dist, midX: vpX, midY: vpY };
        return;
      }

      const rawFactor = pinchStateRef.current.dist > 0 && dist > 0 ? dist / pinchStateRef.current.dist : 1;
      const factor = Math.max(0.75, Math.min(1.35, rawFactor));
      if (Math.abs(factor - 1) >= 0.006) {
        const curZoom = ctx.deviceEnabled ? ctx.deviceZoom : ctx.zoom;
        const now = Date.now();
        const prev = pinchFloatZoomRef.current;
        const tabId = useBrowserStore.getState().activeTabId || '';
        const baseZoom =
          prev && prev.tabId === tabId && now - prev.lastAt < 280 && Math.abs(prev.zoom - curZoom) <= 2
            ? prev.zoom
            : curZoom;
        const nextFloat = Math.max(25, Math.min(500, baseZoom * factor));
        if (tabId) {
          pinchFloatZoomRef.current = { tabId, zoom: nextFloat, lastAt: now };
        }
        ctx.applyZoomWithFocus(nextFloat, vpX, vpY);
        pinchStateRef.current = { dist, midX: vpX, midY: vpY };
      }
    };

    const onStageTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchStateRef.current = null;
        pinchFloatZoomRef.current = null;
      }
    };

    const onStageWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const ctx = stageGestureCtxRef.current;
      if (e.cancelable) e.preventDefault();
      if (!ctx.pinchZoomEnabled || ctx.isInternal) return;
      if (!isPointInsidePage(e.clientX, e.clientY)) return;
      const rect = stage.getBoundingClientRect();
      const vpX = e.clientX - rect.left;
      const vpY = e.clientY - rect.top;
      const curZoom = ctx.deviceEnabled ? ctx.deviceZoom : ctx.zoom;
      const factor = Math.exp(-e.deltaY * 0.0025);
      ctx.applyZoomWithFocus(curZoom * factor, vpX, vpY);
    };

    const onRootTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2 && e.cancelable) {
        e.preventDefault();
      }
    };

    stage.addEventListener('touchstart', onStageTouchStart, { passive: false });
    stage.addEventListener('touchmove', onStageTouchMove, { passive: false });
    stage.addEventListener('touchend', onStageTouchEnd, { passive: true });
    stage.addEventListener('touchcancel', onStageTouchEnd, { passive: true });
    stage.addEventListener('wheel', onStageWheel, { passive: false });
    root?.addEventListener('touchmove', onRootTouchMove, { passive: false });

    return () => {
      stage.removeEventListener('touchstart', onStageTouchStart);
      stage.removeEventListener('touchmove', onStageTouchMove);
      stage.removeEventListener('touchend', onStageTouchEnd);
      stage.removeEventListener('touchcancel', onStageTouchEnd);
      stage.removeEventListener('wheel', onStageWheel);
      root?.removeEventListener('touchmove', onRootTouchMove);
    };
  }, [hasActiveTab]);

  if (!activeTab) return null;

  const isInternal = isInternalTab;
  const deviceEnabled = activeTab.deviceMode.enabled;
  const effectiveTopNavOpen = topNavOpen && !deviceEnabled;

  // Live scrub preview dimensions override committed store dims without store thrash
  const effectiveRawW = scrubPreviewDims ? scrubPreviewDims.width : activeTab.deviceMode.width;
  const effectiveRawH = scrubPreviewDims ? scrubPreviewDims.height : activeTab.deviceMode.height;
  const deviceW = activeTab.deviceMode.rotated ? effectiveRawH : effectiveRawW;
  const deviceH = activeTab.deviceMode.rotated ? effectiveRawW : effectiveRawH;
  const fitScale = computeDeviceFitScale(stageSize.width, stageSize.height, deviceW, deviceH, 24);
  const deviceZoomPct = activeTab.deviceMode.deviceZoom ?? 100;
  const effectiveDeviceScale = fitScale * (deviceZoomPct / 100);
  const scaledSlotW = Math.max(40, Math.round(deviceW * effectiveDeviceScale));
  const scaledSlotH = Math.max(40, Math.round(deviceH * effectiveDeviceScale));

  const isNormalMagnified = !deviceEnabled && activeTab.zoom > 100 && stageSize.width > 0 && stageSize.height > 0;
  const normalScale = activeTab.zoom / 100;
  const normalSlotW = isNormalMagnified ? Math.max(40, Math.round(stageSize.width * normalScale)) : undefined;
  const normalSlotH = isNormalMagnified ? Math.max(40, Math.round(stageSize.height * normalScale)) : undefined;
  const isScrubbing = scrubPreviewDims !== null;

  return (
    <div
      ref={rootRef}
      className={`ms-browser-root ${fullscreen && !isOverlay ? 'is-fullscreen' : ''}`}
      onFocus={() => contextKeyService.setContext('browserFocus', true)}
      onBlur={() => contextKeyService.setContext('browserFocus', false)}
      onKeyDown={(e) => {
        const mod = e.ctrlKey || e.metaKey;
        const k = e.key.toLowerCase();
        if (mod && k === 'l') {
          e.preventDefault();
          addressInputRef.current?.focus();
          addressInputRef.current?.select();
        } else if (mod && k === 'f') {
          e.preventDefault();
          setFindState(activeTab.id, { open: true });
        } else if (mod && k === 'r') {
          e.preventDefault();
          reloadTab(activeTab.id);
        } else if (mod && k === 't') {
          e.preventDefault();
          newTab();
        } else if (mod && (k === '=' || k === '+')) {
          e.preventDefault();
          stepZoomWithFocus(1);
        } else if (mod && k === '-') {
          e.preventDefault();
          stepZoomWithFocus(-1);
        } else if (mod && k === '0') {
          e.preventDefault();
          resetZoomWithFocus();
        } else if (e.key === 'F12') {
          e.preventDefault();
          handleToggleSugerDevtools();
        } else if (e.key === 'Escape') {
          if (activeTab.findState.open) {
            engineRef.current?.clearFind();
            setFindState(activeTab.id, { open: false, query: '', matchCount: 0, activeIndex: 0 });
          } else if (fullscreen && !isOverlay) {
            setFullscreen(false);
          }
        }
      }}
    >
      {/* Top URL/Tab Navigation Drawer — hidden by default, swipe down toolbar to reveal */}
      <div
        className={`ms-browser-collapsible-bar ${effectiveTopNavOpen ? 'is-open' : ''}`}
        aria-hidden={!effectiveTopNavOpen}
      >
        <div className="ms-browser-collapsible-inner">
          <BrowserTabStrip
            tabs={tabs}
            activeTabId={activeTab.id}
            fullscreen={fullscreen}
            isOverlay={isOverlay}
            onSelectTab={setActiveTab}
            onCloseTab={(id) => {
              if (tabs.length === 1) handleCloseBrowser();
              else closeTab(id);
            }}
            onNewTab={() => newTab()}
            onToggleFullscreen={() => setFullscreen(!fullscreen)}
            onCloseBrowser={handleCloseBrowser}
            onHideTopNav={() => setTopNavOpen(false)}
          />
        </div>
      </div>

      {/* Responsive Device Mode Drawer — smoothly replaces top URL nav while enabled */}
      <div
        className={`ms-browser-collapsible-bar ${deviceEnabled ? 'is-open' : ''}`}
        aria-hidden={!deviceEnabled}
      >
        <div className="ms-browser-collapsible-inner">
          <BrowserDeviceBar
            deviceMode={activeTab.deviceMode}
            onSelectPreset={(presetId) => selectDevicePreset(activeTab.id, presetId)}
            onUpdate={(patch) => setDeviceMode(activeTab.id, patch)}
            onScrubPreview={setScrubPreviewDims}
            onClose={() => handleSetDeviceModeEnabled(false)}
          />
        </div>
      </div>

      <BrowserToolbar
        tab={activeTab}
        isBookmarked={bookmarks.some((b) => b.url === activeTab.url)}
        fullscreen={fullscreen}
        isOverlay={isOverlay}
        compact={compactToolbar}
        showProgressBar={showProgressBar}
        showSecurityIcon={showSecurityIcon}
        showBookmarkStar={showBookmarkStar}
        showHomeBtn={showHomeBtn}
        showDeviceBtn={showDeviceBtn}
        addressInputRef={addressInputRef}
        onGoBack={() => goBack(activeTab.id)}
        onGoForward={() => goForward(activeTab.id)}
        onReloadOrStop={() => {
          if (activeTab.loading) {
            engineRef.current?.stop();
            setTabMeta(activeTab.id, { loading: false, progress: 100 });
          } else {
            reloadTab(activeTab.id);
          }
        }}
        onHome={() => navigate(activeTab.id, String(settings['browser.homePage'] || 'mono://newtab'))}
        onSubmitUrl={(raw) => navigate(activeTab.id, raw)}
        onToggleBookmark={() => {
          const added = toggleBookmark(activeTab.url, activeTab.title);
          toast.info(added ? t('Bookmark added') : t('Bookmark removed'));
        }}
        onToggleFullscreen={() => {
          const nextFs = !fullscreen;
          if (nextFs && topNavOpen) setTopNavOpen(false);
          setFullscreen(nextFs);
        }}
        onToggleDeviceMode={() => handleSetDeviceModeEnabled(!deviceEnabled)}
        onOpenMenu={() => setMenuOpen(true)}
        onSwipeTopNav={(show) => {
          if (!deviceEnabled) setTopNavOpen(show);
        }}
      />

      {showBookmarkBar && bookmarks.length > 0 && (
        <div className="ms-browser-bookmark-bar">
          {bookmarks.map((bm) => (
            <button
              key={bm.id}
              type="button"
              className="ms-browser-bookmark-chip ms-browser-touch"
              onClick={() => navigate(activeTab.id, bm.url)}
            >
              <span>{bm.title}</span>
            </button>
          ))}
        </div>
      )}

      <BrowserFindBar
        findState={activeTab.findState}
        onQueryChange={(query) => {
          setFindState(activeTab.id, { query });
          void engineRef.current?.find(query, {
            caseSensitive: activeTab.findState.caseSensitive,
            wholeWord: activeTab.findState.wholeWord,
          });
        }}
        onToggleCase={() => {
          const next = !activeTab.findState.caseSensitive;
          setFindState(activeTab.id, { caseSensitive: next });
          void engineRef.current?.find(activeTab.findState.query, {
            caseSensitive: next,
            wholeWord: activeTab.findState.wholeWord,
          });
        }}
        onToggleWholeWord={() => {
          const next = !activeTab.findState.wholeWord;
          setFindState(activeTab.id, { wholeWord: next });
          void engineRef.current?.find(activeTab.findState.query, {
            caseSensitive: activeTab.findState.caseSensitive,
            wholeWord: next,
          });
        }}
        onPrev={() => engineRef.current?.findNext('prev')}
        onNext={() => engineRef.current?.findNext('next')}
        onClose={() => {
          engineRef.current?.clearFind();
          setFindState(activeTab.id, { open: false, query: '', matchCount: 0, activeIndex: 0 });
        }}
      />

      <div
        ref={stageRef}
        className={`ms-browser-stage ${deviceEnabled && !isInternal ? 'is-device-mode' : ''}`}
        onTouchEnd={(e) => {
          if (e.touches.length < 2) {
            pinchStateRef.current = null;
          }
          if (doubleTapZoomEnabled && !isInternal && e.touches.length === 0 && e.changedTouches.length === 1) {
            const touch = e.changedTouches[0];
            const slotRect = slotRef.current?.getBoundingClientRect();
            const insidePage =
              slotRect &&
              slotRect.width > 0 &&
              slotRect.height > 0 &&
              touch.clientX >= slotRect.left &&
              touch.clientX <= slotRect.right &&
              touch.clientY >= slotRect.top &&
              touch.clientY <= slotRect.bottom;
            if (!insidePage) {
              stageLastTapRef.current = null;
              return;
            }
            const now = Date.now();
            const prev = stageLastTapRef.current;
            if (prev && now - prev.time <= 300 && Math.hypot(touch.clientX - prev.x, touch.clientY - prev.y) <= 32) {
              stageLastTapRef.current = null;
              const rect = stageRef.current?.getBoundingClientRect();
              resetZoomWithFocus(
                rect ? touch.clientX - rect.left : undefined,
                rect ? touch.clientY - rect.top : undefined,
              );
            } else {
              stageLastTapRef.current = { time: now, x: touch.clientX, y: touch.clientY };
            }
          }
        }}
      >
        {isInternal ? (
          <BrowserInternalPages
            url={activeTab.url}
            errorPage={activeTab.errorPage}
            bookmarks={bookmarks}
            history={globalHistory}
            errorActions={errorActions}
            homeWidgets={homeWidgets}
            onNavigate={(targetUrl) => navigate(activeTab.id, targetUrl)}
            onReload={() => reloadTab(activeTab.id)}
            onOpenExternal={handleOpenExternal}
            onRemoveBookmark={removeBookmark}
            onRemoveHistory={removeHistoryEntry}
            onClearHistory={clearHistory}
          />
        ) : (
          <div
            ref={slotRef}
            className={`ms-browser-device-slot ${deviceEnabled ? 'is-device-mode' : ''} ${
              !deviceEnabled && isNormalMagnified ? 'is-scaled-slot' : ''
            }`}
            style={
              deviceEnabled
                ? { width: scaledSlotW, height: scaledSlotH }
                : isNormalMagnified
                  ? { width: normalSlotW, height: normalSlotH }
                  : undefined
            }
          >
            <div
              className={`ms-browser-device-frame ${deviceEnabled ? 'is-device-mode' : ''} ${
                !deviceEnabled && isNormalMagnified ? 'is-scaled-frame' : ''
              } ${deviceEnabled && showDeviceFrame ? 'has-border' : ''} ${
                isScrubbing ? 'is-scrubbing' : ''
              }`}
              style={
                deviceEnabled
                  ? {
                      width: deviceW,
                      height: deviceH,
                      transform: `scale(${effectiveDeviceScale})`,
                      transformOrigin: 'top left',
                    }
                  : isNormalMagnified
                    ? {
                        width: stageSize.width,
                        height: stageSize.height,
                        transform: `scale(${normalScale})`,
                        transformOrigin: 'top left',
                      }
                    : undefined
              }
            >
              <iframe
                key={activeTab.id}
                ref={iframeRef}
                title={activeTab.title || 'Mono Browser'}
                className={`ms-browser-iframe ${pageBg} ${forceDark ? 'force-dark' : ''}`}
                onLoad={() => {
                  setTabMeta(activeTab.id, { loading: false, progress: 100 });
                  const nonceMatch = activeTab.virtualHtml?.match(/var NONCE = "([^"]+)"/);
                  const nonce = nonceMatch?.[1] || `mb_${activeTab.id}`;
                  injectMonoBridgeIntoFrame(iframeRef.current, nonce, activeTab.id);
                  if (!sugerLoadingSnapshotRef.current && useBrowserStore.getState().devtoolsOpen) {
                    void syncSugerDevtools(true);
                  }
                }}
                onError={() =>
                  setTabError(activeTab.id, {
                    code: 'FRAME_ERROR',
                    title: t('Page failed to load'),
                    description: t('The server may be offline or blocks embedded viewing.'),
                    url: activeTab.url,
                  })
                }
              />
            </div>
          </div>
        )}
      </div>

      <BrowserMenu
        open={menuOpen}
        tab={activeTab}
        history={globalHistory}
        bookmarks={bookmarks}
        pinchZoom={pinchZoomEnabled}
        doubleTapZoom={doubleTapZoomEnabled}
        fullscreen={fullscreen}
        overlayOpen={overlay.open}
        overlayOpacity={overlay.opacity}
        menuStyle={menuStyle}
        onClose={() => setMenuOpen(false)}
        onNewTab={() => newTab()}
        onDuplicateTab={() => duplicateTab(activeTab.id)}
        onNavigate={(u) => navigate(activeTab.id, u)}
        onZoomIn={() => stepZoomWithFocus(1)}
        onZoomOut={() => stepZoomWithFocus(-1)}
        onZoomReset={() => resetZoomWithFocus()}
        onToggleFullscreen={() => {
          const nextFs = !fullscreen;
          if (nextFs && topNavOpen) setTopNavOpen(false);
          setFullscreen(nextFs);
        }}
        onTogglePinchZoom={() => updateSetting('browser.pinchZoom', !pinchZoomEnabled)}
        onToggleDoubleTapZoom={() => updateSetting('browser.doubleTapZoom', !doubleTapZoomEnabled)}
        onPrint={() => engineRef.current?.print()}
        onOpenFind={() => setFindState(activeTab.id, { open: true })}
        onToggleDevtools={() => handleToggleSugerDevtools()}
        onToggleDeviceMode={() => handleSetDeviceModeEnabled(!deviceEnabled)}
        onViewSource={() => void handleViewSource()}
        onOpenServerRoot={() => {
          const root = getServerRootUrl(activeTab.url);
          if (root) navigate(activeTab.id, root);
        }}
        onCopyUrl={() => void handleCopyUrl()}
        onOpenExternal={() => handleOpenExternal(activeTab.url)}
        onCloseOtherTabs={() => closeOtherTabs(activeTab.id)}
        onCloseCurrentTab={() => {
          if (tabs.length === 1) handleCloseBrowser();
          else closeTab(activeTab.id);
        }}
        onSetOverlayOpacity={(val) => setOverlay({ opacity: val })}
        onToggleOverlay={() => {
          const nextOpen = !overlay.open;
          setOverlay({ open: nextOpen });
          if (nextOpen) {
            const tabStore = useTabStore.getState();
            const nonBrowser = tabStore.tabs.find((tb) => tb.type !== 'browser');
            if (nonBrowser) tabStore.setActiveTab(nonBrowser.id);
          } else {
            useTabStore.getState().addTab({
              id: MONO_BROWSER_TAB_ID,
              type: 'browser',
              title: 'Mono Browser',
              icon: 'globe',
              showStatusBar: false,
              showBreadcrumb: false,
            });
          }
        }}
        onOpenSettings={() => void commands.executeCommand('workbench.action.openSettings')}
        onExitBrowser={handleCloseBrowser}
      />
    </div>
  );
};
