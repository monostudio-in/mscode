// src/features/browser/engine/iframeEngine.ts
// Phase 1 BrowserEngine implementation backed by a sandboxed <iframe> + nonce-verified postMessage bridge.

import type { BrowserEngine, BrowserEngineEvents } from '../types';
import { isLocalOrigin } from '../utils/urlUtils';

export interface IframeEngineOptions {
  iframe: HTMLIFrameElement;
  tabId: string;
  nonce: string;
  sandboxLevel?: 'strict' | 'relaxed' | 'off';
  events: BrowserEngineEvents;
}

export function computeIframeSandbox(
  url: string,
  level: 'strict' | 'relaxed' | 'off' = 'relaxed',
  hasVirtualHtml = false,
): string | undefined {
  if (level === 'off') return undefined;
  const trusted = hasVirtualHtml || isLocalOrigin(url);
  if (level === 'strict' && !trusted) {
    return 'allow-scripts allow-forms allow-popups';
  }
  return 'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads';
}

export class IframeEngine implements BrowserEngine {
  readonly kind = 'iframe' as const;
  canGoBack = false;
  canGoForward = false;

  private readonly iframe: HTMLIFrameElement;
  private readonly tabId: string;
  private readonly nonce: string;
  private readonly events: BrowserEngineEvents;
  private readonly sandboxLevel: 'strict' | 'relaxed' | 'off';
  private pendingSourceResolvers = new Map<string, (html: string) => void>();
  private pendingFindResolver: ((res: { count: number; index: number }) => void) | null = null;
  private lastVirtualHtml: string | undefined;
  private lastUrl = '';
  private messageHandler: (ev: MessageEvent) => void;

  constructor(opts: IframeEngineOptions) {
    this.iframe = opts.iframe;
    this.tabId = opts.tabId;
    this.nonce = opts.nonce;
    this.events = opts.events;
    this.sandboxLevel = opts.sandboxLevel ?? 'relaxed';

    this.messageHandler = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || !data.__monoBrowser || data.tabId !== this.tabId) return;
      if (data.nonce && data.nonce !== this.nonce) return;

      switch (data.type) {
        case 'meta':
          if (data.payload?.title) this.events.onTitle?.(String(data.payload.title));
          if (data.payload?.favicon) this.events.onFavicon?.(String(data.payload.favicon));
          break;
        case 'loaded':
          if (data.payload?.title) this.events.onTitle?.(String(data.payload.title));
          this.events.onLoadState?.(false, 100);
          break;
        case 'console':
          this.events.onConsole?.({
            level: data.payload?.level || 'log',
            args: Array.isArray(data.payload?.args) ? data.payload.args : [String(data.payload?.args ?? '')],
            source: data.payload?.source,
            timestamp: data.payload?.timestamp || Date.now(),
          });
          break;
        case 'network':
          this.events.onNetwork?.({
            method: String(data.payload?.method || 'GET'),
            url: String(data.payload?.url || ''),
            status: Number(data.payload?.status || 0),
            durationMs: Number(data.payload?.durationMs || 0),
            size: Number(data.payload?.size || 0),
            type: data.payload?.type || 'fetch',
            timestamp: data.payload?.timestamp || Date.now(),
          });
          break;
        case 'domSnapshot':
          this.events.onDomSnapshot?.(data.payload?.tree ?? null);
          break;
        case 'findResult': {
          const count = Number(data.payload?.count || 0);
          const index = Number(data.payload?.index || 0);
          this.events.onFindResult?.(count, index);
          if (this.pendingFindResolver) {
            this.pendingFindResolver({ count, index });
            this.pendingFindResolver = null;
          }
          break;
        }
        case 'pinchZoom':
          this.events.onGesture?.({
            kind: 'pinch',
            factor: Number(data.payload?.factor || 1),
            clientX: Number(data.payload?.clientX || 0),
            clientY: Number(data.payload?.clientY || 0),
          });
          break;
        case 'wheelZoom':
          this.events.onGesture?.({
            kind: 'wheel',
            deltaY: Number(data.payload?.deltaY || 0),
            clientX: Number(data.payload?.clientX || 0),
            clientY: Number(data.payload?.clientY || 0),
          });
          break;
        case 'doubleTapZoom':
          this.events.onGesture?.({
            kind: 'doubleTap',
            clientX: Number(data.payload?.clientX || 0),
            clientY: Number(data.payload?.clientY || 0),
          });
          break;
        case 'source': {
          const reqId = String(data.payload?.requestId || '');
          const resolver = this.pendingSourceResolvers.get(reqId);
          if (resolver) {
            resolver(String(data.payload?.html || ''));
            this.pendingSourceResolvers.delete(reqId);
          }
          break;
        }
      }
    };

    window.addEventListener('message', this.messageHandler);
  }

  private postToFrame(payload: Record<string, unknown>): void {
    try {
      this.iframe.contentWindow?.postMessage(
        { __monoBrowserCmd: true, nonce: this.nonce, ...payload },
        '*',
      );
    } catch {
      /* ignore cross-origin postMessage restrictions */
    }
  }

  load(url: string, virtualHtml?: string): void {
    this.lastUrl = url;
    this.lastVirtualHtml = virtualHtml;
    const sandbox = computeIframeSandbox(url, this.sandboxLevel, virtualHtml !== undefined);
    if (sandbox) {
      this.iframe.setAttribute('sandbox', sandbox);
    } else {
      this.iframe.removeAttribute('sandbox');
    }
    this.events.onLoadState?.(true, 30);
    if (virtualHtml !== undefined) {
      this.iframe.removeAttribute('src');
      this.iframe.srcdoc = virtualHtml;
    } else {
      this.iframe.removeAttribute('srcdoc');
      this.iframe.src = url;
    }
  }

  reload(): void {
    if (this.lastVirtualHtml !== undefined) {
      this.iframe.srcdoc = this.lastVirtualHtml;
      return;
    }
    try {
      this.iframe.contentWindow?.location.reload();
    } catch {
      if (this.lastUrl) this.iframe.src = this.lastUrl;
    }
  }

  stop(): void {
    try {
      this.iframe.contentWindow?.stop();
    } catch {
      /* ignore */
    }
    this.events.onLoadState?.(false, 100);
  }

  goBack(): void {
    try {
      this.iframe.contentWindow?.history.back();
    } catch {
      /* handled by browserStore tab history */
    }
  }

  goForward(): void {
    try {
      this.iframe.contentWindow?.history.forward();
    } catch {
      /* handled by browserStore tab history */
    }
  }

  setZoom(pct: number): void {
    const scale = Math.max(0.25, Math.min(5, pct / 100));
    if (Math.abs(scale - 1) < 0.001) {
      this.iframe.style.position = '';
      this.iframe.style.top = '';
      this.iframe.style.left = '';
      this.iframe.style.transform = '';
      this.iframe.style.transformOrigin = '';
      this.iframe.style.width = '100%';
      this.iframe.style.height = '100%';
      return;
    }
    // Use absolute sizing inside .ms-browser-device-frame so flex constraints never squash
    // 100/scale% down to 100% and leave blank space on the right edge.
    this.iframe.style.position = 'absolute';
    this.iframe.style.top = '0';
    this.iframe.style.left = '0';
    this.iframe.style.transform = `scale(${scale})`;
    this.iframe.style.transformOrigin = 'top left';
    this.iframe.style.width = `${(100 / scale).toFixed(4)}%`;
    this.iframe.style.height = `${(100 / scale).toFixed(4)}%`;
  }

  find(query: string, opts?: { caseSensitive?: boolean; wholeWord?: boolean }): Promise<{ count: number; index: number }> {
    return new Promise((resolve) => {
      this.pendingFindResolver = resolve;
      this.postToFrame({
        cmd: 'find',
        query,
        caseSensitive: Boolean(opts?.caseSensitive),
        wholeWord: Boolean(opts?.wholeWord),
      });
      setTimeout(() => {
        if (this.pendingFindResolver === resolve) {
          this.pendingFindResolver = null;
          resolve({ count: 0, index: 0 });
        }
      }, 350);
    });
  }

  findNext(dir: 'next' | 'prev'): void {
    this.postToFrame({ cmd: 'findNext', dir });
  }

  clearFind(): void {
    this.postToFrame({ cmd: 'clearFind' });
  }

  async getSource(): Promise<string> {
    if (this.lastVirtualHtml) return this.lastVirtualHtml;
    try {
      const doc = this.iframe.contentDocument;
      if (doc?.documentElement?.outerHTML) {
        return `<!doctype html>\n${doc.documentElement.outerHTML}`;
      }
    } catch {
      /* cross-origin */
    }
    const requestId = `src_${Date.now()}`;
    return new Promise((resolve) => {
      this.pendingSourceResolvers.set(requestId, resolve);
      this.postToFrame({ cmd: 'getSource', requestId });
      setTimeout(() => {
        if (this.pendingSourceResolvers.has(requestId)) {
          this.pendingSourceResolvers.delete(requestId);
          resolve(`<!-- Source unavailable cross-origin for ${this.lastUrl} -->`);
        }
      }, 400);
    });
  }

  print(): void {
    try {
      this.iframe.contentWindow?.print();
    } catch {
      this.postToFrame({ cmd: 'print' });
    }
  }

  async evalInPage(code: string): Promise<unknown> {
    this.postToFrame({ cmd: 'eval', code });
    return undefined;
  }

  hotSwapCss(hrefMatch: string, cssContent: string): void {
    this.postToFrame({ cmd: 'hotCss', hrefMatch, css: cssContent });
  }

  requestDomSnapshot(): void {
    this.postToFrame({ cmd: 'domSnapshot' });
  }

  setUserAgent(ua: string): void {
    // Phase 1 iframe cannot override browser UA header; stored in device mode metadata for Phase 2 native engine.
    void ua;
  }

  dispose(): void {
    window.removeEventListener('message', this.messageHandler);
    this.pendingSourceResolvers.clear();
    this.pendingFindResolver = null;
  }
}
