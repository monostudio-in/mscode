// src/features/browser/services/sugerDevtools.ts
// Integrates Sou6900/suger-devtool via CDN (https://suger-cdn.vercel.app/suger-dev.min.js)
// with local /suger-dev.min.js fallback and seamless parent-host attachment on cross-origin pages.

export type SugerTheme = 'light' | 'dark' | 'darkamoled';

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

let cachedScriptSource: string | null = null;
let loadingPromise: Promise<string | null> | null = null;

export async function loadSugerScriptSource(): Promise<string | null> {
  if (cachedScriptSource) return cachedScriptSource;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    for (const url of [CDN_SUGER_SRC, LOCAL_SUGER_SRC]) {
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
      style.textContent = `#${DEVTOOL_HOST_ID} { z-index: 200030 !important; }`;
      (doc.head || doc.documentElement)?.appendChild(style);
    }
    const host = doc.getElementById(DEVTOOL_HOST_ID);
    if (host) {
      host.style.zIndex = '200030';
    }
  } catch {
    /* ignore */
  }
}

function waitAndShowSuger(
  doc: Document,
  win: SugerHostWindow,
  theme: SugerTheme,
  delayMs = 100,
): Promise<boolean> {
  return new Promise((resolve) => {
    window.setTimeout(() => {
      try {
        if (!win.suger) {
          resolve(false);
          return;
        }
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
        resolve(true);
      } catch {
        resolve(false);
      }
    }, delayMs);
  });
}

function injectCdnScriptTag(doc: Document): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const existing = doc.querySelector<HTMLScriptElement>(
        `script[data-suger-devtool="1"], script[src="${CDN_SUGER_SRC}"]`,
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
        window.setTimeout(() => resolve(Boolean((doc.defaultView as SugerHostWindow | null)?.suger)), 2500);
        return;
      }

      const script = doc.createElement('script');
      script.src = CDN_SUGER_SRC;
      script.async = true;
      script.setAttribute('data-suger-devtool', '1');
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      (doc.head || doc.documentElement || doc.body)?.appendChild(script);
    } catch {
      resolve(false);
    }
  });
}

async function ensureSugerOnTarget(
  doc: Document,
  win: SugerHostWindow,
  theme: SugerTheme,
): Promise<boolean> {
  if (win.suger) {
    return await waitAndShowSuger(doc, win, theme, 16);
  }

  const cdnLoaded = await injectCdnScriptTag(doc);
  if (cdnLoaded && win.suger) {
    return await waitAndShowSuger(doc, win, theme, 100);
  }

  const source = await loadSugerScriptSource();
  if (!source) return false;

  try {
    const fallbackScript = doc.createElement('script');
    fallbackScript.setAttribute('data-suger-devtool-fallback', '1');
    fallbackScript.textContent = source;
    (doc.head || doc.documentElement || doc.body)?.appendChild(fallbackScript);
  } catch {
    return false;
  }

  return await waitAndShowSuger(doc, win, theme, 100);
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
  try {
    const frameHost = iframe?.contentDocument?.getElementById(DEVTOOL_HOST_ID);
    if (frameHost && frameHost.style.display !== 'none') return true;
  } catch {
    /* ignore cross-origin */
  }
  try {
    const parentHost = typeof document !== 'undefined' ? document.getElementById(DEVTOOL_HOST_ID) : null;
    return Boolean(parentHost && parentHost.style.display !== 'none');
  } catch {
    return false;
  }
}

function hideOnTarget(doc: Document | null | undefined, win: SugerHostWindow | null | undefined): void {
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

export async function openSugerDevtools(
  iframe: HTMLIFrameElement | null,
  theme: SugerTheme = 'dark',
): Promise<{ ok: boolean; mode?: 'iframe' | 'host'; reason?: 'no-frame' | 'load-failed' }> {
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

  // Same-origin / virtual srcdoc: inject CDN script directly inside the page document
  if (doc && win) {
    hideOnTarget(typeof document !== 'undefined' ? document : null, typeof window !== 'undefined' ? (window as SugerHostWindow) : null);
    const attached = await ensureSugerOnTarget(doc, win, theme);
    if (attached) {
      return { ok: true, mode: 'iframe' };
    }
  }

  // Cross-origin external page (or frame fallback): attach Suger CDN directly on host window
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const attached = await ensureSugerOnTarget(document, window as SugerHostWindow, theme);
    if (attached) {
      return { ok: true, mode: 'host' };
    }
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
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    hideOnTarget(document, window as SugerHostWindow);
  }
}

export function setSugerTheme(iframe: HTMLIFrameElement | null, theme: SugerTheme): void {
  if (iframe) {
    try {
      const win = iframe.contentWindow as SugerHostWindow | null;
      win?.suger?.setTheme?.(theme);
    } catch {
      /* ignore cross-origin */
    }
  }
  if (typeof window !== 'undefined') {
    try {
      (window as SugerHostWindow).suger?.setTheme?.(theme);
    } catch {
      /* ignore */
    }
  }
}
