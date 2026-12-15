// src/features/browser/store/browserStore.ts
// Zustand store managing Mono Browser tabs, history, bookmarks, zoom, device mode,
// overlay mode, devtools logs/network/DOM, and extension hooks.

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  DEVICE_PRESETS,
  type BrowserBookmark,
  type BrowserConsoleEntry,
  type BrowserDeviceModeState,
  type BrowserDomNode,
  type BrowserErrorAction,
  type BrowserErrorInfo,
  type BrowserHistoryEntry,
  type BrowserHomeWidget,
  type BrowserNetworkEntry,
  type BrowserOpenOptions,
  type BrowserOverlayState,
  type BrowserTab,
  type BrowserDevToolsPanel,
} from '../types';
import { getDisplayHost, getOriginSafe, isInternalBrowserUrl, normalizeBrowserInput } from '../utils/urlUtils';
import { resolveLocalFilePreview } from '../services/localFileResolver';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import {
  buildUrlConfig,
  clampZoom,
  createNonce,
  emitBrowserEvent,
  ensureBrowserWorkspaceTab,
  makeBrowserTab,
  MONO_BROWSER_TAB_ID,
  onBrowserEvent,
  readBrowserSetting,
  syncBrowserContextKeys,
} from './browserStoreHelpers';

export { MONO_BROWSER_TAB_ID, onBrowserEvent };

interface BrowserStoreState {
  tabs: BrowserTab[];
  activeTabId: string | null;
  bookmarks: BrowserBookmark[];
  globalHistory: BrowserHistoryEntry[];
  siteZooms: Record<string, number>;
  overlay: BrowserOverlayState;
  fullscreen: boolean;
  devtoolsOpen: boolean;
  devtoolsPanel: BrowserDevToolsPanel;
  devtoolsHeight: number;
  reloadTokens: Record<string, number>;
  consoleByTab: Record<string, BrowserConsoleEntry[]>;
  networkByTab: Record<string, BrowserNetworkEntry[]>;
  domByTab: Record<string, BrowserDomNode | null>;
  errorActions: BrowserErrorAction[];
  homeWidgets: BrowserHomeWidget[];

  newTab: (opts?: Partial<BrowserOpenOptions>) => BrowserTab;
  openUrl: (input: string | BrowserOpenOptions) => BrowserTab;
  openFile: (filePath: string, opts?: Partial<BrowserOpenOptions>) => Promise<BrowserTab>;
  duplicateTab: (id: string) => BrowserTab | null;
  closeTab: (id: string) => void;
  closeOtherTabs: (keepId: string) => void;
  closeAllTabs: (opts?: { ownedOnly?: string }) => void;
  setActiveTab: (id: string) => void;
  togglePinTab: (id: string) => void;

  navigate: (tabId: string, rawInput: string, virtualHtml?: string, sourceFilePath?: string) => void;
  goBack: (tabId: string) => void;
  goForward: (tabId: string) => void;
  reloadTab: (tabId: string) => void;
  setTabMeta: (tabId: string, patch: Partial<BrowserTab>) => void;
  setTabError: (tabId: string, error: BrowserErrorInfo | undefined) => void;
  setZoom: (tabId: string, zoomPct: number) => void;
  stepZoom: (tabId: string, deltaDir: 1 | -1) => void;
  resetZoom: (tabId: string) => void;

  setFindState: (tabId: string, patch: Partial<BrowserTab['findState']>) => void;
  setDeviceMode: (tabId: string, patch: Partial<BrowserDeviceModeState>) => void;
  selectDevicePreset: (tabId: string, presetId: string) => void;

  toggleBookmark: (url: string, title?: string) => boolean;
  removeBookmark: (id: string) => void;
  isBookmarked: (url: string) => boolean;
  addHistoryEntry: (url: string, title: string, favicon?: string) => void;
  removeHistoryEntry: (id: string) => void;
  clearHistory: () => void;

  setOverlay: (patch: Partial<BrowserOverlayState>) => void;
  setFullscreen: (fullscreen: boolean) => void;
  toggleDevtools: (open?: boolean) => void;
  setDevtoolsPanel: (panel: BrowserDevToolsPanel) => void;
  setDevtoolsHeight: (height: number) => void;
  pushConsoleEntry: (tabId: string, entry: Omit<BrowserConsoleEntry, 'id'>) => void;
  clearConsole: (tabId: string) => void;
  pushNetworkEntry: (tabId: string, entry: Omit<BrowserNetworkEntry, 'id'>) => void;
  clearNetwork: (tabId: string) => void;
  setDomSnapshot: (tabId: string, tree: BrowserDomNode | null) => void;

  registerErrorAction: (action: BrowserErrorAction) => () => void;
  registerHomeWidget: (widget: BrowserHomeWidget) => () => void;
}

export const useBrowserStore = create<BrowserStoreState>()(
  persist(
    (set, get) => ({
      tabs: [],
      activeTabId: null,
      bookmarks: [],
      globalHistory: [],
      siteZooms: {},
      overlay: { open: false, opacity: 0.92, x: 16, y: 56, width: 390, height: 560, clickThrough: false },
      fullscreen: false,
      devtoolsOpen: false,
      devtoolsPanel: 'console',
      devtoolsHeight: 220,
      reloadTokens: {},
      consoleByTab: {},
      networkByTab: {},
      domByTab: {},
      errorActions: [],
      homeWidgets: [],

      newTab: (opts) => {
        const mode = readBrowserSetting<string>('browser.newTab.page', 'speedDial');
        const home = readBrowserSetting<string>('browser.homePage', 'mono://newtab');
        const active = get().tabs.find((t) => t.id === get().activeTabId);
        let defaultUrl = 'mono://newtab';
        if (mode === 'home') defaultUrl = home || 'mono://newtab';
        else if (mode === 'blank') defaultUrl = 'about:blank';
        else if (mode === 'lastUrl' && active?.url) defaultUrl = active.url;

        const tab = makeBrowserTab({ ...opts, url: opts?.url ?? defaultUrl, siteZooms: get().siteZooms });
        set((s) => {
          const next = { tabs: [...s.tabs, tab], activeTabId: tab.id };
          syncBrowserContextKeys({ ...s, ...next });
          return next;
        });
        emitBrowserEvent('open', tab);
        return tab;
      },

      openUrl: (input) => {
        const opts: BrowserOpenOptions = typeof input === 'string' ? { url: input } : input;
        const normalizedUrl = normalizeBrowserInput(opts.url, buildUrlConfig());
        const state = get();
        const reuseSetting = opts.reuse ?? readBrowserSetting<string>('browser.reuseTab', 'sameOrigin');
        const targetOrigin = getOriginSafe(normalizedUrl);

        let reused: BrowserTab | undefined = opts.id ? state.tabs.find((t) => t.id === opts.id) : undefined;
        if (!reused && reuseSetting !== false && reuseSetting !== 'never') {
          if (reuseSetting === true || reuseSetting === 'sameOrigin') {
            reused = state.tabs.find((t) => targetOrigin && getOriginSafe(t.url) === targetOrigin);
          } else if (reuseSetting === 'sameExtension' && opts.createdBy) {
            reused = state.tabs.find((t) => t.createdBy === opts.createdBy);
          }
        }

        const location = opts.location ?? readBrowserSetting<string>('browser.openLocation', 'tab');
        if (location === 'overlay') {
          get().setOverlay({ open: true, opacity: Number(readBrowserSetting<number>('browser.overlay.opacity', 0.9)) || 0.9 });
        } else if (location !== 'external') {
          ensureBrowserWorkspaceTab(opts.focus !== false);
        }

        if (reused) {
          get().navigate(reused.id, normalizedUrl, undefined, opts.sourceFilePath);
          if (opts.title) get().setTabMeta(reused.id, { title: opts.title });
          if (opts.zoom !== undefined) get().setZoom(reused.id, opts.zoom);
          if (opts.focus !== false) set({ activeTabId: reused.id });
          return get().tabs.find((t) => t.id === reused!.id) ?? reused;
        }

        const created = makeBrowserTab({ ...opts, url: normalizedUrl, siteZooms: state.siteZooms });
        set((s) => {
          const next = {
            tabs: [...s.tabs, created],
            activeTabId: opts.focus === false && s.activeTabId ? s.activeTabId : created.id,
          };
          syncBrowserContextKeys({ ...s, ...next });
          return next;
        });
        if (!isInternalBrowserUrl(normalizedUrl)) get().addHistoryEntry(normalizedUrl, created.title);
        emitBrowserEvent('open', created);
        return created;
      },

      openFile: async (filePath, opts) => {
        const state = get();
        const reuseSingle = readBrowserSetting<boolean>('browser.preview.reuseSingleTab', true);
        const existing =
          state.tabs.find((t) => t.sourceFilePath === filePath) ||
          (reuseSingle ? state.tabs.find((t) => Boolean(t.sourceFilePath)) : undefined);
        const targetTabId = existing?.id || opts?.id || `btab_file_${Date.now()}`;
        const resolved = await resolveLocalFilePreview(filePath, {
          mode: readBrowserSetting<'auto' | 'liveServer' | 'virtual' | 'file'>('browser.preview.fileServing', 'auto'),
          workspacePath: useExplorerStore.getState().workspacePath,
          nonce: createNonce(),
          tabId: targetTabId,
        });

        const location = opts?.location ?? readBrowserSetting<string>('browser.openLocation', 'tab');
        if (location === 'overlay') {
          get().setOverlay({ open: true, opacity: Number(readBrowserSetting<number>('browser.overlay.opacity', 0.9)) || 0.9 });
        } else {
          ensureBrowserWorkspaceTab(opts?.focus !== false);
        }

        if (existing) {
          get().navigate(existing.id, resolved.url, resolved.virtualHtml, filePath);
          get().setTabMeta(existing.id, { title: resolved.title, sourceFilePath: filePath });
          if (opts?.focus !== false) set({ activeTabId: existing.id });
          return get().tabs.find((t) => t.id === existing.id) ?? existing;
        }

        const tab = makeBrowserTab({
          ...opts,
          id: targetTabId,
          url: resolved.url,
          title: opts?.title || resolved.title,
          sourceFilePath: filePath,
          siteZooms: get().siteZooms,
        });
        tab.virtualHtml = resolved.virtualHtml;
        tab.loading = false;
        tab.progress = 100;

        set((s) => {
          const next = {
            tabs: [...s.tabs, tab],
            activeTabId: opts?.focus === false && s.activeTabId ? s.activeTabId : tab.id,
          };
          syncBrowserContextKeys({ ...s, ...next });
          return next;
        });
        emitBrowserEvent('open', tab);
        return tab;
      },

      duplicateTab: (id) => {
        const src = get().tabs.find((t) => t.id === id);
        if (!src) return null;
        return get().newTab({ url: src.url, title: src.title, zoom: src.zoom, sourceFilePath: src.sourceFilePath, createdBy: src.createdBy });
      },

      closeTab: (id) => {
        const state = get();
        const idx = state.tabs.findIndex((t) => t.id === id);
        if (idx === -1) return;
        const remaining = state.tabs.filter((t) => t.id !== id);
        const nextActive = state.activeTabId === id ? (remaining[Math.min(idx, remaining.length - 1)]?.id ?? null) : state.activeTabId;
        const nextConsole = { ...state.consoleByTab };
        const nextNetwork = { ...state.networkByTab };
        const nextDom = { ...state.domByTab };
        delete nextConsole[id];
        delete nextNetwork[id];
        delete nextDom[id];
        set((s) => {
          const next = { tabs: remaining, activeTabId: nextActive, consoleByTab: nextConsole, networkByTab: nextNetwork, domByTab: nextDom };
          syncBrowserContextKeys({ ...s, ...next });
          return next;
        });
        emitBrowserEvent('close', id);
      },

      closeOtherTabs: (keepId) => {
        get().tabs.filter((t) => t.id !== keepId && !t.pinned).forEach((t) => get().closeTab(t.id));
      },

      closeAllTabs: (opts) => {
        const targets = opts?.ownedOnly ? get().tabs.filter((t) => t.createdBy === opts.ownedOnly) : [...get().tabs];
        targets.forEach((t) => get().closeTab(t.id));
      },

      setActiveTab: (id) => {
        if (get().tabs.some((t) => t.id === id)) set({ activeTabId: id });
      },

      togglePinTab: (id) => {
        set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, pinned: !t.pinned } : t)) }));
      },

      navigate: (tabId, rawInput, virtualHtml, sourceFilePath) => {
        const normalizedUrl = normalizeBrowserInput(rawInput, buildUrlConfig());
        const origin = getOriginSafe(normalizedUrl);
        const rememberPerSite = readBrowserSetting<boolean>('browser.zoom.rememberPerSite', true);
        const savedZoom = rememberPerSite && origin ? get().siteZooms[origin] : undefined;

        set((s) => ({
          tabs: s.tabs.map((t) => {
            if (t.id !== tabId) return t;
            const trimmedHistory = t.history.slice(0, t.historyIndex + 1);
            const nextTitle = getDisplayHost(normalizedUrl);
            const shouldPush = trimmedHistory[trimmedHistory.length - 1]?.url !== normalizedUrl;
            const nextHistory = shouldPush ? [...trimmedHistory, { url: normalizedUrl, title: nextTitle, ts: Date.now() }] : trimmedHistory;
            const nextIndex = nextHistory.length - 1;
            return {
              ...t,
              url: normalizedUrl,
              title: nextTitle,
              virtualHtml: virtualHtml !== undefined ? virtualHtml : undefined,
              sourceFilePath: sourceFilePath !== undefined ? sourceFilePath : (virtualHtml !== undefined ? t.sourceFilePath : undefined),
              loading: !isInternalBrowserUrl(normalizedUrl) && virtualHtml === undefined,
              progress: isInternalBrowserUrl(normalizedUrl) ? 100 : 22,
              history: nextHistory,
              historyIndex: nextIndex,
              canGoBack: nextIndex > 0,
              canGoForward: false,
              errorPage: undefined,
              zoom: savedZoom ?? t.zoom,
              lastLoadedAt: Date.now(),
            };
          }),
        }));
        if (!isInternalBrowserUrl(normalizedUrl)) get().addHistoryEntry(normalizedUrl, getDisplayHost(normalizedUrl));
        emitBrowserEvent('navigate', tabId, normalizedUrl);
      },

      goBack: (tabId) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab || tab.historyIndex <= 0) return;
        const nextIdx = tab.historyIndex - 1;
        const target = tab.history[nextIdx];
        if (!target) return;
        set((s) => ({
          tabs: s.tabs.map((t) =>
            t.id !== tabId ? t : {
              ...t,
              url: target.url,
              title: target.title || getDisplayHost(target.url),
              historyIndex: nextIdx,
              canGoBack: nextIdx > 0,
              canGoForward: nextIdx < t.history.length - 1,
              errorPage: undefined,
              loading: !isInternalBrowserUrl(target.url),
              progress: isInternalBrowserUrl(target.url) ? 100 : 25,
            },
          ),
        }));
        emitBrowserEvent('navigate', tabId, target.url);
      },

      goForward: (tabId) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab || tab.historyIndex >= tab.history.length - 1) return;
        const nextIdx = tab.historyIndex + 1;
        const target = tab.history[nextIdx];
        if (!target) return;
        set((s) => ({
          tabs: s.tabs.map((t) =>
            t.id !== tabId ? t : {
              ...t,
              url: target.url,
              title: target.title || getDisplayHost(target.url),
              historyIndex: nextIdx,
              canGoBack: nextIdx > 0,
              canGoForward: nextIdx < t.history.length - 1,
              errorPage: undefined,
              loading: !isInternalBrowserUrl(target.url),
              progress: isInternalBrowserUrl(target.url) ? 100 : 25,
            },
          ),
        }));
        emitBrowserEvent('navigate', tabId, target.url);
      },

      reloadTab: (tabId) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) return;
        if (tab.sourceFilePath) {
          void get().openFile(tab.sourceFilePath, { id: tab.id, focus: false });
          return;
        }
        set((s) => ({
          reloadTokens: { ...s.reloadTokens, [tabId]: (s.reloadTokens[tabId] || 0) + 1 },
          tabs: s.tabs.map((t) =>
            t.id !== tabId ? t : { ...t, loading: !isInternalBrowserUrl(t.url), progress: isInternalBrowserUrl(t.url) ? 100 : 20, errorPage: undefined },
          ),
        }));
      },

      setTabMeta: (tabId, patch) => {
        set((s) => ({
          tabs: s.tabs.map((t) => {
            if (t.id !== tabId) return t;
            const updated = { ...t, ...patch };
            if (patch.title && updated.history[updated.historyIndex]) {
              const nextHist = [...updated.history];
              nextHist[updated.historyIndex] = { ...nextHist[updated.historyIndex], title: patch.title };
              updated.history = nextHist;
            }
            return updated;
          }),
        }));
        if (patch.title) emitBrowserEvent('title', tabId, patch.title);
        if (patch.loading === false) {
          const tab = get().tabs.find((t) => t.id === tabId);
          if (tab) emitBrowserEvent('load', tabId, tab.url);
        }
      },

      setTabError: (tabId, error) => {
        set((s) => ({
          tabs: s.tabs.map((t) => (t.id !== tabId ? t : { ...t, loading: false, progress: 100, errorPage: error })),
        }));
      },

      setZoom: (tabId, zoomPct) => {
        const clamped = clampZoom(zoomPct);
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) return;
        if (tab.deviceMode.enabled) {
          set((s) => ({
            tabs: s.tabs.map((t) =>
              t.id === tabId ? { ...t, deviceMode: { ...t.deviceMode, deviceZoom: clamped } } : t,
            ),
          }));
          return;
        }
        const origin = getOriginSafe(tab.url);
        const rememberPerSite = readBrowserSetting<boolean>('browser.zoom.rememberPerSite', true);
        set((s) => ({
          tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, zoom: clamped } : t)),
          siteZooms: rememberPerSite && origin ? { ...s.siteZooms, [origin]: clamped } : s.siteZooms,
        }));
      },

      stepZoom: (tabId, deltaDir) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) return;
        const step = Number(readBrowserSetting<number>('browser.zoom.step', 10)) || 10;
        const baseZoom = tab.deviceMode.enabled ? (tab.deviceMode.deviceZoom ?? 100) : tab.zoom;
        get().setZoom(tabId, baseZoom + deltaDir * step);
      },

      resetZoom: (tabId) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (tab?.deviceMode.enabled) {
          get().setZoom(tabId, 100);
          return;
        }
        get().setZoom(tabId, Number(readBrowserSetting<number>('browser.zoom.default', 100)) || 100);
      },

      setFindState: (tabId, patch) => {
        set((s) => ({
          tabs: s.tabs.map((t) => (t.id !== tabId ? t : { ...t, findState: { ...t.findState, ...patch } })),
        }));
      },

      setDeviceMode: (tabId, patch) => {
        set((s) => ({
          tabs: s.tabs.map((t) => {
            if (t.id !== tabId) return t;
            const nextEnabled = patch.enabled ?? t.deviceMode.enabled;
            const enteringDeviceMode = patch.enabled === true && !t.deviceMode.enabled;
            return {
              ...t,
              deviceMode: {
                ...t.deviceMode,
                ...patch,
                deviceZoom:
                  patch.deviceZoom !== undefined
                    ? clampZoom(patch.deviceZoom)
                    : enteringDeviceMode || (nextEnabled && t.deviceMode.deviceZoom === undefined)
                      ? 100
                      : t.deviceMode.deviceZoom,
              },
            };
          }),
        }));
      },

      selectDevicePreset: (tabId, presetId) => {
        const preset = DEVICE_PRESETS.find((p) => p.id === presetId);
        if (!preset) return;
        get().setDeviceMode(tabId, {
          enabled: true,
          presetId: preset.id,
          width: preset.width,
          height: preset.height,
          dpr: preset.dpr,
          userAgent: preset.userAgent,
          rotated: false,
          deviceZoom: 100,
        });
      },

      toggleBookmark: (url, title) => {
        const existing = get().bookmarks.find((b) => b.url === url);
        if (existing) {
          set((s) => ({ bookmarks: s.bookmarks.filter((b) => b.id !== existing.id) }));
          return false;
        }
        const entry: BrowserBookmark = {
          id: `bm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          url,
          title: title || getDisplayHost(url),
          createdAt: Date.now(),
          scope: 'user',
        };
        set((s) => ({ bookmarks: [entry, ...s.bookmarks] }));
        return true;
      },

      removeBookmark: (id) => set((s) => ({ bookmarks: s.bookmarks.filter((b) => b.id !== id) })),
      isBookmarked: (url) => get().bookmarks.some((b) => b.url === url),

      addHistoryEntry: (url, title, favicon) => {
        if (!readBrowserSetting<boolean>('browser.history.enabled', true) || isInternalBrowserUrl(url)) return;
        if (readBrowserSetting<boolean>('browser.history.skipLocalhost', false) && /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(url)) return;
        const maxEntries = Number(readBrowserSetting<number>('browser.history.maxEntries', 5000)) || 5000;
        const entry: BrowserHistoryEntry = {
          id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          url,
          title: title || getDisplayHost(url),
          favicon,
          visitedAt: Date.now(),
        };
        set((s) => ({ globalHistory: [entry, ...s.globalHistory.filter((h) => h.url !== url)].slice(0, maxEntries) }));
      },

      removeHistoryEntry: (id) => set((s) => ({ globalHistory: s.globalHistory.filter((h) => h.id !== id) })),
      clearHistory: () => set({ globalHistory: [] }),

      setOverlay: (patch) => {
        set((s) => {
          const nextOverlay = {
            ...s.overlay,
            ...patch,
            opacity: patch.opacity !== undefined ? Math.max(0.1, Math.min(1, patch.opacity)) : s.overlay.opacity,
          };
          syncBrowserContextKeys({ ...s, overlay: nextOverlay });
          return { overlay: nextOverlay };
        });
      },

      setFullscreen: (fullscreen) => set({ fullscreen }),

      toggleDevtools: (open) => {
        set((s) => {
          const nextOpen = open !== undefined ? open : !s.devtoolsOpen;
          syncBrowserContextKeys({ ...s, devtoolsOpen: nextOpen });
          return { devtoolsOpen: nextOpen };
        });
      },

      setDevtoolsPanel: (devtoolsPanel) => set({ devtoolsPanel }),
      setDevtoolsHeight: (devtoolsHeight) => set({ devtoolsHeight: Math.max(120, Math.min(520, devtoolsHeight)) }),

      pushConsoleEntry: (tabId, entry) => {
        const full: BrowserConsoleEntry = { ...entry, id: `con_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` };
        set((s) => {
          const autoOpen = entry.level === 'error' && readBrowserSetting<boolean>('browser.devtools.openOnError', false);
          return {
            consoleByTab: { ...s.consoleByTab, [tabId]: [...(s.consoleByTab[tabId] || []), full].slice(-400) },
            devtoolsOpen: autoOpen ? true : s.devtoolsOpen,
          };
        });
        emitBrowserEvent('console', tabId, full);
      },

      clearConsole: (tabId) => set((s) => ({ consoleByTab: { ...s.consoleByTab, [tabId]: [] } })),

      pushNetworkEntry: (tabId, entry) => {
        const maxNet = Number(readBrowserSetting<number>('browser.devtools.network.maxEntries', 1000)) || 1000;
        const full: BrowserNetworkEntry = { ...entry, id: `net_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` };
        set((s) => ({ networkByTab: { ...s.networkByTab, [tabId]: [...(s.networkByTab[tabId] || []), full].slice(-maxNet) } }));
      },

      clearNetwork: (tabId) => set((s) => ({ networkByTab: { ...s.networkByTab, [tabId]: [] } })),
      setDomSnapshot: (tabId, tree) => set((s) => ({ domByTab: { ...s.domByTab, [tabId]: tree } })),

      registerErrorAction: (action) => {
        set((s) => ({ errorActions: [...s.errorActions.filter((a) => a.id !== action.id), action] }));
        return () => set((s) => ({ errorActions: s.errorActions.filter((a) => a.id !== action.id) }));
      },

      registerHomeWidget: (widget) => {
        set((s) => ({ homeWidgets: [...s.homeWidgets.filter((w) => w.id !== widget.id), widget] }));
        return () => set((s) => ({ homeWidgets: s.homeWidgets.filter((w) => w.id !== widget.id) }));
      },
    }),
    {
      name: 'ms-mono-browser-storage-v1',
      partialize: (state) => ({
        tabs: state.tabs.map((t) => ({ ...t, virtualHtml: undefined, loading: false, progress: 100 })),
        activeTabId: state.activeTabId,
        bookmarks: state.bookmarks,
        globalHistory: state.globalHistory.slice(0, 500),
        siteZooms: state.siteZooms,
        overlay: { ...state.overlay, open: false },
      }),
    },
  ),
);
