// src/features/termis/components/terminal/core/TerminalSessionManagerCore.ts
// Pure, framework-free session lifetime manager that decouples PTY + adapter
// lifetime from React view mount/unmount across dock and editor-tab moves.

export interface TerminalSessionCallbacks {
  onStatus?: (status: 'ready' | 'exited' | 'error', exitCode?: number) => void;
  onPid?: (pid: number) => void;
  onError?: (err: unknown) => void;
}

export interface SessionProcessLike {
  pid: number;
  start: () => Promise<void>;
  write: (data: string) => Promise<void>;
  kill: () => void;
  on: (cb: (ev: { type: string; code?: number }) => void) => () => void;
}

export interface SessionAdapterLike {
  init: () => Promise<void>;
  dispose: () => void;
  clear: () => void;
  fit: () => void;
  syncPtySize: (force?: boolean) => void;
  refreshAfterAttach?: () => void;
}

export interface SessionRegistryLike {
  register: (
    id: string,
    handles: {
      write: (data: string) => void;
      kill: () => void;
      clear: () => void;
    },
  ) => void;
  unregister: (id: string) => void;
  markReady: (id: string) => void;
}

export interface SessionManagerDeps<
  TProc extends SessionProcessLike = SessionProcessLike,
  TAdapter extends SessionAdapterLike = SessionAdapterLike,
  TTheme = any,
  TOptions = any,
> {
  createProcess: (opts: {
    id: string;
    shell: string;
    cwd: string;
    cols: number;
    rows: number;
    execType: 'native' | 'proot';
  }) => TProc;
  createAdapter: (host: HTMLElement, proc: TProc, theme: TTheme, options: TOptions) => TAdapter;
  createHost: () => HTMLDivElement;
  registry: SessionRegistryLike;
}

/**
 * Factory used by both the production singleton and unit tests.
 */
export function createTerminalSessionManager<
  TProc extends SessionProcessLike = SessionProcessLike,
  TAdapter extends SessionAdapterLike = SessionAdapterLike,
  TTheme = any,
  TOptions = any,
>(deps: SessionManagerDeps<TProc, TAdapter, TTheme, TOptions>) {
  type Session = {
    id: string;
    proc: TProc;
    adapter: TAdapter;
    host: HTMLDivElement;
    bootPromise: Promise<void>;
    activeContainer: HTMLElement | null;
    destroyed: boolean;
    syncTimers: Array<ReturnType<typeof setTimeout>>;
    unsubProc?: () => void;
    callbacks: TerminalSessionCallbacks;
  };

  const sessions = new Map<string, Session>();

  function ensure(
    instance: {
      id: string;
      shell: string;
      workingDir: string;
      execMode?: string;
      runtime?: string;
    },
    theme: TTheme,
    options: TOptions,
    callbacks: TerminalSessionCallbacks = {},
  ): Session {
    const existing = sessions.get(instance.id);
    if (existing && !existing.destroyed) {
      existing.callbacks = callbacks;
      return existing;
    }

    const host = deps.createHost();
    if (host.style) {
      host.style.width = '100%';
      host.style.height = '100%';
      host.style.position = 'relative';
      host.style.overflow = 'hidden';
    }

    const proc = deps.createProcess({
      id: instance.id,
      shell: instance.shell,
      cwd: instance.workingDir,
      cols: 80,
      rows: 24,
      execType: (instance.execMode || instance.runtime || 'native') as 'native' | 'proot',
    });

    const adapter = deps.createAdapter(host, proc, theme, options);

    deps.registry.register(instance.id, {
      write: (data: string) => {
        proc.write(data).catch(() => {});
      },
      kill: () => {
        destroy(instance.id);
      },
      clear: () => {
        adapter.clear();
      },
    });

    const session: Session = {
      id: instance.id,
      proc,
      adapter,
      host,
      bootPromise: Promise.resolve(),
      activeContainer: null,
      destroyed: false,
      syncTimers: [],
      callbacks,
    };

    session.unsubProc = proc.on((event) => {
      if (session.destroyed) return;
      if (event.type === 'ready') {
        session.callbacks.onStatus?.('ready');
        deps.registry.markReady(instance.id);
      } else if (event.type === 'exit') {
        session.callbacks.onStatus?.('exited', event.code);
      } else if (event.type === 'error') {
        session.callbacks.onStatus?.('error');
      }
    });

    session.bootPromise = (async () => {
      try {
        await adapter.init();
        if (session.destroyed) {
          adapter.dispose();
          return;
        }

        await proc.start();
        if (session.destroyed) {
          proc.kill();
          adapter.dispose();
          return;
        }

        adapter.syncPtySize(true);
        session.syncTimers.push(
          setTimeout(() => {
            if (!session.destroyed) adapter.syncPtySize(true);
          }, 200),
          setTimeout(() => {
            if (!session.destroyed) adapter.syncPtySize(true);
          }, 700),
        );
        deps.registry.markReady(instance.id);
        session.callbacks.onPid?.(proc.pid);
      } catch (err) {
        session.callbacks.onError?.(err);
        session.callbacks.onStatus?.('error');
      }
    })();

    sessions.set(instance.id, session);
    return session;
  }

  function attach(id: string, container: HTMLElement): Session | null {
    const session = sessions.get(id);
    if (!session || session.destroyed) return null;

    if (session.host.parentElement !== container) {
      container.appendChild(session.host);
    }
    session.activeContainer = container;

    // Re-fit & refresh after DOM re-parenting so WebGL/canvas draws crisply at the new dock size.
    if (typeof session.adapter.refreshAfterAttach === 'function') {
      session.adapter.refreshAfterAttach();
    } else {
      session.adapter.fit();
      session.adapter.syncPtySize(true);
    }
    return session;
  }

  function detach(id: string, container: HTMLElement): void {
    const session = sessions.get(id);
    if (!session || session.destroyed) return;
    // Last-view-wins guard: if a new view already mounted and claimed this host during a
    // dock/tab transition, the old unmounting view must NOT remove the host.
    if (session.activeContainer !== container) return;
    if (session.host.parentElement === container) {
      session.host.remove();
    }
    session.activeContainer = null;
  }

  function updateCallbacks(id: string, callbacks: TerminalSessionCallbacks): void {
    const session = sessions.get(id);
    if (session && !session.destroyed) {
      session.callbacks = callbacks;
    }
  }

  function destroy(id: string): void {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    session.destroyed = true;

    session.syncTimers.forEach((t) => clearTimeout(t));
    session.syncTimers = [];
    session.unsubProc?.();
    session.unsubProc = undefined;

    try {
      deps.registry.unregister(id);
    } catch { /* ignore */ }
    try {
      session.proc.kill();
    } catch { /* ignore */ }
    try {
      session.adapter.dispose();
    } catch { /* ignore */ }
    try {
      session.host.remove();
    } catch { /* ignore */ }
    session.activeContainer = null;
  }

  return {
    ensure,
    attach,
    detach,
    updateCallbacks,
    destroy,
    get: (id: string) => sessions.get(id) ?? null,
    has: (id: string) => sessions.has(id),
    size: () => sessions.size,
  };
}
