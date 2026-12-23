// src/features/termis/components/terminal/core/TerminalProcess.ts

import { Capacitor, registerPlugin } from '@capacitor/core';
import { MockTerminalBackend } from './MockTerminalBackend';
import { projectAnalyticsService } from '@/core/services/projectAnalyticsService';
import {
  registerOwnerHooksByPrefix,
  unregisterOwnerHooksByPrefix,
  useProcessRegistryStore,
} from '@/core/processes/processRegistryStore';

/**
 * Declares the contract for the low-level Capacitor plugin architecture interface layer.
 * Coordinates direct mapping hooks across the asynchronous bridge layer connecting 
 * Javascript configurations to backing operating system binary environments.
 */
interface NativeTerminalPlugin {
  /**
   * Dispatches a initialization directive payload allocating internal processes on target hardware platforms.
   * 
   * @param options Structure defining execution identifiers and environmental variables.
   */
  start(options: {
    id: string;
    projectPath?: string;
    type?: string;
    execType?: 'native' | 'proot';
    rows?: number;
    cols?: number;
  }): Promise<void>;
  killAllSessionsOfType?(options: { execType: string }): Promise<{ killed: number }>;
  getActiveExecTypes?(): Promise<{ types: string[] }>;

  /**
   * Streams sequence vectors into standard input streams managed by active runtime instances.
   * 
   * @param options Structure allocating targeting contexts alongside standard string characters.
   */
  write(options: { id: string; data: string }): Promise<void>;

  /**
   * Updates standard tracking configurations monitoring internal row and column counts inside target processes.
   * 
   * @param options Target dimensions specifying matrix grid counts.
   */
  resize(options: { id: string; cols: number; rows: number }): Promise<void>;

  /**
   * Forces terminating standard signal codes through target host operational layers.
   * 
   * @param options Unique identifier structure mapping target active resources.
   */
  kill(options: { id: string }): Promise<void>;
  
  /**
   * Inspects initialization constraints verifying physical runtime host operational readiness.
   * 
   * @returns Analytical structure detailing system environment state profiles.
   */
  checkSetup(): Promise<{
    isReady: boolean;
    bootstrapReady?: boolean;
    alpineReady?: boolean;
    prefix?: string;
  }>;

  /**
   * Compiles, structures, or constructs environment paths during early lifecycle execution phases.
   */
  initSetup(): Promise<void>;

  /**
   * Ensures Alpine minirootfs exists for proot sessions (CDN download if needed).
   */
  ensureProotRootfs?(options?: Record<string, unknown>): Promise<{ ready?: boolean; path?: string }>;

  /**
   * Optional native bridge hook returning installed Alpine rootfs status & version.
   */
  getAlpineInfo?(): Promise<{ installed: boolean; version?: string; arch?: string }>;

  /**
   * Optional native bridge hook to upgrade the Alpine rootfs to a newer stable release.
   */
  upgradeProotRootfs?(options: {
    version: string;
    branch: string;
    url: string;
    sha256?: string;
  }): Promise<{ ok?: boolean; version?: string }>;

  /**
   * Rewrites internal machine naming domains registered inside host identification parameters.
   * 
   * @param options Structure mapping the designated host destination string.
   */
  setHostname(options: { name: string }): Promise<void>;
  
  /**
   * Spawns a dedicated Language Server Protocol (LSP) daemon engine context inside host system paths.
   * 
   * @param options Subprocess command parameter execution variables.
   * @returns Target connection endpoint configuration tracking values.
   */
  spawnLsp(options: { command: string; execType?: 'native' | 'proot' }): Promise<{ port: number }>;

  pkgInstall?(options: { packages: string[]; forceReinstall?: boolean }): Promise<{ summary?: string; prefix?: string }>;
  runToolchainDoctor?(options?: { toolchain?: string }): Promise<{ report?: any; reports?: any[] }>;
  getRuntimeOverrides?(): Promise<{
    appVersionCode: number;
    appVersionName: string;
    overrides: Record<string, {
      runtimeId: string;
      backend: 'native' | 'proot';
      appVersionCode: number;
      appVersionName: string;
      failureCode: string;
      diagnosticSummary: string;
      updatedAt: number;
    }>;
  }>;
  setRuntimeOverride?(options: {
    runtimeId: string;
    backend: 'native' | 'proot';
    failureCode?: string;
    diagnosticSummary?: string;
  }): Promise<any>;
  clearRuntimeOverride?(options: { runtimeId: string }): Promise<{ removed: boolean }>;
  resetRuntimeOverrides?(): Promise<{ clearedCount: number }>;
  getProotBindOptIn?(): Promise<{ packages: string[] }>;
  setProotBindOptIn?(options: { packageName: string; enabled: boolean }): Promise<{ packageName: string; enabled: boolean }>;
  
  /**
   * Binds transactional tracking observers to catch asynchronous data packets arriving across operational ports.
   */
  addListener(eventName: 'onData', listenerFunc: (info: { id: string; data: string }) => void): any;
  addListener(eventName: 'onLog', listenerFunc: (info: { message: string }) => void): any;
  addListener(eventName: 'onExit', listenerFunc: (info: { id: string; code: number }) => void): any;
}

/** Exported Capacitor proxy configuration anchoring cross-platform hardware translation hooks. */
export const NativeTerminal = registerPlugin<NativeTerminalPlugin>('NativeTerminal');

/** Discrete action event schemas propagated down asynchronous monitoring loops. */
export type ProcessEvent =
  | { type: 'data';    data: string }
  | { type: 'exit';    code: number }
  | { type: 'error';   message: string }
  | { type: 'ready' };

/** Function callback layout executing on standard operational updates. */
type Listener = (event: ProcessEvent) => void;

/** Settings blueprint shaping operational scopes, directory states, and interface limits. */
export interface ProcessOptions {
  id:         string;
  shell:      string;
  cwd?:       string;
  cols?:      number;
  rows?:      number;
  /** Backend: native bionic vs Alpine proot */
  execType?:  'native' | 'proot';
}

/**
 * Universal supervisor instance abstracting operating system differences between native 
 * device environments and modern browser platform contexts. Manages process tracking structures, 
 * data formatting routines, lifecycle states, and input/output routing.
 */
export class TerminalProcess {
  /** Active pool of functional tracking hooks registered against lifecycle operations. */
  private listeners: Set<Listener> = new Set();
  
  /** Internal handle capturing tracking tokens for incoming raw data buffers. */
  private dataListenerRef: any = null;
  
  /** Internal handle capturing tracking tokens for diagnostic backend logging channels. */
  private logListenerRef: any = null;
  
  /** Internal handle capturing tracking tokens for structural session exit state hooks. */
  private exitListenerRef: any = null;
  
  /** Evaluates and updates platform states targeting true hardware vs simulation footprints. */
  private isNative = Capacitor.isNativePlatform();
  
  /** Fallback testing sandbox module deployed automatically during standard web simulation routines. */
  private mockBackend: MockTerminalBackend | null = null;
  
  /** Tracking value reflecting host system level process identifiers. */
  public pid: number = 0;
  
  /** Trace tag tracking unique configuration references. */
  public readonly id: string;
  
  /** System settings configuration references matching this execution space. */
  private options: ProcessOptions;

  /** Tracks whether NativeTerminal.start() has launched the PTY session. */
  private started = false;

  /** Lightweight input line buffer for opt-in sanitized command analytics. */
  private inputLineBuffer = '';

  /** True when backed by a real native Android PTY (kernel handles ONLCR). */
  public get isNativePty(): boolean {
    return this.isNative;
  }

  /**
   * Instantiates an atomic terminal routing entity tracking specific structural layouts.
   * 
   * @param options Operational settings defining boundaries and workspace targets.
   */
  constructor(options: ProcessOptions) {
    this.id = options.id; 
    this.options = options;
  }

  /**
   * Launches the targeted execution interface. For native devices, handles binding to low-level PTY streams and normalizing newline characters.
   * For web browsers, sets up a simulated processing environment.
   */
  public async start(): Promise<void> {
    try {
      if (this.isNative) {
        // Registers standard diagnostics tracking loops across underlying system subsystems
        this.logListenerRef = await NativeTerminal.addListener('onLog', (info) => {
          console.log('%c[JAVA Backend]', 'background: #222; color: #00ffcc; padding: 2px 5px; border-radius: 2px;', info.message);
        });

        // Forward raw PTY bytes unmodified — the kernel PTY line discipline (ONLCR)
        // handles normal LF->CRLF while preserving bare LF (cud1/ind) for readline/TUI wrapping.
        this.dataListenerRef = await NativeTerminal.addListener('onData', (info) => {
          if (info.id !== this.id) return;
          this.emit({ type: 'data', data: info.data });
        });

        // Registers framework exit hooks processing lifecycle termination states
        this.exitListenerRef = await NativeTerminal.addListener('onExit', (info) => {
          if (info.id !== this.id) return;
          this.started = false;
          this.emit({ type: 'exit', code: info.code });
        });

        // Instructs native framework platforms to allocate corresponding operational contexts
        await NativeTerminal.start({
          id: this.id,
          projectPath: this.options.cwd,
          execType: this.options.execType || 'native',
          cols: this.options.cols,
          rows: this.options.rows,
        });
        this.started = true;
        registerOwnerHooksByPrefix(`term:${this.id}`, {
          onOwnerStop: () => this.kill(),
        });

        this.emit({ type: 'ready' });

      } else {
        // Allocates localized simulation pipelines for web engine environments
        this.mockBackend = new MockTerminalBackend(this.options.cwd, (data) => {
          this.emit({ type: 'data', data });
        });
        useProcessRegistryStore.getState().registerObservedProcess(
          {
            id: `term:${this.id}`,
            name: this.options.execType === 'proot' ? 'Alpine shell' : 'Native shell',
            category: 'TERMINAL',
            environment: this.options.execType === 'proot' ? 'alpine' : 'native',
            command: this.options.shell || 'sh',
            cwd: this.options.cwd || '/',
            restartable: 'no',
          },
          {
            onOwnerStop: () => this.kill(),
          },
        );

        this.emit({ type: 'ready' });
        this.mockBackend.start();
      }
    } catch (err: any) {
      this.emit({ type: 'error', message: err.message || 'Failed to start terminal' });
    }
  }

  /**
   * Dispatches data sequences down operational streams toward running process contexts.
   * 
   * @param data Content sequences bound for active execution shells.
   */
  public async write(data: string): Promise<void> {
    this.trackInputAnalytics(data);
    if (this.isNative) {
      await NativeTerminal.write({ id: this.id, data });
    } else {
      this.mockBackend?.write(data);
    }
  }

  private trackInputAnalytics(data: string): void {
    if (!data || !projectAnalyticsService.isSignalEnabled('terminal')) return;
    // Ignore pure ANSI escape sequences (arrows, home/end, etc.)
    if (data.startsWith('\x1b')) return;

    for (let i = 0; i < data.length; i++) {
      const ch = data[i]!;
      if (ch === '\x03' || ch === '\x15') {
        // Ctrl+C / Ctrl+U clears pending line
        this.inputLineBuffer = '';
      } else if (ch === '\x7f' || ch === '\b') {
        this.inputLineBuffer = this.inputLineBuffer.slice(0, -1);
      } else if (ch === '\r' || ch === '\n') {
        const cmdLine = this.inputLineBuffer.trim();
        this.inputLineBuffer = '';
        if (cmdLine) {
          const execType = this.options.execType === 'native' ? 'native' : 'proot';
          void projectAnalyticsService.recordTerminalCommand(cmdLine, execType, this.options.cwd);
        }
      } else if (ch >= ' ') {
        if (this.inputLineBuffer.length < 512) {
          this.inputLineBuffer += ch;
        }
      }
    }
  }

  /**
   * Updates display boundaries within standard configuration containers and instructs 
   * hardware channels to re-map core layout properties accordingly.
   * 
   * @param cols Horizontal matrix limits tracking bounds configuration sizes.
   * @param rows Vertical matrix limits tracking bounds configuration sizes.
   */
  public resize(cols: number, rows: number): void { 
    if (cols <= 0 || rows <= 0) return;
    if (this.options) {
      this.options.cols = cols;
      this.options.rows = rows;
    }
    if (this.isNative && this.started) {
      NativeTerminal.resize({ id: this.id, cols, rows }).catch((err: any) => {
        console.error('[TerminalProcess] Failed to resize PTY:', err);
      });
    }
  }

  /**
   * Terminates active interface processes and tears down operational system tracking hooks.
   */
  public kill(): void {
    this.started = false;
    unregisterOwnerHooksByPrefix(`term:${this.id}`);
    if (this.isNative) {
      NativeTerminal.kill({ id: this.id }).catch(() => {});
      if (this.dataListenerRef) this.dataListenerRef.remove();
      if (this.logListenerRef) this.logListenerRef.remove();
      if (this.exitListenerRef) this.exitListenerRef.remove();
    } else {
      useProcessRegistryStore.getState().markObservedExited(`term:${this.id}`, 0, null);
      this.emit({ type: 'exit', code: 0 });
    }
  }

  /**
   * Attaches structural listener callbacks to standard processing updates.
   * 
   * @param listener Target logic handling framework operational updates.
   * @returns Unsubscribe handle function to safely decouple from live data updates.
   */
  public on(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Broadcasts target event configurations across active listeners.
   * 
   * @param event Payload targeting registered operational tracking handles.
   */
  private emit(event: ProcessEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}