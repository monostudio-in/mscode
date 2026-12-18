import { describe, expect, test } from 'bun:test';
import { TextModel } from '../src/common/model/TextModel';
import { SelectionState } from '../src/common/core/SelectionState';
import { languageFeatures } from '../src/common/languages/languageFeaturesService';
import { SuggestController } from '../src/contrib/suggest/SuggestController';
import {
  SuggestTraceRecorder,
  formatSuggestTrace,
  type SuggestTraceReport,
} from '../src/contrib/suggest/suggestTrace';

const makeEl = (): any => {
  const el: any = {
    style: {},
    className: '',
    textContent: '',
    innerText: '',
    clientWidth: 640,
    clientHeight: 400,
    offsetWidth: 280,
    offsetHeight: 200,
    scrollHeight: 200,
    offsetTop: 0,
    scrollTop: 0,
    dataset: {} as Record<string, string>,
    children: [] as any[],
    classList: {
      add() {},
      remove() {},
      contains() { return false; },
      toggle() {},
    },
    setAttribute() {},
    getAttribute() { return null; },
    addEventListener() {},
    removeEventListener() {},
    appendChild(c: any) { this.children.push(c); return c; },
    insertBefore(c: any) { this.children.push(c); return c; },
    removeChild(c: any) {
      this.children = this.children.filter((x: any) => x !== c);
      return c;
    },
    replaceChildren(...nodes: any[]) { this.children = [...nodes]; },
    remove() {},
    contains() { return false; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
  };
  return el;
};

if (typeof (globalThis as any).document === 'undefined') {
  (globalThis as any).document = {
    getElementById: () => null,
    querySelector: () => null,
    createElement: () => makeEl(),
    createTextNode: (t: string) => ({ textContent: t }),
    head: makeEl(),
  };
}

const makeView = (): any => ({
  isLineInView: () => true,
  screenPosOf: () => ({ x: 40, y: 12, h: 20 }),
});

describe('Suggest Streaming, Caching & Telemetry (P0-P3)', () => {
  test('fast + slow providers stream first paint quickly without waiting for slow provider', async () => {
    const lang = 'x-stream-timing';
    const d1 = languageFeatures.registerCompletionItemProvider(lang, {
      id: 'fast',
      provideCompletionItems: async () => {
        await new Promise((r) => setTimeout(r, 5));
        return {
          isIncomplete: false,
          suggestions: [
            {
              label: 'fastAlpha',
              kind: 1,
              insertText: 'fastAlpha',
              range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
            },
          ],
        };
      },
    } as any);
    const d2 = languageFeatures.registerCompletionItemProvider(lang, {
      id: 'slow',
      provideCompletionItems: async () => {
        await new Promise((r) => setTimeout(r, 140));
        return {
          isIncomplete: false,
          suggestions: [
            {
              label: 'fastBetaSlow',
              kind: 1,
              insertText: 'fastBetaSlow',
              range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
            },
          ],
        };
      },
    } as any);

    const traces: SuggestTraceReport[] = [];
    const model = new TextModel('f', lang);
    const selection = new SelectionState();
    selection.setCaret(1, 2);

    const suggest = new SuggestController(makeEl(), model, selection, makeView(), () => {}, undefined, {
      quickSuggestions: true,
      quickSuggestionsDelay: 0,
      matchOnWordStartOnly: false,
      filterGraceful: true,
      trace: 'verbose',
      onTrace: (rep) => traces.push(rep),
    });

    try {
      const start = performance.now();
      const triggerP = suggest.trigger();
      await new Promise((r) => setTimeout(r, 55));
      const itemsAfterFast = suggest.getWidget().getItems().map((it) => it.label);
      expect(itemsAfterFast).toContain('fastAlpha');
      expect(performance.now() - start).toBeLessThan(120);

      await triggerP;
      const itemsFinal = suggest.getWidget().getItems().map((it) => it.label);
      expect(itemsFinal).toContain('fastAlpha');
      expect(itemsFinal).toContain('fastBetaSlow');
      expect(traces.length).toBeGreaterThanOrEqual(1);
      const lastTrace = traces[traces.length - 1]!;
      expect(lastTrace.firstPaintMs).toBeLessThanOrEqual(80);
      expect(lastTrace.fullMs).toBeGreaterThanOrEqual(110);
    } finally {
      suggest.dispose();
      d1.dispose();
      d2.dispose();
    }
  });

  test('failing provider does not break results from healthy provider', async () => {
    const lang = 'x-stream-error';
    const d1 = languageFeatures.registerCompletionItemProvider(lang, {
      id: 'healthy',
      provideCompletionItems: async () => ({
        isIncomplete: false,
        suggestions: [
          {
            label: 'validItem',
            kind: 1,
            insertText: 'validItem',
            range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
          },
        ],
      }),
    } as any);
    const d2 = languageFeatures.registerCompletionItemProvider(lang, {
      id: 'broken',
      provideCompletionItems: async () => {
        throw new Error('simulated failure');
      },
    } as any);

    const model = new TextModel('v', lang);
    const selection = new SelectionState();
    selection.setCaret(1, 2);
    const suggest = new SuggestController(makeEl(), model, selection, makeView(), () => {}, undefined, {
      quickSuggestions: true,
      quickSuggestionsDelay: 0,
    });

    try {
      await suggest.trigger();
      expect(suggest.isOpen()).toBe(true);
      expect(suggest.getWidget().getItems().map((x) => x.label)).toContain('validItem');
    } finally {
      suggest.dispose();
      d1.dispose();
      d2.dispose();
    }
  });

  test('preserves selected item by identity across streamed updates and respects user navigation', async () => {
    const lang = 'x-stream-pin';
    const dFast = languageFeatures.registerCompletionItemProvider(lang, {
      id: 'fast',
      provideCompletionItems: async () => ({
        isIncomplete: false,
        suggestions: [
          {
            label: 'alphaZeta',
            kind: 1,
            insertText: 'alphaZeta',
            sortText: 'b_1',
            range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
          },
          {
            label: 'alphaPick',
            kind: 1,
            insertText: 'alphaPick',
            sortText: 'b_2',
            range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
          },
        ],
      }),
    } as any);
    const dSlow = languageFeatures.registerCompletionItemProvider(lang, {
      id: 'slow',
      provideCompletionItems: async () => {
        await new Promise((r) => setTimeout(r, 90));
        return {
          isIncomplete: false,
          suggestions: [
            {
              label: 'aardvarkTop',
              kind: 1,
              insertText: 'aardvarkTop',
              sortText: '0_top',
              range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
            },
            {
              label: 'abacusTop',
              kind: 1,
              insertText: 'abacusTop',
              sortText: '0_top2',
              range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
            },
          ],
        };
      },
    } as any);

    const model = new TextModel('a', lang);
    const selection = new SelectionState();
    selection.setCaret(1, 2);
    const suggest = new SuggestController(makeEl(), model, selection, makeView(), () => {}, undefined, {
      quickSuggestions: true,
      quickSuggestionsDelay: 0,
      matchOnWordStartOnly: false,
      filterGraceful: true,
    });

    try {
      const p = suggest.trigger();
      await new Promise((r) => setTimeout(r, 30));
      // User manually navigates down to select 'alphaPick' before slow provider lands
      suggest.getWidget().selectNext();
      expect(suggest.getWidget().getSelectedItem()?.label).toBe('alphaPick');

      await p;
      expect(suggest.getWidget().getSelectedItem()?.label).toBe('alphaPick');
      expect(suggest.getWidget().hasUserNavigated()).toBe(true);
    } finally {
      suggest.dispose();
      dFast.dispose();
      dSlow.dispose();
    }
  });

  test('isIncomplete=false caches across typing while isIncomplete=true re-queries backend', async () => {
    const langCache = 'x-cache-hit';
    let cacheCalls = 0;
    const dCache = languageFeatures.registerCompletionItemProvider(langCache, {
      id: 'lsp',
      provideCompletionItems: async () => {
        cacheCalls++;
        return {
          isIncomplete: false,
          suggestions: [
            { label: 'alpha', kind: 1, insertText: 'alpha' },
            { label: 'alphaBeta', kind: 1, insertText: 'alphaBeta' },
            { label: 'alphaGamma', kind: 1, insertText: 'alphaGamma' },
          ],
        };
      },
    } as any);

    const modelC = new TextModel('', langCache);
    const selC = new SelectionState();
    const ctrlC = new SuggestController(makeEl(), modelC, selC, makeView(), () => {}, undefined, {
      quickSuggestions: true,
      quickSuggestionsDelay: 0,
    });

    try {
      for (const ch of ['a', 'l', 'p', 'h', 'a']) {
        const off = modelC.getValue().length;
        modelC.insert(off, ch, 'typing');
        selC.setCaret(1, off + 2);
        await ctrlC.onType(ch);
      }
      expect(cacheCalls).toBe(1);

      // Moving to a new line/word invalidates cache and re-queries backend
      modelC.insert(modelC.getValue().length, '\n', 'typing');
      const off2 = modelC.getValue().length;
      modelC.insert(off2, 'a', 'typing');
      selC.setCaret(2, 2);
      await ctrlC.onType('a');
      expect(cacheCalls).toBe(2);

      // Manual Ctrl+Space when closed also bypasses cache
      ctrlC.cancel();
      await ctrlC.trigger(undefined, true);
      expect(cacheCalls).toBe(3);
    } finally {
      ctrlC.dispose();
      dCache.dispose();
    }

    const langInc = 'x-cache-inc';
    let incCalls = 0;
    const dInc = languageFeatures.registerCompletionItemProvider(langInc, {
      id: 'lsp',
      provideCompletionItems: async () => {
        incCalls++;
        return {
          isIncomplete: true,
          suggestions: [{ label: 'alphaBeta', kind: 1, insertText: 'alphaBeta' }],
        };
      },
    } as any);

    const modelI = new TextModel('', langInc);
    const selI = new SelectionState();
    const ctrlI = new SuggestController(makeEl(), modelI, selI, makeView(), () => {}, undefined, {
      quickSuggestions: true,
      quickSuggestionsDelay: 0,
    });

    try {
      for (const ch of ['a', 'l', 'p']) {
        const off = modelI.getValue().length;
        modelI.insert(off, ch, 'typing');
        selI.setCaret(1, off + 2);
        await ctrlI.onType(ch);
      }
      expect(incCalls).toBe(3);
    } finally {
      ctrlI.dispose();
      dInc.dispose();
    }
  });

  test('cancelling mid-flight prevents stale results from opening widget', async () => {
    const lang = 'x-cancel-race';
    let cancelledSeen = false;
    const d = languageFeatures.registerCompletionItemProvider(lang, {
      id: 'lsp',
      provideCompletionItems: async (_m: any, _p: any, _ctx: any, token: any) => {
        await new Promise((r) => setTimeout(r, 35));
        cancelledSeen = Boolean(token?.isCancellationRequested);
        return {
          isIncomplete: false,
          suggestions: [{ label: 'staleItem', kind: 1, insertText: 'staleItem' }],
        };
      },
    } as any);

    const model = new TextModel('s', lang);
    const sel = new SelectionState();
    sel.setCaret(1, 2);
    const ctrl = new SuggestController(makeEl(), model, sel, makeView(), () => {}, undefined, {
      quickSuggestions: true,
      quickSuggestionsDelay: 0,
    });

    try {
      const p = ctrl.trigger();
      ctrl.cancel();
      await p;
      expect(cancelledSeen).toBe(true);
      expect(ctrl.isOpen()).toBe(false);
    } finally {
      ctrl.dispose();
      d.dispose();
    }
  });

  test('formats P0 trace output with breakdown and computes rolling p50/p95', () => {
    const rec = new SuggestTraceRecorder();
    for (let i = 1; i <= 20; i++) {
      rec.finalize({
        seq: i,
        languageId: 'typescript',
        contextLabel: 'auto',
        providers: [
          {
            providerId: 'lsp',
            durationMs: i * 5,
            itemCount: 40,
            sendToResponseMs: i * 4,
            mapMs: 2,
            mergeMs: 1,
            engine: 'worker',
          },
        ],
        firstPaintMs: i * 5,
        fullMs: i * 6,
        cacheHit: false,
      });
    }
    const last = rec.finalize({
      seq: 21,
      languageId: 'typescript',
      contextLabel: 'manual',
      providers: [
        {
          providerId: 'lsp',
          durationMs: 22,
          itemCount: 38,
          sendToResponseMs: 18,
          mapMs: 3,
          mergeMs: 1,
          engine: 'worker',
        },
      ],
      firstPaintMs: 22,
      fullMs: 24,
      cacheHit: false,
    });

    expect(last.firstPaintP50).toBeGreaterThan(0);
    expect(last.firstPaintP95).toBeGreaterThanOrEqual(last.firstPaintP50);
    expect(last.formatted).toContain('suggest #21 typescript');
    expect(last.formatted).toContain('send→resp 18');
    expect(last.formatted).toContain('p50/p95');

    const manualFormat = formatSuggestTrace({
      seq: 1,
      languageId: 'html',
      contextLabel: 'trigger(.)',
      providers: [],
      firstPaintMs: 12,
      fullMs: 12,
      cancelledCount: 0,
      cacheHit: true,
      firstPaintP50: 12,
      firstPaintP95: 12,
      fullP50: 12,
      fullP95: 12,
    });
    expect(manualFormat).toContain('(cache)');
  });
});
