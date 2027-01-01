import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import {
  INTELEPHENSE_CHECK_CMD,
  INTELEPHENSE_POST_INSTALL_CMD,
  INTELEPHENSE_SERVER_CMD,
  buildPhpBuiltInServerCommand,
  buildPhpInitializationOptions,
  buildPhpLspServerConfig,
  normalizePhpSettings,
} from '../../external/php/src/serverConfig';
import { PHP_WORKER_CODE, phpLspWorkerBootstrap } from '../../external/php/src/workerEntry';

const REPO_ROOT = join(import.meta.dir, '../../..');

describe('PHP Language Server plugin (language-support.php)', () => {
  test('manifest.json, settings, commands, and language detection match MS Code LSP extensions', () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, 'packages/external/php/manifest.json'), 'utf8'),
    );
    expect(manifest.id).toBe('language-support.php');
    expect(manifest.activates).toContain('php');
    expect(manifest.activates).toContain('onLanguage:php');
    expect(manifest.contributes.languages?.[0]?.extensions).toEqual([
      '.php',
      '.phtml',
      '.php3',
      '.php4',
      '.php5',
      '.phps',
    ]);

    const cmdIds = manifest.contributes.commands.map((c: any) => c.id);
    expect(cmdIds).toContain('php.lspActions');
    expect(cmdIds).toContain('php.selectServerMode');
    expect(cmdIds).toContain('php.startServer');
    expect(cmdIds).toContain('php.stopServer');
    expect(cmdIds).toContain('php.restartServer');
    expect(cmdIds).toContain('php.switchServer');
    expect(cmdIds).toContain('php.installServer');

    expect(manifest.contributes.configuration['lsp.php.enabled'].default).toBe(true);
    expect(manifest.contributes.configuration['php.statusBar.enabled'].default).toBe(true);
    expect(manifest.contributes.configuration['php.server.mode'].enum).toEqual([
      'terminal',
      'web-worker',
    ]);
    expect(manifest.contributes.configuration['php.server'].enum).toEqual([
      'intelephense',
      'phpactor',
      'custom',
    ]);
  });

  test('serverConfig builds valid POSIX scripts and Web Worker fallback for intelephense, phpactor, custom', () => {
    const intelCfg = buildPhpLspServerConfig(normalizePhpSettings({ 'php.server': 'intelephense' }));
    expect(intelCfg.packages).toEqual(['php', 'nodejs', 'npm']);
    expect(intelCfg.prootPackages).toContain('php83-cli');
    expect(intelCfg.prootPackages).not.toContain('php83-json');
    expect(intelCfg.prootPackages).not.toContain('php83-session');
    expect(intelCfg.serverCmd).toBe(INTELEPHENSE_SERVER_CMD);
    expect(intelCfg.checkCmd).toBe(INTELEPHENSE_CHECK_CMD);
    expect(intelCfg.postInstall).toEqual([INTELEPHENSE_POST_INSTALL_CMD]);
    expect(intelCfg.workerCode).toBe(PHP_WORKER_CODE);
    expect(intelCfg.serverModeSetting).toBe('php.server.mode');
    expect(intelCfg.defaultMode).toBe('terminal');

    for (const script of [INTELEPHENSE_CHECK_CMD, INTELEPHENSE_POST_INSTALL_CMD, INTELEPHENSE_SERVER_CMD]) {
      const check = Bun.spawnSync(['sh', '-n'], { stdin: Buffer.from(script, 'utf8') });
      expect(check.exitCode).toBe(0);
    }

    const actorCfg = buildPhpLspServerConfig(normalizePhpSettings({ 'php.server': 'phpactor' }));
    expect(actorCfg.serverCmd).toContain('phpactor.phar');
    expect(actorCfg.prootPackages).toContain('curl');
    expect(actorCfg.workerCode).toBe(PHP_WORKER_CODE);

    const customCfg = buildPhpLspServerConfig(
      normalizePhpSettings({ 'php.server': 'custom', 'php.customServer.command': '/usr/bin/my-php-ls' }),
    );
    expect(customCfg.serverCmd).toContain('/usr/bin/my-php-ls');
    expect(customCfg.workerCode).toBe(PHP_WORKER_CODE);

    const initOpts = buildPhpInitializationOptions(
      normalizePhpSettings({ 'php.version': '8.3', 'php.completion.insertUseDeclaration': true }),
    );
    expect((initOpts.environment as { phpVersion?: string }).phpVersion).toBe('8.3');
    expect(buildPhpBuiltInServerCommand('php', '/workspace', 8000)).toContain('-S 127.0.0.1:8000');
  });

  test('built dist/main.js activates cleanly, registers PHP status bar controls, and reacts to LSP & config events', async () => {
    const distCode = readFileSync(join(REPO_ROOT, 'packages/external/php/dist/main.js'), 'utf8');

    const registeredServers: Array<{ langs: string[]; config: any }> = [];
    const commandsMap = new Map<string, (...args: any[]) => any>();
    const statusUpdates: Array<Record<string, any>> = [];
    let statusItemConfig: Record<string, any> | null = null;
    let configListener: ((ev: any) => void) | null = null;
    let tabListener: ((tab: any) => void) | null = null;
    const dispatchedEvents: string[] = [];

    const mockSettings: Record<string, any> = {
      'lsp.php.enabled': true,
      'php.statusBar.enabled': true,
      'php.server': 'intelephense',
      'php.server.mode': 'terminal',
      'php.version': '8.3',
    };

    const mockApi = {
      window: {
        activeTab: { id: '/workspace/index.php', type: 'code', title: 'index.php', filePath: '/workspace/index.php' },
        activeTextEditor: { document: { languageId: 'php', uri: 'file:///workspace/index.php', fileName: '/workspace/index.php' } },
        createOutputChannel: () => ({ append: () => {}, appendLine: () => {}, show: () => {}, dispose: () => {} }),
        statusBar: {
          registerItem: (opts: any) => {
            statusItemConfig = { ...opts };
            return {
              update: (patch: any) => {
                statusUpdates.push(patch);
                statusItemConfig = { ...statusItemConfig, ...patch };
              },
              dispose: () => {},
            };
          },
        },
        onDidChangeActiveTab: (cb: any) => {
          tabListener = cb;
          return { dispose: () => {} };
        },
        onDidChangeActiveTextEditor: () => ({ dispose: () => {} }),
        showQuickPick: async (items: any[]) => items.find((i) => i.id === 'switchMode'),
        showInformationMessage: () => {},
        showModalDialog: async () => 'Cancel',
        toast: { info: () => {}, success: () => {}, warning: () => {}, error: () => {} },
        notification: { withProgress: () => ({ report: () => {}, done: () => {}, error: () => {} }) },
        browser: { registerFileServerProvider: () => ({ dispose: () => {} }), open: async () => {} },
        createTerminal: () => ({ show: () => {}, sendText: () => {} }),
      },
      lsp: {
        registerServer: (langs: string[], config: any) => {
          registeredServers.push({ langs, config });
          return { dispose: () => {} };
        },
        unregisterServer: () => {},
        startServer: async () => {
          throw new Error('Terminal N/A in test');
        },
        stopServer: () => {},
      },
      commands: {
        registerCommand: (id: string, fn: (...args: any[]) => any) => {
          commandsMap.set(id, fn);
          return { dispose: () => {} };
        },
        executeCommand: async (id: string, ...args: any[]) => {
          return await commandsMap.get(id)?.(...args);
        },
      },
      workspace: {
        workspacePath: '/workspace',
        getConfiguration: (section?: string) => ({
          get: (key: string, fb?: any) => {
            const fullKey = section ? `${section}.${key}` : key;
            return mockSettings[fullKey] !== undefined ? mockSettings[fullKey] : fb;
          },
          update: async (key: string, val: any) => {
            const fullKey = section ? `${section}.${key}` : key;
            mockSettings[fullKey] = val;
          },
        }),
        onDidChangeConfiguration: (cb: any) => {
          configListener = cb;
          return { dispose: () => {} };
        },
      },
      l10n: {
        t: (msg: string, ...args: any[]) =>
          msg.replace(/\{(\d+)\}/g, (_m, i) => String(args[Number(i)] ?? '')),
      },
      tasks: { execute: () => ({ result: Promise.resolve({ exitCode: 0 }), terminate: () => {} }) },
      terminalSwitch: { getDefaultBackend: () => 'proot', run: async () => ({ exitCode: 0 }) },
    };

    const listeners = new Map<string, Set<(ev: any) => void>>();
    const mockWindow = {
      addEventListener: (name: string, fn: (ev: any) => void) => {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name)!.add(fn);
      },
      removeEventListener: (name: string, fn: (ev: any) => void) => {
        listeners.get(name)?.delete(fn);
      },
      dispatchEvent: (ev: { type: string; detail?: any }) => {
        dispatchedEvents.push(ev.type);
        listeners.get(ev.type)?.forEach((fn) => fn(ev));
      },
    };

    const moduleObj: { exports: any } = { exports: {} };
    const ctxObj = {
      window: mockWindow,
      CustomEvent: class CustomEventPolyfill {
        type: string;
        detail: any;
        constructor(type: string, init?: { detail?: any }) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
      setTimeout,
      clearTimeout,
      console,
      Promise,
    };
    const wrapped = `(function(exports, require, module, globalThis, window) { ${distCode}\n })`;
    const fn = vm.runInNewContext(wrapped, ctxObj);
    fn(
      moduleObj.exports,
      (mod: string) => {
        if (mod === '@mscode/api') return mockApi;
        throw new Error(`Unexpected require: ${mod}`);
      },
      moduleObj,
      ctxObj,
      mockWindow,
    );

    const subscriptions: Array<{ dispose: () => void }> = [];
    await moduleObj.exports.activate({ subscriptions });

    expect(registeredServers.length).toBeGreaterThanOrEqual(1);
    expect(registeredServers[0].langs).toEqual(['php']);
    expect(statusItemConfig?.id).toBe('php-lsp-status');
    expect(statusItemConfig?.label).toBe('{PHP:intelephense}');
    expect(statusItemConfig?.hidden).toBe(false);
    expect(commandsMap.has('php.lspActions')).toBe(true);
    expect(commandsMap.has('php.selectServerMode')).toBe(true);

    // Executing php.startServer should NOT crash even if lsp.startServer throws
    await commandsMap.get('php.startServer')!();
    expect(dispatchedEvents).toContain('ms-lsp-start');
    expect(statusItemConfig?.label).toBe('{PHP} Starting…');

    // Receiving error / ready status updates reflects cleanly on status bar
    mockWindow.dispatchEvent({ type: 'ms-lsp-status-changed', detail: { languageId: 'php', state: 'error', detail: 'Terminal N/A' } });
    expect(statusItemConfig?.label).toBe('{PHP} Error');

    mockWindow.dispatchEvent({ type: 'ms-lsp-status-changed', detail: { languageId: 'php', state: 'ready', mode: 'terminal' } });
    expect(statusItemConfig?.label).toBe('{PHP:intelephense}');

    // Clicking status bar triggers php.lspActions (mock picks 'switchMode' -> toggles to web-worker)
    statusItemConfig?.onClick?.();
    await new Promise((r) => setTimeout(r, 15));
    expect(mockSettings['php.server.mode']).toBe('web-worker');
    expect(dispatchedEvents).toContain('ms-lsp-restart');

    // Switching to non-PHP tab hides status bar button; switching to .phtml shows it again
    tabListener?.({ id: '/workspace/app.js', type: 'code', title: 'app.js', filePath: '/workspace/app.js' });
    mockApi.window.activeTextEditor.document = { languageId: 'javascript', uri: 'file:///workspace/app.js', fileName: '/workspace/app.js' };
    tabListener?.({ id: '/workspace/app.js', type: 'code', title: 'app.js', filePath: '/workspace/app.js' });
    expect(statusItemConfig?.hidden).toBe(true);

    mockApi.window.activeTextEditor.document = { languageId: 'php', uri: 'file:///workspace/view.phtml', fileName: '/workspace/view.phtml' };
    tabListener?.({ id: '/workspace/view.phtml', type: 'code', title: 'view.phtml', filePath: '/workspace/view.phtml' });
    expect(statusItemConfig?.hidden).toBe(false);

    // Changing any PHP LSP setting schedules refresh
    mockSettings['php.version'] = '8.4';
    const restartCountBefore = dispatchedEvents.filter((e) => e === 'ms-lsp-restart').length;
    configListener?.({ affectsConfiguration: () => true });
    await new Promise((r) => setTimeout(r, 180));
    const restartCountAfter = dispatchedEvents.filter((e) => e === 'ms-lsp-restart').length;
    expect(restartCountAfter).toBeGreaterThan(restartCountBefore);

    expect(typeof moduleObj.exports.deactivate).toBe('function');
    moduleObj.exports.deactivate();
  });

  test('executes compiled PHP_WORKER_CODE inside isolated JS context and validates PHP LSP responses', () => {
    const posted: any[] = [];
    let workerOnMsg: ((ev: { data: unknown }) => void) | null = null;
    const workerGlobal: Record<string, any> = {
      postMessage: (msg: unknown) => posted.push(msg),
      close: () => {},
    };
    workerGlobal.self = workerGlobal;
    vm.runInNewContext(PHP_WORKER_CODE, workerGlobal);
    workerOnMsg = workerGlobal.onmessage;
    expect(workerOnMsg).toBeTypeOf('function');

    workerOnMsg!({ data: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { initializationOptions: {} } } });
    expect(posted.find((m) => m.id === 1)?.result?.capabilities?.hoverProvider).toBe(true);

    const uri = 'file:///workspace/demo.php';
    workerOnMsg!({
      data: {
        jsonrpc: '2.0',
        method: 'textDocument/didOpen',
        params: {
          textDocument: {
            uri,
            version: 1,
            text: '<?php\nclass UserRepo {\n  function findUser(int $id): void {\n    $count = count([1, 2]);\n  }\n}\n',
          },
        },
      },
    });
    expect(posted.find((m) => m.method === 'textDocument/publishDiagnostics')?.params?.diagnostics).toEqual([]);

    workerOnMsg!({
      data: { jsonrpc: '2.0', id: 2, method: 'textDocument/hover', params: { textDocument: { uri }, position: { line: 3, character: 14 } } },
    });
    expect(posted.find((m) => m.id === 2)?.result?.contents?.value).toContain('count(');

    workerOnMsg!({
      data: { jsonrpc: '2.0', id: 3, method: 'textDocument/documentSymbol', params: { textDocument: { uri } } },
    });
    const syms = posted.find((m) => m.id === 3)?.result || [];
    expect(syms.some((s: any) => s.name === 'UserRepo')).toBe(true);
    expect(syms.some((s: any) => s.name === 'findUser')).toBe(true);

    // Direct bootstrap smoke check with mock hostBridge
    const directPosted: any[] = [];
    let directBind: ((msg: unknown) => void) | null = null;
    phpLspWorkerBootstrap({
      post: (m) => directPosted.push(m),
      bind: (fn) => { directBind = fn; },
    });
    directBind!({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: { textDocument: { uri, version: 1, text: '<?php\nif ($x) { echo "unclosed;' } },
    });
    expect(directPosted[0]?.params?.diagnostics?.length).toBeGreaterThan(0);
  });

  test('verifies host fixes across TopTitle, statusBarLayout, editorAPI, configurationAPI, useLspSync, LspProcessManager, and Java LSP rewriters', () => {
    const topTitleSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/ui/layouts/components/TopBar/components/TopTitle.tsx'),
      'utf8',
    );
    expect(topTitleSrc).toContain("php: 'php'");
    expect(topTitleSrc).toContain("phtml: 'php'");

    const statusLayoutSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/statusbar/utils/statusBarLayout.ts'),
      'utf8',
    );
    expect(statusLayoutSrc).toContain("'language-support.php.php-lsp-status': 'workbench.statusBar.items.lsp'");
    expect(statusLayoutSrc).toContain("endsWith('.php-lsp-status')");

    const nativeRewriterSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/android/app/src/main/java/com/editor/monostudio/terminal/native_termux/NativeLspCommandRewriter.java'),
      'utf8',
    );
    expect(nativeRewriterSrc).toContain('intelephense.js');
    expect(nativeRewriterSrc).toContain('phpactor.phar');
    expect(nativeRewriterSrc).not.toContain('exec node ');

    const prootRewriterSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/android/app/src/main/java/com/editor/monostudio/terminal/proot/ProotLspCommandRewriter.java'),
      'utf8',
    );
    expect(prootRewriterSrc).toContain('intelephense.js');

    const lspMgrSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/lsp/LspProcessManager.ts'),
      'utf8',
    );
    expect(lspMgrSrc).toContain("l === 'php'");
    expect(lspMgrSrc).toContain("doctorSupported.has(runtimeId)");

    const useLspSyncSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/features/editor/hooks/useLspSync.ts'),
      'utf8',
    );
    expect(useLspSyncSrc).toContain("l === 'php'");
    expect(useLspSyncSrc).toContain("php: 'PHP'");
  });
});
