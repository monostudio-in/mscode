// src/core/debug/DebugSession.ts
// Single DAP session lifecycle, stepping controls, threads/stackTrace/scopes/variables/evaluate,
// and breakpoint synchronization.

import type { BreakpointManager } from './BreakpointManager';
import type { DebugConfiguration } from './ConfigurationManager';
import { DapClient } from './dap/DapClient';
import { resolveDebugStoragePath, type DebugAdapterExecEnv } from './dap/DapTransport';
import type {
  DapCapabilities,
  DapCompletionItem,
  DapEvaluateResponse,
  DapExceptionInfoResponse,
  DapGotoTarget,
  DapOutputEventBody,
  DapScope,
  DapSource,
  DapStackFrame,
  DapStoppedEventBody,
  DapThread,
  DapVariable,
} from './dap/protocol';

export type DebugSessionState = 'initializing' | 'running' | 'stopped' | 'terminated';

export interface DebugSessionEvents {
  onStateChange?: (session: DebugSession) => void;
  onStopped?: (session: DebugSession, body: DapStoppedEventBody) => void;
  onContinued?: (session: DebugSession, threadId?: number) => void;
  onOutput?: (session: DebugSession, body: DapOutputEventBody) => void;
  onCustomEvent?: (session: DebugSession, event: string, body: unknown) => void;
  onTerminated?: (session: DebugSession, restart?: unknown) => void;
  onInvalidated?: (session: DebugSession, areas?: string[]) => void;
}

export class DebugSession {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  readonly workspaceFolder?: string;
  readonly configuration: DebugConfiguration;
  readonly parentSession?: DebugSession;
  readonly client: DapClient;

  private readonly breakpoints: BreakpointManager;
  private readonly events: DebugSessionEvents;
  private readonly execEnv?: DebugAdapterExecEnv;
  private readonly nativeDataDir?: string;
  private _state: DebugSessionState = 'initializing';
  private _threads: DapThread[] = [];
  private _stoppedThreadId?: number;
  private _stoppedReason?: string;
  private _disposed = false;
  private stateSeq = 0;
  private initializedResolver: (() => void) | null = null;
  private initializedPromise: Promise<void>;

  constructor(params: {
    id: string;
    configuration: DebugConfiguration;
    workspaceFolder?: string;
    parentSession?: DebugSession;
    client: DapClient;
    breakpoints: BreakpointManager;
    events: DebugSessionEvents;
    execEnv?: DebugAdapterExecEnv;
    nativeDataDir?: string;
  }) {
    this.id = params.id;
    this.type = params.configuration.type;
    this.name = params.configuration.name;
    this.workspaceFolder = params.workspaceFolder;
    this.configuration = params.configuration;
    this.parentSession = params.parentSession;
    this.client = params.client;
    this.breakpoints = params.breakpoints;
    this.events = params.events;
    this.execEnv = params.execEnv;
    this.nativeDataDir = params.nativeDataDir;

    this.initializedPromise = new Promise<void>((resolve) => {
      this.initializedResolver = resolve;
    });

    this.bindClientEvents();
  }

  get state(): DebugSessionState {
    return this._state;
  }

  get capabilities(): DapCapabilities {
    return this.client.capabilities;
  }

  get threads(): DapThread[] {
    return this._threads;
  }

  get stoppedThreadId(): number | undefined {
    return this._stoppedThreadId;
  }

  get stoppedReason(): string | undefined {
    return this._stoppedReason;
  }

  get request(): string {
    return this.configuration.request;
  }

  private setState(next: DebugSessionState): void {
    this.stateSeq++;
    if (this._state === next) return;
    this._state = next;
    this.events.onStateChange?.(this);
  }

  private toAdapterPath(filePath: string): string {
    if (!this.execEnv || !filePath.includes('ms-storage://')) return filePath;
    return resolveDebugStoragePath(filePath, this.execEnv, this.nativeDataDir);
  }

  ensureThread(thread: DapThread): void {
    if (!this._threads.some((t) => t.id === thread.id)) {
      this._threads = [...this._threads, thread];
    }
  }

  private bindClientEvents(): void {
    this.client.onEvent('initialized', () => {
      this.initializedResolver?.();
      this.initializedResolver = null;
    });

    this.client.onEvent<DapStoppedEventBody>('stopped', (body) => {
      this._stoppedThreadId = body.threadId ?? this._threads[0]?.id ?? 1;
      this._stoppedReason = body.reason;
      this.setState('stopped');
      this.events.onStopped?.(this, body);
    });

    this.client.onEvent<{ threadId?: number; allThreadsContinued?: boolean }>('continued', (body) => {
      this._stoppedReason = undefined;
      this.setState('running');
      this.events.onContinued?.(this, body.threadId);
    });

    this.client.onEvent<DapOutputEventBody>('output', (body) => {
      this.events.onOutput?.(this, body);
    });

    this.client.onEvent<{ reason?: string; breakpoint?: any }>('breakpoint', (body) => {
      if (body.breakpoint) {
        this.breakpoints.handleBreakpointEvent(body.reason ?? 'changed', body.breakpoint);
      }
    });

    this.client.onEvent<{ reason?: string; threadId?: number }>('thread', () => {
      void this.refreshThreads().catch(() => {});
    });

    this.client.onEvent<{ areas?: string[] }>('invalidated', (body) => {
      this.events.onInvalidated?.(this, body.areas);
    });

    this.client.onEvent<{ restart?: unknown }>('terminated', (body) => {
      this.setState('terminated');
      this.events.onTerminated?.(this, body.restart);
    });

    this.client.onEvent('exited', () => {
      this.setState('terminated');
    });

    this.client.onAnyEvent((ev) => {
      const standard = new Set([
        'initialized',
        'stopped',
        'continued',
        'exited',
        'terminated',
        'thread',
        'output',
        'breakpoint',
        'module',
        'loadedSource',
        'process',
        'capabilities',
        'progressStart',
        'progressUpdate',
        'progressEnd',
        'invalidated',
        'memory',
      ]);
      if (!standard.has(ev.event)) {
        this.events.onCustomEvent?.(this, ev.event, ev.body);
      }
    });

    this.client.onClose(() => {
      if (this._state !== 'terminated') {
        this.setState('terminated');
        this.events.onTerminated?.(this);
      }
    });
  }

  /**
   * Standard DAP startup sequence:
   * 1. `initialize`
   * 2. Send `launch` or `attach` (starts in parallel with waiting for `initialized` event)
   * 3. Sync source, function, data, and exception breakpoints
   * 4. `configurationDone`
   */
  async initializeAndStart(locale = 'en'): Promise<void> {
    await this.client.start();

    const caps = await this.client.sendRequest<DapCapabilities>('initialize', {
      clientID: 'mscode',
      clientName: 'Mono Studio',
      adapterID: this.type,
      locale,
      linesStartAt1: true,
      columnsStartAt1: true,
      pathFormat: 'path',
      supportsVariableType: true,
      supportsVariablePaging: true,
      supportsRunInTerminalRequest: true,
      supportsProgressReporting: true,
      supportsInvalidatedEvent: true,
      supportsStartDebuggingRequest: true,
    });
    this.client.setCapabilities(caps ?? {});
    this.breakpoints.setExceptionFiltersFromCapabilities(caps?.exceptionBreakpointFilters);

    const requestCmd = this.configuration.request === 'attach' ? 'attach' : 'launch';
    const launchPromise = this.client.sendRequest(requestCmd, { ...this.configuration });

    // Wait for `initialized` event (or brief fallback if adapter answers launch immediately without initialized)
    await Promise.race([
      this.initializedPromise,
      launchPromise.then(() => new Promise<void>((r) => setTimeout(r, 150))),
    ]);

    await this.syncAllBreakpoints();

    if (this.capabilities.supportsConfigurationDoneRequest !== false) {
      try {
        await this.client.sendRequest('configurationDone');
      } catch {
        /* some minimal adapters omit configurationDone */
      }
    }

    await launchPromise;

    if (this._state === 'initializing') {
      this.setState('running');
    }
  }

  async syncAllBreakpoints(): Promise<void> {
    if (!this.client.isConnected) return;
    const files = this.breakpoints.getSourceBreakpointFiles();
    for (const filePath of files) {
      await this.syncSourceBreakpointsForFile(filePath);
    }

    if (this.capabilities.supportsFunctionBreakpoints) {
      try {
        const res = await this.client.sendRequest<{ breakpoints?: any[] }>('setFunctionBreakpoints', {
          breakpoints: this.breakpoints.toDapFunctionBreakpoints(),
        });
        if (Array.isArray(res?.breakpoints)) {
          this.breakpoints.reconcileFunctionBreakpoints(res.breakpoints);
        }
      } catch {
        /* ignore */
      }
    }

    if (this.capabilities.supportsDataBreakpoints) {
      const dataBps = this.breakpoints.toDapDataBreakpoints();
      if (dataBps.length > 0) {
        try {
          await this.client.sendRequest('setDataBreakpoints', { breakpoints: dataBps });
        } catch {
          /* ignore */
        }
      }
    }

    try {
      await this.client.sendRequest('setExceptionBreakpoints', {
        filters: this.breakpoints.getEnabledExceptionFilterIds(),
      });
    } catch {
      /* ignore */
    }
  }

  async syncSourceBreakpointsForFile(filePath: string): Promise<void> {
    if (!this.client.isConnected) return;
    const bps = this.breakpoints.toDapSourceBreakpoints(filePath);
    const adapterPath = this.toAdapterPath(filePath);
    try {
      const res = await this.client.sendRequest<{ breakpoints?: any[] }>('setBreakpoints', {
        source: { path: adapterPath, name: adapterPath.split('/').pop() },
        breakpoints: bps,
        lines: bps.map((b) => b.line),
      });
      if (Array.isArray(res?.breakpoints)) {
        this.breakpoints.reconcileSourceBreakpoints(filePath, res.breakpoints);
      }
    } catch {
      /* ignore */
    }
  }

  // ─── EXECUTION CONTROLS ─────────────────────────────────────────────────────

  async continue(threadId?: number): Promise<void> {
    const tid = threadId ?? this._stoppedThreadId ?? this._threads[0]?.id ?? 1;
    const seqBefore = this.stateSeq;
    await this.client.sendRequest('continue', { threadId: tid });
    if (this.stateSeq === seqBefore && this._state !== 'terminated') {
      this.setState('running');
    }
  }

  async pause(threadId?: number): Promise<void> {
    const tid = threadId ?? this._threads[0]?.id ?? 1;
    await this.client.sendRequest('pause', { threadId: tid });
  }

  async stepOver(threadId?: number): Promise<void> {
    const tid = threadId ?? this._stoppedThreadId ?? this._threads[0]?.id ?? 1;
    const seqBefore = this.stateSeq;
    await this.client.sendRequest('next', { threadId: tid });
    if (this.stateSeq === seqBefore && this._state !== 'terminated') {
      this.setState('running');
    }
  }

  async stepInto(threadId?: number): Promise<void> {
    const tid = threadId ?? this._stoppedThreadId ?? this._threads[0]?.id ?? 1;
    const seqBefore = this.stateSeq;
    await this.client.sendRequest('stepIn', { threadId: tid });
    if (this.stateSeq === seqBefore && this._state !== 'terminated') {
      this.setState('running');
    }
  }

  async stepOut(threadId?: number): Promise<void> {
    const tid = threadId ?? this._stoppedThreadId ?? this._threads[0]?.id ?? 1;
    const seqBefore = this.stateSeq;
    await this.client.sendRequest('stepOut', { threadId: tid });
    if (this.stateSeq === seqBefore && this._state !== 'terminated') {
      this.setState('running');
    }
  }

  async stepBack(threadId?: number): Promise<void> {
    if (!this.capabilities.supportsStepBack) return;
    const tid = threadId ?? this._stoppedThreadId ?? this._threads[0]?.id ?? 1;
    const seqBefore = this.stateSeq;
    await this.client.sendRequest('stepBack', { threadId: tid });
    if (this.stateSeq === seqBefore && this._state !== 'terminated') {
      this.setState('running');
    }
  }

  async reverseContinue(threadId?: number): Promise<void> {
    if (!this.capabilities.supportsStepBack) return;
    const tid = threadId ?? this._stoppedThreadId ?? this._threads[0]?.id ?? 1;
    const seqBefore = this.stateSeq;
    await this.client.sendRequest('reverseContinue', { threadId: tid });
    if (this.stateSeq === seqBefore && this._state !== 'terminated') {
      this.setState('running');
    }
  }

  async restartFrame(frameId: number): Promise<void> {
    if (!this.capabilities.supportsRestartFrame) return;
    const seqBefore = this.stateSeq;
    await this.client.sendRequest('restartFrame', { frameId });
    if (this.stateSeq === seqBefore && this._state !== 'terminated') {
      this.setState('running');
    }
  }

  async runToCursor(filePath: string, line: number): Promise<void> {
    const adapterPath = this.toAdapterPath(filePath);
    if (this.capabilities.supportsGotoTargetsRequest) {
      try {
        const targetsRes = await this.client.sendRequest<{ targets?: DapGotoTarget[] }>('gotoTargets', {
          source: { path: adapterPath },
          line,
        });
        const target = targetsRes?.targets?.[0];
        if (target) {
          const tid = this._stoppedThreadId ?? this._threads[0]?.id ?? 1;
          await this.client.sendRequest('goto', { threadId: tid, targetId: target.id });
          return;
        }
      } catch {
        /* fall back to temporary breakpoint */
      }
    }
    const existing = this.breakpoints.toDapSourceBreakpoints(filePath);
    await this.client.sendRequest('setBreakpoints', {
      source: { path: adapterPath },
      breakpoints: [...existing, { line }],
    });
    await this.continue();
  }

  async restart(): Promise<boolean> {
    if (!this.capabilities.supportsRestartRequest) return false;
    await this.client.sendRequest('restart', { arguments: this.configuration });
    return true;
  }

  async terminateOrDisconnect(options?: { terminateDebuggee?: boolean; restart?: boolean }): Promise<void> {
    if (!this.client.isConnected) return;
    try {
      if (this.request === 'launch' && this.capabilities.supportsTerminateRequest && !options?.restart) {
        await this.client.sendRequest('terminate', { restart: false }, 3000);
      } else {
        await this.client.sendRequest(
          'disconnect',
          {
            restart: Boolean(options?.restart),
            terminateDebuggee: options?.terminateDebuggee ?? this.request === 'launch',
          },
          3000,
        );
      }
    } catch {
      /* proceed with transport cleanup */
    }
    this.setState('terminated');
  }

  // ─── DATA QUERIES ───────────────────────────────────────────────────────────

  async refreshThreads(): Promise<DapThread[]> {
    const res = await this.client.sendRequest<{ threads?: DapThread[] }>('threads');
    this._threads = Array.isArray(res?.threads) ? res.threads : [];
    return this._threads;
  }

  async fetchStackTrace(
    threadId: number,
    startFrame = 0,
    levels = 20,
  ): Promise<{ stackFrames: DapStackFrame[]; totalFrames?: number }> {
    const res = await this.client.sendRequest<{ stackFrames?: DapStackFrame[]; totalFrames?: number }>(
      'stackTrace',
      { threadId, startFrame, levels },
    );
    return {
      stackFrames: Array.isArray(res?.stackFrames) ? res.stackFrames : [],
      totalFrames: res?.totalFrames,
    };
  }

  async fetchScopes(frameId: number): Promise<DapScope[]> {
    const res = await this.client.sendRequest<{ scopes?: DapScope[] }>('scopes', { frameId });
    return Array.isArray(res?.scopes) ? res.scopes : [];
  }

  async fetchVariables(
    variablesReference: number,
    filter?: 'indexed' | 'named',
    start?: number,
    count?: number,
  ): Promise<DapVariable[]> {
    const res = await this.client.sendRequest<{ variables?: DapVariable[] }>('variables', {
      variablesReference,
      ...(filter ? { filter } : {}),
      ...(start !== undefined ? { start } : {}),
      ...(count !== undefined ? { count } : {}),
    });
    return Array.isArray(res?.variables) ? res.variables : [];
  }

  async setVariable(
    variablesReference: number,
    name: string,
    value: string,
  ): Promise<{ value: string; type?: string; variablesReference?: number }> {
    return this.client.sendRequest('setVariable', { variablesReference, name, value });
  }

  async evaluate(
    expression: string,
    frameId?: number,
    context: 'watch' | 'repl' | 'hover' | 'clipboard' = 'repl',
  ): Promise<DapEvaluateResponse> {
    return this.client.sendRequest<DapEvaluateResponse>('evaluate', {
      expression,
      ...(frameId !== undefined ? { frameId } : {}),
      context,
    });
  }

  async completions(
    text: string,
    column: number,
    frameId?: number,
  ): Promise<{ targets: DapCompletionItem[] }> {
    if (!this.capabilities.supportsCompletionsRequest) return { targets: [] };
    const res = await this.client.sendRequest<{ targets?: DapCompletionItem[] }>('completions', {
      text,
      column,
      ...(frameId !== undefined ? { frameId } : {}),
    });
    return { targets: Array.isArray(res?.targets) ? res.targets : [] };
  }

  async fetchExceptionInfo(threadId: number): Promise<DapExceptionInfoResponse | null> {
    if (!this.capabilities.supportsExceptionInfoRequest) return null;
    try {
      return await this.client.sendRequest<DapExceptionInfoResponse>('exceptionInfo', { threadId });
    } catch {
      return null;
    }
  }

  async fetchSource(source: DapSource): Promise<{ content: string; mimeType?: string } | null> {
    if (!source.sourceReference || source.sourceReference <= 0) return null;
    try {
      return await this.client.sendRequest<{ content: string; mimeType?: string }>('source', {
        source,
        sourceReference: source.sourceReference,
      });
    } catch {
      return null;
    }
  }

  customRequest<T = unknown>(command: string, args?: Record<string, unknown>): Promise<T> {
    return this.client.sendRequest<T>(command, args);
  }

  async dispose(): Promise<void> {
    if (this._disposed) return;
    this._disposed = true;
    await this.terminateOrDisconnect();
    await this.client.dispose();
  }
}
