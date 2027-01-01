// src/core/debug/dap/DapTransport.ts
// DAP Transports:
// 1. InlineDapTransport — in-process JS/TS adapter
// 2. WebSocketStdioDapTransport — spawns executable adapter or loopback TCP relay via NativeTerminal.spawnLsp

import { DapFrameParser, encodeDapMessage } from './framing';
import type { DapMessage } from './protocol';

export type DebugAdapterExecEnv = 'alpine' | 'proot' | 'native';

export interface InlineDebugAdapter {
  onDidSendMessage(listener: (message: DapMessage) => void): { dispose(): void };
  handleMessage(message: DapMessage): void;
  dispose(): void;
}

export type DebugAdapterDescriptor =
  | {
      type: 'executable';
      command: string;
      args?: string[];
      options?: { env?: Record<string, string>; cwd?: string; execType?: DebugAdapterExecEnv };
    }
  | {
      type: 'server';
      port: number;
      host?: string;
      execType?: DebugAdapterExecEnv;
    }
  | {
      type: 'inline';
      implementation: InlineDebugAdapter;
    };

export interface IDapTransport {
  readonly kind: 'inline' | 'executable' | 'server';
  start(): Promise<void>;
  send(message: DapMessage): void;
  onMessage(listener: (msg: DapMessage) => void): () => void;
  onClose(listener: (info: { code?: number; reason?: string; error?: Error }) => void): () => void;
  onError(listener: (err: Error) => void): () => void;
  dispose(): Promise<void>;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * Security guard: only loopback addresses are permitted for DebugAdapterServer.
 * Always normalizes localhost/127.0.0.1 to `127.0.0.1` and rejects non-loopback hosts.
 */
export function assertLoopbackHost(host?: string): string {
  const normalized = (host ?? '127.0.0.1').trim().toLowerCase();
  if (!normalized || normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1') {
    return '127.0.0.1';
  }
  if (!LOOPBACK_HOSTS.has(normalized)) {
    throw new Error(
      `Security policy rejected non-loopback debug adapter host "${host}". Only 127.0.0.1 / localhost is allowed.`,
    );
  }
  return '127.0.0.1';
}

/**
 * Safe POSIX single-quote shell escaping (prevents injection when building commands).
 */
export function shellQuote(arg: string): string {
  return `'${String(arg).replace(/'/g, `'\\''`)}'`;
}

export const DEFAULT_ANDROID_DATA_DIR = '/data/user/0/com.editor.monostudio/files';
export const PROOT_DATA_MOUNT_DIR = '/root';

/**
 * Translates internal `ms-storage://...` URIs (stored in Android `Directory.Data`)
 * to real POSIX paths visible inside the target execution environment:
 * - `proot` / `alpine`: bind-mounted at `/root/...`
 * - `native`: physical Android app files dir (`/data/user/0/<pkg>/files/...`)
 */
export function resolveDebugStoragePath(
  value: string,
  execType: DebugAdapterExecEnv = 'proot',
  nativeDataDir: string = DEFAULT_ANDROID_DATA_DIR,
): string {
  if (!value || !value.includes('ms-storage://')) return value;
  const targetBase = (
    execType === 'proot' || execType === 'alpine'
      ? PROOT_DATA_MOUNT_DIR
      : nativeDataDir || DEFAULT_ANDROID_DATA_DIR
  ).replace(/\/+$/, '');

  return value.replace(/ms-storage:\/\/\/?([^\s'"]*)/g, (_m, relPath: string) => {
    const cleanRel = String(relPath || '').replace(/^\/+/, '');
    return cleanRel ? `${targetBase}/${cleanRel}` : targetBase;
  });
}

export function resolveDescriptorPaths<T extends DebugAdapterDescriptor>(
  descriptor: T,
  nativeDataDir?: string,
): T {
  if (descriptor.type !== 'executable') return descriptor;
  const execType = descriptor.options?.execType ?? 'proot';
  const resolvedCommand = resolveDebugStoragePath(descriptor.command, execType, nativeDataDir);
  const resolvedArgs = descriptor.args?.map((arg) =>
    resolveDebugStoragePath(arg, execType, nativeDataDir),
  );
  const resolvedCwd = descriptor.options?.cwd
    ? resolveDebugStoragePath(descriptor.options.cwd, execType, nativeDataDir)
    : undefined;
  const resolvedEnv = descriptor.options?.env
    ? Object.fromEntries(
        Object.entries(descriptor.options.env).map(([k, v]) => [
          k,
          resolveDebugStoragePath(String(v), execType, nativeDataDir),
        ]),
      )
    : undefined;

  return {
    ...descriptor,
    command: resolvedCommand,
    ...(resolvedArgs !== undefined ? { args: resolvedArgs } : {}),
    ...(descriptor.options
      ? {
          options: {
            ...descriptor.options,
            ...(resolvedCwd !== undefined ? { cwd: resolvedCwd } : {}),
            ...(resolvedEnv !== undefined ? { env: resolvedEnv } : {}),
          },
        }
      : {}),
  };
}

export function buildAdapterShellCommand(
  command: string,
  args: string[] = [],
  options?: { cwd?: string; env?: Record<string, string>; execType?: DebugAdapterExecEnv; nativeDataDir?: string },
): string {
  const execType = options?.execType ?? 'proot';
  const parts: string[] = [];
  if (options?.cwd && !options.cwd.startsWith('content:')) {
    parts.push(`cd ${shellQuote(resolveDebugStoragePath(options.cwd, execType, options.nativeDataDir))}`);
  }
  if (options?.env && Object.keys(options.env).length > 0) {
    const exportsList = Object.entries(options.env)
      .filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k))
      .map(([k, v]) => `${k}=${shellQuote(resolveDebugStoragePath(String(v), execType, options.nativeDataDir))}`);
    if (exportsList.length > 0) {
      parts.push(`export ${exportsList.join(' ')}`);
    }
  }
  const resolvedCmd = resolveDebugStoragePath(command, execType, options?.nativeDataDir);
  const resolvedArgs = args.map((a) => resolveDebugStoragePath(a, execType, options?.nativeDataDir));
  const execLine = ['exec', shellQuote(resolvedCmd), ...resolvedArgs.map(shellQuote)].join(' ');
  parts.push(execLine);
  return parts.join(' && ');
}

/**
 * Builds a loopback-only stdio ↔ TCP relay shell command for `DebugAdapterServer`.
 */
export function buildLoopbackTcpRelayCommand(port: number, host?: string): string {
  const safeHost = assertLoopbackHost(host);
  const safePort = Math.floor(Number(port));
  if (!Number.isFinite(safePort) || safePort < 1 || safePort > 65535) {
    throw new Error(`Invalid debug adapter TCP port: ${port}`);
  }
  const nodeRelay =
    `const net=require('net');` +
    `const s=net.connect(${safePort},'${safeHost}');` +
    `process.stdin.pipe(s);s.pipe(process.stdout);` +
    `s.on('error',e=>{process.stderr.write(String(e)+'\\n');process.exit(1);});` +
    `s.on('close',()=>process.exit(0));`;
  return (
    `if command -v socat >/dev/null 2>&1; then exec socat STDIO TCP:${safeHost}:${safePort}; ` +
    `elif command -v nc >/dev/null 2>&1; then exec nc ${safeHost} ${safePort}; ` +
    `elif command -v node >/dev/null 2>&1; then exec node -e ${shellQuote(nodeRelay)}; ` +
    `else echo "No TCP relay tool (socat/nc/node) found" >&2; exit 127; fi`
  );
}

// ─── INLINE TRANSPORT ─────────────────────────────────────────────────────────

export class InlineDapTransport implements IDapTransport {
  readonly kind = 'inline' as const;
  private readonly adapter: InlineDebugAdapter;
  private readonly msgListeners = new Set<(msg: DapMessage) => void>();
  private readonly closeListeners = new Set<(info: { code?: number; reason?: string; error?: Error }) => void>();
  private readonly errorListeners = new Set<(err: Error) => void>();
  private adapterSub: { dispose(): void } | null = null;
  private disposed = false;

  constructor(adapter: InlineDebugAdapter) {
    this.adapter = adapter;
  }

  async start(): Promise<void> {
    if (this.disposed) return;
    this.adapterSub = this.adapter.onDidSendMessage((msg) => {
      if (this.disposed) return;
      for (const l of this.msgListeners) {
        try {
          l(msg);
        } catch (err) {
          for (const e of this.errorListeners) e(err instanceof Error ? err : new Error(String(err)));
        }
      }
    });
  }

  send(message: DapMessage): void {
    if (this.disposed) return;
    try {
      this.adapter.handleMessage(message);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      for (const e of this.errorListeners) e(error);
    }
  }

  onMessage(listener: (msg: DapMessage) => void): () => void {
    this.msgListeners.add(listener);
    return () => this.msgListeners.delete(listener);
  }

  onClose(listener: (info: { code?: number; reason?: string; error?: Error }) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  onError(listener: (err: Error) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.adapterSub?.dispose();
    } catch {
      /* ignore */
    }
    this.adapterSub = null;
    try {
      this.adapter.dispose();
    } catch {
      /* ignore */
    }
    for (const l of this.closeListeners) {
      try {
        l({ code: 0, reason: 'disposed' });
      } catch {
        /* ignore */
      }
    }
    this.msgListeners.clear();
    this.closeListeners.clear();
    this.errorListeners.clear();
  }
}

// ─── WEBSOCKET STDIO BRIDGE TRANSPORT ─────────────────────────────────────────

export interface NativeBridgeSpawner {
  spawn(options: { command: string; execType: DebugAdapterExecEnv }): Promise<{ port: number }>;
  kill?(options: { port: number }): Promise<void>;
}

async function getDefaultNativeSpawner(): Promise<NativeBridgeSpawner> {
  const { NativeTerminal } = await import(
    '@/features/termis/components/terminal/core/TerminalProcess'
  );
  return {
    spawn: (opts) =>
      NativeTerminal.spawnLsp({
        command: opts.command,
        execType: opts.execType === 'native' ? 'native' : 'proot',
      }),
    kill: async (opts) => {
      await (NativeTerminal as any).killLsp?.(opts);
    },
  };
}

export class WebSocketStdioDapTransport implements IDapTransport {
  readonly kind: 'executable' | 'server';
  private readonly shellCommand: string;
  private readonly execType: DebugAdapterExecEnv;
  private readonly spawner?: NativeBridgeSpawner;
  private ws: WebSocket | null = null;
  private bridgePort: number | null = null;
  private closed = false;
  private readonly parser: DapFrameParser;
  private readonly msgListeners = new Set<(msg: DapMessage) => void>();
  private readonly closeListeners = new Set<(info: { code?: number; reason?: string; error?: Error }) => void>();
  private readonly errorListeners = new Set<(err: Error) => void>();

  constructor(
    kind: 'executable' | 'server',
    shellCommand: string,
    execType: DebugAdapterExecEnv = 'proot',
    spawner?: NativeBridgeSpawner,
  ) {
    this.kind = kind;
    this.shellCommand = shellCommand;
    this.execType = execType;
    this.spawner = spawner;
    this.parser = new DapFrameParser(
      (msg) => {
        for (const l of this.msgListeners) l(msg);
      },
      (err) => {
        for (const l of this.errorListeners) l(err);
      },
    );
  }

  getBridgePort(): number | null {
    return this.bridgePort;
  }

  async start(): Promise<void> {
    const spawner = this.spawner ?? (await getDefaultNativeSpawner());
    const { port } = await spawner.spawn({
      command: this.shellCommand,
      execType: this.execType,
    });
    if (!port || port <= 0) {
      throw new Error('Failed to spawn debug adapter bridge (no loopback port returned).');
    }
    this.bridgePort = port;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      let opened = false;

      const openTimeout = setTimeout(() => {
        if (!opened) {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
          reject(new Error(`Timed out connecting to local DAP WebSocket bridge on 127.0.0.1:${port}`));
        }
      }, 10000);

      ws.onopen = () => {
        opened = true;
        clearTimeout(openTimeout);
        resolve();
      };

      ws.onmessage = (ev) => {
        if (this.closed) return;
        const data = ev.data;
        if (typeof data === 'string' || data instanceof ArrayBuffer) {
          this.parser.push(data);
        } else if (data instanceof Blob) {
          void data.arrayBuffer().then((ab) => {
            if (!this.closed) this.parser.push(ab);
          });
        }
      };

      ws.onerror = () => {
        const err = new Error('DAP WebSocket bridge transport error.');
        if (!opened) {
          clearTimeout(openTimeout);
          reject(err);
        } else {
          for (const l of this.errorListeners) l(err);
        }
      };

      ws.onclose = (ev) => {
        clearTimeout(openTimeout);
        if (!opened) {
          reject(
            new Error(
              `DAP bridge closed before opening (code=${ev.code}${ev.reason ? `, reason=${ev.reason}` : ''}).`,
            ),
          );
          return;
        }
        if (!this.closed) {
          this.closed = true;
          const fallbackReason =
            ev.code && ev.code !== 1000 ? `bridge closed (code=${ev.code})` : 'bridge closed';
          for (const l of this.closeListeners) {
            l({ code: ev.code, reason: ev.reason || fallbackReason });
          }
        }
      };
    });
  }

  send(message: DapMessage): void {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const frame = encodeDapMessage(message);
    this.ws.send(frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength) as ArrayBuffer);
  }

  onMessage(listener: (msg: DapMessage) => void): () => void {
    this.msgListeners.add(listener);
    return () => this.msgListeners.delete(listener);
  }

  onClose(listener: (info: { code?: number; reason?: string; error?: Error }) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  onError(listener: (err: Error) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  async dispose(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
    if (this.bridgePort !== null) {
      const port = this.bridgePort;
      this.bridgePort = null;
      try {
        const spawner = this.spawner ?? (await getDefaultNativeSpawner());
        await spawner.kill?.({ port });
      } catch {
        /* ignore */
      }
    }
    for (const l of this.closeListeners) {
      try {
        l({ code: 0, reason: 'disposed' });
      } catch {
        /* ignore */
      }
    }
    this.msgListeners.clear();
    this.closeListeners.clear();
    this.errorListeners.clear();
  }
}

export function createTransportFromDescriptor(
  descriptor: DebugAdapterDescriptor,
  spawner?: NativeBridgeSpawner,
): IDapTransport {
  if (descriptor.type === 'inline') {
    return new InlineDapTransport(descriptor.implementation);
  }
  if (descriptor.type === 'server') {
    const relayCmd = buildLoopbackTcpRelayCommand(descriptor.port, descriptor.host);
    return new WebSocketStdioDapTransport('server', relayCmd, descriptor.execType ?? 'proot', spawner);
  }
  const normalized = resolveDescriptorPaths(descriptor);
  const cmd = buildAdapterShellCommand(normalized.command, normalized.args ?? [], normalized.options);
  return new WebSocketStdioDapTransport('executable', cmd, normalized.options?.execType ?? 'proot', spawner);
}
