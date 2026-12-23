// src/features/browser/store/browserStoreHelpers.ts
// Event bus and pure helpers extracted from browserStore so every file stays well under 600 lines.

import {
  DEFAULT_DEVICE_MODE,
  DEFAULT_FIND_STATE,
  DEVICE_PRESETS,
  type BrowserConsoleEntry,
  type BrowserDeviceModeState,
  type BrowserOpenOptions,
  type BrowserOverlayState,
  type BrowserTab,
} from '../types';
import { getDisplayHost, getOriginSafe, isInternalBrowserUrl, normalizeBrowserInput } from '../utils/urlUtils';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useTabStore } from '@/store/tabStore';
import { contextKeyService } from '@/core/keybindings/contextKeyService';

export const MONO_BROWSER_TAB_ID = 'mono-browser-workspace-tab';

type BrowserEventMap = {
  open: (tab: BrowserTab) => void;
  close: (id: string) => void;
  navigate: (id: string, url: string) => void;
  title: (id: string, title: string) => void;
  load: (id: string, url: string) => void;
  console: (id: string, entry: BrowserConsoleEntry) => void;
};

const listeners: { [K in keyof BrowserEventMap]: Set<BrowserEventMap[K]> } = {
  open: new Set(),
  close: new Set(),
  navigate: new Set(),
  title: new Set(),
  load: new Set(),
  console: new Set(),
};

export function onBrowserEvent<K extends keyof BrowserEventMap>(
  event: K,
  cb: BrowserEventMap[K],
): () => void {
  listeners[event].add(cb);
  return () => {
    listeners[event].delete(cb);
  };
}

export function emitBrowserEvent<K extends keyof BrowserEventMap>(
  event: K,
  ...args: Parameters<BrowserEventMap[K]>
): void {
  listeners[event].forEach((cb) => {
    try {
      (cb as (...a: unknown[]) => void)(...args);
    } catch {
      /* isolate listener errors */
    }
  });
}

export function readBrowserSetting<T>(key: string, fallback: T): T {
  const val = useSettingsStore.getState().settings[key];
  return val === undefined ? fallback : (val as T);
}

export function clampZoom(pct: number): number {
  const min = Number(readBrowserSetting('browser.zoom.min', 25)) || 25;
  const max = Number(readBrowserSetting('browser.zoom.max', 500)) || 500;
  return Math.max(min, Math.min(max, Math.round(pct)));
}

export function createNonce(): string {
  return `mb_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
}

export function syncBrowserContextKeys(state: {
  tabs: BrowserTab[];
  devtoolsOpen: boolean;
  overlay: BrowserOverlayState;
}): void {
  contextKeyService.setContext('browserTabCount', state.tabs.length);
  contextKeyService.setContext('browserDevtoolsOpen', state.devtoolsOpen);
  contextKeyService.setContext('browserOverlayActive', state.overlay.open);
}

export function ensureBrowserWorkspaceTab(focus = true): void {
  const tabStore = useTabStore.getState();
  const existing = tabStore.tabs.find((t) => t.id === MONO_BROWSER_TAB_ID || t.type === 'browser');
  if (existing) {
    if (focus) {
      tabStore.addTab({ ...existing });
    }
    return;
  }
  tabStore.addTab(
    {
      id: MONO_BROWSER_TAB_ID,
      type: 'browser',
      title: 'Mono Browser',
      icon: 'globe',
      showStatusBar: false,
      showBreadcrumb: false,
    },
    focus ? undefined : { preserveFocus: true },
  );
}

export function resolveInitialDeviceMode(input?: Partial<BrowserDeviceModeState> | string): BrowserDeviceModeState {
  const defaultPresetId = readBrowserSetting<string>('browser.device.default', 'pixel-7');
  const basePreset = DEVICE_PRESETS.find((p) => p.id === defaultPresetId) ?? DEVICE_PRESETS[0];
  const base: BrowserDeviceModeState = {
    ...DEFAULT_DEVICE_MODE,
    presetId: basePreset.id,
    width: basePreset.width,
    height: basePreset.height,
    dpr: basePreset.dpr,
    userAgent: basePreset.userAgent,
  };
  if (!input) return base;
  if (typeof input === 'string') {
    const found = DEVICE_PRESETS.find((p) => p.id === input);
    if (!found) return { ...base, enabled: true };
    return {
      enabled: true,
      presetId: found.id,
      width: found.width,
      height: found.height,
      dpr: found.dpr,
      userAgent: found.userAgent,
      rotated: false,
      deviceZoom: 100,
    };
  }
  return { ...base, ...input, deviceZoom: input.deviceZoom ?? 100, enabled: input.enabled ?? true };
}

export function buildUrlConfig() {
  return {
    searchEngine: readBrowserSetting<string>('browser.searchEngine', 'google'),
    customSearchUrl: readBrowserSetting<string>('browser.searchEngine.custom', ''),
    defaultProtocol: readBrowserSetting<string>('browser.defaultProtocol', 'https'),
    localhostAsHttp: readBrowserSetting<boolean>('browser.localhostAsHttp', true),
    allowedSchemes: readBrowserSetting<string[]>('browser.security.allowedSchemes', [
      'http', 'https', 'file', 'mono', 'about', 'data', 'blob',
    ]),
  };
}

export function makeBrowserTab(
  opts: Partial<BrowserOpenOptions> & { url: string; siteZooms: Record<string, number> },
): BrowserTab {
  const id = opts.id || `btab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const normalizedUrl = normalizeBrowserInput(opts.url, buildUrlConfig());
  const origin = getOriginSafe(normalizedUrl);
  const rememberPerSite = readBrowserSetting<boolean>('browser.zoom.rememberPerSite', true);
  const defaultZoom = Number(readBrowserSetting<number>('browser.zoom.default', 100)) || 100;
  const zoom = clampZoom(
    opts.zoom ?? (rememberPerSite && origin && opts.siteZooms[origin] ? opts.siteZooms[origin] : defaultZoom),
  );
  const title = opts.title || getDisplayHost(normalizedUrl);

  return {
    id,
    url: normalizedUrl,
    title,
    loading: !isInternalBrowserUrl(normalizedUrl),
    progress: isInternalBrowserUrl(normalizedUrl) ? 100 : 18,
    canGoBack: false,
    canGoForward: false,
    zoom,
    deviceMode: resolveInitialDeviceMode(opts.deviceMode),
    pinned: false,
    muted: false,
    history: [{ url: normalizedUrl, title, ts: Date.now() }],
    historyIndex: 0,
    findState: { ...DEFAULT_FIND_STATE },
    createdBy: opts.createdBy || 'core',
    sourceFilePath: opts.sourceFilePath,
    lastLoadedAt: Date.now(),
  };
}
