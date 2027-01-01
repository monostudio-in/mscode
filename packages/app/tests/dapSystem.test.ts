// packages/app/tests/dapSystem.test.ts
import { describe, expect, test } from 'bun:test';

import {
  DapFrameParser,
  encodeDapMessage,
  assertLoopbackHost,
  buildAdapterShellCommand,
  resolveDebugStoragePath,
  resolveDescriptorPaths,
  BreakpointManager,
  ConfigurationManager,
  parseLaunchJsonc,
  DebugSessionManager,
  diffVariables,
  type DapMessage,
  type DapRequest,
  type InlineDebugAdapter,
} from '@/core/debug';
import {
  ensureDebugAdapterRuntime,
  resolveDebugRuntimeSpec,
  type DebugRuntimeExecutor,
} from '@/features/debug/debugRuntimeInstaller';
import { createDebugModule } from '@/core/extensionAPI/modules/debugModule';
import {
  registerExtensionPermissions,
  unregisterExtensionPermissions,
} from '@/store/extensionModalStore';

function createMockInlineAdapter(options?: {
  triggerChildOnce?: boolean;
  triggerRunInTerminal?: boolean;
}): InlineDebugAdapter {
  const listeners = new Set<(msg: DapMessage) => void>();
  let seq = 1;
  let localCounter = 41;
  let spawnedChild = false;

  const send = (msg: DapMessage) => {
    for (const l of listeners) l(msg);
  };

  const respond = (req: DapRequest, body?: Record<string, unknown>, success = true, message?: string) => {
    send({
      seq: seq++,
      type: 'response',
      request_seq: req.seq,
      command: req.command,
      success,
      message,
      body,
    });
  };

  const emit = (event: string, body?: Record<string, unknown>) => {
    send({
      seq: seq++,
      type: 'event',
      event,
      body,
    });
  };

  return {
    onDidSendMessage(listener) {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    handleMessage(message) {
      if (message.type !== 'request') return;
      const req = message as DapRequest;

      switch (req.command) {
        case 'initialize':
          respond(req, {
            supportsConfigurationDoneRequest: true,
            supportsSetVariable: true,
            supportsRestartFrame: true,
            supportsFunctionBreakpoints: true,
            exceptionBreakpointFilters: [
              { filter: 'uncaught', label: 'Uncaught Exceptions', default: true },
            ],
          });
          setTimeout(() => emit('initialized'), 0);
          break;

        case 'setBreakpoints': {
          const bps = Array.isArray(req.arguments?.breakpoints)
            ? (req.arguments!.breakpoints as Array<{ line: number }>)
            : [];
          respond(req, {
            breakpoints: bps.map((b, idx) => ({
              id: idx + 1,
              verified: true,
              line: b.line,
            })),
          });
          break;
        }

        case 'setFunctionBreakpoints':
        case 'setExceptionBreakpoints':
        case 'configurationDone':
          respond(req, {});
          break;

        case 'launch':
        case 'attach':
          respond(req, {});
          if (options?.triggerRunInTerminal) {
            send({
              seq: seq++,
              type: 'request',
              command: 'runInTerminal',
              arguments: { kind: 'integrated', title: 'Mock Run', args: ['echo', 'hi'] },
            });
          }
          if (options?.triggerChildOnce && !spawnedChild) {
            spawnedChild = true;
            send({
              seq: seq++,
              type: 'request',
              command: 'startDebugging',
              arguments: {
                request: 'attach',
                configuration: { type: 'mock-child', name: 'Child Worker', request: 'attach' },
              },
            });
          }
          setTimeout(() => {
            emit('output', { category: 'stdout', output: 'hello from mock\n' });
            emit('stopped', { reason: 'breakpoint', threadId: 1 });
          }, 5);
          break;

        case 'threads':
          respond(req, { threads: [{ id: 1, name: 'Main Thread' }] });
          break;

        case 'stackTrace':
          respond(req, {
            stackFrames: [
              {
                id: 100,
                name: 'main',
                source: { name: 'app.js', path: '/ws/app.js' },
                line: 10,
                column: 1,
              },
            ],
            totalFrames: 1,
          });
          break;

        case 'scopes':
          respond(req, {
            scopes: [{ name: 'Locals', variablesReference: 500, expensive: false }],
          });
          break;

        case 'variables':
          respond(req, {
            variables: [
              { name: 'counter', value: String(localCounter), type: 'number', variablesReference: 0 },
            ],
          });
          break;

        case 'setVariable':
          localCounter = Number(req.arguments?.value ?? localCounter);
          respond(req, { value: String(localCounter), type: 'number', variablesReference: 0 });
          break;

        case 'evaluate': {
          const expr = String(req.arguments?.expression ?? '');
          respond(req, {
            result: expr === 'counter + 1' ? String(localCounter + 1) : `eval(${expr})`,
            type: 'number',
            variablesReference: 0,
          });
          break;
        }

        case 'next':
          respond(req, {});
          setTimeout(() => emit('stopped', { reason: 'step', threadId: 1 }), 2);
          break;

        case 'continue':
          respond(req, { allThreadsContinued: true });
          setTimeout(() => emit('terminated'), 2);
          break;

        case 'disconnect':
        case 'terminate':
          respond(req, {});
          break;

        default:
          respond(req, {});
          break;
      }
    },
    dispose() {
      listeners.clear();
    },
  };
}

describe('DAP Framing & Transport Security', () => {
  test('encodes and parses multi-byte UTF-8 and chunked back-to-back messages', () => {
    const msg1: DapMessage = {
      seq: 1,
      type: 'event',
      event: 'output',
      body: { output: 'হ্যালো 🚀 Mono Studio' },
    };
    const msg2: DapMessage = {
      seq: 2,
      type: 'response',
      request_seq: 1,
      command: 'initialize',
      success: true,
    };

    const raw1 = encodeDapMessage(msg1);
    const raw2 = encodeDapMessage(msg2);
    const combined = new Uint8Array(raw1.length + raw2.length);
    combined.set(raw1, 0);
    combined.set(raw2, raw1.length);

    const parser = new DapFrameParser();
    const out: DapMessage[] = [];
    // Feed in tiny 7-byte slices to verify streaming reassembly
    for (let i = 0; i < combined.length; i += 7) {
      out.push(...parser.push(combined.slice(i, i + 7)));
    }

    expect(out.length).toBe(2);
    expect((out[0] as any).body.output).toBe('হ্যালো 🚀 Mono Studio');
    expect((out[1] as any).command).toBe('initialize');
  });

  test('assertLoopbackHost enforces loopback-only addresses', () => {
    expect(assertLoopbackHost('127.0.0.1')).toBe('127.0.0.1');
    expect(assertLoopbackHost('localhost')).toBe('127.0.0.1');
    expect(assertLoopbackHost('::1')).toBe('127.0.0.1');
    expect(() => assertLoopbackHost('0.0.0.0')).toThrow();
    expect(() => assertLoopbackHost('192.168.1.50')).toThrow();
  });
});

describe('Launch Configuration & Breakpoints', () => {
  test('parses JSONC, merges .mscode over .vscode, and substitutes variables', async () => {
    const cm = new ConfigurationManager();
    const files: Record<string, string> = {
      '/proj/.vscode/launch.json': `{
        // VS Code launch
        "version": "0.2.0",
        "configurations": [
          { "type": "node", "request": "launch", "name": "App", "program": "\${workspaceFolder}/old.js", },
          { "type": "node", "request": "attach", "name": "Attach", "port": 9229 }
        ],
      }`,
      '/proj/.mscode/launch.json': `{
        /* Mono Studio override */
        "configurations": [
          {
            "type": "node",
            "request": "launch",
            "name": "App",
            "program": "\${workspaceFolder}/\${fileBasenameNoExtension}.js",
            "env": { "MODE": "\${env:NODE_ENV}", "TAG": "\${input:tag}" }
          }
        ],
        "inputs": [{ "id": "tag", "type": "promptString", "default": "v1" }]
      }`,
    };

    const parsed = parseLaunchJsonc(files['/proj/.vscode/launch.json']!);
    expect(parsed.configurations?.length).toBe(2);

    const loaded = await cm.loadWorkspaceLaunchFiles('/proj', async (p) => files[p] ?? null, 'both');
    expect(loaded.configurations.map((c) => c.name)).toEqual(['App', 'Attach']);

    const resolved = await cm.substituteVariables(loaded.configurations[0]!, {
      workspaceFolder: '/proj',
      activeFile: '/proj/src/index.ts',
      env: { NODE_ENV: 'test' },
      inputs: loaded.inputs,
    });
    expect(resolved.program).toBe('/proj/index.js');
    expect((resolved.env as Record<string, string>).MODE).toBe('test');
    expect((resolved.env as Record<string, string>).TAG).toBe('v1');
  });

  test('BreakpointManager shifts lines on edits and reconciles verification', () => {
    const bm = new BreakpointManager();
    const bp = bm.addSourceBreakpoint({ filePath: '/ws/app.js', line: 10, condition: 'x > 0' });
    bm.applyDocumentEdits('/ws/app.js', [
      { startLineNumber: 5, endLineNumber: 5, newLineCount: 4 },
    ]);
    expect(bm.getBreakpointById(bp.id)).toMatchObject({ line: 13 });

    bm.reconcileSourceBreakpoints('/ws/app.js', [{ id: 7, verified: true, line: 14 }]);
    const updated = bm.getBreakpointById(bp.id);
    expect(updated?.verified).toBe(true);
    expect(updated?.kind === 'source' && updated.adapterLine).toBe(14);
  });
});

describe('DebugSessionManager E2E Lifecycle & Permissions', () => {
  test('runs initialize → breakpoints → stop → inspect → setVariable → eval → child session → terminate', async () => {
    const mgr = new DebugSessionManager();
    let runInTerminalConfirmed = false;

    mgr.setHostHooks({
      confirmCommand: async () => {
        runInTerminalConfirmed = true;
        return true;
      },
      runInTerminal: async () => ({ processId: 4242 }),
    });

    mgr.registerDebugAdapterDescriptorFactory('mock', {
      createDebugAdapterDescriptor: () => ({
        type: 'inline',
        implementation: createMockInlineAdapter({
          triggerChildOnce: true,
          triggerRunInTerminal: true,
        }),
      }),
    });

    mgr.registerDebugAdapterDescriptorFactory('mock-child', {
      createDebugAdapterDescriptor: () => ({
        type: 'inline',
        implementation: createMockInlineAdapter({ triggerChildOnce: false }),
      }),
    });

    mgr.breakpoints.addSourceBreakpoint({ filePath: '/ws/app.js', line: 10 });
    mgr.watches.add('counter + 1');

    const started = await mgr.startDebugging('/ws', {
      type: 'mock',
      request: 'launch',
      name: 'Mock Parent',
    });
    expect(started).toBe(true);

    // Wait briefly for stopped event + child session spawn
    await new Promise((r) => setTimeout(r, 40));

    expect(runInTerminalConfirmed).toBe(true);
    const sessions = mgr.getSessions();
    expect(sessions.length).toBe(2);
    const parent = sessions.find((s) => s.name === 'Mock Parent')!;
    const child = sessions.find((s) => s.name === 'Child Worker')!;
    expect(child.parentSession?.id).toBe(parent.id);

    // Inspect variables & mutate via setVariable
    const scopes = await parent.fetchScopes(100);
    expect(scopes[0]?.name).toBe('Locals');
    const beforeVars = await parent.fetchVariables(scopes[0]!.variablesReference);
    expect(beforeVars[0]?.value).toBe('41');

    await parent.setVariable(scopes[0]!.variablesReference, 'counter', '99');
    const afterVars = await parent.fetchVariables(scopes[0]!.variablesReference);
    expect(afterVars[0]?.value).toBe('99');
    expect(diffVariables(beforeVars, afterVars).has('counter')).toBe(true);

    // Evaluate REPL expression
    mgr.setActiveSession(parent.id);
    await mgr.evaluateRepl('counter + 1');
    const replTexts = mgr.repl.getEntries().map((e) => e.text);
    expect(replTexts.some((txt) => txt.includes('100'))).toBe(true);

    await mgr.stopAll();
    expect(mgr.getSessions().length).toBe(0);
  });

  test('enforces "debug" manifest permission and matches onDebug activation events', async () => {
    const extId = 'test.unauthorized-debugger';
    registerExtensionPermissions(extId, []);
    const api = createDebugModule(extId);

    expect(() =>
      api.registerDebugConfigurationProvider('node', {}),
    ).toThrow(/debug/i);

    registerExtensionPermissions(extId, ['debug']);
    const disp = api.registerDebugConfigurationProvider('node', {});
    disp.dispose();
    unregisterExtensionPermissions(extId);

    const { matchesActivationEvent } = await import(
      '@/features/extensions/services/activationMatcher'
    );
    expect(
      matchesActivationEvent(['onDebug:node'], 'onDebug:node', {
        debuggers: [{ type: 'node' }],
      }),
    ).toBe(true);
    expect(
      matchesActivationEvent([], 'onDebugResolve:node', {
        debuggers: [{ type: 'node' }],
      }),
    ).toBe(true);
    expect(
      matchesActivationEvent(['onDebug'], 'onDebug:python'),
    ).toBe(true);
  });

  test('translates ms-storage:// URIs for proot (/root) and native Android data dir', () => {
    const adapterUri = 'ms-storage://extensions/language-support.typescript/adapters/mono-node-debug.mjs';
    expect(resolveDebugStoragePath(adapterUri, 'proot')).toBe(
      '/root/extensions/language-support.typescript/adapters/mono-node-debug.mjs',
    );
    expect(resolveDebugStoragePath(adapterUri, 'alpine')).toBe(
      '/root/extensions/language-support.typescript/adapters/mono-node-debug.mjs',
    );
    expect(
      resolveDebugStoragePath(adapterUri, 'native', '/data/user/0/com.editor.monostudio/files'),
    ).toBe(
      '/data/user/0/com.editor.monostudio/files/extensions/language-support.typescript/adapters/mono-node-debug.mjs',
    );
    expect(resolveDebugStoragePath(`--adapter=${adapterUri}`, 'proot')).toBe(
      '--adapter=/root/extensions/language-support.typescript/adapters/mono-node-debug.mjs',
    );

    const resolvedDescriptor = resolveDescriptorPaths({
      type: 'executable',
      command: 'node',
      args: [adapterUri],
      options: {
        cwd: '/storage/emulated/0/Ay/game9',
        env: { ADAPTER_HOME: 'ms-storage://extensions/language-support.typescript' },
        execType: 'proot',
      },
    });
    expect(resolvedDescriptor.args?.[0]).toBe(
      '/root/extensions/language-support.typescript/adapters/mono-node-debug.mjs',
    );
    expect(resolvedDescriptor.options?.env?.ADAPTER_HOME).toBe(
      '/root/extensions/language-support.typescript',
    );

    const shellCmd = buildAdapterShellCommand('node', [adapterUri], {
      cwd: '/storage/emulated/0/Ay/game9',
      execType: 'proot',
    });
    expect(shellCmd).toBe(
      `cd '/storage/emulated/0/Ay/game9' && exec 'node' '/root/extensions/language-support.typescript/adapters/mono-node-debug.mjs'`,
    );
  });

  test('DebugSessionManager resolves ms-storage:// before confirmCommand and invokes ensureAdapterRuntime after confirmation', async () => {
    const mgr = new DebugSessionManager();
    const events: string[] = [];
    const notifications: Array<{ level: string; title: string; message: string }> = [];

    mgr.configurations.registerContributedDebugger({
      extensionId: 'language-support.typescript',
      type: 'node',
      label: 'Node Debug',
      runtime: 'node',
      program: 'ms-storage://extensions/language-support.typescript/adapters/mono-node-debug.mjs',
    });

    mgr.setHostHooks({
      getConfirmAdapterLaunchPolicy: () => 'always',
      confirmCommand: async (req) => {
        events.push(`confirm:${req.command}`);
        return true;
      },
      ensureAdapterRuntime: async (descriptor) => {
        events.push(
          `ensure:${descriptor.type === 'executable' ? descriptor.args?.[0] ?? '' : ''}`,
        );
        throw new Error('apk install failed');
      },
      notify: (level, title, message) => {
        notifications.push({ level, title, message });
      },
    });

    const started = await mgr.startDebugging('/storage/emulated/0/Ay/game9', {
      type: 'node',
      request: 'launch',
      name: 'Debug dbg.js',
    });

    expect(started).toBe(false);
    expect(events).toEqual([
      'confirm:node /root/extensions/language-support.typescript/adapters/mono-node-debug.mjs',
      'ensure:/root/extensions/language-support.typescript/adapters/mono-node-debug.mjs',
    ]);
    expect(notifications.some((n) => n.level === 'error' && n.title === 'Debug Runtime Setup Failed')).toBe(
      true,
    );
    expect(mgr.repl.getEntries().some((e) => e.text.includes('apk install failed'))).toBe(true);
  });

  test('ensureDebugAdapterRuntime installs missing proot nodejs runtime with progress and checks adapter script', async () => {
    expect(resolveDebugRuntimeSpec('node').prootPackages).toEqual(['nodejs', 'npm']);

    let nodeInstalled = false;
    let rootfsEnsured = false;
    const cmds: string[] = [];
    const notifyEvents: Array<{ kind: string; title?: string; message?: string; progress?: number }> = [];

    const mockExec: DebugRuntimeExecutor = {
      async ensureProotRootfs() {
        rootfsEnsured = true;
      },
      async runCommand(cmd, _execType, onChunk) {
        cmds.push(cmd);
        if (cmd.includes('command -v node')) {
          return { exitCode: nodeInstalled ? 0 : 127 };
        }
        if (cmd.includes('apk add --no-cache nodejs npm')) {
          onChunk?.('(1/2) Installing libstdc++\n');
          onChunk?.('(2/2) Installing nodejs\n');
          nodeInstalled = true;
          return { exitCode: 0 };
        }
        if (cmd.includes('test -f')) {
          return { exitCode: 0 };
        }
        return { exitCode: 1 };
      },
      notify(payload) {
        notifyEvents.push({
          kind: 'notify',
          title: payload.title,
          message: payload.message,
          progress: payload.progress,
        });
      },
      updateNotify(_id, payload) {
        notifyEvents.push({
          kind: 'update',
          title: payload.title,
          message: payload.message,
          progress: payload.progress,
        });
      },
      removeNotify() {
        notifyEvents.push({ kind: 'remove' });
      },
    };

    const result = await ensureDebugAdapterRuntime(
      {
        type: 'executable',
        command: 'node',
        args: ['/root/extensions/language-support.typescript/adapters/mono-node-debug.mjs'],
        options: { execType: 'proot' },
      },
      mockExec,
      true,
    );

    expect(rootfsEnsured).toBe(true);
    expect(result.type).toBe('executable');
    expect(cmds.some((c) => c.includes('apk add --no-cache nodejs npm'))).toBe(true);
    expect(
      cmds.some((c) =>
        c.includes("test -f '/root/extensions/language-support.typescript/adapters/mono-node-debug.mjs'"),
      ),
    ).toBe(true);
    expect(notifyEvents[0]?.kind).toBe('notify');
    expect(notifyEvents.some((e) => e.progress === 100 && e.title === 'Node.js Ready')).toBe(true);
  });

  test('ensureDebugAdapterRuntime resolves python -> python3 fallback and rejects missing adapter scripts', async () => {
    const pyExec: DebugRuntimeExecutor = {
      async runCommand(cmd) {
        if (cmd === 'command -v python >/dev/null 2>&1 || command -v python3 >/dev/null 2>&1') {
          return { exitCode: 0 };
        }
        if (cmd === "command -v 'python' >/dev/null 2>&1") return { exitCode: 127 };
        if (cmd === "command -v 'python3' >/dev/null 2>&1") return { exitCode: 0 };
        if (cmd.includes('test -f')) return { exitCode: 0 };
        return { exitCode: 1 };
      },
    };

    const resolved = await ensureDebugAdapterRuntime(
      {
        type: 'executable',
        command: 'python',
        args: ['/root/extensions/py/adapter.py'],
        options: { execType: 'proot' },
      },
      pyExec,
      true,
    );
    expect(resolved.type === 'executable' && resolved.command).toBe('python3');

    const missingScriptExec: DebugRuntimeExecutor = {
      async runCommand(cmd) {
        if (cmd.includes('command -v node')) return { exitCode: 0 };
        if (cmd.includes('test -f')) return { exitCode: 1 };
        return { exitCode: 0 };
      },
    };

    await expect(
      ensureDebugAdapterRuntime(
        {
          type: 'executable',
          command: 'node',
          args: ['/root/extensions/language-support.typescript/adapters/mono-node-debug.mjs'],
          options: { execType: 'proot' },
        },
        missingScriptExec,
        true,
      ),
    ).rejects.toThrow('Debug adapter script not found');
  });

  test('defaults mobile debug sheet to off, keeps floating toolbar z-index between sidebar and file picker, and portals Settings Select', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const rootDir = path.resolve(import.meta.dir, '..');

    const { debugSection } = await import(
      '@/features/settings/config/branchs/debug/debugSettings'
    );
    expect(debugSection.properties['debug.mobile.sheet']?.defaultValue).toBe('never');
    expect(debugSection.properties['debug.toolBarLocation']?.defaultValue).toBe('floating');

    const debugToolbarSrc = fs.readFileSync(
      path.join(rootDir, 'src/features/debug/components/DebugToolbar.tsx'),
      'utf8',
    );
    expect(debugToolbarSrc).toContain("const effectiveDocked = locationSetting === 'docked';");
    expect(debugToolbarSrc).not.toContain('isCompact || locationSetting');

    const debugCss = fs.readFileSync(path.join(rootDir, 'src/features/debug/Debug.css'), 'utf8');
    const sidebarSrc = fs.readFileSync(
      path.join(rootDir, 'src/ui/layouts/components/SideBar/Sidebar.tsx'),
      'utf8',
    );
    const modalCss = fs.readFileSync(path.join(rootDir, 'src/ui/components/Modal/Modal.css'), 'utf8');

    const sidebarZ = Number(/zIndex:\s*(\d+)/.exec(sidebarSrc.slice(sidebarSrc.indexOf('<motion.aside')))?.[1]);
    const floatingZ = Number(/\.ms-debug-toolbar\.is-floating[\s\S]*?z-index:\s*(\d+)/.exec(debugCss)?.[1]);
    const modalZ = Number(/\.ms-modal-backdrop[\s\S]*?z-index:\s*(\d+)/.exec(modalCss)?.[1]);

    expect(sidebarZ).toBe(100001);
    expect(modalZ).toBe(200055);
    expect(floatingZ).toBeGreaterThan(sidebarZ);
    expect(floatingZ).toBeLessThan(modalZ);

    const settingItemSrc = fs.readFileSync(
      path.join(rootDir, 'src/features/settings/components/SettingItem.tsx'),
      'utf8',
    );
    expect(settingItemSrc).toContain('<Select portal options={stringSelectOptions}');
  });

  test('guards proot virtual HOME chdir, caps WebSocket close reasons for RFC 6455, and preserves bridge close diagnostics', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const rootDir = path.resolve(import.meta.dir, '..');

    const { WebSocketStdioDapTransport } = await import('@/core/debug');

    // content:// URIs must not generate invalid `cd 'content://...'` commands
    expect(
      buildAdapterShellCommand('node', ['ms-storage://extensions/ts/adapters/mono-node-debug.mjs'], {
        cwd: 'content://com.android.externalstorage.documents/tree/primary%3AProj',
        execType: 'proot',
      }),
    ).toBe(`exec 'node' '/root/extensions/ts/adapters/mono-node-debug.mjs'`);

    // Android native bridge checks:
    // 1. ProcessServer must resolve a real host workDir (never chdir("/root") for proot)
    // 2. ProcessServer must truncate WebSocket close reasons to <= 120 UTF-8 bytes (RFC 6455 limit = 123)
    // 3. ProcessServer must recognize mono-node-debug as DAP
    const processServerSrc = fs.readFileSync(
      path.join(rootDir, 'android/app/src/main/java/com/editor/monostudio/terminal/ProcessServer.java'),
      'utf8',
    );
    expect(processServerSrc).toContain('resolveHostWorkDir()');
    expect(processServerSrc).toContain('truncateCloseReason(');
    expect(processServerSrc).toContain('lowerCmd.contains("mono-node-debug")');
    expect(processServerSrc).not.toContain('SupervisorNative.spawnSetsid(cmd, env, workDir)');

    // NativeLspCommandRewriter routes native `exec 'node' ...` through $MSCODE_LINKER
    const nativeRewriterSrc = fs.readFileSync(
      path.join(
        rootDir,
        'android/app/src/main/java/com/editor/monostudio/terminal/native_termux/NativeLspCommandRewriter.java',
      ),
      'utf8',
    );
    expect(nativeRewriterSrc).toContain('exec \\"$MSCODE_LINKER\\" \\"$NODE_BIN\\"');

    // WebSocketStdioDapTransport includes close code / server reason when bridge closes abnormally
    const origWs = globalThis.WebSocket;
    const closeEvents: Array<{ code?: number; reason?: string }> = [];
    class MockWebSocket {
      static readonly OPEN = 1;
      static lastInstance: MockWebSocket | null = null;
      readyState = 1;
      binaryType = 'arraybuffer';
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string | ArrayBuffer }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code: number; reason: string }) => void) | null = null;
      constructor(url: string) {
        void url;
        MockWebSocket.setLast(this);
        setTimeout(() => this.onopen?.(), 0);
      }
      static setLast(inst: MockWebSocket) {
        MockWebSocket.lastInstance = inst;
      }
      send(data: ArrayBuffer | string) {
        void data;
      }
      close() {}
    }

    (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket =
      MockWebSocket as unknown as typeof WebSocket;
    try {
      const transport = new WebSocketStdioDapTransport('executable', 'exec node adapter.mjs', 'proot', {
        spawn: async () => ({ port: 41234 }),
        kill: async () => {},
      });
      transport.onClose((info) => closeEvents.push(info));
      await transport.start();
      MockWebSocket.lastInstance?.onclose?.({ code: 1006, reason: '' });
      expect(closeEvents[0]).toEqual({ code: 1006, reason: 'bridge closed (code=1006)' });
    } finally {
      (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket = origWs;
    }
  });
});
