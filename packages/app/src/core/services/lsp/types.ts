// src/core/services/lsp/types.ts
//
// Shared LSP connection state + option types used by transport, protocol,
// document manager, and Monaco providers.

import type * as monaco from '@/core/mono';

export interface ILspTransport {
  readonly kind: 'websocket' | 'worker';
  readonly isOpen: boolean;
  send(msg: object): void;
  close(): void;
}

export interface LspOptions {
  mode?: 'web-worker' | 'terminal';
  workerFactory?: () => Worker;
  hover?: boolean;
  completion?: boolean;
  signatureHelp?: boolean;
  diagnostics?: boolean;
  linting?: boolean;
  references?: boolean;
  definition?: boolean;
  rename?: boolean;
  documentHighlight?: boolean;
  documentSymbol?: boolean;
  documentLink?: boolean;
  codeActions?: boolean;
  codeLens?: boolean;
  foldingRange?: boolean;
  selectionRange?: boolean;
  inlayHints?: boolean;
  semanticTokens?: boolean;
  formatting?: boolean;
  onTypeFormatting?: boolean;
  colorProvider?: boolean;
  rootUri?: string;
  initializationOptions?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: unknown;
}

export interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: unknown;
}

export interface LspState {
  /** Active WebSocket to the language server (null when disconnected or in worker mode). */
  ws: WebSocket | null;
  /** Unified transport abstraction (WebSocket or Web Worker). */
  transport: ILspTransport | null;
  /** Active server mode ('web-worker' or 'terminal'). */
  mode: 'web-worker' | 'terminal';
  /** Language id the connection was opened for (e.g. "typescript"). */
  languageId: string;
  /** Workspace root URI sent during initialize. */
  rootUri: string;
  /** Extra options forwarded as initialize.initializationOptions. */
  initializationOptions: Record<string, unknown>;
  /**
   * Flat settings snapshot used to answer workspace/configuration requests.
   * typescript-language-server re-reads inlay / validate prefs from here after
   * initialize — empty answers would wipe initializationOptions.preferences.
   */
  configuration: Record<string, unknown>;
  /** Server capabilities from the initialize result (skip unsupported providers). */
  serverCapabilities: Record<string, unknown>;
  /** True after initialize/initialized handshake completed. */
  initialized: boolean;
  /** True while handshake is in flight. */
  isInitializing: boolean;
  /** Monaco provider disposables registered for this connection. */
  disposables: monaco.IDisposable[];
  /** Model-key → LSP file URI map. */
  modelUriMap: Map<string, string>;
  /** Set of URIs already sent via textDocument/didOpen. */
  openedUris: Set<string>;
  /**
   * Per-model content-change listeners (modelKey → disposable).
   * Keeps the language server in sync while the user types so diagnostics
   * / inlay hints refresh without requiring a tab switch.
   */
  contentListeners: Map<string, monaco.IDisposable>;
  /** Debounce timers for didChange (modelKey → timeout handle). */
  changeDebounceTimers: Map<string, ReturnType<typeof setTimeout>>;
  /** Monotonic JSON-RPC request id. */
  msgId: number;
  /** Pending request id → { resolve, reject, timer, method }. */
  pendingRequests: Map<
    number,
    {
      resolve: (v: unknown) => void;
      reject: (e: unknown) => void;
      timer?: ReturnType<typeof setTimeout>;
      method?: string;
    }
  >;
  /** Incoming frame buffer (text). */
  buffer: string;
  /** TextDecoder for binary frames. */
  decoder: TextDecoder;
  /** In-flight initialize promise. */
  _initPromise: Promise<void> | null;
  _initResolve: (() => void) | null;
  _initReject: ((e: Error) => void) | null;
}

export function createInitialState(): LspState {
  return {
    ws: null,
    transport: null,
    mode: 'terminal',
    languageId: '',
    rootUri: 'file:///sdcard',
    initializationOptions: {},
    configuration: {},
    serverCapabilities: {},
    initialized: false,
    isInitializing: false,
    disposables: [],
    modelUriMap: new Map(),
    openedUris: new Set(),
    contentListeners: new Map(),
    changeDebounceTimers: new Map(),
    msgId: 1,
    pendingRequests: new Map(),
    buffer: '',
    decoder: new TextDecoder('utf-8'),
    _initPromise: null,
    _initResolve: null,
    _initReject: null,
  };
}
