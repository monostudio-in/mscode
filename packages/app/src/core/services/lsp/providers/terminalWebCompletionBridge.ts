// packages/app/src/core/services/lsp/providers/terminalWebCompletionBridge.ts
//
// P4: Low-latency HTML/CSS completion bridge for Terminal LSP mode.
// When `html.server.mode === 'terminal'` and `html.completion.engine` is
// `'auto'` (default) or `'worker'`, routes `textDocument/completion` through the
// built-in `html-css` Web Worker while keeping hover/diagnostics/definitions on
// the external terminal language server.

import type * as monaco from '@/core/mono';
import type { LspState } from '../types';
import { createInitialState } from '../types';
import { createWorkerTransport, dispatchMessage, sendNotify, sendRequest } from '../LspTransport';
import { getDocUri } from '../utils/uriHelpers';
import { getTerminalWorkspaceWebFiles } from './terminalCssSelectors';

export type HtmlCompletionEngineSetting = 'auto' | 'worker' | 'process';

export function isWebCompletionLang(langId: string): boolean {
  return (
    langId === 'html' ||
    langId === 'handlebars' ||
    langId === 'razor' ||
    langId === 'css' ||
    langId === 'scss' ||
    langId === 'less'
  );
}

export function getHtmlCompletionEngineSetting(state: LspState): HtmlCompletionEngineSetting {
  const raw =
    state.configuration?.['html.completion.engine'] ??
    state.initializationOptions?.['html.completion.engine'] ??
    'auto';
  if (raw === 'process' || raw === 'worker' || raw === 'auto') return raw;
  return 'auto';
}

export function resolveHtmlCompletionEngine(
  state: LspState,
  langId: string,
): 'worker' | 'process' {
  if (state.mode !== 'terminal' || !isWebCompletionLang(langId)) {
    return state.mode === 'web-worker' ? 'worker' : 'process';
  }
  const setting = getHtmlCompletionEngineSetting(state);
  return setting === 'process' ? 'process' : 'worker';
}

export interface TerminalWebCompletionDriver {
  requestCompletion: (params: {
    uri: string;
    languageId: string;
    version: number;
    text: string;
    position: { line: number; character: number };
    context: { triggerKind: number; triggerCharacter?: string };
    signal?: AbortSignal;
    configuration: Record<string, unknown>;
    initializationOptions: Record<string, unknown>;
  }) => Promise<unknown>;
  dispose?: () => void;
}

let customWorkerFactory: (() => Worker) | null = null;
let customDriver: TerminalWebCompletionDriver | null = null;

interface WorkerBridgeSession {
  state: LspState;
  worker: Worker;
  initPromise: Promise<boolean>;
  openedDocs: Map<string, { version: number; text: string }>;
  lastSyncSignature: string;
}

let activeBridge: WorkerBridgeSession | null = null;

export function setTerminalCompletionWorkerFactory(factory: (() => Worker) | null): void {
  customWorkerFactory = factory;
  disposeTerminalWebCompletionBridge();
}

export function setTerminalCompletionTestDriver(driver: TerminalWebCompletionDriver | null): void {
  customDriver = driver;
  disposeTerminalWebCompletionBridge();
}

export function disposeTerminalWebCompletionBridge(): void {
  if (!activeBridge) return;
  try {
    activeBridge.state.transport?.close();
  } catch {
    /* ignore */
  }
  activeBridge = null;
}

async function resolveWorkerFactory(): Promise<(() => Worker) | null> {
  if (customWorkerFactory) return customWorkerFactory;
  try {
    const mod = await import('@/features/extensions/builtin/builtinExtensions');
    return mod.getBuiltinWorkerFactory('html-css') ?? null;
  } catch {
    return null;
  }
}

async function ensureWorkerBridge(parentState: LspState): Promise<WorkerBridgeSession | null> {
  if (activeBridge && activeBridge.state.transport?.isOpen) {
    const ok = await activeBridge.initPromise;
    if (ok) return activeBridge;
    disposeTerminalWebCompletionBridge();
  }

  const factory = await resolveWorkerFactory();
  if (!factory) return null;

  let worker: Worker;
  try {
    worker = factory();
  } catch {
    return null;
  }

  const bridgeState = createInitialState();
  bridgeState.mode = 'web-worker';
  bridgeState.languageId = parentState.languageId || 'html';
  bridgeState.rootUri = parentState.rootUri || 'file:///sdcard';
  bridgeState.configuration = { ...(parentState.configuration || {}) };
  bridgeState.initializationOptions = { ...(parentState.initializationOptions || {}) };
  bridgeState.transport = createWorkerTransport(worker);

  worker.onmessage = (event: MessageEvent<any>) => {
    const msg = event?.data;
    if (!msg || typeof msg !== 'object' || msg.__workerReady) return;
    dispatchMessage(bridgeState, msg, () => {
      /* Diagnostics/notifications stay owned by primary terminal LSP */
    });
  };

  worker.onerror = () => {
    disposeTerminalWebCompletionBridge();
  };

  const initPromise = sendRequest(
    bridgeState,
    'initialize',
    {
      processId: null,
      rootUri: bridgeState.rootUri,
      capabilities: {
        textDocument: {
          completion: {
            completionItem: {
              snippetSupport: true,
              commitCharactersSupport: true,
              documentationFormat: ['markdown', 'plaintext'],
              resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] },
            },
          },
        },
      },
      initializationOptions: bridgeState.initializationOptions,
    },
    { timeoutMs: 5_000 },
  )
    .then(() => {
      bridgeState.initialized = true;
      sendNotify(bridgeState, 'initialized', {});
      return true;
    })
    .catch(() => false);

  const session: WorkerBridgeSession = {
    state: bridgeState,
    worker,
    initPromise,
    openedDocs: new Map(),
    lastSyncSignature: '',
  };
  activeBridge = session;

  const ready = await initPromise;
  if (!ready) {
    disposeTerminalWebCompletionBridge();
    return null;
  }
  return session;
}

export interface TerminalWorkerCompletionResult {
  usedWorker: boolean;
  result: unknown;
}

/**
 * Attempts to serve `textDocument/completion` via the built-in `html-css` worker
 * while keeping the primary terminal server active for all other LSP features.
 * Returns `{ usedWorker: false, result: undefined }` if worker is unavailable or failed.
 */
export async function requestTerminalWebWorkerCompletion(
  state: LspState,
  model: monaco.editor.ITextModel,
  position: { lineNumber: number; column: number },
  triggerKind: number,
  triggerCharacter: string | undefined,
  signal?: AbortSignal,
): Promise<TerminalWorkerCompletionResult> {
  const langId = model.getLanguageId();
  if (resolveHtmlCompletionEngine(state, langId) !== 'worker') {
    return { usedWorker: false, result: undefined };
  }

  const docUri = getDocUri(model, state);
  const version = model.getVersionId?.() ?? 1;
  const text = model.getValue() as string;
  const lspPosition = { line: position.lineNumber - 1, character: position.column - 1 };
  const lspContext = { triggerKind, triggerCharacter };

  if (customDriver) {
    const result = await customDriver.requestCompletion({
      uri: docUri,
      languageId: langId,
      version,
      text,
      position: lspPosition,
      context: lspContext,
      signal,
      configuration: state.configuration || {},
      initializationOptions: state.initializationOptions || {},
    });
    return { usedWorker: true, result };
  }

  const bridge = await ensureWorkerBridge(state);
  if (!bridge) {
    return { usedWorker: false, result: undefined };
  }
  if (signal?.aborted) {
    throw Object.assign(new Error('Cancelled completion request'), { name: 'AbortError' });
  }

  // Keep workspace HTML/CSS index fresh in the worker
  const webFiles = getTerminalWorkspaceWebFiles();
  if (webFiles.length > 0) {
    const sig = webFiles.map((f) => `${f.uri}:${f.text.length}`).join('|');
    if (sig !== bridge.lastSyncSignature) {
      bridge.lastSyncSignature = sig;
      sendNotify(bridge.state, 'mscode/syncFiles', { files: webFiles });
    }
  }

  const prevDoc = bridge.openedDocs.get(docUri);
  if (!prevDoc) {
    bridge.openedDocs.set(docUri, { version, text });
    sendNotify(bridge.state, 'textDocument/didOpen', {
      textDocument: {
        uri: docUri,
        languageId: langId,
        version,
        text,
      },
    });
  } else if (prevDoc.version !== version || prevDoc.text !== text) {
    bridge.openedDocs.set(docUri, { version, text });
    sendNotify(bridge.state, 'textDocument/didChange', {
      textDocument: { uri: docUri, version },
      contentChanges: [{ text }],
    });
  }

  const result = await sendRequest(
    bridge.state,
    'textDocument/completion',
    {
      textDocument: { uri: docUri },
      position: lspPosition,
      context: lspContext,
    },
    { signal, timeoutMs: 5_000 },
  );

  return { usedWorker: true, result };
}
