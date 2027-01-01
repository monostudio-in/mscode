import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  CDN_SUGER_SRC,
  LOCAL_SUGER_SRC,
  computeInspectBaseHref,
  isLocalInspectableUrl,
  isSugerVisible,
  isValidSugerScriptPayload,
  openSugerDevtools,
  prepareInspectableSnapshotHtml,
  resolveLocalSugerCandidates,
} from '../src/features/browser/services/sugerDevtools.ts';
import { computeIframeSandbox } from '../src/features/browser/engine/iframeEngine.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

describe('sugerDevtools payload & URL resolution', () => {
  it('rejects SPA fallback index.html even though it mentions "suger"', () => {
    const indexHtml = fs.readFileSync(path.join(ROOT, 'packages/app/index.html'), 'utf8');
    assert.equal(indexHtml.includes('suger'), true);
    assert.equal(isValidSugerScriptPayload(indexHtml, 'text/html'), false);
    assert.equal(isValidSugerScriptPayload(indexHtml, 'text/javascript'), false);
    assert.equal(isValidSugerScriptPayload('   <!doctype html><html>window.suger</html>', ''), false);
  });

  it('accepts the real bundled suger-dev.min.js payload', () => {
    const bundle = fs.readFileSync(path.join(ROOT, 'packages/app/public/suger-dev.min.js'), 'utf8');
    assert.equal(isValidSugerScriptPayload(bundle, 'text/javascript'), true);
    assert.equal(isValidSugerScriptPayload(bundle, ''), true);
    assert.equal(isValidSugerScriptPayload(bundle, 'text/html'), false);
  });

  it('resolves local candidates for root, subpath, and Capacitor/Android origins', () => {
    const rootCands = resolveLocalSugerCandidates('https://localhost/index.html', '/');
    assert.equal(rootCands[0], LOCAL_SUGER_SRC);
    assert.equal(rootCands.includes('https://localhost/suger-dev.min.js'), true);

    const subCands = resolveLocalSugerCandidates('https://example.com/app/index.html', '/app/');
    assert.equal(subCands.includes('/app/suger-dev.min.js'), true);
    assert.equal(subCands.includes('https://example.com/app/suger-dev.min.js'), true);
    assert.equal(new Set(subCands).size, subCands.length);
  });

  it('detects collapsed or container-hidden Suger UI as not visible', () => {
    const makeFrame = (opts: { hostDisplay?: string; containerDisplay?: string; collapsed?: boolean }) =>
      ({
        contentDocument: {
          getElementById: (id: string) =>
            id === 'my-devtool-host'
              ? {
                  style: { display: opts.hostDisplay ?? 'block' },
                  shadowRoot: {
                    querySelector: (sel: string) =>
                      sel === '.devtool-container'
                        ? { style: { display: opts.containerDisplay ?? 'flex' } }
                        : null,
                  },
                }
              : null,
        },
        contentWindow: {
          MyDevTool: {
            LayoutManager: {
              getIsCollapsed: () => Boolean(opts.collapsed),
            },
          },
        },
      }) as unknown as HTMLIFrameElement;

    assert.equal(isSugerVisible(makeFrame({})), true);
    assert.equal(isSugerVisible(makeFrame({ hostDisplay: 'none' })), false);
    assert.equal(isSugerVisible(makeFrame({ containerDisplay: 'none' })), false);
    assert.equal(isSugerVisible(makeFrame({ collapsed: true })), false);
  });

  it('re-expands collapsed/hidden container and never touches host window', async () => {
    const prevWin = (globalThis as any).window;
    const prevDoc = (globalThis as any).document;
    const calls: string[] = [];

    const container = { style: { display: 'none', height: '0px' } };
    const host = {
      style: { display: 'none', zIndex: '' },
      shadowRoot: {
        querySelector: (sel: string) => (sel === '.devtool-container' ? container : null),
      },
    };
    const iframeDoc = {
      body: {},
      head: { appendChild: () => {} },
      documentElement: { appendChild: () => {} },
      getElementById: (id: string) => (id === 'my-devtool-host' ? host : null),
      querySelector: () => null,
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, style: {} }),
    };
    const iframeWin = {
      suger: {
        init: () => calls.push('init'),
        show: (u?: boolean) => calls.push(`show:${String(u)}`),
        setTheme: (th: string) => calls.push(`theme:${th}`),
        hide: () => calls.push('hide'),
      },
      MyDevTool: {
        LayoutManager: {
          getIsCollapsed: () => true,
          toggleCollapse: (collapsed?: boolean) => calls.push(`collapse:${String(collapsed)}`),
        },
      },
    };

    const hostCalls: string[] = [];
    (globalThis as any).window = {
      suger: {
        init: () => hostCalls.push('host:init'),
        show: () => hostCalls.push('host:show'),
        hide: () => hostCalls.push('host:hide'),
      },
      location: { href: 'http://localhost:3000/' },
    };
    (globalThis as any).document = {
      getElementById: () => null,
    };

    try {
      const res = await openSugerDevtools(
        { contentDocument: iframeDoc, contentWindow: iframeWin } as unknown as HTMLIFrameElement,
        'dark',
      );
      assert.deepEqual(res, { ok: true, mode: 'iframe' });
      assert.equal(host.style.display, '');
      assert.equal(container.style.display, 'flex');
      assert.equal(container.style.height, '260px');
      assert.equal(calls.includes('show:true'), true);
      assert.equal(calls.includes('collapse:false'), true);
      assert.equal(hostCalls.includes('host:init'), false);
      assert.equal(hostCalls.includes('host:show'), false);
      assert.equal(CDN_SUGER_SRC, 'https://suger-cdn.vercel.app/suger-dev.min.js');
    } finally {
      (globalThis as any).window = prevWin;
      (globalThis as any).document = prevDoc;
    }
  });

  it('classifies local/LAN/file origins as inspectable and rejects external origins', () => {
    assert.equal(isLocalInspectableUrl('http://127.0.0.1:8080/index.php'), true);
    assert.equal(isLocalInspectableUrl('http://localhost:8081/'), true);
    assert.equal(isLocalInspectableUrl('http://192.168.1.20:5173/app/'), true);
    assert.equal(isLocalInspectableUrl('https://mono.local/index.html'), true);
    assert.equal(isLocalInspectableUrl('file:///storage/emulated/0/index.html'), true);
    assert.equal(isLocalInspectableUrl('https://example.com/'), false);
    assert.equal(isLocalInspectableUrl('mono://newtab'), false);
  });

  it('computes base href and injects base/history-guard/bridge into snapshot HTML', () => {
    assert.equal(
      computeInspectBaseHref('http://127.0.0.1:8080/site/page.php?x=1#top'),
      'http://127.0.0.1:8080/site/',
    );
    assert.equal(computeInspectBaseHref('http://localhost:8081/app/'), 'http://localhost:8081/app/');
    assert.equal(computeInspectBaseHref('file:///tmp/index.html'), null);

    const out = prepareInspectableSnapshotHtml(
      '<!doctype html><html><head><title>Demo</title></head><body><h1>Hi</h1></body></html>',
      'http://127.0.0.1:8080/site/index.php?a=1',
      '<script data-mono-bridge="1"></script>',
    );
    assert.equal(out.includes('<base href="http://127.0.0.1:8080/site/">'), true);
    assert.equal(out.includes('data-mono-history-guard="1"'), true);
    assert.equal(out.includes('data-mono-bridge="1"'), true);

    const withExistingBase = prepareInspectableSnapshotHtml(
      '<html><head><base href="https://cdn.example.com/"></head><body></body></html>',
      'http://127.0.0.1:8080/index.html',
    );
    assert.equal(withExistingBase.includes('http://127.0.0.1:8080/'), false);
  });

  it('keeps allow-same-origin for virtualHtml previews even in strict sandbox mode', () => {
    const strictExternal = computeIframeSandbox('https://example.com/', 'strict', false);
    assert.equal(strictExternal?.includes('allow-same-origin'), false);
    const strictVirtual = computeIframeSandbox('https://example.com/', 'strict', true);
    assert.equal(strictVirtual?.includes('allow-same-origin'), true);
    assert.equal(computeIframeSandbox('https://mono.local/a.html', 'off', true), undefined);
  });

  it('falls back to inspectable srcdoc snapshot on Android cross-origin local server', async () => {
    const prevWin = (globalThis as any).window;
    const prevDoc = (globalThis as any).document;
    const prevFetch = globalThis.fetch;

    const calls: string[] = [];
    let accessible = false;
    const host = {
      style: { display: 'none', zIndex: '' },
      shadowRoot: { querySelector: () => ({ style: { display: 'flex', height: '260px' } }) },
    };
    const iframeDoc = {
      body: {},
      head: { appendChild: () => {} },
      documentElement: { appendChild: () => {} },
      getElementById: (id: string) => (id === 'my-devtool-host' ? host : null),
      querySelector: () => null,
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, style: {} }),
    };
    const iframeWin = {
      suger: {
        init: () => calls.push('init'),
        show: () => calls.push('show'),
        setTheme: (th: string) => calls.push(`theme:${th}`),
      },
    };
    let capturedSandbox = '';
    let capturedSrcdoc = '';
    const listeners = new Map<string, () => void>();
    const fakeIframe = {
      get contentDocument() {
        if (!accessible) throw new Error('SecurityError');
        return iframeDoc;
      },
      get contentWindow() {
        if (!accessible) throw new Error('SecurityError');
        return iframeWin;
      },
      setAttribute: (k: string, v: string) => {
        if (k === 'sandbox') capturedSandbox = v;
      },
      removeAttribute: () => {},
      addEventListener: (ev: string, fn: () => void) => listeners.set(ev, fn),
      removeEventListener: (ev: string) => listeners.delete(ev),
      set srcdoc(val: string) {
        capturedSrcdoc = val;
        accessible = true;
        listeners.get('load')?.();
      },
      get srcdoc() {
        return capturedSrcdoc;
      },
    } as unknown as HTMLIFrameElement;

    (globalThis as any).window = {
      location: { href: 'https://localhost/' },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    };
    (globalThis as any).document = { getElementById: () => null };
    globalThis.fetch = (async () => ({
      ok: true,
      text: async () => '<!doctype html><html><head></head><body>PHP App</body></html>',
    })) as unknown as typeof fetch;

    try {
      const res = await openSugerDevtools(fakeIframe, 'dark', {
        url: 'http://127.0.0.1:8080/app/index.php',
        sandboxLevel: 'relaxed',
      });
      assert.deepEqual(res, { ok: true, mode: 'snapshot' });
      assert.equal(capturedSandbox.includes('allow-same-origin'), true);
      assert.equal(capturedSrcdoc.includes('<base href="http://127.0.0.1:8080/app/">'), true);
      assert.equal(calls.includes('show'), true);

      // Truly external cross-origin pages must still return cross-origin
      accessible = false;
      const extRes = await openSugerDevtools(fakeIframe, 'dark', {
        url: 'https://example.com/',
        sandboxLevel: 'relaxed',
      });
      assert.deepEqual(extRes, { ok: false, reason: 'cross-origin' });
    } finally {
      (globalThis as any).window = prevWin;
      (globalThis as any).document = prevDoc;
      globalThis.fetch = prevFetch;
    }
  });
});
