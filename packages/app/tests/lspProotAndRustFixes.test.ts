import { describe, expect, test, mock } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

if (typeof (globalThis as any).localStorage === 'undefined') {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

if (typeof (globalThis as any).document === 'undefined') {
  (globalThis as any).document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, setAttribute: () => {}, appendChild: () => {}, remove: () => {} }),
    head: { appendChild: () => {} },
    body: { appendChild: () => {} },
    documentElement: { style: { setProperty: () => {} }, classList: { add: () => {}, remove: () => {} } },
    visibilityState: 'visible',
  };
}

const spawnedLspCalls: Array<{ command: unknown; execType: unknown }> = [];
const executedCmds: Array<{ cmd: string; execMode: string }> = [];
let forceClangdMissingBeforeInstall = true;

mock.module('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
  WebPlugin: class WebPlugin {},
  registerPlugin: (name: string) => {
    if (name === 'NativeTerminal') {
      return {
        getRuntimeOverride: async () => ({ backend: 'proot' }),
        spawnLsp: async (opts: { command: unknown; execType: unknown }) => {
          spawnedLspCalls.push(opts);
          return { port: 44123 };
        },
        killLsp: async () => {},
      };
    }
    return {};
  },
}));

mock.module('@/core/extensionAPI/tasks/taskManager', () => ({
  taskManager: {
    execute: (cmd: string, _cwd: string, _onOut: any, _ch: string, execMode: string) => {
      executedCmds.push({ cmd, execMode });
      if (cmd.startsWith('apk update')) {
        forceClangdMissingBeforeInstall = false;
        return { result: Promise.resolve({ exitCode: 0 }) };
      }
      if (cmd.includes('command -v clangd')) {
        return { result: Promise.resolve({ exitCode: forceClangdMissingBeforeInstall ? 127 : 0 }) };
      }
      return { result: Promise.resolve({ exitCode: 0 }) };
    },
  },
}));

const { lspProcessManager } = await import('@/features/lsp/LspProcessManager');
const { initializeLsp } = await import('@/core/services/lsp/LspProtocol');
const { SEMANTIC_LEGEND } = await import('@/core/services/lsp/providers/semanticTokens');
const { cursorProperties } = await import('@/features/settings/config/branchs/editor/parts/cursorSettings');
const { buildMonoEditorOptions } = await import('@/features/editor/mono/monoOptions');

describe('Proot LSP (C/C++, Rust) & Cursor Reveal Fixes', () => {
  test('LspProcessManager invokes function serverCmd/checkCmd, installs clang-extra-tools in proot, and passes string to spawnLsp', async () => {
    spawnedLspCalls.length = 0;
    executedCmds.length = 0;
    forceClangdMissingBeforeInstall = true;

    lspProcessManager.registerDynamicConfig('cpp', {
      packages: ['clang'],
      checkCmd: '(test -x "$PREFIX/include" || test -d /usr/include)',
      serverCmd: ((settings: Record<string, unknown>) =>
        `clangd --background-index --jobs=${String(settings['cpp.jobs'] ?? 2)}`) as any,
    });

    const port = await lspProcessManager.startServer('cpp', { skipInstallPrompt: true });
    expect(port).toBe(44123);

    // checkCmd in proot must also verify clangd binary instead of trusting /usr/include alone
    const checkCall = executedCmds.find((c) => c.cmd.includes('/usr/include'));
    expect(checkCall).toBeDefined();
    expect(checkCall!.cmd).toContain('command -v clangd');

    // apk add in proot must include clang-extra-tools
    const apkCall = executedCmds.find((c) => c.cmd.startsWith('apk update'));
    expect(apkCall).toBeDefined();
    expect(apkCall!.cmd).toContain('clang-extra-tools');

    // spawnLsp receives the resolved string command, never a function
    expect(spawnedLspCalls.length).toBe(1);
    expect(typeof spawnedLspCalls[0]!.command).toBe('string');
    expect(spawnedLspCalls[0]!.command).toBe('clangd --background-index --jobs=2');
    expect(spawnedLspCalls[0]!.execType).toBe('proot');
  });

  test('LspProtocol initialize sends semanticTokens tokenTypes, tokenModifiers, and formats for rust-analyzer', async () => {
    const sentMessages: any[] = [];
    const fakeWs = {
      readyState: 1, // WebSocket.OPEN
      send: (raw: string) => {
        const sepIdx = raw.indexOf('\r\n\r\n');
        const body = sepIdx >= 0 ? raw.slice(sepIdx + 4) : raw;
        sentMessages.push(JSON.parse(body));
      },
    };
    const fakeState: any = {
      ws: fakeWs,
      msgId: 1,
      pendingRequests: new Map(),
      rootUri: 'file:///sdcard/Ay/game9',
      languageId: 'rust',
      mode: 'terminal',
      initialized: false,
      disposables: [],
      diagnosticsMap: new Map(),
      openDocs: new Set(),
      pendingDocs: new Set(),
    };

    const initPromise = initializeLsp(fakeState);
    // Resolve the initialize request synchronously queued on pendingRequests
    await Promise.resolve();
    expect(sentMessages.length).toBeGreaterThanOrEqual(1);
    const initReq = sentMessages[0];
    expect(initReq.method).toBe('initialize');
    const stCaps = initReq.params?.capabilities?.textDocument?.semanticTokens;
    expect(stCaps).toBeDefined();
    expect(Array.isArray(stCaps.tokenTypes)).toBe(true);
    expect(stCaps.tokenTypes).toEqual(SEMANTIC_LEGEND.tokenTypes);
    expect(Array.isArray(stCaps.tokenModifiers)).toBe(true);
    expect(stCaps.tokenModifiers).toEqual(SEMANTIC_LEGEND.tokenModifiers);
    expect(stCaps.formats).toEqual(['relative']);

    // Complete handshake cleanly
    const pendingEntry = fakeState.pendingRequests.get(initReq.id);
    pendingEntry?.resolve({ capabilities: {} });
    await initPromise;
  });

  test('ProotLspCommandRewriter.java handles clangd invocations and preserves arguments', () => {
    const javaPath = path.resolve(
      import.meta.dir,
      '../android/app/src/main/java/com/editor/monostudio/terminal/proot/ProotLspCommandRewriter.java',
    );
    const src = fs.readFileSync(javaPath, 'utf-8');
    expect(src).toContain('isClangdCommand(s)');
    expect(src).toContain('exec clangd');
    expect(src).toContain('/usr/bin/clangd');
    expect(src).toContain('extractTrailingArgs');
  });

  test('Settings schema and monoOptions expose editor.cursorRevealLines with default 1', () => {
    expect(cursorProperties['editor.cursorRevealLines']).toBeDefined();
    expect(cursorProperties['editor.cursorRevealLines'].defaultValue).toBe(1);
    expect(buildMonoEditorOptions({}).cursorRevealLines).toBe(1);
    expect(buildMonoEditorOptions({ 'editor.cursorRevealLines': 3 }).cursorRevealLines).toBe(3);
    expect(buildMonoEditorOptions({ 'editor.cursorRevealLines': 0 }).cursorRevealLines).toBe(0);
  });
});
