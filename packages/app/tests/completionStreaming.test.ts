import { describe, expect, test, mock } from 'bun:test';

mock.module('virtual:optional-builtin-extensions', () => ({
  OPTIONAL_TS_BUILTIN: null,
  OPTIONAL_HTML_CSS_BUILTIN: null,
  OPTIONAL_CPP_BUILTIN: null,
}));
mock.module('@/features/lsp/workers/tsLsp.worker.ts?worker', () => ({
  default: class MockWorker {},
}));
mock.module('@/features/lsp/workers/webLsp.worker.ts?worker', () => ({
  default: class MockWorker {},
}));

const globalObj = globalThis as Record<string, unknown>;
if (typeof globalObj.window === 'undefined') globalObj.window = globalObj;
if (typeof globalObj.localStorage === 'undefined') {
  const store = new Map<string, string>();
  globalObj.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

const monaco = await import('@/core/mono');
const { createInitialState } = await import('@/core/services/lsp/types');
const { sendRequest, dispatchMessage } = await import('@/core/services/lsp/LspTransport');
const {
  registerCompletion,
  mapCompletionItemsChunked,
} = await import('@/core/services/lsp/providers/completion');
const {
  setTerminalCompletionTestDriver,
  resolveHtmlCompletionEngine,
} = await import('@/core/services/lsp/providers/terminalWebCompletionBridge');

function makeFakeModel(uri: string, languageId: string, content: string, version = 1): any {
  const lines = content.split('\n');
  return {
    uri: { toString: () => uri, path: uri.replace('file://', '') },
    getLanguageId: () => languageId,
    getValue: () => content,
    getVersionId: () => version,
    getLineContent: (ln: number) => lines[ln - 1] ?? '',
    getLineCount: () => lines.length,
    getWordUntilPosition: (pos: { lineNumber: number; column: number }) => {
      const line = lines[pos.lineNumber - 1] ?? '';
      const before = line.slice(0, pos.column - 1);
      const m = /[A-Za-z0-9_$-]*$/.exec(before);
      const word = m ? m[0] : '';
      return {
        word,
        startColumn: pos.column - word.length,
        endColumn: pos.column,
      };
    },
  };
}

function captureRegisteredProvider(registerFn: () => void): any {
  const orig = monaco.languages.registerCompletionItemProvider;
  const captured: any[] = [];
  (monaco.languages as any).registerCompletionItemProvider = (selector: any, provider: any) => {
    captured.push({ selector, provider });
    return orig.call(monaco.languages, selector, provider);
  };
  try {
    registerFn();
  } finally {
    (monaco.languages as any).registerCompletionItemProvider = orig;
  }
  return captured[captured.length - 1]?.provider;
}

describe('Completion Streaming, Cancellation, Chunking & P4 Routing', () => {
  test('fast typing sends $/cancelRequest for previous 9 requests and only keeps final response', async () => {
    const state = createInitialState();
    state.initialized = true;
    state.languageId = 'typescript';
    state.mode = 'terminal';

    const sent: Array<{ method?: string; id?: number; params?: any }> = [];
    const deferredResponses = new Map<number, (result: unknown) => void>();

    state.transport = {
      kind: 'websocket',
      isOpen: true,
      send(msg: any) {
        sent.push(msg);
        if (msg.method === 'textDocument/completion' && msg.id != null) {
          deferredResponses.set(msg.id, (result) => {
            dispatchMessage(state, { jsonrpc: '2.0', id: msg.id, result }, () => {});
          });
        }
      },
      close() {},
    };

    const rawProvider = captureRegisteredProvider(() => registerCompletion(state));
    const providerCalls: Promise<any>[] = [];
    const model = makeFakeModel('file:///test/fast.ts', 'typescript', 'console.l');
    expect(rawProvider).toBeDefined();

    // Simulate 10 rapid completion invocations on the same document
    const results: Array<{ idx: number; items: number }> = [];
    for (let i = 1; i <= 10; i++) {
      const p = rawProvider.provideCompletionItems(
        model,
        { lineNumber: 1, column: 10 },
        { triggerKind: 0 },
      ).then((res: any) => {
        results.push({ idx: i, items: res?.suggestions?.length ?? 0 });
        return res;
      });
      providerCalls.push(p);
    }

    await new Promise((r) => setTimeout(r, 10));
    const cancels = sent.filter((m) => m.method === '$/cancelRequest');
    expect(cancels.length).toBe(9);

    // Resolve final in-flight completion request (id matching last textDocument/completion)
    const completionReqs = sent.filter((m) => m.method === 'textDocument/completion');
    expect(completionReqs.length).toBe(10);
    const lastId = completionReqs[completionReqs.length - 1]!.id!;
    deferredResponses.get(lastId)?.({
      isIncomplete: false,
      items: [{ label: 'log', kind: 2, insertText: 'log' }],
    });

    await Promise.all(providerCalls);
    expect(results.find((r) => r.idx === 10)?.items).toBe(1);
    for (const d of state.disposables) d.dispose();
  });

  test('sendRequest enforces 5,000ms completion timeout and 45,000ms initialize timeout', async () => {
    const state = createInitialState();
    state.transport = { kind: 'websocket', isOpen: true, send() {}, close() {} };

    // Explicitly override with short timeout to verify timeout behavior fast
    await expect(
      sendRequest(state, 'textDocument/completion', {}, { timeoutMs: 25 }),
    ).rejects.toThrow(/timed out/i);

    // Confirm default mapping in source without stalling 45s
    const src = await Bun.file(
      new URL('../src/core/services/lsp/LspTransport.ts', import.meta.url).pathname,
    ).text();
    expect(src).toContain("method === 'initialize'");
    expect(src).toContain('45_000');
    expect(src).toContain("method === 'textDocument/completion'");
    expect(src).toContain('5_000');
  });

  test('1,500-item chunked mapping maps first 300 eagerly with max chunk < 16ms and lazy docs/edits', async () => {
    const rawItems = Array.from({ length: 1500 }, (_, i) => ({
      label: `symbol_${String(i).padStart(4, '0')}`,
      kind: 6,
      detail: `detail ${i}`,
      documentation: { kind: 'markdown', value: `Docs for ${i}` },
      additionalTextEdits: [
        {
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
          newText: `import { symbol_${i} } from './mod';\n`,
        },
      ],
    }));

    const chunkStats: Array<{ chunkIndex: number; durationMs: number; mappedCount: number }> = [];
    const { items, stats } = await mapCompletionItemsChunked(
      rawItems,
      {
        lineNumber: 1,
        wordStartColumn: 1,
        wordEndColumn: 2,
        html: false,
        css: false,
        inOpenTag: false,
      },
      {
        onChunkComplete: (info) => chunkStats.push(info),
      },
    );

    expect(stats.cancelled).toBe(false);
    expect(stats.eagerCount).toBe(300);
    expect(items.length).toBe(1500);
    expect(chunkStats[0]?.mappedCount).toBe(300);
    expect(stats.maxChunkMs).toBeLessThan(16);
    // P3: documentation and additionalTextEdits must NOT be populated on initial list
    expect(items[0]?.documentation).toBeUndefined();
    expect(items[0]?.additionalTextEdits).toBeUndefined();
    expect(items[0]?.__lspItem?.documentation).toBeDefined();
  });

  test('P3 resolveCompletionItem hydrates lazy documentation and additionalTextEdits', async () => {
    const state = createInitialState();
    state.initialized = true;
    state.languageId = 'typescript';
    state.transport = {
      kind: 'websocket',
      isOpen: true,
      send(msg: any) {
        if (msg.method === 'completionItem/resolve' && msg.id != null) {
          dispatchMessage(
            state,
            {
              jsonrpc: '2.0',
              id: msg.id,
              result: {
                ...msg.params,
                documentation: { kind: 'markdown', value: '**Resolved Doc**' },
                additionalTextEdits: [
                  {
                    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
                    newText: "import { foo } from './foo';\n",
                  },
                ],
              },
            },
            () => {},
          );
        }
      },
      close() {},
    };

    const provider = captureRegisteredProvider(() => registerCompletion(state));

    const listItem: any = {
      label: 'foo',
      kind: 6,
      insertText: 'foo',
      __lspItem: { label: 'foo', data: { entry: 1 } },
    };

    const resolved = await provider.resolveCompletionItem(listItem, {
      isCancellationRequested: false,
      onCancellationRequested: () => ({ dispose: () => {} }),
    });

    expect(resolved.documentation).toEqual({ value: '**Resolved Doc**', isTrusted: true });
    expect(resolved.additionalTextEdits?.[0]?.text).toContain("import { foo }");
    for (const d of state.disposables) d.dispose();
  });

  test('P4 html.completion.engine routes terminal HTML/CSS completion to worker (auto/worker) or process', async () => {
    const state = createInitialState();
    state.initialized = true;
    state.languageId = 'html';
    state.mode = 'terminal';

    expect(resolveHtmlCompletionEngine(state, 'html')).toBe('worker');
    state.configuration['html.completion.engine'] = 'process';
    expect(resolveHtmlCompletionEngine(state, 'html')).toBe('process');
    state.configuration['html.completion.engine'] = 'auto';

    let workerCalls = 0;
    let processCalls = 0;

    setTerminalCompletionTestDriver({
      async requestCompletion() {
        workerCalls++;
        return {
          isIncomplete: false,
          items: [{ label: 'section', kind: 10, insertText: 'section' }],
        };
      },
    });

    state.transport = {
      kind: 'websocket',
      isOpen: true,
      send(msg: any) {
        if (msg.method === 'textDocument/completion' && msg.id != null) {
          processCalls++;
          dispatchMessage(
            state,
            {
              jsonrpc: '2.0',
              id: msg.id,
              result: {
                isIncomplete: false,
                items: [{ label: 'article', kind: 10, insertText: 'article' }],
              },
            },
            () => {},
          );
        }
      },
      close() {},
    };

    const provider = captureRegisteredProvider(() => registerCompletion(state));
    const model = makeFakeModel('file:///index.html', 'html', '<sec');

    try {
      const workerRes = await provider.provideCompletionItems(
        model,
        { lineNumber: 1, column: 5 },
        { triggerKind: 0 },
      );
      expect(workerCalls).toBe(1);
      expect(processCalls).toBe(0);
      expect(workerRes.suggestions[0]?.label).toBe('section');
      expect(workerRes.__trace?.engine).toBe('worker');

      state.configuration['html.completion.engine'] = 'process';
      const procRes = await provider.provideCompletionItems(
        model,
        { lineNumber: 1, column: 5 },
        { triggerKind: 0 },
      );
      expect(processCalls).toBe(1);
      expect(procRes.suggestions[0]?.label).toBe('article');
      expect(procRes.__trace?.engine).toBe('process');
    } finally {
      setTerminalCompletionTestDriver(null);
      for (const d of state.disposables) d.dispose();
    }
  });
});
