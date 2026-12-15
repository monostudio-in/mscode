// src/features/browser/components/BrowserView.tsx

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '@/core/l10n';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { fs } from '@/core/fileSystem';
import { toast } from '@/store/toastStore';
import { useTabStore } from '@/store/tabStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { MONO_BROWSER_TAB_ID, useBrowserStore } from '../store/browserStore';
import { IframeEngine } from '../engine/iframeEngine';
import { getServerRootUrl, isInternalBrowserUrl } from '../utils/urlUtils';
import {
  hideSugerDevtools,
  openSugerDevtools,
  setSugerTheme,
  type SugerTheme,
} from '../services/sugerDevtools';
import { BrowserTabStrip } from './BrowserTabStrip';
import { BrowserToolbar } from './BrowserToolbar';
import { BrowserFindBar } from './BrowserFindBar';
import { BrowserDeviceBar } from './BrowserDeviceBar';
import { BrowserMenu } from './BrowserMenu';
import { BrowserInternalPages } from './BrowserInternalPages';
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

interface BrowserViewProps {
  tabId?: string;
  isOverlay?: boolean;
}

export const BrowserView: React.FC<BrowserViewProps> = ({ isOverlay = false }) => {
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

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const engineRef = useRef<IframeEngine | null>(null);
  const addressInputRef = useRef<HTMLInputElement | null>(null);
  const pinchDistRef = useRef<number | null>(null);
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Ensure at least one browser tab exists whenever BrowserView mounts
  useEffect(() => {
    if (tabs.length === 0) {
      newTab();
    }
  }, [tabs.length, newTab]);

  // Track stage dimensions continuously for fit-to-viewport Device Mode scaling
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
  const activeTabErrorPage = activeTab?.errorPage;
  const activeTabZoom = activeTab?.zoom ?? 100;
  const activeTabDeviceEnabled = Boolean(activeTab?.deviceMode.enabled);

  // Restore topNavOpen cleanly if active tab changes or deviceMode disables externally
  useEffect(() => {
    if (!activeTabDeviceEnabled && topNavBeforeDeviceRef.current !== null) {
      setTopNavOpen(topNavBeforeDeviceRef.current);
      topNavBeforeDeviceRef.current = null;
    }
  }, [activeTabDeviceEnabled]);

  const handleSetDeviceModeEnabled = useCallback(
    (enabled: boolean) => {
      if (!activeTabIdVal) return;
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

  // Sync Suger DevTool visibility & theme inside active iframe
  const syncSugerDevtools = useCallback(
    async (open: boolean) => {
      if (!open) {
        hideSugerDevtools(iframeRef.current);
        return;
      }
      if (!activeTabUrl || isInternalBrowserUrl(activeTabUrl) || activeTabErrorPage) {
        toast.info(t('Open a web page or HTML preview to inspect'));
        toggleDevtools(false);
        return;
      }
      const result = await openSugerDevtools(iframeRef.current, sugerTheme);
      if (!result.ok) {
        if (result.reason === 'cross-origin') {
          toast.info(t('Developer tools cannot attach to cross-origin external pages'));
        } else {
          toast.error(t('Failed to load Suger DevTool'));
        }
        toggleDevtools(false);
      }
    },
    [activeTabUrl, activeTabErrorPage, sugerTheme, toggleDevtools],
  );

  useEffect(() => {
    void syncSugerDevtools(devtoolsOpen);
  }, [devtoolsOpen, syncSugerDevtools]);

  const handleToggleSugerDevtools = useCallback(
    (explicitOpen?: boolean) => {
      const next = explicitOpen !== undefined ? explicitOpen : !devtoolsOpen;
      toggleDevtools(next);
    },
    [devtoolsOpen, toggleDevtools],
  );

  useEffect(() => {
    if (devtoolsOpen) {
      setSugerTheme(iframeRef.current, sugerTheme);
    }
  }, [devtoolsOpen, sugerTheme]);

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
    engine.setZoom(currentTab?.deviceMode.enabled ? 100 : (currentTab?.zoom ?? 100));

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
  // In Device Mode the iframe internal scale stays 100% while the outer frame scales smoothly.
  useEffect(() => {
    if (activeTabIdVal && engineRef.current) {
      engineRef.current.setZoom(activeTabDeviceEnabled ? 100 : activeTabZoom);
    }
  }, [activeTabZoom, activeTabDeviceEnabled, activeTabIdVal]);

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

  if (!activeTab) return null;

  const isInternal = isInternalBrowserUrl(activeTab.url) || Boolean(activeTab.errorPage);
  const deviceEnabled = activeTab.deviceMode.enabled;
  const effectiveTopNavOpen = topNavOpen && !deviceEnabled;

  const deviceW = activeTab.deviceMode.rotated ? activeTab.deviceMode.height : activeTab.deviceMode.width;
  const deviceH = activeTab.deviceMode.rotated ? activeTab.deviceMode.width : activeTab.deviceMode.height;
  const fitScale = computeDeviceFitScale(stageSize.width, stageSize.height, deviceW, deviceH, 24);
  const deviceZoomPct = activeTab.deviceMode.deviceZoom ?? 100;
  const effectiveDeviceScale = fitScale * (deviceZoomPct / 100);
  const scaledSlotW = Math.max(40, Math.round(deviceW * effectiveDeviceScale));
  const scaledSlotH = Math.max(40, Math.round(deviceH * effectiveDeviceScale));

  return (
    <div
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
          stepZoom(activeTab.id, 1);
        } else if (mod && k === '-') {
          e.preventDefault();
          stepZoom(activeTab.id, -1);
        } else if (mod && k === '0') {
          e.preventDefault();
          resetZoom(activeTab.id);
        } else if (e.key === 'F12') {
          e.preventDefault();
          handleToggleSugerDevtools();
        } else if (e.key === 'Escape' && activeTab.findState.open) {
          engineRef.current?.clearFind();
          setFindState(activeTab.id, { open: false, query: '', matchCount: 0, activeIndex: 0 });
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
        onToggleFullscreen={() => setFullscreen(!fullscreen)}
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
        onTouchStart={(e) => {
          if (!pinchZoomEnabled || e.touches.length !== 2) return;
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          pinchDistRef.current = Math.hypot(dx, dy);
        }}
        onTouchMove={(e) => {
          if (!pinchZoomEnabled || e.touches.length !== 2 || pinchDistRef.current === null) return;
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          const dist = Math.hypot(dx, dy);
          const delta = dist - pinchDistRef.current;
          if (Math.abs(delta) > 22) {
            const currentZoom = activeTab.deviceMode.enabled
              ? (activeTab.deviceMode.deviceZoom ?? 100)
              : activeTab.zoom;
            setZoom(activeTab.id, currentZoom + (delta > 0 ? 5 : -5));
            pinchDistRef.current = dist;
          }
        }}
        onTouchEnd={() => {
          pinchDistRef.current = null;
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
            className={`ms-browser-device-slot ${deviceEnabled ? 'is-device-mode' : ''}`}
            style={deviceEnabled ? { width: scaledSlotW, height: scaledSlotH } : undefined}
          >
            <div
              className={`ms-browser-device-frame ${deviceEnabled ? 'is-device-mode' : ''} ${
                deviceEnabled && showDeviceFrame ? 'has-border' : ''
              }`}
              style={
                deviceEnabled
                  ? {
                      width: deviceW,
                      height: deviceH,
                      transform: `scale(${effectiveDeviceScale})`,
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
                  if (useBrowserStore.getState().devtoolsOpen) {
                    void openSugerDevtools(iframeRef.current, sugerTheme);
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
        fullscreen={fullscreen}
        overlayOpen={overlay.open}
        overlayOpacity={overlay.opacity}
        menuStyle={menuStyle}
        onClose={() => setMenuOpen(false)}
        onNewTab={() => newTab()}
        onDuplicateTab={() => duplicateTab(activeTab.id)}
        onNavigate={(u) => navigate(activeTab.id, u)}
        onZoomIn={() => stepZoom(activeTab.id, 1)}
        onZoomOut={() => stepZoom(activeTab.id, -1)}
        onZoomReset={() => resetZoom(activeTab.id)}
        onToggleFullscreen={() => setFullscreen(!fullscreen)}
        onTogglePinchZoom={() => updateSetting('browser.pinchZoom', !pinchZoomEnabled)}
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
