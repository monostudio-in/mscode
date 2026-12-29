// src/features/browser/services/localFileResolver.ts
// Resolves local workspace HTML/SVG files into previewable URLs or virtual self-contained HTML
// with relative CSS/JS/image asset inlining and the nonce-verified Mono Browser bridge script.

import { fs } from '@/core/fileSystem';
import type { BrowserFileServerProvider, BrowserFileServingMode } from '../types';

export interface ResolvedLocalPreview {
  mode: 'liveServer' | 'virtual' | 'file';
  url: string;
  virtualHtml?: string;
  title: string;
  sourceFilePath: string;
}

const fileServerProviders = new Map<string, BrowserFileServerProvider>();

export function registerFileServerProvider(provider: BrowserFileServerProvider): () => void {
  fileServerProviders.set(provider.id, provider);
  return () => {
    fileServerProviders.delete(provider.id);
  };
}

export function listFileServerProviders(): BrowserFileServerProvider[] {
  return Array.from(fileServerProviders.values()).sort((a, b) => b.priority - a.priority);
}

function getDirName(filePath: string): string {
  const norm = filePath.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return idx <= 0 ? '/' : norm.slice(0, idx);
}

function getBaseName(filePath: string): string {
  const norm = filePath.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

export function resolveRelativeWorkspacePath(baseDir: string, relRef: string): string {
  const cleanRef = relRef.split('?')[0].split('#')[0];
  if (cleanRef.startsWith('/')) return cleanRef;
  const baseParts = baseDir.replace(/\\/g, '/').split('/').filter(Boolean);
  const refParts = cleanRef.replace(/\\/g, '/').split('/');
  for (const part of refParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return '/' + baseParts.join('/');
}

function isExternalOrDataRef(ref: string): boolean {
  const trimmed = ref.trim().toLowerCase();
  return (
    !trimmed ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('tel:') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('javascript:')
  );
}

function guessMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  if (lower.endsWith('.css')) return 'text/css';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'application/javascript';
  return 'application/octet-stream';
}

export function buildMonoBridgeScript(nonce: string, tabId: string): string {
  const safeNonce = JSON.stringify(nonce);
  const safeTabId = JSON.stringify(tabId);
  return `<script data-mono-bridge="1">
(function(){
  if (window.__monoBrowserBridge) return;
  window.__monoBrowserBridge = true;
  var NONCE = ${safeNonce};
  var TAB_ID = ${safeTabId};
  function send(type, payload) {
    try {
      window.parent.postMessage({ __monoBrowser: true, nonce: NONCE, tabId: TAB_ID, type: type, payload: payload }, '*');
    } catch (e) {}
  }
  function fmt(arg) {
    try {
      if (typeof arg === 'string') return arg;
      if (arg instanceof Error) return arg.stack || arg.message || String(arg);
      return JSON.stringify(arg);
    } catch (e) {
      return String(arg);
    }
  }
  function emitMeta() {
    var iconEl = document.querySelector('link[rel*="icon"]');
    send('meta', {
      title: document.title || '',
      favicon: iconEl ? iconEl.href || '' : '',
      href: location.href
    });
  }
  ['log','info','warn','error'].forEach(function(level) {
    var orig = console[level];
    console[level] = function() {
      var args = Array.prototype.slice.call(arguments).map(fmt);
      send('console', { level: level, args: args, timestamp: Date.now() });
      if (orig) return orig.apply(console, arguments);
    };
  });
  window.addEventListener('error', function(ev) {
    send('console', { level: 'error', args: [ev.message || 'Script error'], source: ev.filename ? ev.filename + ':' + ev.lineno : undefined, timestamp: Date.now() });
  });
  window.addEventListener('unhandledrejection', function(ev) {
    send('console', { level: 'error', args: ['Unhandled promise rejection: ' + fmt(ev.reason)], timestamp: Date.now() });
  });
  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch;
    window.fetch = function(input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var method = (init && init.method) || 'GET';
      var start = Date.now();
      return origFetch.apply(this, arguments).then(function(res) {
        send('network', { method: method, url: url, status: res.status, durationMs: Date.now() - start, size: Number(res.headers.get('content-length') || 0), type: 'fetch', timestamp: Date.now() });
        return res;
      }, function(err) {
        send('network', { method: method, url: url, status: 0, durationMs: Date.now() - start, size: 0, type: 'fetch', timestamp: Date.now() });
        throw err;
      });
    };
  }
  var findMarks = [];
  var findIdx = -1;
  function clearFind() {
    findMarks.forEach(function(m) {
      if (m && m.parentNode) {
        var txt = document.createTextNode(m.textContent || '');
        m.parentNode.replaceChild(txt, m);
      }
    });
    findMarks = [];
    findIdx = -1;
  }
  function highlightActive() {
    findMarks.forEach(function(m, i) {
      m.style.background = i === findIdx ? '#ff9632' : 'rgba(255, 215, 0, 0.45)';
      m.style.color = '#000';
    });
    if (findMarks[findIdx]) {
      try { findMarks[findIdx].scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    }
    send('findResult', { count: findMarks.length, index: findMarks.length ? findIdx + 1 : 0 });
  }
  function doFind(q, caseSensitive, wholeWord) {
    clearFind();
    if (!q) { send('findResult', { count: 0, index: 0 }); return; }
    var esc = q.replace(/[.*+?^$()|[\\]\\\\]/g, '\\\\$&');
    var pattern = wholeWord ? '\\\\b' + esc + '\\\\b' : esc;
    var rx = new RegExp(pattern, caseSensitive ? 'g' : 'gi');
    var walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode()) {
      var n = walker.currentNode;
      if (n.parentElement && ['SCRIPT','STYLE','NOSCRIPT'].indexOf(n.parentElement.tagName) === -1 && n.nodeValue && rx.test(n.nodeValue)) {
        nodes.push(n);
      }
      rx.lastIndex = 0;
    }
    nodes.forEach(function(node) {
      var text = node.nodeValue || '';
      var frag = document.createDocumentFragment();
      var last = 0;
      text.replace(rx, function(match, offset) {
        if (offset > last) frag.appendChild(document.createTextNode(text.slice(last, offset)));
        var mark = document.createElement('mark');
        mark.setAttribute('data-mono-find', '1');
        mark.textContent = match;
        findMarks.push(mark);
        frag.appendChild(mark);
        last = offset + match.length;
        return match;
      });
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      if (node.parentNode) node.parentNode.replaceChild(frag, node);
    });
    findIdx = findMarks.length ? 0 : -1;
    highlightActive();
  }
  function snapshotDom(el, depth) {
    if (!el || depth > 5) return null;
    var attrs = {};
    if (el.attributes) {
      for (var i = 0; i < Math.min(el.attributes.length, 6); i++) {
        var a = el.attributes[i];
        if (a.name !== 'class' && a.name !== 'id') attrs[a.name] = a.value;
      }
    }
    var kids = [];
    if (el.children) {
      for (var c = 0; c < Math.min(el.children.length, 30); c++) {
        var child = snapshotDom(el.children[c], depth + 1);
        if (child) kids.push(child);
      }
    }
    return {
      tag: (el.tagName || '').toLowerCase(),
      id: el.id || undefined,
      classes: el.classList ? Array.prototype.slice.call(el.classList, 0, 5) : undefined,
      attrs: Object.keys(attrs).length ? attrs : undefined,
      text: !kids.length && el.textContent ? el.textContent.trim().slice(0, 80) : undefined,
      children: kids.length ? kids : undefined
    };
  }
  window.addEventListener('message', function(ev) {
    var d = ev.data;
    if (!d || !d.__monoBrowserCmd || d.nonce !== NONCE) return;
    if (d.cmd === 'find') doFind(d.query, d.caseSensitive, d.wholeWord);
    else if (d.cmd === 'findNext') {
      if (!findMarks.length) return;
      findIdx = d.dir === 'prev' ? (findIdx - 1 + findMarks.length) % findMarks.length : (findIdx + 1) % findMarks.length;
      highlightActive();
    } else if (d.cmd === 'clearFind') { clearFind(); send('findResult', { count: 0, index: 0 }); }
    else if (d.cmd === 'print') { try { window.print(); } catch (e) {} }
    else if (d.cmd === 'getSource') { send('source', { requestId: d.requestId, html: document.documentElement ? document.documentElement.outerHTML : '' }); }
    else if (d.cmd === 'domSnapshot') { send('domSnapshot', { tree: snapshotDom(document.documentElement, 0) }); }
    else if (d.cmd === 'hotCss') {
      var target = document.querySelector('style[data-mono-href*="' + String(d.hrefMatch || '').replace(/"/g, '') + '"]');
      if (target) { target.textContent = d.css || ''; }
      else {
        var st = document.createElement('style');
        st.setAttribute('data-mono-href', d.hrefMatch || 'hot');
        st.textContent = d.css || '';
        (document.head || document.documentElement).appendChild(st);
      }
    } else if (d.cmd === 'eval') {
      try {
        var res = (0, eval)(String(d.code || ''));
        send('console', { level: 'info', args: ['← ' + fmt(res)], timestamp: Date.now() });
      } catch (err) {
        send('console', { level: 'error', args: [fmt(err)], timestamp: Date.now() });
      }
    } else if (d.cmd === 'openSuger') {
      var reqId = d.requestId || '';
      var theme = d.theme || 'dark';
      var showNow = function() {
        try {
          if (!window.suger) return false;
          var host = document.getElementById('my-devtool-host');
          if (!host || ('shadowRoot' in host && !host.shadowRoot)) {
            if (host && host.remove) host.remove();
            if (window.suger.init) window.suger.init();
          }
          if (window.suger.show) window.suger.show(true);
          if (window.suger.setTheme) window.suger.setTheme(theme);
          if (!document.getElementById('mono-suger-zindex-style')) {
            var st = document.createElement('style');
            st.id = 'mono-suger-zindex-style';
            st.textContent = '#my-devtool-host { z-index: 2147483647 !important; }';
            (document.head || document.documentElement).appendChild(st);
          }
          host = document.getElementById('my-devtool-host');
          if (host) {
            host.style.display = '';
            host.style.zIndex = '2147483647';
            var ct = host.shadowRoot && host.shadowRoot.querySelector('.devtool-container');
            if (ct) {
              if (ct.style.display === 'none') ct.style.display = 'flex';
              var lm = window.MyDevTool && window.MyDevTool.LayoutManager;
              if (lm && lm.getIsCollapsed && lm.getIsCollapsed()) lm.toggleCollapse && lm.toggleCollapse(false);
              if (ct.style.height === '0px' || ct.style.height === '0') ct.style.height = '260px';
            }
          }
          return true;
        } catch (err) {
          return false;
        }
      };
      if (window.suger) {
        send('sugerState', { requestId: reqId, ok: showNow(), visible: true });
      } else {
        var attached = false;
        if (d.source && typeof d.source === 'string') {
          try {
            var prev = document.querySelector('script[data-suger-devtool="1"]');
            if (prev && prev.remove) prev.remove();
            var inline = document.createElement('script');
            inline.setAttribute('data-suger-devtool', '1');
            inline.textContent = d.source;
            (document.head || document.documentElement || document.body).appendChild(inline);
            attached = Boolean(window.suger);
            if (!attached && inline.remove) inline.remove();
          } catch (err) {
            attached = false;
          }
        }
        if (attached) {
          send('sugerState', { requestId: reqId, ok: showNow(), visible: true });
        } else if (d.cdnSrc) {
          var prevCdn = document.querySelector('script[data-suger-devtool-cdn="1"]');
          if (prevCdn && prevCdn.remove) prevCdn.remove();
          var ext = document.createElement('script');
          ext.src = d.cdnSrc;
          ext.async = true;
          ext.setAttribute('data-suger-devtool-cdn', '1');
          var settled = false;
          var done = function(ok) {
            if (settled) return;
            settled = true;
            send('sugerState', { requestId: reqId, ok: ok && showNow(), visible: ok });
          };
          ext.onload = function() { done(Boolean(window.suger)); };
          ext.onerror = function() { if (ext.remove) ext.remove(); done(false); };
          setTimeout(function() { done(Boolean(window.suger)); }, 4500);
          (document.head || document.documentElement || document.body).appendChild(ext);
        } else {
          send('sugerState', { requestId: reqId, ok: false, visible: false });
        }
      }
    } else if (d.cmd === 'hideSuger') {
      try { if (window.suger && window.suger.hide) window.suger.hide(); } catch (err) {}
      try {
        var hideHost = document.getElementById('my-devtool-host');
        if (hideHost) hideHost.style.display = 'none';
      } catch (err) {}
    } else if (d.cmd === 'setSugerTheme') {
      try { if (window.suger && window.suger.setTheme && d.theme) window.suger.setTheme(d.theme); } catch (err) {}
    }
  });
  var pinchLastDist = null;
  var savedDocTouchAction = null;
  var lastTapTime = 0;
  var lastTapX = 0;
  var lastTapY = 0;
  function setPinchActive(active) {
    try {
      var docEl = document.documentElement;
      if (!docEl) return;
      if (active) {
        if (savedDocTouchAction === null) {
          savedDocTouchAction = docEl.style.touchAction || '';
          docEl.style.touchAction = 'none';
        }
      } else if (savedDocTouchAction !== null) {
        docEl.style.touchAction = savedDocTouchAction;
        savedDocTouchAction = null;
      }
    } catch (e) {}
  }
  function getTouchDist(t0, t1) {
    var hasScreen =
      Number.isFinite(t0.screenX) &&
      Number.isFinite(t1.screenX) &&
      Number.isFinite(t0.screenY) &&
      Number.isFinite(t1.screenY);
    if (hasScreen) {
      var screenDist = Math.hypot(t0.screenX - t1.screenX, t0.screenY - t1.screenY);
      if (screenDist > 0.5) return screenDist;
    }
    return Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
  }
  function getTouchMid(t0, t1) {
    return { x: (t0.clientX + t1.clientX) / 2, y: (t0.clientY + t1.clientY) / 2 };
  }
  window.addEventListener('touchstart', function(ev) {
    if (ev.touches.length === 2) {
      pinchLastDist = getTouchDist(ev.touches[0], ev.touches[1]);
      lastTapTime = 0;
      setPinchActive(true);
      if (ev.cancelable) ev.preventDefault();
    } else if (ev.touches.length > 2) {
      pinchLastDist = null;
      setPinchActive(false);
    }
  }, { passive: false, capture: true });
  window.addEventListener('touchmove', function(ev) {
    if (ev.touches.length === 2) {
      setPinchActive(true);
      var dist = getTouchDist(ev.touches[0], ev.touches[1]);
      var mid = getTouchMid(ev.touches[0], ev.touches[1]);
      if (pinchLastDist && pinchLastDist > 0 && dist > 0) {
        var rawFactor = dist / pinchLastDist;
        var factor = Math.max(0.75, Math.min(1.35, rawFactor));
        if (Math.abs(factor - 1) >= 0.006) {
          send('pinchZoom', { factor: factor, clientX: mid.x, clientY: mid.y });
          pinchLastDist = dist;
        }
      } else if (dist > 0) {
        pinchLastDist = dist;
      }
      if (ev.cancelable) ev.preventDefault();
    }
  }, { passive: false, capture: true });
  window.addEventListener('touchend', function(ev) {
    if (ev.touches.length < 2) {
      pinchLastDist = null;
      setPinchActive(false);
    }
    if (ev.touches.length === 0 && ev.changedTouches.length === 1) {
      var target = ev.target;
      var tag = target && target.tagName ? target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      var t = ev.changedTouches[0];
      var now = Date.now();
      if (lastTapTime && (now - lastTapTime) <= 300 && Math.hypot(t.clientX - lastTapX, t.clientY - lastTapY) <= 32) {
        lastTapTime = 0;
        send('doubleTapZoom', { clientX: t.clientX, clientY: t.clientY });
      } else {
        lastTapTime = now;
        lastTapX = t.clientX;
        lastTapY = t.clientY;
      }
    }
  }, { passive: true, capture: true });
  window.addEventListener('touchcancel', function() {
    pinchLastDist = null;
    setPinchActive(false);
  }, { passive: true, capture: true });
  window.addEventListener('wheel', function(ev) {
    if (ev.ctrlKey || ev.metaKey) {
      if (ev.cancelable) ev.preventDefault();
      send('wheelZoom', { deltaY: ev.deltaY, clientX: ev.clientX, clientY: ev.clientY });
    }
  }, { passive: false, capture: true });
  window.addEventListener('gesturestart', function(ev) {
    if (ev.cancelable) ev.preventDefault();
  }, { passive: false, capture: true });
  window.addEventListener('gesturechange', function(ev) {
    if (ev.cancelable) ev.preventDefault();
  }, { passive: false, capture: true });
  function ensurePinchTouchAction() {
    try {
      var docEl = document.documentElement;
      if (docEl && savedDocTouchAction === null && window.getComputedStyle(docEl).touchAction === 'auto') {
        docEl.style.touchAction = 'pan-x pan-y pinch-zoom';
      }
    } catch (e) {}
  }
  ensurePinchTouchAction();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() { ensurePinchTouchAction(); emitMeta(); send('domSnapshot', { tree: snapshotDom(document.documentElement, 0) }); });
  } else {
    emitMeta();
  }
  window.addEventListener('load', function() { ensurePinchTouchAction(); emitMeta(); send('loaded', { title: document.title || '' }); });
})();
</script>`;
}

/**
 * Safely attaches the pinch-zoom, wheel-zoom, and double-tap bridge script to any accessible
 * same-origin iframe document (e.g., localhost/LAN live servers not built via buildVirtualPreviewHtml).
 */
export function injectMonoBridgeIntoFrame(
  iframe: HTMLIFrameElement | null,
  nonce: string,
  tabId: string,
): boolean {
  if (!iframe) return false;
  try {
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow as (Window & { __monoBrowserBridge?: boolean }) | null;
    if (!doc || !win) return false;
    if (win.__monoBrowserBridge) return true;
    const htmlWithScript = buildMonoBridgeScript(nonce, tabId);
    const code = htmlWithScript.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '');
    const script = doc.createElement('script');
    script.setAttribute('data-mono-bridge', '1');
    script.textContent = code;
    (doc.head || doc.documentElement || doc.body)?.appendChild(script);
    return true;
  } catch {
    return false;
  }
}

/**
 * Inlines local relative `<link rel="stylesheet">`, `<script src>`, and `<img src>` references
 * for Phase-1 iframe `virtual` file preview, and injects the nonce-verified Mono Browser bridge.
 */
export async function buildVirtualPreviewHtml(
  rawHtml: string,
  filePath: string,
  nonce: string,
  tabId: string,
  readFileFn: (p: string) => Promise<string> = (p) => fs.readFile(p),
): Promise<string> {
  const baseDir = getDirName(filePath);
  let html = rawHtml;

  // Handle raw SVG files by wrapping them into clean HTML
  if (filePath.toLowerCase().endsWith('.svg') && !/<html[\s>]/i.test(html)) {
    html = `<!doctype html><html><head><meta charset="utf-8"><title>${getBaseName(filePath)}</title><style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:transparent;}svg{max-width:100%;max-height:100%;}</style></head><body>${html}</body></html>`;
  }

  // Inline local <link rel="stylesheet" href="...">
  const linkRegex = /<link\b([^>]*?)\bhref=["']([^"']+)["']([^>]*)>/gi;
  const linkMatches = Array.from(html.matchAll(linkRegex));
  for (const m of linkMatches) {
    const fullTag = m[0];
    const href = m[2];
    if (!/rel=["'][^"']*stylesheet[^"']*["']/i.test(fullTag) || isExternalOrDataRef(href)) continue;
    const resolvedPath = resolveRelativeWorkspacePath(baseDir, href);
    try {
      const css = await readFileFn(resolvedPath);
      const safeCss = css.replace(/<\/style>/gi, '<\\/style>');
      html = html.replace(fullTag, `<style data-mono-href="${href.replace(/"/g, '&quot;')}">${safeCss}</style>`);
    } catch {
      // Leave original link if unreadable
    }
  }

  // Inline local <script src="...">...</script>
  const scriptRegex = /<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)><\/script>/gi;
  const scriptMatches = Array.from(html.matchAll(scriptRegex));
  for (const m of scriptMatches) {
    const fullTag = m[0];
    const before = m[1] || '';
    const src = m[2];
    const after = m[3] || '';
    if (isExternalOrDataRef(src)) continue;
    const resolvedPath = resolveRelativeWorkspacePath(baseDir, src);
    try {
      const js = await readFileFn(resolvedPath);
      const safeJs = js.replace(/<\/script>/gi, '<\\/script>');
      const attrs = `${before} ${after}`.trim();
      html = html.replace(fullTag, `<script ${attrs} data-mono-src="${src.replace(/"/g, '&quot;')}">${safeJs}</script>`);
    } catch {
      // Leave original script tag if unreadable
    }
  }

  // Inline local SVG/image <img src="..."> when readable as SVG/base64 text
  const imgRegex = /<img\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>/gi;
  const imgMatches = Array.from(html.matchAll(imgRegex));
  for (const m of imgMatches) {
    const fullTag = m[0];
    const src = m[2];
    if (isExternalOrDataRef(src)) continue;
    const resolvedPath = resolveRelativeWorkspacePath(baseDir, src);
    const mime = guessMimeType(resolvedPath);
    try {
      const data = await readFileFn(resolvedPath);
      if (mime === 'image/svg+xml' && data.trim().startsWith('<')) {
        const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(data)}`;
        html = html.replace(fullTag, fullTag.replace(src, uri));
      } else if (data && !data.includes('\u0000') && /^[A-Za-z0-9+/=\r\n]+$/.test(data.trim())) {
        const uri = `data:${mime};base64,${data.trim()}`;
        html = html.replace(fullTag, fullTag.replace(src, uri));
      }
    } catch {
      // Ignore unreadable assets
    }
  }

  const bridge = buildMonoBridgeScript(nonce, tabId);
  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, `${bridge}\n</head>`);
  } else if (/<body[\s>]/i.test(html)) {
    html = html.replace(/<body([^>]*)>/i, `<body$1>\n${bridge}`);
  } else {
    html = `${bridge}\n${html}`;
  }

  return html;
}

export async function resolveLocalFilePreview(
  filePath: string,
  options: {
    mode: BrowserFileServingMode;
    workspacePath: string | null;
    nonce: string;
    tabId: string;
    readFileFn?: (p: string) => Promise<string>;
  },
): Promise<ResolvedLocalPreview> {
  const fileName = getBaseName(filePath);

  // 1. Live Server / Stack provider resolution (when mode is 'auto' or 'liveServer')
  if (options.mode === 'auto' || options.mode === 'liveServer') {
    for (const provider of listFileServerProviders()) {
      try {
        const url = await provider.resolveUrl(filePath, options.workspacePath);
        if (url) {
          return {
            mode: 'liveServer',
            url,
            title: fileName,
            sourceFilePath: filePath,
          };
        }
      } catch {
        // Try next provider
      }
    }
  }

  // 2. Raw file:// fallback when explicitly selected
  if (options.mode === 'file') {
    const fileUrl = filePath.startsWith('file://') ? filePath : `file://${filePath}`;
    return {
      mode: 'file',
      url: fileUrl,
      title: fileName,
      sourceFilePath: filePath,
    };
  }

  // 3. Built-in virtual preview (default): reads HTML & resolves relative assets into srcdoc
  const readFn = options.readFileFn ?? ((p: string) => fs.readFile(p));
  const rawHtml = await readFn(filePath);
  const virtualHtml = await buildVirtualPreviewHtml(rawHtml, filePath, options.nonce, options.tabId, readFn);
  const titleMatch = rawHtml.match(/<title[^>]*>([^<]+)<\/title>/i);
  const title = titleMatch?.[1]?.trim() || fileName;

  const relDisplay =
    options.workspacePath && filePath.startsWith(options.workspacePath)
      ? filePath.slice(options.workspacePath.length).replace(/^\/+/, '')
      : fileName;

  return {
    mode: 'virtual',
    url: `https://mono.local/${relDisplay}`,
    virtualHtml,
    title,
    sourceFilePath: filePath,
  };
}
