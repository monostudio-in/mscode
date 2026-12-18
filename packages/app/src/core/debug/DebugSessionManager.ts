// src/core/debug/DebugSessionManager.ts
// Multi-session DAP orchestrator: session registry, parent/child sessions (startDebugging),
// compound launches, descriptor & tracker factories, security confirmation hook,
// breakpoint auto-sync, watch & REPL evaluation.

import { BreakpointManager } from './BreakpointManager';
import {
  ConfigurationManager,
  type DebugCompoundConfiguration,
  type DebugConfiguration,
  type UnresolvedVariableErrorInfo,
  type VariableSubstitutionContext,
} from './ConfigurationManager';
import {
  AdapterTrustManager,
  computeAdapterCommandHash,
  isAdapterInsideExtensionDir,
  isBuiltinLanguageSupportExtension,
  type ConfirmAdapterLaunchPolicy,
  type ExtensionTrustMetadata,
} from './AdapterTrustManager';
import { ReplModel, WatchModel } from './DebugModels';
import { DebugSession } from './DebugSession';
import { DapClient, type DebugAdapterTracker } from './dap/DapClient';
import {
  createTransportFromDescriptor,
  resolveDebugStoragePath,
  resolveDescriptorPaths,
  WebSocketStdioDapTransport,
  type DebugAdapterDescriptor,
  type DebugAdapterExecEnv,
  type NativeBridgeSpawner,
} from './dap/DapTransport';
import {
  registerOwnerHooksByPrefix,
  unregisterOwnerHooksByPrefix,
  useProcessRegistryStore,
} from '@/core/processes/processRegistryStore';
import type {
  DapExceptionInfoResponse,
  DapRunInTerminalRequestArguments,
  DapScope,
  DapSource,
  DapStackFrame,
  DapStartDebuggingRequestArguments,
  DapVariable,
} from './dap/protocol';

export interface DebugAdapterDescriptorFactory {
  createDebugAdapterDescriptor(
    session: DebugSessionDescriptorInput,
    executable?: Extract<DebugAdapterDescriptor, { type: 'executable' }>,
  ): DebugAdapterDescriptor | null | undefined | Promise<DebugAdapterDescriptor | null | undefined>;
}

export interface DebugSessionDescriptorInput {
  id: string;
  type: string;
  name: string;
  workspaceFolder?: string;
  configuration: DebugConfiguration;
}

export interface DebugAdapterTrackerFactory {
  createDebugAdapterTracker(
    session: DebugSessionDescriptorInput,
  ): DebugAdapterTracker | null | undefined | Promise<DebugAdapterTracker | null | undefined>;
}

export interface ActiveStackItem {
  sessionId: string;
  threadId: number;
  frameId?: number;
  frame?: DapStackFrame;
}

export interface DebugCommandConfirmRequest {
  title: string;
  command: string;
  cwd?: string;
  reason: 'adapter' | 'runInTerminal';
  configName?: string;
  debugType?: string;
  resolvedProgram?: string;
  extensionId?: string;
  extensionVersion?: string;
  canAlwaysAllow?: boolean;
}

export interface DebugCommandConfirmResult {
  allowed: boolean;
  alwaysAllowForExtension?: boolean;
}

export interface DebugHostHooks {
  confirmCommand?: (req: DebugCommandConfirmRequest) => Promise<boolean | DebugCommandConfirmResult>;
  getConfirmAdapterLaunchPolicy?: () => ConfirmAdapterLaunchPolicy;
  getExtensionTrustMetadata?: (extensionId: string) => ExtensionTrustMetadata | undefined;
  isWorkspaceTrusted?: (workspaceFolder?: string) => boolean | Promise<boolean>;
  formatUnresolvedVariable?: (info: UnresolvedVariableErrorInfo) => string;
  runInTerminal?: (args: DapRunInTerminalRequestArguments) => Promise<{ processId?: number; shellProcessId?: number }>;
  saveBeforeStart?: () => Promise<void>;
  activateDebugExtension?: (debugType: string, phase: 'debug' | 'resolve' | 'initial') => Promise<void>;
  getVariableContext?: (workspaceFolder?: string) => VariableSubstitutionContext;
  isTraceEnabled?: () => boolean;
  logTrace?: (adapterType: string, line: string) => void;
  getLocale?: () => string;
  revealLocation?: (source: DapSource, line: number, column?: number, session?: DebugSession) => Promise<void>;
  notify?: (level: 'info' | 'warning' | 'error', title: string, message: string) => void;
  spawner?: NativeBridgeSpawner;
  getNativeDataDir?: () => Promise<string | undefined>;
  ensureAdapterRuntime?: (descriptor: DebugAdapterDescriptor) => Promise<DebugAdapterDescriptor | void>;
}

export interface StartDebuggingOptions {
  parentSession?: DebugSession;
  noDebug?: boolean;
  allConfigs?: DebugConfiguration[];
  compounds?: DebugCompoundConfiguration[];
}

let sessionSeq = 1;

function normalizeConfirmResult(
  raw: boolean | DebugCommandConfirmResult,
): DebugCommandConfirmResult {
  if (typeof raw === 'boolean') {
    return { allowed: raw };
  }
  return {
    allowed: Boolean(raw?.allowed),
    alwaysAllowForExtension: Boolean(raw?.alwaysAllowForExtension),
  };
}

function resolveValueStoragePaths(
  value: unknown,
  execEnv: DebugAdapterExecEnv,
  nativeDataDir?: string,
  depth = 0,
): unknown {
  if (depth > 6 || value == null) return value;
  if (typeof value === 'string') {
    return value.includes('ms-storage://')
      ? resolveDebugStoragePath(value, execEnv, nativeDataDir)
      : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveValueStoragePaths(item, execEnv, nativeDataDir, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = resolveValueStoragePaths(v, execEnv, nativeDataDir, depth + 1);
    }
    return out;
  }
  return value;
}

function resolveConfigStoragePaths(
  config: DebugConfiguration,
  execEnv: DebugAdapterExecEnv,
  nativeDataDir?: string,
): DebugConfiguration {
  return resolveValueStoragePaths(config, execEnv, nativeDataDir) as DebugConfiguration;
}

export class DebugSessionManager {
  readonly breakpoints = new BreakpointManager();
  readonly configurations = new ConfigurationManager();
  readonly adapterTrust = new AdapterTrustManager(false);
  readonly watches = new WatchModel();
  readonly repl = new ReplModel();

  private sessions = new Map<string, DebugSession>();
  private activeSessionId: string | null = null;
  private activeStackItem: ActiveStackItem | null = null;
  private activeScopes: DapScope[] = [];
  private activeExceptionInfo: DapExceptionInfoResponse | null = null;
  private scopesVersion = 0;
  private sessionStopSeq = new Map<string, number>();
  private selectFrameSeq = 0;
  private stackCache = new Map<string, { frames: DapStackFrame[]; totalFrames?: number }>();
  private descriptorFactories = new Map<
    string,
    { factory: DebugAdapterDescriptorFactory; extensionId?: string }
  >();
  private trackerFactories = new Map<string, Set<DebugAdapterTrackerFactory>>();
  private hostHooks: DebugHostHooks = {};

  private changeListeners = new Set<() => void>();
  private startListeners = new Set<(session: DebugSession) => void>();
  private terminateListeners = new Set<(session: DebugSession) => void>();
  private activeSessionListeners = new Set<(session: DebugSession | undefined) => void>();
  private activeStackListeners = new Set<(item: ActiveStackItem | undefined) => void>();
  private customEventListeners = new Set<(ev: { session: DebugSession; event: string; body: unknown }) => void>();

  constructor() {
    this.breakpoints.onDidChangeBreakpoints((ev) => {
      if (!ev.fromAdapter) {
        const changedFiles = new Set<string>();
        for (const bp of [...ev.added, ...ev.removed, ...ev.changed]) {
          if (bp.kind === 'source') changedFiles.add(bp.filePath);
        }
        for (const session of this.sessions.values()) {
          if (!session.client.isConnected) continue;
          if (changedFiles.size > 0) {
            for (const f of changedFiles) {
              void session.syncSourceBreakpointsForFile(f);
            }
          } else {
            void session.syncAllBreakpoints();
          }
        }
      }
      this.notifyChange();
    });
  }

  setHostHooks(hooks: DebugHostHooks): void {
    this.hostHooks = { ...this.hostHooks, ...hooks };
  }

  onDidChangeState(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  onDidStartDebugSession(listener: (session: DebugSession) => void): () => void {
    this.startListeners.add(listener);
    return () => this.startListeners.delete(listener);
  }

  onDidTerminateDebugSession(listener: (session: DebugSession) => void): () => void {
    this.terminateListeners.add(listener);
    return () => this.terminateListeners.delete(listener);
  }

  onDidChangeActiveDebugSession(listener: (session: DebugSession | undefined) => void): () => void {
    this.activeSessionListeners.add(listener);
    return () => this.activeSessionListeners.delete(listener);
  }

  onDidChangeActiveStackItem(listener: (item: ActiveStackItem | undefined) => void): () => void {
    this.activeStackListeners.add(listener);
    return () => this.activeStackListeners.delete(listener);
  }

  onDidReceiveCustomEvent(listener: (ev: { session: DebugSession; event: string; body: unknown }) => void): () => void {
    this.customEventListeners.add(listener);
    return () => this.customEventListeners.delete(listener);
  }

  private notifyChange(): void {
    for (const l of this.changeListeners) l();
  }

  registerDebugAdapterDescriptorFactory(
    debugType: string,
    factory: DebugAdapterDescriptorFactory,
    extensionId?: string,
  ): () => void {
    const entry = { factory, extensionId };
    this.descriptorFactories.set(debugType, entry);
    this.notifyChange();
    return () => {
      if (this.descriptorFactories.get(debugType) === entry) {
        this.descriptorFactories.delete(debugType);
        this.notifyChange();
      }
    };
  }

  registerDebugAdapterTrackerFactory(
    debugType: string,
    factory: DebugAdapterTrackerFactory,
  ): () => void {
    let set = this.trackerFactories.get(debugType);
    if (!set) {
      set = new Set();
      this.trackerFactories.set(debugType, set);
    }
    set.add(factory);
    return () => set!.delete(factory);
  }

  hasAnyDebugger(): boolean {
    return this.descriptorFactories.size > 0 || this.configurations.hasAnyProviderOrDebugger();
  }

  getSessions(): DebugSession[] {
    return Array.from(this.sessions.values());
  }

  getSession(id: string): DebugSession | undefined {
    return this.sessions.get(id);
  }

  getActiveSession(): DebugSession | undefined {
    return this.activeSessionId ? this.sessions.get(this.activeSessionId) : undefined;
  }

  getActiveStackItem(): ActiveStackItem | null {
    return this.activeStackItem;
  }

  getActiveScopes(): DapScope[] {
    return this.activeScopes;
  }

  getActiveExceptionInfo(): DapExceptionInfoResponse | null {
    return this.activeExceptionInfo;
  }

  getScopesVersion(): number {
    return this.scopesVersion;
  }

  getCachedStackTrace(sessionId: string, threadId: number): { frames: DapStackFrame[]; totalFrames?: number } {
    return this.stackCache.get(`${sessionId}:${threadId}`) ?? { frames: [] };
  }

  setActiveSession(sessionId: string | null): void {
    if (this.activeSessionId === sessionId) return;
    this.activeSessionId = sessionId;
    const sess = this.getActiveSession();
    for (const l of this.activeSessionListeners) l(sess);
    this.notifyChange();
  }

  async selectStackFrame(
    sessionId: string,
    threadId: number,
    frame: DapStackFrame,
    expectedStopSeq?: number,
  ): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session || session.state !== 'stopped') return;
    const stopSeqAtStart = expectedStopSeq ?? (this.sessionStopSeq.get(sessionId) ?? 0);
    const mySelectSeq = ++this.selectFrameSeq;

    this.setActiveSession(sessionId);
    this.activeStackItem = { sessionId, threadId, frameId: frame.id, frame };
    for (const l of this.activeStackListeners) l(this.activeStackItem);
    this.notifyChange();

    if (frame.source && (frame.line > 0 || frame.source.sourceReference)) {
      void this.hostHooks.revealLocation?.(frame.source, frame.line, frame.column, session)?.catch(() => {});
    }

    const scopes = await session.fetchScopes(frame.id).catch(() => []);
    const currentStopSeq = this.sessionStopSeq.get(sessionId) ?? 0;
    if (
      this.selectFrameSeq !== mySelectSeq ||
      currentStopSeq !== stopSeqAtStart ||
      session.state !== 'stopped' ||
      this.sessions.get(sessionId) !== session
    ) {
      return;
    }
    this.activeScopes = scopes;
    this.scopesVersion++;
    this.notifyChange();
    void this.evaluateAllWatches();
  }

  async loadMoreStackFrames(sessionId: string, threadId: number, pageSize = 20): Promise<DapStackFrame[]> {
    const session = this.sessions.get(sessionId);
    if (!session) return [];
    const key = `${sessionId}:${threadId}`;
    const existing = this.stackCache.get(key) ?? { frames: [] };
    const next = await session.fetchStackTrace(threadId, existing.frames.length, pageSize);
    const merged = {
      frames: [...existing.frames, ...next.stackFrames],
      totalFrames: next.totalFrames ?? existing.totalFrames,
    };
    this.stackCache.set(key, merged);
    this.notifyChange();
    return merged.frames;
  }

  async fetchVariables(
    sessionId: string,
    variablesReference: number,
    filter?: 'indexed' | 'named',
    start?: number,
    count?: number,
  ): Promise<DapVariable[]> {
    const session = this.sessions.get(sessionId);
    if (!session) return [];
    return session.fetchVariables(variablesReference, filter, start, count);
  }

  async startDebugging(
    workspaceFolder: string | undefined,
    nameOrConfig: string | DebugConfiguration,
    options?: StartDebuggingOptions,
  ): Promise<boolean> {
    if (typeof nameOrConfig === 'string') {
      const compound = options?.compounds?.find((c) => c.name === nameOrConfig);
      if (compound) {
        let allOk = true;
        for (const item of compound.configurations) {
          const cfgName = typeof item === 'string' ? item : item.name;
          const ok = await this.startDebugging(workspaceFolder, cfgName, options);
          if (!ok) allOk = false;
        }
        return allOk;
      }
      const found = options?.allConfigs?.find((c) => c.name === nameOrConfig);
      if (!found) {
        this.hostHooks.notify?.('warning', 'Debug', `Launch configuration "${nameOrConfig}" was not found.`);
        return false;
      }
      return this.startSessionInternal(workspaceFolder, { ...found }, options);
    }

    return this.startSessionInternal(workspaceFolder, { ...nameOrConfig }, options);
  }

  private async startSessionInternal(
    workspaceFolder: string | undefined,
    rawConfig: DebugConfiguration,
    options?: StartDebuggingOptions,
  ): Promise<boolean> {
    await this.hostHooks.saveBeforeStart?.();

    if (rawConfig.type) {
      await this.hostHooks.activateDebugExtension?.(rawConfig.type, 'resolve');
    }

    let resolved = await this.configurations.resolveConfiguration(workspaceFolder, rawConfig);
    if (!resolved) return false;

    if (options?.noDebug) {
      resolved = { ...resolved, noDebug: true };
    }

    const varCtx = this.hostHooks.getVariableContext?.(workspaceFolder) ?? { workspaceFolder };
    const subRes = await this.configurations.substituteVariablesWithResult(resolved, varCtx);
    if (subRes.cancelled) {
      return false;
    }
    if (subRes.unresolved.length > 0) {
      const first = subRes.unresolved[0]!;
      const errMsg = this.hostHooks.formatUnresolvedVariable
        ? this.hostHooks.formatUnresolvedVariable(first)
        : first.message;
      const reasonLabel =
        first.reason === 'no-active-editor'
          ? 'no active editor'
          : first.reason === 'no-workspace-folder'
            ? 'no workspace folder'
            : first.reason;
      this.repl.append({
        kind: 'error',
        text: `Cannot start: ${first.variable} unresolved (${reasonLabel})`,
      });
      this.hostHooks.notify?.('error', 'Cannot Start Debugging', errMsg);
      this.notifyChange();
      return false;
    }

    const substituted = subRes.config;
    const finalConfig = await this.configurations.resolveConfigurationWithSubstitutedVariables(
      workspaceFolder,
      substituted,
    );
    if (!finalConfig) return false;

    await this.hostHooks.activateDebugExtension?.(finalConfig.type, 'debug');

    const sessionId = `dbg_${sessionSeq++}`;
    const descriptorInput: DebugSessionDescriptorInput = {
      id: sessionId,
      type: finalConfig.type,
      name: finalConfig.name || finalConfig.type,
      workspaceFolder,
      configuration: finalConfig,
    };

    const resolvedAdapter = await this.resolveAdapterDescriptorWithOwner(descriptorInput);
    const rawDescriptor = resolvedAdapter?.descriptor ?? null;
    if (!rawDescriptor) {
      this.hostHooks.notify?.(
        'error',
        'Debug Adapter Not Found',
        `No debug adapter is registered for type "${finalConfig.type}". Install or enable the corresponding language extension.`,
      );
      return false;
    }

    const ownerExtensionId = resolvedAdapter?.extensionId;
    const extMeta = ownerExtensionId
      ? this.hostHooks.getExtensionTrustMetadata?.(ownerExtensionId)
      : undefined;
    const confirmPolicy = this.hostHooks.getConfirmAdapterLaunchPolicy?.() ?? 'untrustedOnly';
    const workspaceTrusted = (await this.hostHooks.isWorkspaceTrusted?.(workspaceFolder)) ?? true;

    const isNativeAdapter =
      (rawDescriptor.type === 'executable' && rawDescriptor.options?.execType === 'native') ||
      (rawDescriptor.type === 'server' && rawDescriptor.execType === 'native');
    const nativeDataDir = isNativeAdapter
      ? await this.hostHooks.getNativeDataDir?.().catch(() => undefined)
      : undefined;
    let descriptor = resolveDescriptorPaths(rawDescriptor, nativeDataDir);

    let sessionAdapterTrusted = false;

    if (descriptor.type === 'executable') {
      const builtinExt = isBuiltinLanguageSupportExtension(ownerExtensionId, extMeta);
      const insideExtDir = isAdapterInsideExtensionDir(
        descriptor,
        ownerExtensionId,
        extMeta,
        workspaceFolder,
      );
      const cmdHash = computeAdapterCommandHash(descriptor, {
        extensionId: ownerExtensionId,
        extensionVersion: extMeta?.version,
        extensionDir: extMeta?.extensionDir,
        workspaceFolder,
      });
      const persistedTrusted = this.adapterTrust.isExtensionTrusted(ownerExtensionId, cmdHash);
      const adapterTrusted = workspaceTrusted && ((builtinExt && insideExtDir) || persistedTrusted);
      sessionAdapterTrusted = adapterTrusted;

      const needsConfirm =
        confirmPolicy === 'always' ||
        (confirmPolicy !== 'never' && !adapterTrusted) ||
        !workspaceTrusted;

      if (needsConfirm && this.hostHooks.confirmCommand) {
        const cmdPreview = [descriptor.command, ...(descriptor.args ?? [])].join(' ');
        const configLabel = finalConfig.name || finalConfig.type;
        const resolvedProgram =
          typeof finalConfig.program === 'string' && finalConfig.program.trim()
            ? finalConfig.program
            : undefined;
        const rawConfirm = await this.hostHooks.confirmCommand({
          title: `Start "${configLabel}" (${finalConfig.type}) debugger`,
          command: cmdPreview,
          cwd: descriptor.options?.cwd ?? workspaceFolder,
          reason: 'adapter',
          configName: configLabel,
          debugType: finalConfig.type,
          resolvedProgram,
          extensionId: ownerExtensionId,
          extensionVersion: extMeta?.version,
          canAlwaysAllow: Boolean(ownerExtensionId) && workspaceTrusted && confirmPolicy !== 'always',
        });
        const confirmResult = normalizeConfirmResult(rawConfirm);
        if (!confirmResult.allowed) return false;
        if (confirmResult.alwaysAllowForExtension && ownerExtensionId) {
          this.adapterTrust.trustExtension(ownerExtensionId, cmdHash);
          sessionAdapterTrusted = true;
        }
      }
    } else {
      const builtinExt = isBuiltinLanguageSupportExtension(ownerExtensionId, extMeta);
      sessionAdapterTrusted =
        workspaceTrusted &&
        (builtinExt || confirmPolicy === 'never');
    }

    if (descriptor.type === 'executable' && this.hostHooks.ensureAdapterRuntime) {
      try {
        const prepared = await this.hostHooks.ensureAdapterRuntime(descriptor);
        if (prepared) {
          descriptor = resolveDescriptorPaths(prepared, nativeDataDir);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.repl.append({
          kind: 'error',
          text: `Failed to prepare debug runtime for "${finalConfig.name}": ${message}`,
        });
        this.hostHooks.notify?.('error', 'Debug Runtime Setup Failed', message);
        this.notifyChange();
        return false;
      }
    }

    const trackers = await this.createTrackersForSession(descriptorInput);
    const transport = createTransportFromDescriptor(descriptor, this.hostHooks.spawner);
    const traceEnabled = this.hostHooks.isTraceEnabled?.() ?? false;
    const client = new DapClient(transport, {
      trackers,
      traceLogger: traceEnabled
        ? (dir, msg) => this.hostHooks.logTrace?.(finalConfig.type, `[${dir}] ${msg}`)
        : undefined,
    });

    const execEnv: DebugAdapterExecEnv | undefined =
      descriptor.type === 'executable'
        ? (descriptor.options?.execType ?? 'proot')
        : descriptor.type === 'server'
          ? descriptor.execType
          : undefined;
    const sessionConfig = execEnv
      ? resolveConfigStoragePaths(finalConfig, execEnv, nativeDataDir)
      : finalConfig;

    const session = new DebugSession({
      id: sessionId,
      configuration: sessionConfig,
      workspaceFolder,
      parentSession: options?.parentSession,
      client,
      breakpoints: this.breakpoints,
      execEnv,
      nativeDataDir,
      events: {
        onStateChange: () => this.notifyChange(),
        onStopped: (s, body) => {
          const nextStopSeq = (this.sessionStopSeq.get(s.id) ?? 0) + 1;
          this.sessionStopSeq.set(s.id, nextStopSeq);
          void this.handleSessionStopped(s, body, nextStopSeq);
        },
        onContinued: (s) => {
          this.sessionStopSeq.set(s.id, (this.sessionStopSeq.get(s.id) ?? 0) + 1);
          if (this.activeSessionId === s.id) {
            this.activeStackItem = null;
            this.activeScopes = [];
            this.activeExceptionInfo = null;
            this.scopesVersion++;
            for (const l of this.activeStackListeners) l(undefined);
          }
          this.notifyChange();
        },
        onOutput: (s, body) => {
          if (body.category === 'telemetry') return;
          this.repl.append({
            sessionId: s.id,
            kind: body.category === 'stderr' ? 'error' : 'output',
            category: body.category ?? 'console',
            text: body.output ?? '',
            variablesReference: body.variablesReference,
            source: body.source,
            line: body.line,
            column: body.column,
          });
        },
        onCustomEvent: (s, event, body) => {
          for (const l of this.customEventListeners) l({ session: s, event, body });
        },
        onTerminated: (s) => void this.handleSessionTerminated(s),
        onInvalidated: (s) => {
          if (this.activeSessionId === s.id && this.activeStackItem?.frame) {
            void this.selectStackFrame(s.id, this.activeStackItem.threadId, this.activeStackItem.frame);
          }
        },
      },
    });

    // Reverse request: `runInTerminal`
    client.onReverseRequest('runInTerminal', async (args) => {
      const reqArgs = args as unknown as DapRunInTerminalRequestArguments;
      const cmdPreview = (reqArgs?.args ?? []).join(' ');
      const shouldConfirmTerminal =
        confirmPolicy === 'always' ||
        (confirmPolicy !== 'never' && !sessionAdapterTrusted) ||
        !workspaceTrusted;

      if (shouldConfirmTerminal && this.hostHooks.confirmCommand) {
        const rawConfirm = await this.hostHooks.confirmCommand({
          title: reqArgs?.title || 'Allow Debug Terminal Command',
          command: cmdPreview,
          cwd: reqArgs?.cwd,
          reason: 'runInTerminal',
          configName: finalConfig.name || finalConfig.type,
          debugType: finalConfig.type,
          extensionId: ownerExtensionId,
          extensionVersion: extMeta?.version,
          canAlwaysAllow: false,
        });
        const confirmResult = normalizeConfirmResult(rawConfirm);
        if (!confirmResult.allowed) {
          throw new Error('User cancelled runInTerminal request.');
        }
      }
      if (!this.hostHooks.runInTerminal) {
        throw new Error('Integrated terminal runner is unavailable.');
      }
      return await this.hostHooks.runInTerminal(reqArgs);
    });

    // Reverse request: `startDebugging` (spawns child debug session)
    client.onReverseRequest('startDebugging', async (args) => {
      const reqArgs = args as unknown as DapStartDebuggingRequestArguments;
      const childCfg = {
        ...(reqArgs?.configuration ?? {}),
        request: reqArgs?.request ?? (reqArgs?.configuration?.request as string) ?? 'launch',
      } as DebugConfiguration;
      if (!childCfg.type) childCfg.type = session.type;
      if (!childCfg.name) childCfg.name = `${session.name} (child)`;
      await this.startSessionInternal(workspaceFolder, childCfg, { parentSession: session });
      return {};
    });

    this.sessions.set(session.id, session);
    this.setActiveSession(session.id);

    try {
      await session.initializeAndStart(this.hostHooks.getLocale?.() ?? 'en');
    } catch (err) {
      this.sessions.delete(session.id);
      if (this.activeSessionId === session.id) {
        const remaining = Array.from(this.sessions.keys())[0] ?? null;
        this.setActiveSession(remaining);
      }
      await session.dispose().catch(() => {});
      const message = err instanceof Error ? err.message : String(err);
      this.repl.append({ kind: 'error', text: `Failed to start debug session "${finalConfig.name}": ${message}` });
      this.hostHooks.notify?.('error', 'Debug Launch Failed', message);
      this.notifyChange();
      return false;
    }

    const bridgePort =
      transport instanceof WebSocketStdioDapTransport ? transport.getBridgePort() : null;
    if (bridgePort && bridgePort > 0) {
      registerOwnerHooksByPrefix(`dap_${bridgePort}_`, {
        ownerKey: session.id,
        onOwnerRestart: async () => {
          await this.restartSession(session);
        },
        onOwnerStop: () => this.stopDebugging(session),
      });
    } else if (descriptor.type !== 'inline') {
      useProcessRegistryStore.getState().registerObservedProcess(
        {
          id: `dap_session_${session.id}`,
          name: `${finalConfig.type} Debugger`,
          category: 'DAP',
          environment:
            descriptor.type === 'executable' && descriptor.options?.execType === 'native'
              ? 'native'
              : 'alpine',
          command:
            descriptor.type === 'executable'
              ? [descriptor.command, ...(descriptor.args ?? [])].join(' ')
              : `tcp://127.0.0.1:${descriptor.port}`,
          cwd: workspaceFolder || '/',
          restartable: 'owner',
          ownerKey: session.id,
        },
        {
          onOwnerRestart: async () => {
            await this.restartSession(session);
          },
          onOwnerStop: () => this.stopDebugging(session),
        },
      );
    }

    for (const l of this.startListeners) l(session);
    this.notifyChange();
    return true;
  }

  private async handleSessionStopped(
    session: DebugSession,
    body: { reason?: string; threadId?: number },
    stopSeq = this.sessionStopSeq.get(session.id) ?? 0,
  ): Promise<void> {
    const isStillValid = () =>
      (this.sessionStopSeq.get(session.id) ?? 0) === stopSeq &&
      session.state === 'stopped' &&
      this.sessions.get(session.id) === session;

    this.setActiveSession(session.id);
    if (body.threadId !== undefined) {
      session.ensureThread({ id: body.threadId, name: `Thread ${body.threadId}` });
    }
    this.notifyChange();

    const threads = await session.refreshThreads().catch(() => []);
    if (!isStillValid()) return;

    const threadId = body.threadId ?? threads[0]?.id ?? 1;
    if (session.threads.length === 0) {
      session.ensureThread({ id: threadId, name: `Thread ${threadId}` });
    }
    this.notifyChange();

    const stack = await session
      .fetchStackTrace(threadId, 0, 20)
      .catch((): { stackFrames: DapStackFrame[]; totalFrames?: number } => ({ stackFrames: [] }));
    if (!isStillValid()) return;

    this.stackCache.set(`${session.id}:${threadId}`, {
      frames: stack.stackFrames,
      totalFrames: stack.totalFrames,
    });

    const topFrame = stack.stackFrames[0];
    this.activeStackItem = topFrame
      ? { sessionId: session.id, threadId, frameId: topFrame.id, frame: topFrame }
      : { sessionId: session.id, threadId };
    for (const l of this.activeStackListeners) l(this.activeStackItem);
    this.notifyChange();

    if (body.reason === 'exception') {
      const exInfo = await session.fetchExceptionInfo(threadId).catch(() => null);
      if (!isStillValid()) return;
      this.activeExceptionInfo = exInfo;
    } else {
      this.activeExceptionInfo = null;
    }

    if (topFrame) {
      await this.selectStackFrame(session.id, threadId, topFrame, stopSeq);
    } else {
      this.notifyChange();
    }
  }

  private async handleSessionTerminated(session: DebugSession): Promise<void> {
    if (!this.sessions.has(session.id)) return;
    this.sessionStopSeq.delete(session.id);
    this.sessions.delete(session.id);
    for (const key of Array.from(this.stackCache.keys())) {
      if (key.startsWith(`${session.id}:`)) this.stackCache.delete(key);
    }
    if (this.activeSessionId === session.id) {
      this.activeStackItem = null;
      this.activeScopes = [];
      this.activeExceptionInfo = null;
      for (const l of this.activeStackListeners) l(undefined);
      const next = Array.from(this.sessions.keys())[0] ?? null;
      this.setActiveSession(next);
    }
    if (this.sessions.size === 0) {
      this.breakpoints.clearVerificationState();
      this.watches.clearValues();
    }
    const reg = useProcessRegistryStore.getState();
    const matchingProc = Object.values(reg.byId).find((p) => p.ownerKey === session.id);
    if (matchingProc) {
      if (matchingProc.id.startsWith('dap_')) {
        const m = /^dap_(\d+)_/.exec(matchingProc.id);
        if (m) unregisterOwnerHooksByPrefix(`dap_${m[1]}_`);
      }
      reg.markObservedExited(matchingProc.id, 0, null);
    }
    reg.markObservedExited(`dap_session_${session.id}`, 0, null);

    for (const l of this.terminateListeners) l(session);
    this.notifyChange();
  }

  async stopDebugging(session?: DebugSession): Promise<void> {
    const target = session ?? this.getActiveSession();
    if (!target) return;
    await target.dispose();
    await this.handleSessionTerminated(target);
  }

  async stopAll(): Promise<void> {
    const all = Array.from(this.sessions.values());
    for (const s of all) {
      await s.dispose().catch(() => {});
      await this.handleSessionTerminated(s);
    }
  }

  async restartSession(session?: DebugSession): Promise<boolean> {
    const target = session ?? this.getActiveSession();
    if (!target) return false;
    if (await target.restart().catch(() => false)) {
      return true;
    }
    const cfg = { ...target.configuration };
    const ws = target.workspaceFolder;
    await this.stopDebugging(target);
    return this.startDebugging(ws, cfg);
  }

  async evaluateAllWatches(): Promise<void> {
    const session = this.getActiveSession();
    const items = this.watches.getAll();
    if (!session || session.state !== 'stopped') {
      if (!session) this.watches.clearValues();
      return;
    }
    const frameId = this.activeStackItem?.frameId;
    await Promise.all(
      items.map(async (item) => {
        try {
          const res = await session.evaluate(item.expression, frameId, 'watch');
          this.watches.updateResult(item.id, {
            value: res.result,
            type: res.type,
            variablesReference: res.variablesReference,
          });
        } catch (err) {
          this.watches.updateResult(item.id, {
            error: err instanceof Error ? err.message : String(err),
            variablesReference: 0,
          });
        }
      }),
    );
  }

  async evaluateRepl(expression: string): Promise<void> {
    const trimmed = expression.trim();
    if (!trimmed) return;
    const session = this.getActiveSession();
    this.repl.append({ sessionId: session?.id, kind: 'input', text: trimmed });
    if (!session) {
      this.repl.append({ kind: 'error', text: 'No active debug session.' });
      return;
    }
    try {
      const frameId = this.activeStackItem?.frameId;
      const res = await session.evaluate(trimmed, frameId, 'repl');
      this.repl.append({
        sessionId: session.id,
        kind: 'result',
        text: res.result,
        type: res.type,
        variablesReference: res.variablesReference,
      });
    } catch (err) {
      this.repl.append({
        sessionId: session.id,
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async resolveAdapterDescriptorWithOwner(
    input: DebugSessionDescriptorInput,
  ): Promise<{ descriptor: DebugAdapterDescriptor; extensionId?: string } | null> {
    const contributed = this.configurations.getContributedDebugger(input.type);
    const rawExec: Extract<DebugAdapterDescriptor, { type: 'executable' }> | undefined =
      contributed?.program
        ? {
            type: 'executable',
            command: contributed.runtime || 'node',
            args: [contributed.program],
            options: { cwd: input.workspaceFolder, execType: 'proot' },
          }
        : undefined;
    const defaultExec = rawExec ? resolveDescriptorPaths(rawExec) : undefined;

    const factoryEntry = this.descriptorFactories.get(input.type);
    if (factoryEntry) {
      const created = await factoryEntry.factory.createDebugAdapterDescriptor(input, defaultExec);
      if (created) {
        return {
          descriptor: created,
          extensionId: factoryEntry.extensionId ?? contributed?.extensionId,
        };
      }
    }
    if (!defaultExec) return null;
    return {
      descriptor: defaultExec,
      extensionId: contributed?.extensionId,
    };
  }

  private async createTrackersForSession(
    input: DebugSessionDescriptorInput,
  ): Promise<DebugAdapterTracker[]> {
    const out: DebugAdapterTracker[] = [];
    const sets = [this.trackerFactories.get(input.type), this.trackerFactories.get('*')].filter(Boolean);
    for (const set of sets) {
      for (const factory of set!) {
        try {
          const tracker = await factory.createDebugAdapterTracker(input);
          if (tracker) out.push(tracker);
        } catch {
          /* isolate tracker creation failures */
        }
      }
    }
    return out;
  }
}

export const debugSessionManager = new DebugSessionManager();
