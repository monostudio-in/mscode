import { describe, expect, it } from 'bun:test';
import {
  createProcessManager,
  executeBrowserOpen,
  isFalseRunningClaim,
  isLongRunningCommand,
} from '../../external/monoai/tools/processManager';
import { createTerminalSessionManager } from '../src/features/termis/components/terminal/core/TerminalSessionManagerCore';

function makeFakeElement() {
  const el: any = {
    style: {},
    parentElement: null as any,
    children: [] as any[],
    appendChild(child: any) {
      if (child.parentElement && Array.isArray(child.parentElement.children)) {
        child.parentElement.children = child.parentElement.children.filter((c: any) => c !== child);
      }
      child.parentElement = el;
      el.children.push(child);
    },
    remove() {
      if (el.parentElement && Array.isArray(el.parentElement.children)) {
        el.parentElement.children = el.parentElement.children.filter((c: any) => c !== el);
      }
      el.parentElement = null;
    },
  };
  return el;
}

describe('TerminalSessionManager (persistent PTY lifetime)', () => {
  const baseInstance = { id: 'term-1', shell: '/bin/sh', workingDir: '/work', execMode: 'native' };
  const theme: any = { background: '#1e1e1e', foreground: '#cccccc' };
  const opts: any = { fontSize: 13 };

  it('reuses session across ensure calls and preserves PTY on detach', async () => {
    let createdProcs = 0;
    let killed = 0;
    let disposed = 0;
    let unregistered = 0;
    let refreshed = 0;

    const mgr = createTerminalSessionManager({
      createHost: () => makeFakeElement(),
      createProcess: () => {
        createdProcs += 1;
        return {
          pid: 4242,
          start: async () => {},
          write: async () => {},
          kill: () => { killed += 1; },
          on: () => () => {},
        };
      },
      createAdapter: () => ({
        init: async () => {},
        dispose: () => { disposed += 1; },
        clear: () => {},
        fit: () => {},
        syncPtySize: () => {},
        refreshAfterAttach: () => { refreshed += 1; },
      }),
      registry: {
        register: () => {},
        unregister: () => { unregistered += 1; },
        markReady: () => {},
      },
    });

    const s1 = mgr.ensure(baseInstance, theme, opts);
    const s2 = mgr.ensure(baseInstance, theme, opts);
    expect(s1).toBe(s2);
    expect(createdProcs).toBe(1);

    const dockA = makeFakeElement();
    mgr.attach('term-1', dockA);
    expect(dockA.children.length).toBe(1);
    expect(refreshed).toBe(1);

    // Detach simulates panel unmount (e.g. dock move) — MUST NOT kill/dispose/unregister
    mgr.detach('term-1', dockA);
    expect(dockA.children.length).toBe(0);
    expect(killed).toBe(0);
    expect(disposed).toBe(0);
    expect(unregistered).toBe(0);
    expect(mgr.has('term-1')).toBe(true);

    // Explicit destroy cleans up everything
    await s1.bootPromise;
    mgr.destroy('term-1');
    expect(killed).toBe(1);
    expect(disposed).toBe(1);
    expect(unregistered).toBe(1);
    expect(mgr.has('term-1')).toBe(false);
  });

  it('implements last-view-wins guard when new view attaches before old view detaches', () => {
    let killed = 0;
    const mgr = createTerminalSessionManager({
      createHost: () => makeFakeElement(),
      createProcess: () => ({
        pid: 1001,
        start: async () => {},
        write: async () => {},
        kill: () => { killed += 1; },
        on: () => () => {},
      }),
      createAdapter: () => ({
        init: async () => {},
        dispose: () => {},
        clear: () => {},
        fit: () => {},
        syncPtySize: () => {},
        refreshAfterAttach: () => {},
      }),
      registry: {
        register: () => {},
        unregister: () => {},
        markReady: () => {},
      },
    });

    mgr.ensure(baseInstance, theme, opts);
    const oldDock = makeFakeElement();
    const newTab = makeFakeElement();

    mgr.attach('term-1', oldDock);
    expect(oldDock.children.length).toBe(1);

    // React mounts new Editor Tab view BEFORE unmounting old Bottom Dock view
    mgr.attach('term-1', newTab);
    expect(oldDock.children.length).toBe(0);
    expect(newTab.children.length).toBe(1);

    // Stale detach from oldDock must be a no-op
    mgr.detach('term-1', oldDock);
    expect(newTab.children.length).toBe(1);
    expect(killed).toBe(0);
  });
});

function makeChunkStream(chunks: string[], delayMs = 15) {
  let idx = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      return new Promise((resolve) => {
        setTimeout(() => {
          if (idx >= chunks.length) {
            controller.close();
          } else {
            controller.enqueue(new TextEncoder().encode(chunks[idx++]!));
          }
          resolve();
        }, delayMs);
      });
    },
  });
}

describe('isLongRunningCommand', () => {
  it('flags dev servers, watchers, and live tails', () => {
    expect(isLongRunningCommand('npm run dev')).not.toBeNull();
    expect(isLongRunningCommand('pnpm dev')).not.toBeNull();
    expect(isLongRunningCommand('vite')).not.toBeNull();
    expect(isLongRunningCommand('npx vite --host')).not.toBeNull();
    expect(isLongRunningCommand('next dev')).not.toBeNull();
    expect(isLongRunningCommand('python -m http.server 8000')).not.toBeNull();
    expect(isLongRunningCommand('nodemon index.js')).not.toBeNull();
    expect(isLongRunningCommand('tail -f app.log')).not.toBeNull();
    expect(isLongRunningCommand('tsc --watch')).not.toBeNull();
  });

  it('allows finite one-shot commands', () => {
    expect(isLongRunningCommand('npm install')).toBeNull();
    expect(isLongRunningCommand('npm run build')).toBeNull();
    expect(isLongRunningCommand('vite build')).toBeNull();
    expect(isLongRunningCommand('ls -la')).toBeNull();
    expect(isLongRunningCommand('git status')).toBeNull();
    expect(isLongRunningCommand('vite --version')).toBeNull();
  });
});

describe('executeBrowserOpen', () => {
  it('calls mscode.browser.open with explicit url and never calls openUrlPrompt', async () => {
    const calls: Array<{ cmd: string; arg: any }> = [];
    const api = {
      commands: {
        executeCommand: async (cmd: string, arg: any) => {
          calls.push({ cmd, arg });
        },
      },
    };
    const res = await executeBrowserOpen(api, { url: 'localhost:5173/' });
    expect(res.ok).toBe(true);
    expect(calls).toEqual([{ cmd: 'mscode.browser.open', arg: { url: 'http://localhost:5173/' } }]);
  });

  it('rejects empty and unsafe schemes', async () => {
    const api = { commands: { executeCommand: async () => {} } };
    expect((await executeBrowserOpen(api, { url: '' })).ok).toBe(false);
    expect((await executeBrowserOpen(api, { url: 'javascript:alert(1)' })).ok).toBe(false);
  });

  it('opens external browser when requested', async () => {
    const opened: string[] = [];
    const api = { env: { openExternal: async (url: string) => { opened.push(url); } } };
    const res = await executeBrowserOpen(api, { url: 'http://localhost:3000', where: 'external' });
    expect(res.ok).toBe(true);
    expect(opened).toEqual(['http://localhost:3000']);
  });
});

describe('isFalseRunningClaim', () => {
  it('detects false running claims after failed command/process tools', () => {
    expect(
      isFalseRunningClaim('Your React project is now running at http://localhost:5173/', [
        { name: 'npm_check', ok: true },
        { name: 'run_command', ok: false },
      ]),
    ).toBe(true);
    expect(
      isFalseRunningClaim('Server started at http://localhost:5173/', [
        { name: 'process_start', ok: false },
      ]),
    ).toBe(true);
  });

  it('does not trigger when last relevant tool succeeded or text reports failure', () => {
    expect(
      isFalseRunningClaim('Your React project is now running at http://localhost:5173/', [
        { name: 'run_command', ok: false },
        { name: 'process_start', ok: true },
      ]),
    ).toBe(false);
    expect(
      isFalseRunningClaim('The dev server failed to start because port 5173 is in use.', [
        { name: 'process_start', ok: false },
      ]),
    ).toBe(false);
  });
});

describe('processManager (with fake processes API)', () => {
  it('starts a dev server, detects Vite URL, supports log cursors, and stops cleanly', async () => {
    let killed = false;
    let exitCb: ((ev: any) => void) | null = null;
    const pm = createProcessManager({ pollIntervalMs: 30 });
    const api = {
      processes: {
        spawnManaged: async () => ({
          id: 'proc-1',
          pid: 9001,
          stdout: makeChunkStream(['VITE v8.4.4 ready\n', '  ➜  Local:   http://localhost:5173/\n'], 10),
          stderr: makeChunkStream([], 10),
          declarePort: () => {},
          onExit: (cb: any) => { exitCb = cb; },
          kill: async () => {
            killed = true;
            exitCb?.({ exitCode: 0 });
            return true;
          },
        }),
        list: () => [{ id: 'proc-1', status: killed ? 'exited' : 'running', ports: [5173] }],
      },
    };

    const res = await pm.start(api, { command: 'npm run dev', cwdResolved: '/proj', name: 'Vite Dev' });
    expect(res.ok).toBe(true);
    expect(res.processId).toBe('proc-1');
    expect(res.url).toBe('http://localhost:5173/');
    expect(res.port).toBe(5173);

    const logSlice1 = pm.getLogs('proc-1', 20);
    expect(logSlice1?.lines.some((l) => l.includes('5173'))).toBe(true);

    const logSliceSince = pm.getLogs('proc-1', 20, logSlice1!.cursor);
    expect(logSliceSince?.lines.length).toBe(0);

    const stopped = await pm.stop(api, 'proc-1');
    expect(stopped).toBe(true);
    expect(killed).toBe(true);
    expect(pm.snapshot()[0]?.status).toBe('exited');
  });

  it('detects readiness via core-reported ports polling', async () => {
    const pm = createProcessManager({ pollIntervalMs: 25 });
    let pollCount = 0;
    const api = {
      processes: {
        spawnManaged: async () => ({
          id: 'proc-port',
          pid: 9002,
          stdout: makeChunkStream(['booting silent server\n'], 5),
          stderr: makeChunkStream([], 5),
          onExit: () => {},
          kill: async () => true,
        }),
        list: () => {
          pollCount += 1;
          return [{ id: 'proc-port', status: 'running', ports: pollCount >= 2 ? [4173] : [] }];
        },
      },
    };

    const res = await pm.start(api, { command: 'node server.js', cwdResolved: '/proj' });
    expect(res.ok).toBe(true);
    expect(res.port).toBe(4173);
    expect(res.url).toBe('http://localhost:4173/');
  });

  it('returns ok:false on early exit before ready', async () => {
    const pm = createProcessManager({ pollIntervalMs: 25 });
    const api = {
      processes: {
        spawnManaged: async () => ({
          id: 'proc-fail',
          pid: 9003,
          stdout: makeChunkStream(['Error: EADDRINUSE\n'], 5),
          stderr: makeChunkStream([], 5),
          onExit: (cb: any) => { setTimeout(() => cb({ exitCode: 1 }), 35); },
          kill: async () => true,
        }),
        list: () => [],
      },
    };

    const res = await pm.start(api, { command: 'npm run dev', cwdResolved: '/proj', readyTimeoutSec: 5 });
    expect(res.ok).toBe(false);
    expect(res.status).toBe('exited');
    expect(res.error).toContain('code 1');
  });

  it('honors readyPattern strictly and returns ok:false on timeout', async () => {
    const pm = createProcessManager({ pollIntervalMs: 25 });
    const api = {
      processes: {
        spawnManaged: async () => ({
          id: 'proc-timeout',
          pid: 9004,
          stdout: makeChunkStream(['starting up http://localhost:5173/\n'], 5),
          stderr: makeChunkStream([], 5),
          onExit: () => {},
          kill: async () => true,
        }),
        list: () => [{ id: 'proc-timeout', status: 'running', ports: [] }],
      },
    };

    const res = await pm.start(api, {
      command: 'npm run dev',
      cwdResolved: '/proj',
      readyPattern: 'NEVER_MATCHES_READY',
      readyTimeoutSec: 2,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('Not ready after 2s');
  });
});
