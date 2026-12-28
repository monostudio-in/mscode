// src/features/browser/services/sugerDevtools.ts
// Integrates Sou6900/suger-devtool strictly inside the target Mono Browser iframe document
// using bundled /suger-dev.min.js first (offline/srcdoc/Android WebView safe) with CDN fallback.
// Never injects onto the host Mono Studio window.

export type SugerTheme = 'light' | 'dark' | 'darkamoled';

export interface SugerOpenResult {
  ok: boolean;
  mode?: 'iframe';
  reason?: 'no-frame' | 'cross-origin' | 'load-failed';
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

export async function openSugerDevtools(
  iframe: HTMLIFrameElement | null,
  theme: SugerTheme = 'dark',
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
    return { ok: false, reason: 'cross-origin' };
  }

  if (!doc || !win) {
    return { ok: false, reason: 'cross-origin' };
  }

  const attached = await ensureSugerOnIframe(doc, win, theme);
  if (attached) {
    return { ok: true, mode: 'iframe' };
  }

  return { ok: false, reason: 'load-failed' };
}

export function hideSugerDevtools(iframe: HTMLIFrameElement | null): void {
  if (iframe) {
    try {
      hideOnTarget(iframe.contentDocument, iframe.contentWindow as SugerHostWindow | null);
    } catch {
      /* ignore cross-origin */
    }
  }
  hideStaleHostSuger();
}

export function setSugerTheme(iframe: HTMLIFrameElement | null, theme: SugerTheme): void {
  if (!iframe) return;
  try {
    const win = iframe.contentWindow as SugerHostWindow | null;
    win?.suger?.setTheme?.(theme);
  } catch {
    /* ignore cross-origin */
  }
}
