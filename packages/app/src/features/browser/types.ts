// src/features/browser/types.ts

export type BrowserLocationMode = 'tab' | 'split-right' | 'split-bottom' | 'overlay' | 'external';
export type BrowserEngineKind = 'auto' | 'iframe' | 'native';
export type BrowserFileServingMode = 'auto' | 'liveServer' | 'virtual' | 'file';
export type BrowserDevToolsDock = 'bottom' | 'right' | 'tab';
export type BrowserDevToolsPanel = 'console' | 'elements' | 'network';

export interface BrowserDevicePreset {
  id: string;
  label: string;
  width: number;
  height: number;
  dpr: number;
  userAgent: string;
  mobile: boolean;
}

export interface BrowserDeviceModeState {
  enabled: boolean;
  presetId: string;
  width: number;
  height: number;
  dpr: number;
  userAgent: string;
  rotated: boolean;
  deviceZoom?: number;
}

export interface BrowserTabHistoryItem {
  url: string;
  title: string;
  ts: number;
}

export interface BrowserErrorInfo {
  code: string;
  title: string;
  description: string;
  url: string;
}

export interface BrowserFindState {
  open: boolean;
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  matchCount: number;
  activeIndex: number;
}

export interface BrowserConsoleEntry {
  id: string;
  level: 'log' | 'info' | 'warn' | 'error';
  args: string[];
  timestamp: number;
  source?: string;
}

export interface BrowserNetworkEntry {
  id: string;
  method: string;
  url: string;
  status: number;
  durationMs: number;
  size: number;
  type: 'fetch' | 'xhr' | 'resource';
  timestamp: number;
}

export interface BrowserDomNode {
  tag: string;
  id?: string;
  classes?: string[];
  attrs?: Record<string, string>;
  text?: string;
  children?: BrowserDomNode[];
}

export interface BrowserTab {
  id: string;
  url: string;
  title: string;
  favicon?: string;
  loading: boolean;
  progress: number;
  canGoBack: boolean;
  canGoForward: boolean;
  zoom: number;
  deviceMode: BrowserDeviceModeState;
  pinned: boolean;
  muted: boolean;
  history: BrowserTabHistoryItem[];
  historyIndex: number;
  errorPage?: BrowserErrorInfo;
  findState: BrowserFindState;
  createdBy: string;
  sourceFilePath?: string;
  virtualHtml?: string;
  lastLoadedAt?: number;
}

export interface BrowserHistoryEntry {
  id: string;
  url: string;
  title: string;
  favicon?: string;
  visitedAt: number;
}

export interface BrowserBookmark {
  id: string;
  url: string;
  title: string;
  folder?: string;
  createdAt: number;
  scope: 'user' | 'workspace';
}

export interface BrowserOverlayState {
  open: boolean;
  opacity: number;
  x: number;
  y: number;
  width: number;
  height: number;
  clickThrough: boolean;
}

export interface BrowserOpenOptions {
  url: string;
  title?: string;
  location?: 'tab' | 'split' | 'split-right' | 'split-bottom' | 'overlay' | 'external';
  reuse?: boolean | 'sameOrigin' | 'sameExtension' | 'never';
  deviceMode?: Partial<BrowserDeviceModeState> | string;
  zoom?: number;
  focus?: boolean;
  id?: string;
  sourceFilePath?: string;
  createdBy?: string;
}

export interface BrowserErrorAction {
  id: string;
  extensionId: string;
  match: string | RegExp;
  label: string;
  command: string;
  args?: unknown[];
}

export interface BrowserHomeWidget {
  id: string;
  extensionId: string;
  label: string;
  description?: string;
  url?: string;
  command?: string;
  icon?: string;
}

export interface BrowserFileServerProvider {
  id: string;
  extensionId: string;
  priority: number;
  resolveUrl: (filePath: string, workspacePath: string | null) => Promise<string | null> | string | null;
}

export type BrowserGestureEvent =
  | { kind: 'pinch'; factor: number; clientX: number; clientY: number }
  | { kind: 'wheel'; deltaY: number; clientX: number; clientY: number }
  | { kind: 'doubleTap'; clientX: number; clientY: number };

export interface BrowserEngineEvents {
  onNavigate?: (url: string) => void;
  onTitle?: (title: string) => void;
  onFavicon?: (favicon: string) => void;
  onLoadState?: (loading: boolean, progress: number) => void;
  onConsole?: (entry: Omit<BrowserConsoleEntry, 'id'>) => void;
  onError?: (error: BrowserErrorInfo) => void;
  onNetwork?: (entry: Omit<BrowserNetworkEntry, 'id'>) => void;
  onDomSnapshot?: (tree: BrowserDomNode | null) => void;
  onFindResult?: (count: number, index: number) => void;
  onGesture?: (gesture: BrowserGestureEvent) => void;
}

export interface BrowserEngine {
  readonly kind: 'iframe' | 'native';
  load(url: string, virtualHtml?: string): void;
  reload(hard?: boolean): void;
  stop(): void;
  goBack(): void;
  goForward(): void;
  canGoBack: boolean;
  canGoForward: boolean;
  setZoom(pct: number): void;
  find(query: string, opts?: { caseSensitive?: boolean; wholeWord?: boolean }): Promise<{ count: number; index: number }>;
  findNext(dir: 'next' | 'prev'): void;
  clearFind(): void;
  getSource(): Promise<string>;
  print(): void;
  evalInPage?(code: string): Promise<unknown>;
  hotSwapCss?(hrefMatch: string, cssContent: string): void;
  requestDomSnapshot?(): void;
  setUserAgent(ua: string): void;
  dispose(): void;
}

export const DEVICE_PRESETS: BrowserDevicePreset[] = [
  {
    id: 'pixel-7',
    label: 'Pixel 7',
    width: 412,
    height: 915,
    dpr: 2.625,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  },
  {
    id: 'iphone-15',
    label: 'iPhone 15',
    width: 393,
    height: 852,
    dpr: 3,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  },
  {
    id: 'ipad',
    label: 'iPad Air',
    width: 820,
    height: 1180,
    dpr: 2,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  },
  {
    id: 'galaxy-fold',
    label: 'Galaxy Z Fold',
    width: 344,
    height: 882,
    dpr: 3,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; SM-F946B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  },
  {
    id: 'desktop-1280',
    label: 'Desktop 1280×800',
    width: 1280,
    height: 800,
    dpr: 1,
    mobile: false,
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  },
  {
    id: 'desktop-1920',
    label: 'Desktop 1920×1080',
    width: 1920,
    height: 1080,
    dpr: 1,
    mobile: false,
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  },
];

export const DEFAULT_DEVICE_MODE: BrowserDeviceModeState = {
  enabled: false,
  presetId: 'pixel-7',
  width: 412,
  height: 915,
  dpr: 2.625,
  userAgent: DEVICE_PRESETS[0].userAgent,
  rotated: false,
  deviceZoom: 100,
};

export const DEFAULT_FIND_STATE: BrowserFindState = {
  open: false,
  query: '',
  caseSensitive: false,
  wholeWord: false,
  matchCount: 0,
  activeIndex: 0,
};
