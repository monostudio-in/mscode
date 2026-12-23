// src/features/browser/services/sugerDevtools.ts
// Integrates Sou6900/suger-devtool strictly inside the target Mono Browser iframe document
// using bundled /suger-dev.min.js first (offline/srcdoc safe) with CDN fallback.
// Never injects onto the host Mono Studio window.

export type SugerTheme = 'light' | 'dark' | 'darkamoled';

export interface SugerOpenResult {
  ok: boolean;
  mode?: 'iframe';
  reason?: 'no-frame' | 'cross-origin' | 'load-failed';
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
  __monoSugerInjected?: boolean;
};

export const CDN_SUGER_SRC = 'https://suger-cdn.vercel.app/suger-dev.min.js';
export const LOCAL_SUGER_SRC = '/suger-dev.min.js';
const DEVTOOL_HOST_ID = 'my-devtool-host';
const DEVTOOL_ZINDEX_STYLE_ID = 'mono-suger-zindex-style';
const SUGER_POLL_INTERVAL_MS = 50;
const SUGER_POLL_TIMEOUT_MS = 4000;

let cachedScriptSource: string | null = null;
let loadingPromise: Promise<string | null> | null = null;

export async function loadSugerScriptSource(): Promise<string | null> {
  if (cachedScriptSource) return cachedScriptSource;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    for (const url of [LOCAL_SUGER_SRC, CDN_SUGER_SRC]) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const text = await res.text();
        if (text && text.includes('suger')) {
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

function showSugerOnTarget(doc: Document, win: SugerHostWindow, theme: SugerTheme): boolean {
  try {
    if (!win.suger) return false;
    if (!doc.getElementById(DEVTOOL_HOST_ID)) {
      win.suger.init?.();
    }
    win.suger.show?.(true);
    win.suger.setTheme?.(theme);
    boostHostZIndex(doc);
    const host = doc.getElementById(DEVTOOL_HOST_ID);
    if (host) {
      host.style.display = '';
    }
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

function injectCdnScriptTag(doc: Document): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const existing = doc.querySelector<HTMLScriptElement>(
        `script[data-suger-devtool-cdn="1"], script[src="${CDN_SUGER_SRC}"]`,
      );
      if (existing) {
        if ((doc.defaultView as SugerHostWindow | null)?.suger) {
          resolve(true);
          return;
        }
        const onLoad = () => resolve(true);
        const onError = () => resolve(false);
        existing.addEventListener('load', onLoad, { once: true });
        existing.addEventListener('error', onError, { once: true });
        window.setTimeout(
          () => resolve(Boolean((doc.defaultView as SugerHostWindow | null)?.suger)),
          3000,
        );
        return;
      }

      const script = doc.createElement('script');
      script.src = CDN_SUGER_SRC;
      script.async = true;
      script.setAttribute('data-suger-devtool-cdn', '1');
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      (doc.head || doc.documentElement || doc.body)?.appendChild(script);
    } catch {
      resolve(false);
    }
  });
}

function injectInlineScriptSource(doc: Document, source: string): boolean {
  try {
    if (doc.querySelector('script[data-suger-devtool="1"]')) {
      return true;
    }
    const script = doc.createElement('script');
    script.setAttribute('data-suger-devtool', '1');
    script.textContent = source;
    (doc.head || doc.documentElement || doc.body)?.appendChild(script);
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

  // Prefer bundled local source injected inline so it executes strictly inside the iframe window
  // (works offline, in Capacitor/Android WebView, and inside virtual srcdoc HTML previews).
  const source = await loadSugerScriptSource();
  if (source && injectInlineScriptSource(doc, source)) {
    const shown = await waitAndShowSuger(doc, win, theme, SUGER_POLL_TIMEOUT_MS);
    if (shown) return true;
  }

  // Secondary fallback: load CDN script tag inside the iframe document only (never host window).
  const cdnLoaded = await injectCdnScriptTag(doc);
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
    const frameHost = iframe.contentDocument?.getElementById(DEVTOOL_HOST_ID);
    return Boolean(frameHost && frameHost.style.display !== 'none');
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

