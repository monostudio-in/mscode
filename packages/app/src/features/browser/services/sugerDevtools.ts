// src/features/browser/services/sugerDevtools.ts
// Integrates Sou6900/suger-devtool strictly inside the target Mono Browser iframe document
// using bundled /suger-dev.min.js first (offline/srcdoc/Android WebView safe) with CDN fallback.
// Never injects onto the host Mono Studio window.

export type SugerTheme = 'light' | 'dark' | 'darkamoled';

export interface SugerOpenResult {
  ok: boolean;
  mode?: 'iframe' | 'bridge' | 'snapshot';
  reason?: 'no-frame' | 'cross-origin' | 'load-failed';
}

export interface SugerOpenOptions {
  /** Current tab URL (used to enable safe local-origin snapshot fallback on Android Capacitor). */
  url?: string;
  /** Optional local workspace file path backing the active preview tab. */
  sourceFilePath?: string;
  /** Whether the active tab is a virtual srcdoc preview. */
  hasVirtualHtml?: boolean;
  /** Nonce matching the Mono Browser bridge script injected inside the iframe. */
  bridgeNonce?: string;
  /** Current tab id (matches `data.tabId` on bridge responses). */
  tabId?: string;
  /** Configured iframe sandbox level. */
  sandboxLevel?: 'strict' | 'relaxed' | 'off';
  /** Optional callback returning self-contained virtual HTML for a local file path. */
  readLocalFileHtml?: (filePath: string) => Promise<string | null>;
  /** Optional callback returning `<script data-mono-bridge="1">...</script>` HTML. */
  buildBridgeScript?: (nonce: string, tabId: string) => string;
  /** Lifecycle hooks so BrowserView skips redundant onLoad re-entry while swapping srcdoc. */
  onSnapshotStart?: () => void;
  onSnapshotEnd?: () => void;
}

interface SugerLayoutManager {
  getIsCollapsed?: () => boolean;
  toggleCollapse?: (collapsed?: boolean) => void;
}

interface SugerWindowApi {
  init?: () => void;
  show?: (uncollapse?: boolean) => void;
  hide?: () => void;
  toggle?: () => void;
  destroy?: () => void;
  setTheme?: (theme: SugerTheme) => void;
}

type SugerHostWindow = Window & {
  suger?: SugerWindowApi;
  MyDevTool?: {
    LayoutManager?: SugerLayoutManager;
  };
  __monoSugerInjected?: boolean;
};

export const CDN_SUGER_SRC = 'https://suger-cdn.vercel.app/suger-dev.min.js';
export const LOCAL_SUGER_SRC = '/suger-dev.min.js';
const DEVTOOL_HOST_ID = 'my-devtool-host';
const DEVTOOL_ZINDEX_STYLE_ID = 'mono-suger-zindex-style';
const INLINE_SCRIPT_SELECTOR = 'script[data-suger-devtool="1"]';
const LOCAL_SCRIPT_SELECTOR = 'script[data-suger-devtool-local="1"]';
const CDN_SCRIPT_SELECTOR = `script[data-suger-devtool-cdn="1"], script[src="${CDN_SUGER_SRC}"]`;
const SUGER_POLL_INTERVAL_MS = 50;
const SUGER_POLL_TIMEOUT_MS = 4000;
const DEFAULT_DEVTOOL_HEIGHT = '260px';

let cachedScriptSource: string | null = null;
let loadingPromise: Promise<string | null> | null = null;

/**
 * Validates that fetched text is actually the Suger DevTool JavaScript bundle
 * and NOT an HTML SPA fallback page (note: `index.html` mentions "suger" when
 * clearing transient UI keys, so checking `.includes('suger')` alone is unsafe).
 */
export function isValidSugerScriptPayload(
  text: string | null | undefined,
  contentType?: string | null,
): boolean {
  if (!text) return false;
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
    return false;
  }
  const trimmed = text.trimStart();
  if (!trimmed || trimmed.startsWith('<')) {
    return false;
  }
  return text.includes('window.suger') || text.includes('MyDevTool');
}

/**
 * Resolves candidate local URLs for `suger-dev.min.js` (supporting root hosting,
 * Vite subpath `BASE_URL`, and Capacitor/Android WebView origins).
 */
export function resolveLocalSugerCandidates(baseHref?: string, baseUrl?: string): string[] {
  const candidates: string[] = [];
  const add = (u: string | undefined) => {
    if (u && !candidates.includes(u)) candidates.push(u);
  };

  add(LOCAL_SUGER_SRC);

  if (baseUrl && baseUrl !== '/') {
    const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    add(`${cleanBase}suger-dev.min.js`);
  }

  const href = baseHref ?? (typeof window !== 'undefined' ? window.location?.href : undefined);
  if (href) {
    try {
      const resolved = new URL('suger-dev.min.js', href).href;
      add(resolved);
    } catch {
      /* ignore invalid base URL */
    }
  }

  return candidates;
}

const INSPECT_SANDBOX_ATTR =
  'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads';

const HISTORY_GUARD_SCRIPT = `<script data-mono-history-guard="1">
(function(){
  try {
    var origPush = history.pushState;
    var origReplace = history.replaceState;
    if (typeof origPush === 'function') {
      history.pushState = function() {
        try { return origPush.apply(history, arguments); } catch (e) {}
      };
    }
    if (typeof origReplace === 'function') {
      history.replaceState = function() {
        try { return origReplace.apply(history, arguments); } catch (e) {}
      };
    }
  } catch (e) {}
})();
</script>`;

function isLocalHostOrPrivateIp(host: string): boolean {
  const lower = host.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1' || lower === '0.0.0.0' || lower === '[::1]') {
    return true;
  }
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  if (lower.endsWith('.local') || lower.endsWith('.localhost')) return true;
  return false;
}

/**
 * Returns true for URLs hosted on the same device or private LAN (including `file://`
 * and virtual `.local` previews) where a Capacitor WebView (`https://localhost`) treats
 * `http://127.0.0.1:<port>` or `file://` as cross-origin.
 */
export function isLocalInspectableUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('mono://') || trimmed.startsWith('about:') || trimmed.startsWith('data:')) {
    return false;
  }
  if (trimmed.startsWith('file://') || trimmed.startsWith('blob:')) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return isLocalHostOrPrivateIp(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Computes the directory `<base href="...">` URL so relative CSS/JS/images continue to
 * resolve against the real local server when rendered inside an inspectable `srcdoc` frame.
 */
export function computeInspectBaseHref(pageUrl: string): string | null {
  try {
    const parsed = new URL(pageUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    parsed.search = '';
    parsed.hash = '';
    return new URL('.', parsed.href).href;
  } catch {
    return null;
  }
}

function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function looksLikeHtmlDocument(text: string): boolean {
  const sample = text.trimStart().slice(0, 1024).toLowerCase();
  if (!sample) return false;
  return (
    sample.includes('<!doctype html') ||
    sample.includes('<html') ||
    sample.includes('<head') ||
    sample.includes('<body') ||
    sample.includes('<script') ||
    sample.includes('<div') ||
    sample.includes('<svg')
  );
}

/**
 * Prepares fetched local-server HTML for same-origin `srcdoc` inspection by inserting
 * `<base href="...">` (if absent), a safe `history.pushState`/`replaceState` guard for
 * SPAs on `about:srcdoc`, and the optional Mono Browser bridge script.
 */
export function prepareInspectableSnapshotHtml(
  rawHtml: string,
  pageUrl: string,
  bridgeScriptHtml?: string,
): string {
  let html = rawHtml;
  const baseHref = computeInspectBaseHref(pageUrl);
  const hasAbsoluteBase = /<base\b[^>]*\bhref=["'](?:https?:|\/\/)/i.test(html);
  const injections: string[] = [];

  if (baseHref && !hasAbsoluteBase) {
    injections.push(`<base href="${escapeHtmlAttr(baseHref)}">`);
  }
  if (!/data-mono-history-guard="1"/.test(html)) {
    injections.push(HISTORY_GUARD_SCRIPT);
  }
  if (bridgeScriptHtml && !/data-mono-bridge="1"/.test(html)) {
    injections.push(bridgeScriptHtml);
  }

  if (injections.length === 0) return html;
  const block = injections.join('\n');

  if (/<head(\s[^>]*)?>/i.test(html)) {
    html = html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}\n${block}`);
  } else if (/<html(\s[^>]*)?>/i.test(html)) {
    html = html.replace(/<html(\s[^>]*)?>/i, (m) => `${m}\n<head>\n${block}\n</head>`);
  } else {
    html = `<head>\n${block}\n</head>\n${html}`;
  }
  return html;
}

export async function loadSugerScriptSource(): Promise<string | null> {
  if (cachedScriptSource && isValidSugerScriptPayload(cachedScriptSource)) {
    return cachedScriptSource;
  }
  cachedScriptSource = null;
  if (loadingPromise) return loadingPromise;

  const viteBase =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL
      : undefined;
  const urls = [...resolveLocalSugerCandidates(undefined, viteBase), CDN_SUGER_SRC];

  loadingPromise = (async () => {
    for (const url of urls) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const ct = res.headers?.get?.('content-type') || '';
        const text = await res.text();
        if (isValidSugerScriptPayload(text, ct)) {
          cachedScriptSource = text;
          return cachedScriptSource;
        }
      } catch {
        /* try next source */
      }
    }
    return null;
  })().finally(() => {
    loadingPromise = null;
  });

  return loadingPromise;
}

function boostHostZIndex(doc: Document | null | undefined): void {
  if (!doc) return;
  try {
    if (!doc.getElementById(DEVTOOL_ZINDEX_STYLE_ID)) {
      const style = doc.createElement('style');
      style.id = DEVTOOL_ZINDEX_STYLE_ID;
      style.textContent = `#${DEVTOOL_HOST_ID} { z-index: 2147483647 !important; }`;
      (doc.head || doc.documentElement)?.appendChild(style);
    }
    const host = doc.getElementById(DEVTOOL_HOST_ID);
    if (host) {
      host.style.zIndex = '2147483647';
    }
  } catch {
    /* ignore */
  }
}

function waitForDocumentBody(doc: Document, timeoutMs = 2000): Promise<boolean> {
  if (doc.body) return Promise.resolve(true);
  return new Promise((resolve) => {
    const start = Date.now();
    const timer = window.setInterval(() => {
      if (doc.body) {
        window.clearInterval(timer);
        resolve(true);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        window.clearInterval(timer);
        resolve(Boolean(doc.body));
      }
    }, 30);
  });
}

function ensureContainerExpanded(host: HTMLElement | null, win: SugerHostWindow): void {
  if (!host) return;
  try {
    host.style.display = '';
    const container = host.shadowRoot?.querySelector<HTMLElement>('.devtool-container');
    if (container) {
      if (container.style.display === 'none') {
        container.style.display = 'flex';
      }
      const layoutMgr = win.MyDevTool?.LayoutManager;
      if (layoutMgr?.getIsCollapsed?.()) {
        layoutMgr.toggleCollapse?.(false);
      }
      const rawH = container.style.height;
      if (rawH === '0px' || rawH === '0') {
        container.style.height = DEFAULT_DEVTOOL_HEIGHT;
      }
    }
  } catch {
    /* ignore */
  }
}

function showSugerOnTarget(doc: Document, win: SugerHostWindow, theme: SugerTheme): boolean {
  try {
    if (!win.suger) return false;
    const existingHost = doc.getElementById(DEVTOOL_HOST_ID);
    if (!existingHost) {
      win.suger.init?.();
    } else if ('shadowRoot' in existingHost && !existingHost.shadowRoot) {
      existingHost.remove?.();
      win.suger.init?.();
    }
    win.suger.show?.(true);
    win.suger.setTheme?.(theme);
    boostHostZIndex(doc);
    ensureContainerExpanded(doc.getElementById(DEVTOOL_HOST_ID), win);
    return true;
  } catch {
    return false;
  }
}

function waitAndShowSuger(
  doc: Document,
  win: SugerHostWindow,
  theme: SugerTheme,
  timeoutMs = SUGER_POLL_TIMEOUT_MS,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (win.suger && doc.body) {
      resolve(showSugerOnTarget(doc, win, theme));
      return;
    }

    const start = Date.now();
    const tick = () => {
      if (win.suger && doc.body) {
        resolve(showSugerOnTarget(doc, win, theme));
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        resolve(false);
        return;
      }
      window.setTimeout(tick, SUGER_POLL_INTERVAL_MS);
    };
    window.setTimeout(tick, 16);
  });
}

function injectExternalScriptTag(
  doc: Document,
  src: string,
  selector: string,
  attrName: string,
  timeoutMs = 5000,
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const existing = doc.querySelector<HTMLScriptElement>(selector);
      if (existing) {
        if ((doc.defaultView as SugerHostWindow | null)?.suger) {
          resolve(true);
          return;
        }
        // Remove stale failed script tag so a fresh attempt can succeed
        existing.remove?.();
      }

      const script = doc.createElement('script');
      script.src = src;
      script.async = true;
      script.setAttribute(attrName, '1');
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      script.onload = () => done(Boolean((doc.defaultView as SugerHostWindow | null)?.suger));
      script.onerror = () => {
        script.remove?.();
        done(false);
      };
      window.setTimeout(
        () => done(Boolean((doc.defaultView as SugerHostWindow | null)?.suger)),
        timeoutMs,
      );
      (doc.head || doc.documentElement || doc.body)?.appendChild(script);
    } catch {
      resolve(false);
    }
  });
}

function injectInlineScriptSource(doc: Document, win: SugerHostWindow, source: string): boolean {
  try {
    const existing = doc.querySelector<HTMLScriptElement>(INLINE_SCRIPT_SELECTOR);
    if (existing) {
      if (win.suger) return true;
      // Remove stale script tag whose execution failed or returned bad content
      existing.remove?.();
    }
    const script = doc.createElement('script');
    script.setAttribute('data-suger-devtool', '1');
    script.textContent = source;
    (doc.head || doc.documentElement || doc.body)?.appendChild(script);
    if (!win.suger) {
      script.remove?.();
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function ensureSugerOnIframe(
  doc: Document,
  win: SugerHostWindow,
  theme: SugerTheme,
): Promise<boolean> {
  await waitForDocumentBody(doc);
  if (!doc.body) return false;

  if (win.suger) {
    return showSugerOnTarget(doc, win, theme);
  }

  // 1. Prefer bundled local source injected inline so it executes strictly inside the iframe window
  // (works offline, in Capacitor/Android WebView, and inside virtual srcdoc HTML previews).
  const source = await loadSugerScriptSource();
  if (source && injectInlineScriptSource(doc, win, source)) {
    const shown = await waitAndShowSuger(doc, win, theme, 1500);
    if (shown) return true;
  }

  // 2. Fallback: load local script URL via <script src> inside the iframe document only
  // (helps when fetch() is blocked by WebView rules or CSP allows 'self').
  const viteBase =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL
      : undefined;
  const localCandidates = resolveLocalSugerCandidates(undefined, viteBase);
  for (const candidate of localCandidates) {
    const absUrl = candidate.startsWith('http')
      ? candidate
      : (() => {
          try {
            return new URL(candidate, window.location.href).href;
          } catch {
            return candidate;
          }
        })();
    const loaded = await injectExternalScriptTag(
      doc,
      absUrl,
      LOCAL_SCRIPT_SELECTOR,
      'data-suger-devtool-local',
      3500,
    );
    if (loaded) {
      const shown = await waitAndShowSuger(doc, win, theme, SUGER_POLL_TIMEOUT_MS);
      if (shown) return true;
    }
  }

  // 3. Final fallback: load CDN script tag inside the iframe document only (never host window).
  const cdnLoaded = await injectExternalScriptTag(
    doc,
    CDN_SUGER_SRC,
    CDN_SCRIPT_SELECTOR,
    'data-suger-devtool-cdn',
    5000,
  );
  if (cdnLoaded) {
    return await waitAndShowSuger(doc, win, theme, SUGER_POLL_TIMEOUT_MS);
  }

  return false;
}

export function canAccessIframeDocument(iframe: HTMLIFrameElement | null): boolean {
  if (!iframe) return false;
  try {
    return Boolean(iframe.contentDocument && iframe.contentWindow);
  } catch {
    return false;
  }
}

export function isSugerVisible(iframe: HTMLIFrameElement | null): boolean {
  if (!iframe) return false;
  try {
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow as SugerHostWindow | null;
    const frameHost = doc?.getElementById(DEVTOOL_HOST_ID);
    if (!frameHost || frameHost.style.display === 'none') return false;
    const container = frameHost.shadowRoot?.querySelector<HTMLElement>('.devtool-container');
    if (container && container.style.display === 'none') return false;
    if (win?.MyDevTool?.LayoutManager?.getIsCollapsed?.()) return false;
    return true;
  } catch {
    return false;
  }
}

function hideOnTarget(
  doc: Document | null | undefined,
  win: SugerHostWindow | null | undefined,
): void {
  try {
    win?.suger?.hide?.();
  } catch {
    /* ignore */
  }
  try {
    const host = doc?.getElementById(DEVTOOL_HOST_ID);
    if (host) {
      host.style.display = 'none';
    }
  } catch {
    /* ignore */
  }
}

function hideStaleHostSuger(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  hideOnTarget(document, window as SugerHostWindow);
}

function openSugerViaBridge(
  iframe: HTMLIFrameElement,
  theme: SugerTheme,
  source: string | null,
  nonce: string,
  tabId?: string,
  timeoutMs = 5500,
): Promise<boolean> {
  if (typeof window === 'undefined' || !iframe.contentWindow) {
    return Promise.resolve(false);
  }
  const requestId = `suger_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
      resolve(ok);
    };
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || !data.__monoBrowser || data.type !== 'sugerState') return;
      if (data.nonce && data.nonce !== nonce) return;
      if (tabId && data.tabId && data.tabId !== tabId) return;
      if (data.payload?.requestId && data.payload.requestId !== requestId) return;
      finish(Boolean(data.payload?.ok));
    };
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    window.addEventListener('message', onMessage);
    try {
      iframe.contentWindow?.postMessage(
        {
          __monoBrowserCmd: true,
          nonce,
          cmd: 'openSuger',
          requestId,
          theme,
          source: source || undefined,
          cdnSrc: CDN_SUGER_SRC,
        },
        '*',
      );
    } catch {
      finish(false);
    }
  });
}

async function fetchLocalServerHtml(url: string): Promise<string | null> {
  if (typeof window !== 'undefined') {
    try {
      const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
      if (cap?.isNativePlatform?.()) {
        const { CapacitorHttp } = await import('@capacitor/core');
        const res = await CapacitorHttp.get({
          url,
          responseType: 'text',
          headers: { Accept: 'text/html,application/xhtml+xml,*/*' },
        });
        if (res.status >= 200 && res.status < 400 && typeof res.data === 'string' && looksLikeHtmlDocument(res.data)) {
          return res.data;
        }
      }
    } catch {
      /* fall through to standard fetch */
    }
  }

  try {
    const res = await fetch(url, {
      headers: { Accept: 'text/html,application/xhtml+xml,*/*' },
    });
    if (!res.ok) return null;
    const text = await res.text();
    return looksLikeHtmlDocument(text) ? text : null;
  } catch {
    return null;
  }
}

function waitForIframeLoad(iframe: HTMLIFrameElement, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      iframe.removeEventListener?.('load', done);
      window.clearTimeout(timer);
      resolve();
    };
    iframe.addEventListener?.('load', done, { once: true });
    const timer = window.setTimeout(done, timeoutMs);
  });
}

async function loadInspectableLocalSnapshot(
  iframe: HTMLIFrameElement,
  options: SugerOpenOptions,
): Promise<boolean> {
  const url = options.url || '';
  if (!url && !options.sourceFilePath) return false;

  let snapshotHtml: string | null = null;

  // 1. Virtual / file:// preview backed by a workspace file path
  if (
    options.sourceFilePath &&
    options.readLocalFileHtml &&
    (url.startsWith('file://') || url.startsWith('https://mono.local/') || !url.startsWith('http'))
  ) {
    try {
      snapshotHtml = await options.readLocalFileHtml(options.sourceFilePath);
    } catch {
      snapshotHtml = null;
    }
  }

  // 2. Local HTTP / LAN dev server (e.g., http://127.0.0.1:8080, http://localhost:8081)
  if (!snapshotHtml && (url.startsWith('http://') || url.startsWith('https://')) && isLocalInspectableUrl(url)) {
    const rawHtml = await fetchLocalServerHtml(url);
    if (rawHtml) {
      const bridgeHtml =
        options.bridgeNonce && options.buildBridgeScript
          ? options.buildBridgeScript(options.bridgeNonce, options.tabId || 'mono')
          : undefined;
      snapshotHtml = prepareInspectableSnapshotHtml(rawHtml, url, bridgeHtml);
    }
  }

  if (!snapshotHtml) return false;

  options.onSnapshotStart?.();
  try {
    if (options.sandboxLevel === 'off') {
      iframe.removeAttribute?.('sandbox');
    } else {
      iframe.setAttribute?.('sandbox', INSPECT_SANDBOX_ATTR);
    }
    iframe.removeAttribute?.('src');
    const loadPromise = waitForIframeLoad(iframe);
    iframe.srcdoc = snapshotHtml;
    await loadPromise;
    return true;
  } catch {
    return false;
  } finally {
    options.onSnapshotEnd?.();
  }
}

export async function openSugerDevtools(
  iframe: HTMLIFrameElement | null,
  theme: SugerTheme = 'dark',
  options?: SugerOpenOptions,
): Promise<SugerOpenResult> {
  // Always ensure Mono Studio's own host window never shows a stray Suger overlay.
  hideStaleHostSuger();

  if (!iframe) return { ok: false, reason: 'no-frame' };

  let doc: Document | null = null;
  let win: SugerHostWindow | null = null;
  try {
    doc = iframe.contentDocument;
    win = iframe.contentWindow as SugerHostWindow | null;
  } catch {
    doc = null;
    win = null;
  }

  if (doc && win) {
    const attached = await ensureSugerOnIframe(doc, win, theme);
    if (attached) {
      return { ok: true, mode: 'iframe' };
    }
    return { ok: false, reason: 'load-failed' };
  }

  // Fallback 1: If the iframe runs the Mono Browser bridge script (e.g. sandboxed virtualHtml
  // on Android WebView where contentDocument is restricted), invoke Suger via postMessage.
  if (options?.bridgeNonce && options.hasVirtualHtml) {
    const source = await loadSugerScriptSource();
    const bridgeOk = await openSugerViaBridge(
      iframe,
      theme,
      source,
      options.bridgeNonce,
      options.tabId,
    );
    if (bridgeOk) {
      return { ok: true, mode: 'bridge' };
    }
  }

  // Fallback 2: On Android Capacitor (host origin https://localhost), local dev servers
  // (http://127.0.0.1:<port>, http://localhost:<port>, LAN IPs) and file:// previews are
  // cross-origin. Load an inspectable same-origin srcdoc snapshot with <base href="...">
  // while keeping the address bar URL intact, then attach Suger strictly inside the iframe.
  const canTrySnapshot =
    Boolean(options?.url && isLocalInspectableUrl(options.url)) ||
    Boolean(options?.sourceFilePath && options?.readLocalFileHtml);
  if (options && canTrySnapshot) {
    const swapped = await loadInspectableLocalSnapshot(iframe, options);
    if (swapped) {
      let snapDoc: Document | null = null;
      let snapWin: SugerHostWindow | null = null;
      try {
        snapDoc = iframe.contentDocument;
        snapWin = iframe.contentWindow as SugerHostWindow | null;
      } catch {
        snapDoc = null;
        snapWin = null;
      }
      if (snapDoc && snapWin) {
        const attached = await ensureSugerOnIframe(snapDoc, snapWin, theme);
        return attached
          ? { ok: true, mode: 'snapshot' }
          : { ok: false, reason: 'load-failed' };
      }
      if (options.bridgeNonce) {
        const source = await loadSugerScriptSource();
        const bridgeOk = await openSugerViaBridge(
          iframe,
          theme,
          source,
          options.bridgeNonce,
          options.tabId,
        );
        if (bridgeOk) {
          return { ok: true, mode: 'snapshot' };
        }
      }
      return { ok: false, reason: 'load-failed' };
    }
  }

  return { ok: false, reason: 'cross-origin' };
}

export function hideSugerDevtools(iframe: HTMLIFrameElement | null, bridgeNonce?: string): void {
  if (iframe) {
    try {
      hideOnTarget(iframe.contentDocument, iframe.contentWindow as SugerHostWindow | null);
    } catch {
      /* ignore cross-origin */
    }
    if (bridgeNonce) {
      try {
        iframe.contentWindow?.postMessage(
          { __monoBrowserCmd: true, nonce: bridgeNonce, cmd: 'hideSuger' },
          '*',
        );
      } catch {
        /* ignore */
      }
    }
  }
  hideStaleHostSuger();
}

export function setSugerTheme(
  iframe: HTMLIFrameElement | null,
  theme: SugerTheme,
  bridgeNonce?: string,
): void {
  if (!iframe) return;
  try {
    const win = iframe.contentWindow as SugerHostWindow | null;
    win?.suger?.setTheme?.(theme);
  } catch {
    /* ignore cross-origin */
  }
  if (bridgeNonce) {
    try {
      iframe.contentWindow?.postMessage(
        { __monoBrowserCmd: true, nonce: bridgeNonce, cmd: 'setSugerTheme', theme },
        '*',
      );
    } catch {
      /* ignore */
    }
  }
}
