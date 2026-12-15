// src/features/browser/services/sugerDevtools.ts
// Integrates Sou6900/suger-devtool (/suger-dev.min.js) directly inside the active Mono Browser page.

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

const LOCAL_SUGER_SRC = '/suger-dev.min.js';
const CDN_SUGER_SRC = 'https://suger-cdn.vercel.app/suger-dev.min.js';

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
    const host = iframe.contentDocument?.getElementById('my-devtool-host');
    return Boolean(host && host.style.display !== 'none');
  } catch {
    return false;
  }
}

export async function openSugerDevtools(
  iframe: HTMLIFrameElement | null,
  theme: SugerTheme = 'dark',
): Promise<{ ok: boolean; reason?: 'no-frame' | 'cross-origin' | 'load-failed' }> {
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

  if (!win.suger) {
    const source = await loadSugerScriptSource();
    if (!source) return { ok: false, reason: 'load-failed' };

    try {
      const existingScript = doc.querySelector('script[data-suger-devtool="1"]');
      if (!existingScript) {
        const script = doc.createElement('script');
        script.setAttribute('data-suger-devtool', '1');
        script.textContent = source;
        (doc.head || doc.documentElement || doc.body)?.appendChild(script);
      }
    } catch {
      return { ok: false, reason: 'cross-origin' };
    }
  }

  try {
    if (!doc.getElementById('my-devtool-host')) {
      win.suger?.init?.();
    }
    win.suger?.show?.(true);
    win.suger?.setTheme?.(theme);
    return { ok: true };
  } catch {
    return { ok: false, reason: 'load-failed' };
  }
}

export function hideSugerDevtools(iframe: HTMLIFrameElement | null): void {
  if (!iframe) return;
  try {
    const win = iframe.contentWindow as SugerHostWindow | null;
    win?.suger?.hide?.();
    const host = iframe.contentDocument?.getElementById('my-devtool-host');
    if (host) {
      host.style.display = 'none';
    }
  } catch {
    /* ignore cross-origin */
  }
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
