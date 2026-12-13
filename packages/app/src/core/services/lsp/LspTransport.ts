// src/core/services/lsp/LspTransport.ts

import type { LspState, ILspTransport, JsonRpcRequest, JsonRpcNotification } from './types';
import { handleServerRequest } from './lspRequestHandler';

/** Shared TextEncoder instance utilized across framing calculations to protect multi-byte characters */
const ENCODER = new TextEncoder();

// ─── INTERNAL STREAM FRAMING HELPERS ──────────────────────────────────────────

/**
 * Wraps raw stringified payloads inside canonical Content-Length headers.
 * Uses exact byte-length evaluations instead of string character counts.
 */
export function frame(body: string): string {
  return `Content-Length: ${ENCODER.encode(body).length}\r\n\r\n${body}`;
}

/**
 * Wraps a WebSocket in the unified ILspTransport interface (Content-Length framed).
 */
export function createWebSocketTransport(ws: WebSocket): ILspTransport {
  return {
    kind: 'websocket',
    get isOpen() {
      return ws.readyState === WebSocket.OPEN;
    },
    send(msg: object) {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(frame(JSON.stringify(msg)));
    },
    close() {
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      if (ws.readyState < WebSocket.CLOSING) ws.close();
    },
  };
}

/**
 * Wraps a browser Web Worker in the unified ILspTransport interface (structured postMessage JSON-RPC).
 */
export function createWorkerTransport(worker: Worker): ILspTransport {
  let open = true;
  return {
    kind: 'worker',
    get isOpen() {
      return open;
    },
    send(msg: object) {
      if (!open) return;
      worker.postMessage(msg);
    },
    close() {
      open = false;
      worker.onmessage = null;
      worker.onerror = null;
      try {
        worker.terminate();
      } catch {
        /* ignore */
      }
    },
  };
}

/** True when either the unified transport or legacy raw WebSocket is open. */
export function isTransportOpen(state: LspState): boolean {
  if (state.transport) return state.transport.isOpen;
  return state.ws !== null && state.ws.readyState === WebSocket.OPEN;
}

function sendRaw(state: LspState, payload: object): void {
  if (state.transport) {
    state.transport.send(payload);
    return;
  }
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(frame(JSON.stringify(payload)));
  }
}

// ─── PUBLIC LOW-LEVEL TRANSPORT OPERATIONS ────────────────────────────────────

/**
 * Transmits a fire-and-forget asynchronous notification to the language server.
 */
export function sendNotify(state: LspState, method: string, params: unknown): void {
  if (!isTransportOpen(state)) return;

  console.log(`[LSP] [NOTIFY →] ${method}`);
  sendRaw(state, { jsonrpc: '2.0', method, params } as JsonRpcNotification);
}

/**
 * Executes an asynchronous request-response RPC interaction cycle.
 */
export function sendRequest(state: LspState, method: string, params: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (!isTransportOpen(state)) {
      return reject(new Error('LSP transport is closed or not currently open'));
    }

    const id = state.msgId++;
    state.pendingRequests.set(id, { resolve, reject });
    console.log(`[LSP] [REQUEST →] ${method} (id: ${id})`);

    sendRaw(state, { jsonrpc: '2.0', id, method, params } as JsonRpcRequest);

    // Cold start on Android (pyright + node via linker) can exceed 10s
    const timeoutMs = method === 'initialize' ? 45_000 : 15_000;
    setTimeout(() => {
      if (state.pendingRequests.has(id)) {
        state.pendingRequests.delete(id);
        reject(new Error(
          method === 'initialize'
            ? 'LSP initialize timeout'
            : `Language server interaction timed out on command: ${method}`,
        ));
      }
    }, timeoutMs);
  });
}

/**
 * Forwards matching resolution data back to the server following an explicit internal query request.
 */
export function sendResponse(state: LspState, id: number, result: any): void {
  if (!isTransportOpen(state)) return;
  sendRaw(state, { jsonrpc: '2.0', id, result });
}

/**
 * Continuously scans and decodes incoming raw framed stream buffers.
 * Unpacks discrete complete JSON messages using binary slicing blocks to accommodate split network ticks.
 * 
 * @param state The central language server operational state cache context.
 * @param onMessage Structural completion callback triggered when message bodies are verified.
 */
export function processBuffer(
  state: LspState,
  onMessage: (msg: any) => void,
): void {
  while (true) {
    const match = state.buffer.match(/Content-Length:\s*(\d+)\r\n(?:[^\r\n]+\r\n)*\r\n/i);
    if (!match) break;

    const contentLength = parseInt(match[1], 10);
    
    // Convert string states to binary representations to prevent multi-byte symbol offset drifting
    const bufferBytes = ENCODER.encode(state.buffer);
    const headerStartBytes = ENCODER.encode(state.buffer.slice(0, match.index!)).length;
    const headerLenBytes = ENCODER.encode(match[0]).length;
    
    const msgStart = headerStartBytes + headerLenBytes;
    const totalBytes = msgStart + contentLength;

    // Structural Guard: Postpone processing loops if trailing network frames remain unbuffered
    if (bufferBytes.length < totalBytes) break;

    const jsonStr = state.decoder.decode(bufferBytes.slice(msgStart, totalBytes));
    const remainingBytes = bufferBytes.slice(totalBytes);
    state.buffer = state.decoder.decode(remainingBytes);

    try {
      const msg = JSON.parse(jsonStr);
      if (msg?.error) {
        console.error(
          '[LSP] [← RECV ERROR]',
          `id:${msg.id}`,
          JSON.stringify(msg.error),
        );
      } else {
        console.log(
          `[LSP] [← RECV]`,
          msg?.method ?? `id:${msg?.id}`,
          msg?.result && typeof msg.result === 'object'
            ? `(keys: ${Object.keys(msg.result).slice(0, 8).join(',')})`
            : '',
        );
      }
      onMessage(msg);
    } catch (e) {
      console.error('[LSP] Stream chunk parsing exception:', e, 'raw=', jsonStr.slice(0, 200));
    }
  }
}

/**
 * Build answers for workspace/configuration.
 * Items look like { section?: string, scopeUri?: string }.
 * We walk dotted section names against state.configuration and
 * initializationOptions.preferences so TLS keeps inlay hints enabled.
 */
export function resolveWorkspaceConfiguration(state: LspState, params: any): unknown[] {
  const items: Array<{ section?: string; scopeUri?: string }> =
    Array.isArray(params?.items) ? params.items : [];

  const cfg = state.configuration || {};
  const initPrefs =
    ((state.initializationOptions?.preferences as Record<string, unknown>) || {});

  // Defaults that match VS Code / TLS expectations when settings are missing
  const tsInlayDefaults: Record<string, unknown> = {
    enabled: true,
    parameterNames: {
      enabled: initPrefs.includeInlayParameterNameHints ?? 'all',
      suppressWhenArgumentMatchesName:
        initPrefs.includeInlayParameterNameHintsWhenArgumentMatchesName === false,
    },
    parameterTypes: {
      enabled: initPrefs.includeInlayFunctionParameterTypeHints !== false,
    },
    variableTypes: {
      enabled: initPrefs.includeInlayVariableTypeHints !== false,
      suppressWhenTypeMatchesName:
        initPrefs.includeInlayVariableTypeHintsWhenTypeMatchesName === false,
    },
    propertyDeclarationTypes: {
      enabled: initPrefs.includeInlayPropertyDeclarationTypeHints !== false,
    },
    functionLikeReturnTypes: {
      enabled: initPrefs.includeInlayFunctionLikeReturnTypeHints !== false,
    },
    enumMemberValues: {
      enabled: initPrefs.includeInlayEnumMemberValueHints !== false,
    },
  };

  // Build rust-analyzer config view from initializationOptions + dotted rust-analyzer.* settings
  const buildRustAnalyzerConfig = (): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...(state.initializationOptions || {}) };
    delete out.clangdFileStatus;
    for (const [k, v] of Object.entries(cfg)) {
      if (!k.startsWith('rust-analyzer.')) continue;
      const segs = k.slice('rust-analyzer.'.length).split('.');
      let cur: any = out;
      for (let i = 0; i < segs.length - 1; i++) {
        const s = segs[i];
        if (cur[s] == null || typeof cur[s] !== 'object') cur[s] = {};
        cur = cur[s];
      }
      cur[segs[segs.length - 1]] = v;
    }
    return out;
  };

  function lookup(section: string | undefined): unknown {
    if (!section) {
      // Whole settings object
      return {
        ...cfg,
        ...(state.languageId === 'rust' ? { 'rust-analyzer': buildRustAnalyzerConfig() } : {}),
        typescript: {
          inlayHints: tsInlayDefaults,
          ...(typeof cfg.typescript === 'object' ? (cfg.typescript as object) : {}),
        },
        javascript: {
          inlayHints: tsInlayDefaults,
          ...(typeof cfg.javascript === 'object' ? (cfg.javascript as object) : {}),
        },
      };
    }

    if (section === 'rust-analyzer') {
      return buildRustAnalyzerConfig();
    }
    if (section.startsWith('rust-analyzer.')) {
      const ra = buildRustAnalyzerConfig();
      const subParts = section.slice('rust-analyzer.'.length).split('.');
      let cur: any = ra;
      for (const p of subParts) {
        if (cur == null || typeof cur !== 'object') return null;
        cur = cur[p];
      }
      return cur ?? null;
    }

    // Exact flat key (e.g. "typescript.inlayHints.enabled")
    if (Object.prototype.hasOwnProperty.call(cfg, section)) {
      return cfg[section];
    }

    // Nested walk: "typescript.inlayHints" → { enabled, parameterNames, ... }
    const parts = section.split('.');
    let node: any = {
      typescript: { inlayHints: tsInlayDefaults, preferences: initPrefs },
      javascript: { inlayHints: tsInlayDefaults, preferences: initPrefs },
      // Also expose init preferences under common paths TLS may query
      ...cfg,
    };

    // Overlay flat dotted keys from cfg into nested shape
    for (const [k, v] of Object.entries(cfg)) {
      if (!k.includes('.')) continue;
      const segs = k.split('.');
      let cur: any = node;
      for (let i = 0; i < segs.length - 1; i++) {
        const s = segs[i];
        if (cur[s] == null || typeof cur[s] !== 'object') cur[s] = {};
        cur = cur[s];
      }
      cur[segs[segs.length - 1]] = v;
    }

    for (const p of parts) {
      if (node == null || typeof node !== 'object') return null;
      node = node[p];
    }
    return node ?? null;
  }

  const result = items.map((it) => lookup(it.section));
  console.log(
    `[LSP] workspace/configuration → ${items.map((i) => i.section ?? '(root)').join(', ')}`,
  );
  return result;
}

/**
 * Route incoming unpacked payloads based on message structural fingerprints.
 * Automatically replies to telemetry signals and lifecycle progress structures.
 * 
 * @param state The central language server operational state cache context.
 * @param msg Processed multi-layered dynamic payload structure.
 * @param onNotification Redirection callback routing asynchronous message vectors.
 */
export function dispatchMessage(
  state: LspState,
  msg: any,
  onNotification: (method: string, params: any) => void,
): void {
  if (msg.id != null && msg.method) {
    // ── SERVER → CLIENT REQUEST LAYER ──
    void handleServerRequest(state, msg.id, msg.method, msg.params, resolveWorkspaceConfiguration);
  } else if (msg.id != null) {
    // ── OUTGOING REQUEST RESPONSE RESOLUTION LAYER ──
    const pending = state.pendingRequests.get(msg.id);
    if (pending) {
      state.pendingRequests.delete(msg.id);
      if (msg.error) {
        const errObj = msg.error;
        const detail =
          typeof errObj === 'object'
            ? (errObj.message || JSON.stringify(errObj))
            : String(errObj);
        console.error('[LSP] request failed id=' + msg.id + ':', detail);
        pending.reject(
          errObj instanceof Error
            ? errObj
            : Object.assign(new Error(detail), { lspError: errObj }),
        );
      } else {
        pending.resolve(msg.result);
      }
    }
  } else if (msg.method) {
    // ── SERVER ASYNCHRONOUS NOTIFICATION LAYER ──
    onNotification(msg.method, msg.params);
  }
}
