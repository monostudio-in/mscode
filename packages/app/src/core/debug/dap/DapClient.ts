// src/core/debug/dap/DapClient.ts
// Stateful DAP client: seq numbering, request/response correlation, timeout + cancel,
// ordered event delivery, reverse requests (runInTerminal, startDebugging), trackers & trace logs.

import type { IDapTransport } from './DapTransport';
import type {
  DapCapabilities,
  DapEvent,
  DapMessage,
  DapRequest,
  DapResponse,
} from './protocol';

export interface DebugAdapterTracker {
  onWillStartSession?(): void;
  onWillReceiveMessage?(message: DapMessage): void;
  onDidSendMessage?(message: DapMessage): void;
  onWillStopSession?(): void;
  onError?(error: Error): void;
  onExit?(code: number | undefined, signal: string | undefined): void;
}

export interface DapClientOptions {
  requestTimeoutMs?: number;
  trackers?: DebugAdapterTracker[];
  traceLogger?: (direction: 'C->A' | 'A->C' | 'SYS', message: string) => void;
}

interface PendingRequest {
  command: string;
  resolve: (body: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type ReverseRequestHandler = (
  args: Record<string, unknown> | undefined,
) => Promise<Record<string, unknown> | void> | Record<string, unknown> | void;

export class DapClient {
  private readonly transport: IDapTransport;
  private readonly defaultTimeoutMs: number;
  private readonly trackers: DebugAdapterTracker[];
  private readonly traceLogger?: (direction: 'C->A' | 'A->C' | 'SYS', message: string) => void;

  private seq = 1;
  private pending = new Map<number, PendingRequest>();
  private eventListeners = new Map<string, Set<(body: any, event: DapEvent) => void>>();
  private anyEventListeners = new Set<(event: DapEvent) => void>();
  private reverseHandlers = new Map<string, ReverseRequestHandler>();
  private closeListeners = new Set<(info: { code?: number; reason?: string; error?: Error }) => void>();
  private unsubTransport: Array<() => void> = [];
  private _capabilities: DapCapabilities = {};
  private _connected = false;
  private _disposed = false;

  constructor(transport: IDapTransport, options?: DapClientOptions) {
    this.transport = transport;
    this.defaultTimeoutMs = options?.requestTimeoutMs ?? 15000;
    this.trackers = options?.trackers ?? [];
    this.traceLogger = options?.traceLogger;
  }

  get capabilities(): DapCapabilities {
    return this._capabilities;
  }

  setCapabilities(caps: DapCapabilities): void {
    this._capabilities = { ...this._capabilities, ...caps };
  }

  get isConnected(): boolean {
    return this._connected && !this._disposed;
  }

  async start(): Promise<void> {
    if (this._disposed) throw new Error('DapClient is already disposed.');

    for (const tracker of this.trackers) {
      try {
        tracker.onWillStartSession?.();
      } catch {
        /* isolate tracker failures */
      }
    }

    this.unsubTransport.push(
      this.transport.onMessage((msg) => this.handleIncoming(msg)),
      this.transport.onError((err) => {
        this.traceLogger?.('SYS', `Transport error: ${err.message}`);
        for (const t of this.trackers) {
          try {
            t.onError?.(err);
          } catch {
            /* ignore */
          }
        }
      }),
      this.transport.onClose((info) => {
        this._connected = false;
        this.rejectAllPending(info.error ?? new Error(info.reason || 'Debug adapter closed unexpectedly.'));
        for (const t of this.trackers) {
          try {
            t.onExit?.(info.code, info.reason);
          } catch {
            /* ignore */
          }
        }
        for (const l of this.closeListeners) l(info);
      }),
    );

    await this.transport.start();
    this._connected = true;
    this.traceLogger?.('SYS', `Connected (${this.transport.kind})`);
  }

  onEvent<TBody = Record<string, unknown>>(
    eventName: string,
    listener: (body: TBody, event: DapEvent<TBody>) => void,
  ): () => void {
    let set = this.eventListeners.get(eventName);
    if (!set) {
      set = new Set();
      this.eventListeners.set(eventName, set);
    }
    set.add(listener as any);
    return () => set!.delete(listener as any);
  }

  onAnyEvent(listener: (event: DapEvent) => void): () => void {
    this.anyEventListeners.add(listener);
    return () => this.anyEventListeners.delete(listener);
  }

  onReverseRequest(command: string, handler: ReverseRequestHandler): () => void {
    this.reverseHandlers.set(command, handler);
    return () => {
      if (this.reverseHandlers.get(command) === handler) {
        this.reverseHandlers.delete(command);
      }
    };
  }

  onClose(listener: (info: { code?: number; reason?: string; error?: Error }) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  sendRequest<TRes = Record<string, unknown>, TArgs = Record<string, unknown>>(
    command: string,
    args?: TArgs,
    timeoutMs = this.defaultTimeoutMs,
  ): Promise<TRes> {
    if (!this._connected || this._disposed) {
      return Promise.reject(new Error(`Cannot send DAP request "${command}": adapter is not connected.`));
    }

    const requestSeq = this.seq++;
    const message: DapRequest<TArgs> = {
      seq: requestSeq,
      type: 'request',
      command,
      ...(args !== undefined ? { arguments: args } : {}),
    };

    return new Promise<TRes>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(requestSeq)) return;
        this.pending.delete(requestSeq);
        if (this._capabilities.supportsCancelRequest && this.isConnected) {
          void this.sendCancel(requestSeq).catch(() => {});
        }
        reject(new Error(`DAP request "${command}" timed out after ${timeoutMs}ms.`));
      }, timeoutMs);

      this.pending.set(requestSeq, {
        command,
        resolve: resolve as (b: unknown) => void,
        reject,
        timer,
      });

      this.dispatchOutgoing(message as DapMessage);
    });
  }

  async sendCancel(requestId: number): Promise<void> {
    if (!this.isConnected || !this._capabilities.supportsCancelRequest) return;
    const msg: DapRequest<{ requestId: number }> = {
      seq: this.seq++,
      type: 'request',
      command: 'cancel',
      arguments: { requestId },
    };
    this.dispatchOutgoing(msg as DapMessage);
  }

  async dispose(): Promise<void> {
    if (this._disposed) return;
    this._disposed = true;
    this._connected = false;

    for (const tracker of this.trackers) {
      try {
        tracker.onWillStopSession?.();
      } catch {
        /* ignore */
      }
    }

    this.rejectAllPending(new Error('Debug session ended.'));
    for (const unsub of this.unsubTransport) unsub();
    this.unsubTransport = [];
    await this.transport.dispose();
    this.eventListeners.clear();
    this.anyEventListeners.clear();
    this.reverseHandlers.clear();
    this.closeListeners.clear();
  }

  private dispatchOutgoing(msg: DapMessage): void {
    this.traceLogger?.('C->A', JSON.stringify(msg));
    for (const t of this.trackers) {
      try {
        t.onWillReceiveMessage?.(msg);
      } catch {
        /* ignore */
      }
    }
    this.transport.send(msg);
  }

  private handleIncoming(msg: DapMessage): void {
    this.traceLogger?.('A->C', JSON.stringify(msg));
    for (const t of this.trackers) {
      try {
        t.onDidSendMessage?.(msg);
      } catch {
        /* ignore */
      }
    }

    if (msg.type === 'response') {
      const resp = msg as DapResponse;
      const pending = this.pending.get(resp.request_seq);
      if (!pending) return;
      this.pending.delete(resp.request_seq);
      clearTimeout(pending.timer);
      if (resp.success) {
        pending.resolve(resp.body ?? {});
      } else {
        pending.reject(new Error(resp.message || `DAP request "${resp.command}" failed.`));
      }
      return;
    }

    if (msg.type === 'event') {
      const ev = msg as DapEvent;
      if (ev.event === 'capabilities' && ev.body && typeof (ev.body as any).capabilities === 'object') {
        this.setCapabilities((ev.body as any).capabilities as DapCapabilities);
      }
      const listeners = this.eventListeners.get(ev.event);
      if (listeners) {
        for (const l of listeners) {
          try {
            l(ev.body ?? {}, ev);
          } catch {
            /* isolate listener errors */
          }
        }
      }
      for (const l of this.anyEventListeners) {
        try {
          l(ev);
        } catch {
          /* ignore */
        }
      }
      return;
    }

    if (msg.type === 'request') {
      void this.handleReverseRequest(msg as DapRequest);
    }
  }

  private async handleReverseRequest(req: DapRequest): Promise<void> {
    const handler = this.reverseHandlers.get(req.command);
    if (!handler) {
      const resp: DapResponse = {
        seq: this.seq++,
        type: 'response',
        request_seq: req.seq,
        command: req.command,
        success: false,
        message: `Reverse request "${req.command}" is not supported by client.`,
      };
      this.dispatchOutgoing(resp);
      return;
    }

    try {
      const body = await handler(req.arguments);
      const resp: DapResponse = {
        seq: this.seq++,
        type: 'response',
        request_seq: req.seq,
        command: req.command,
        success: true,
        ...(body ? { body } : {}),
      };
      this.dispatchOutgoing(resp);
    } catch (err) {
      const resp: DapResponse = {
        seq: this.seq++,
        type: 'response',
        request_seq: req.seq,
        command: req.command,
        success: false,
        message: err instanceof Error ? err.message : String(err),
      };
      this.dispatchOutgoing(resp);
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }
}
