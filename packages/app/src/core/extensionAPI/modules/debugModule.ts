// src/core/extensionAPI/modules/debugModule.ts
// VS Code-compatible `mscode.debug` extension API module with `"debug"` permission gating.

import {
  debugSessionManager,
  type DebugAdapterDescriptorFactory,
  type DebugAdapterTrackerFactory,
} from '@/core/debug/DebugSessionManager';
import type {
  DebugAdapterDescriptor,
  DebugAdapterExecEnv,
  InlineDebugAdapter,
} from '@/core/debug/dap/DapTransport';
import type {
  DebugConfiguration,
  DebugConfigurationProvider,
} from '@/core/debug/ConfigurationManager';
import type { DebugSession } from '@/core/debug/DebugSession';
import type { ManagedBreakpoint } from '@/core/debug/BreakpointManager';
import { assertExtensionPermission } from '@/store/extensionModalStore';

export interface Disposable {
  dispose(): void;
}

export class DebugAdapterExecutable {
  readonly type = 'executable' as const;
  readonly command: string;
  readonly args: string[];
  readonly options?: { env?: Record<string, string>; cwd?: string; execType?: DebugAdapterExecEnv };
  constructor(
    command: string,
    args: string[] = [],
    options?: { env?: Record<string, string>; cwd?: string; execType?: DebugAdapterExecEnv },
  ) {
    this.command = command;
    this.args = args;
    this.options = options;
  }
}

export class DebugAdapterServer {
  readonly type = 'server' as const;
  readonly port: number;
  readonly host?: string;
  readonly execType?: DebugAdapterExecEnv;
  constructor(port: number, host?: string, execType?: DebugAdapterExecEnv) {
    this.port = port;
    this.host = host;
    this.execType = execType;
  }
}

export class DebugAdapterInlineImplementation {
  readonly type = 'inline' as const;
  readonly implementation: InlineDebugAdapter;
  constructor(implementation: InlineDebugAdapter) {
    this.implementation = implementation;
  }
}

export class SourceBreakpoint {
  readonly kind = 'source' as const;
  readonly id?: string;
  readonly location: {
    uri: string | { fsPath?: string; path?: string };
    line?: number;
    column?: number;
    range?: { start: { line: number; character?: number } };
  };
  readonly enabled: boolean;
  readonly condition?: string;
  readonly hitCondition?: string;
  readonly logMessage?: string;
  constructor(
    location: {
      uri: string | { fsPath?: string; path?: string };
      line?: number;
      column?: number;
      range?: { start: { line: number; character?: number } };
    },
    enabled: boolean = true,
    condition?: string,
    hitCondition?: string,
    logMessage?: string,
  ) {
    this.location = location;
    this.enabled = enabled;
    this.condition = condition;
    this.hitCondition = hitCondition;
    this.logMessage = logMessage;
  }
}

export class FunctionBreakpoint {
  readonly kind = 'function' as const;
  readonly id?: string;
  readonly functionName: string;
  readonly enabled: boolean;
  readonly condition?: string;
  readonly hitCondition?: string;
  readonly logMessage?: string;
  constructor(
    functionName: string,
    enabled: boolean = true,
    condition?: string,
    hitCondition?: string,
    logMessage?: string,
  ) {
    this.functionName = functionName;
    this.enabled = enabled;
    this.condition = condition;
    this.hitCondition = hitCondition;
    this.logMessage = logMessage;
  }
}

export class DataBreakpoint {
  readonly kind = 'data' as const;
  readonly id?: string;
  readonly dataId: string;
  readonly label: string;
  readonly accessType: 'read' | 'write' | 'readWrite';
  readonly enabled: boolean;
  readonly condition?: string;
  readonly hitCondition?: string;
  constructor(
    dataId: string,
    label: string,
    accessType: 'read' | 'write' | 'readWrite' = 'write',
    enabled: boolean = true,
    condition?: string,
    hitCondition?: string,
  ) {
    this.dataId = dataId;
    this.label = label;
    this.accessType = accessType;
    this.enabled = enabled;
    this.condition = condition;
    this.hitCondition = hitCondition;
  }
}

function toExtensionSession(session: DebugSession) {
  return {
    get id() {
      return session.id;
    },
    get type() {
      return session.type;
    },
    get name() {
      return session.name;
    },
    get workspaceFolder() {
      return session.workspaceFolder;
    },
    get configuration() {
      return session.configuration;
    },
    get parentSession(): ReturnType<typeof toExtensionSession> | undefined {
      return session.parentSession ? toExtensionSession(session.parentSession) : undefined;
    },
    customRequest(command: string, args?: Record<string, unknown>) {
      return session.customRequest(command, args);
    },
    async getDebugProtocolBreakpoint(bp: { id?: string }) {
      if (!bp?.id) return undefined;
      const local = debugSessionManager.breakpoints.getBreakpointById(bp.id);
      if (!local) return undefined;
      return {
        id: local.adapterId,
        verified: Boolean(local.verified),
        message: local.message,
        line: local.kind === 'source' ? local.adapterLine ?? local.line : undefined,
      };
    },
  };
}

function toExtensionBreakpoint(bp: ManagedBreakpoint) {
  if (bp.kind === 'source') {
    return {
      id: bp.id,
      kind: 'source' as const,
      enabled: bp.enabled,
      condition: bp.condition,
      hitCondition: bp.hitCondition,
      logMessage: bp.logMessage,
      location: {
        uri: bp.filePath,
        line: bp.line,
        column: bp.column,
        range: { start: { line: Math.max(0, bp.line - 1), character: Math.max(0, (bp.column ?? 1) - 1) } },
      },
    };
  }
  if (bp.kind === 'function') {
    return {
      id: bp.id,
      kind: 'function' as const,
      enabled: bp.enabled,
      condition: bp.condition,
      hitCondition: bp.hitCondition,
      logMessage: bp.logMessage,
      functionName: bp.functionName,
    };
  }
  return {
    id: bp.id,
    kind: 'data' as const,
    enabled: bp.enabled,
    condition: bp.condition,
    hitCondition: bp.hitCondition,
    dataId: bp.dataId,
    label: bp.label,
    accessType: bp.accessType,
  };
}

export function createDebugModule(extId: string) {
  const requireDebugPerm = (_apiName?: string) => {
    assertExtensionPermission(extId, 'debug');
  };

  return {
    DebugAdapterExecutable,
    DebugAdapterServer,
    DebugAdapterInlineImplementation,
    SourceBreakpoint,
    FunctionBreakpoint,
    DataBreakpoint,
    DebugConfigurationProviderTriggerKind: {
      Initial: 1,
      Dynamic: 2,
    },

    get activeDebugSession() {
      const s = debugSessionManager.getActiveSession();
      return s ? toExtensionSession(s) : undefined;
    },

    get activeDebugConsole() {
      return {
        append(value: string) {
          requireDebugPerm('debug.activeDebugConsole.append');
          debugSessionManager.repl.append({ kind: 'output', category: 'console', text: String(value) });
        },
        appendLine(value: string) {
          requireDebugPerm('debug.activeDebugConsole.appendLine');
          debugSessionManager.repl.append({ kind: 'output', category: 'console', text: `${value}\n` });
        },
      };
    },

    get activeStackItem() {
      const item = debugSessionManager.getActiveStackItem();
      if (!item) return undefined;
      const sess = debugSessionManager.getSession(item.sessionId);
      if (!sess) return undefined;
      return {
        session: toExtensionSession(sess),
        threadId: item.threadId,
        ...(item.frameId !== undefined ? { frameId: item.frameId } : {}),
      };
    },

    get breakpoints() {
      return debugSessionManager.breakpoints.getAllBreakpoints().map(toExtensionBreakpoint);
    },

    onDidChangeActiveDebugSession(listener: (session: any) => void): Disposable {
      requireDebugPerm('debug.onDidChangeActiveDebugSession');
      const unsub = debugSessionManager.onDidChangeActiveDebugSession((s) =>
        listener(s ? toExtensionSession(s) : undefined),
      );
      return { dispose: unsub };
    },

    onDidStartDebugSession(listener: (session: any) => void): Disposable {
      requireDebugPerm('debug.onDidStartDebugSession');
      const unsub = debugSessionManager.onDidStartDebugSession((s) => listener(toExtensionSession(s)));
      return { dispose: unsub };
    },

    onDidTerminateDebugSession(listener: (session: any) => void): Disposable {
      requireDebugPerm('debug.onDidTerminateDebugSession');
      const unsub = debugSessionManager.onDidTerminateDebugSession((s) => listener(toExtensionSession(s)));
      return { dispose: unsub };
    },

    onDidReceiveDebugSessionCustomEvent(
      listener: (event: { session: any; event: string; body: unknown }) => void,
    ): Disposable {
      requireDebugPerm('debug.onDidReceiveDebugSessionCustomEvent');
      const unsub = debugSessionManager.onDidReceiveCustomEvent((ev) =>
        listener({ session: toExtensionSession(ev.session), event: ev.event, body: ev.body }),
      );
      return { dispose: unsub };
    },

    onDidChangeBreakpoints(
      listener: (ev: { added: any[]; removed: any[]; changed: any[] }) => void,
    ): Disposable {
      requireDebugPerm('debug.onDidChangeBreakpoints');
      const unsub = debugSessionManager.breakpoints.onDidChangeBreakpoints((ev) =>
        listener({
          added: ev.added.map(toExtensionBreakpoint),
          removed: ev.removed.map(toExtensionBreakpoint),
          changed: ev.changed.map(toExtensionBreakpoint),
        }),
      );
      return { dispose: unsub };
    },

    onDidChangeActiveStackItem(listener: (item: any) => void): Disposable {
      requireDebugPerm('debug.onDidChangeActiveStackItem');
      const unsub = debugSessionManager.onDidChangeActiveStackItem((item) => {
        if (!item) {
          listener(undefined);
          return;
        }
        const sess = debugSessionManager.getSession(item.sessionId);
        listener(
          sess
            ? {
                session: toExtensionSession(sess),
                threadId: item.threadId,
                ...(item.frameId !== undefined ? { frameId: item.frameId } : {}),
              }
            : undefined,
        );
      });
      return { dispose: unsub };
    },

    registerDebugConfigurationProvider(
      debugType: string,
      provider: DebugConfigurationProvider,
    ): Disposable {
      requireDebugPerm('debug.registerDebugConfigurationProvider');
      const unsub = debugSessionManager.configurations.registerConfigurationProvider(debugType, provider);
      return { dispose: unsub };
    },

    registerDebugAdapterDescriptorFactory(
      debugType: string,
      factory: DebugAdapterDescriptorFactory,
    ): Disposable {
      requireDebugPerm('debug.registerDebugAdapterDescriptorFactory');
      const unsub = debugSessionManager.registerDebugAdapterDescriptorFactory(
        debugType,
        {
          createDebugAdapterDescriptor: async (session, executable) => {
            const desc = await factory.createDebugAdapterDescriptor(session, executable);
            return desc as DebugAdapterDescriptor | null | undefined;
          },
        },
        extId,
      );
      return { dispose: unsub };
    },

    registerDebugAdapterTrackerFactory(
      debugType: string,
      factory: DebugAdapterTrackerFactory,
    ): Disposable {
      requireDebugPerm('debug.registerDebugAdapterTrackerFactory');
      const unsub = debugSessionManager.registerDebugAdapterTrackerFactory(debugType, factory);
      return { dispose: unsub };
    },

    async startDebugging(
      folder: string | undefined,
      nameOrConfiguration: string | DebugConfiguration,
      parentSessionOrOptions?: { id?: string; parentSession?: { id?: string }; noDebug?: boolean },
    ): Promise<boolean> {
      requireDebugPerm('debug.startDebugging');
      const parentId = parentSessionOrOptions?.parentSession?.id ?? parentSessionOrOptions?.id;
      const parentSession = parentId ? debugSessionManager.getSession(parentId) : undefined;
      return debugSessionManager.startDebugging(folder, nameOrConfiguration, {
        parentSession,
        noDebug: parentSessionOrOptions?.noDebug,
      });
    },

    async stopDebugging(session?: { id?: string }): Promise<void> {
      requireDebugPerm('debug.stopDebugging');
      const target = session?.id ? debugSessionManager.getSession(session.id) : undefined;
      await debugSessionManager.stopDebugging(target);
    },

    addBreakpoints(bps: readonly any[]): void {
      requireDebugPerm('debug.addBreakpoints');
      for (const bp of bps) {
        if (bp instanceof SourceBreakpoint || bp?.kind === 'source' || bp?.location) {
          const rawUri = bp.location?.uri;
          const filePath =
            typeof rawUri === 'string' ? rawUri : rawUri?.fsPath || rawUri?.path || '';
          const line =
            typeof bp.location?.line === 'number'
              ? bp.location.line
              : (bp.location?.range?.start?.line ?? 0) + 1;
          const col =
            typeof bp.location?.column === 'number'
              ? bp.location.column
              : bp.location?.range?.start?.character !== undefined
                ? bp.location.range.start.character + 1
                : undefined;
          if (filePath) {
            debugSessionManager.breakpoints.addSourceBreakpoint({
              filePath,
              line,
              column: col,
              enabled: bp.enabled,
              condition: bp.condition,
              hitCondition: bp.hitCondition,
              logMessage: bp.logMessage,
            });
          }
        } else if (bp instanceof FunctionBreakpoint || bp?.kind === 'function' || bp?.functionName) {
          debugSessionManager.breakpoints.addFunctionBreakpoint({
            functionName: bp.functionName,
            enabled: bp.enabled,
            condition: bp.condition,
            hitCondition: bp.hitCondition,
            logMessage: bp.logMessage,
          });
        } else if (bp instanceof DataBreakpoint || bp?.kind === 'data' || bp?.dataId) {
          debugSessionManager.breakpoints.addDataBreakpoint({
            dataId: bp.dataId,
            label: bp.label || bp.dataId,
            accessType: bp.accessType,
            enabled: bp.enabled,
            condition: bp.condition,
            hitCondition: bp.hitCondition,
          });
        }
      }
    },

    removeBreakpoints(bps: readonly any[]): void {
      requireDebugPerm('debug.removeBreakpoints');
      const ids: string[] = [];
      for (const bp of bps) {
        if (typeof bp?.id === 'string') {
          ids.push(bp.id);
        } else if (bp?.location) {
          const rawUri = bp.location.uri;
          const filePath =
            typeof rawUri === 'string' ? rawUri : rawUri?.fsPath || rawUri?.path || '';
          const line =
            typeof bp.location.line === 'number'
              ? bp.location.line
              : (bp.location.range?.start?.line ?? 0) + 1;
          const matched = debugSessionManager.breakpoints
            .getSourceBreakpoints(filePath)
            .find((b) => b.line === line);
          if (matched) ids.push(matched.id);
        } else if (bp?.functionName) {
          const matched = debugSessionManager.breakpoints
            .getFunctionBreakpoints()
            .find((b) => b.functionName === bp.functionName);
          if (matched) ids.push(matched.id);
        }
      }
      if (ids.length > 0) debugSessionManager.breakpoints.removeBreakpoints(ids);
    },

    asDebugSourceUri(source: { path?: string; sourceReference?: number; name?: string }, session?: { id?: string }): string {
      if (source.path) return source.path;
      return `debug-source://${session?.id ?? 'session'}/${source.sourceReference ?? 0}/${source.name ?? 'source'}`;
    },
  };
}
