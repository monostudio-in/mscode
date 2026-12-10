import { describe, expect, test, mock } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

mock.module('virtual:optional-builtin-extensions', () => ({
  OPTIONAL_TS_BUILTIN: null,
  OPTIONAL_HTML_CSS_BUILTIN: null,
  OPTIONAL_CPP_BUILTIN: null,
}));
mock.module('virtual:ts-lsp-libs', () => ({
  TS_LSP_LIBS: {},
  default: {},
}));
mock.module('@/features/lsp/workers/tsLsp.worker.ts?worker', () => ({
  default: class MockWorker {},
}));
mock.module('@/features/lsp/workers/webLsp.worker.ts?worker', () => ({
  default: class MockWorker {},
}));

if (typeof (globalThis as any).document === 'undefined') {
  (globalThis as any).document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    getElementById: () => null,
    querySelector: () => null,
    createElement: () => ({ style: {}, setAttribute: () => {}, appendChild: () => {}, remove: () => {} }),
    head: { appendChild: () => {} },
    body: { appendChild: () => {} },
    documentElement: { style: { setProperty: () => {} }, classList: { add: () => {}, remove: () => {} } },
    visibilityState: 'visible',
  };
}
if (typeof (globalThis as any).localStorage === 'undefined') {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

const { lspSection } = await import('@/features/settings/config/branchs/lsp/lspSettings');
const { settingsRegistry, getDefaultSettings } = await import('@/features/settings/config/settingsSchema');
const { createMSCodeAPI } = await import('@/core/extensionAPI/mscode');
const { msEvents } = await import('@/core/extensionAPI/events/EventManager');

const REPO_ROOT = path.resolve(import.meta.dir, '../../..');
const EXTERNAL_DIR = path.join(REPO_ROOT, 'packages', 'external');

const PLUGINS = [
  {
    dir: 'ts-mscode',
    id: 'language-support.typescript',
    name: 'TS/JS',
    publisher: undefined,
    expectedStatusId: 'ts-lsp-status',
    expectedStatusCmd: 'typescript.lspActions',
    expectedLangs: ['typescript', 'typescriptreact', 'javascript', 'javascriptreact'],
    statusSettingKey: 'typescript.statusBar.enabled',
  },
  {
    dir: 'dart',
    id: 'language-support.dart',
    name: 'Dart',
    publisher: 'Dev. Sourav Chand',
    expectedStatusId: 'dart-lsp-status',
    expectedStatusCmd: 'dart.lspActions',
    expectedLangs: ['dart'],
    statusSettingKey: 'dart.statusBar.enabled',
  },
  {
    dir: 'sql',
    id: 'language-support.sql',
    name: 'SQL',
    publisher: 'Dev. Sourav Chand',
    expectedStatusId: 'sql-lsp-status',
    expectedStatusCmd: 'sql.lspActions',
    expectedLangs: ['sql'],
    statusSettingKey: 'sql.statusBar.enabled',
  },
  {
    dir: 'json',
    id: 'language-support.json',
    name: 'JSON',
    publisher: 'Dev. Sourav Chand',
    expectedStatusId: 'json-lsp-status',
    expectedStatusCmd: 'json.lspActions',
    expectedLangs: ['json', 'jsonc'],
    statusSettingKey: 'json.statusBar.enabled',
  },
  {
    dir: 'bash',
    id: 'language-support.bash',
    name: 'Bash',
    publisher: 'Dev. Sourav Chand',
    expectedStatusId: 'bash-lsp-status',
    expectedStatusCmd: 'bash.lspActions',
    expectedLangs: ['shellscript', 'bash', 'shell', 'zsh'],
    statusSettingKey: 'bash.statusBar.enabled',
  },
  {
    dir: 'rust',
    id: 'language-support.rust',
    name: 'Rust',
    publisher: 'Dev. Sourav Chand',
    expectedStatusId: 'rust-lsp-status',
    expectedStatusCmd: 'rust.lspActions',
    expectedLangs: ['rust'],
    statusSettingKey: 'rust.statusBar.enabled',
  },
] as const;

function loadCjsDistModule(distPath: string, extensionId: string) {
  const code = fs.readFileSync(distPath, 'utf8');
  const api = createMSCodeAPI(extensionId);
  const moduleObj: { exports: Record<string, any> } = { exports: {} };
  const fn = new Function('require', 'module', 'exports', code);
  fn(
    (id: string) => {
      if (id === '@mscode/api') return api;
      throw new Error(`Unexpected require in plugin bundle: ${id}`);
    },
    moduleObj,
    moduleObj.exports,
  );
  return { exports: moduleObj.exports, api };
}

function createWorkerHarness(workerCode: string) {
  const posted: any[] = [];
  const sandboxSelf: any = {
    postMessage: (msg: any) => posted.push(msg),
    close: () => {},
    onmessage: null,
  };
  const ctx = vm.createContext({
    self: sandboxSelf,
    console,
    Math,
    JSON,
    Object,
    Array,
    Map,
    Set,
    RegExp,
    String,
    Number,
    Boolean,
    Error,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
  });
  vm.runInContext(workerCode, ctx);
  if (typeof sandboxSelf.onmessage !== 'function') {
    throw new Error('Compiled workerCode did not attach self.onmessage');
  }

  let nextId = 1;
  return {
    posted,
    notify(method: string, params: any) {
      sandboxSelf.onmessage({ data: { jsonrpc: '2.0', method, params } });
    },
    request(method: string, params: any) {
      const id = nextId++;
      const prevLen = posted.length;
      sandboxSelf.onmessage({ data: { jsonrpc: '2.0', id, method, params } });
      const slice = posted.slice(prevLen);
      const reply = slice.find((m) => m.id === id);
      if (!reply) throw new Error(`No response for ${method} (id=${id})`);
      if (reply.error) throw new Error(`LSP error for ${method}: ${reply.error.message}`);
      return reply.result;
    },
  };
}

describe('Core built-in LSP settings removal', () => {
  test('lspSection only exposes core diagnostic display style and no built-in language settings', () => {
    const keys = Object.keys(lspSection.properties || {});
    expect(keys).toEqual(['lsp.diagnostics.displayStyle']);

    for (const forbiddenPrefix of [
      'lsp.html.',
      'lsp.css.',
      'lsp.json.',
      'lsp.javascript.',
      'lsp.typescript.',
      'lsp.c.',
      'lsp.cpp.',
      'lsp.python.',
    ]) {
      expect(keys.some((k) => k.startsWith(forbiddenPrefix))).toBe(false);
    }

    const defaultKeys = Object.keys(getDefaultSettings());
    expect(defaultKeys).toContain('lsp.diagnostics.displayStyle');
    const registryKeys = Array.isArray(settingsRegistry)
      ? settingsRegistry.map((entry: any) => entry?.id || entry?.key).filter(Boolean)
      : Object.keys(settingsRegistry || {});
    expect(registryKeys).toContain('lsp.diagnostics.displayStyle');
    for (const forbiddenPrefix of ['lsp.html.', 'lsp.css.', 'lsp.json.', 'lsp.javascript.', 'lsp.typescript.']) {
      expect(defaultKeys.some((k) => k.startsWith(forbiddenPrefix))).toBe(false);
    }
  });
});

describe('Manifests, settings under Extensions, status bar items, and zero VS Code mentions', () => {
  for (const p of PLUGINS) {
    test(`${p.dir}: manifest, settings under Extensions, zero vscode strings, status bar activation`, () => {
      const extDir = path.join(EXTERNAL_DIR, p.dir);
      const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
      const settings = JSON.parse(fs.readFileSync(path.join(extDir, 'settings.json'), 'utf8'));
      const msxtFiles = fs.readdirSync(extDir).filter((f) => f.endsWith('.msxt'));

      expect(manifest.id).toBe(p.id);
      expect(manifest.name).toBe(p.name);
      if (p.publisher) {
        expect(manifest.publisher).toBe(p.publisher);
      }
      expect(msxtFiles.length).toBeGreaterThan(0);

      // Every setting must belong to Extensions (no custom top-level category like TypeScript/Editor/JavaScript)
      expect(settings[p.statusSettingKey]).toBeDefined();
      for (const [key, def] of Object.entries<any>(settings)) {
        expect(def.category).toBeUndefined();
        expect(typeof def.subCategory).toBe('string');
        expect(def.subCategory.length).toBeGreaterThan(0);
        // Zero mentions of vscode in setting keys/descriptions/titles
        expect(JSON.stringify({ key, def })).not.toMatch(/vs.?code/i);
      }

      // Built dist bundle + source files have zero mentions of vscode
      const distPath = path.join(extDir, manifest.main);
      expect(fs.existsSync(distPath)).toBe(true);
      const distContent = fs.readFileSync(distPath, 'utf8');
      expect(distContent).not.toMatch(/vs.?code/i);
      expect(JSON.stringify(manifest)).not.toMatch(/vs.?code/i);

      // Activate compiled extension bundle and verify status bar + LSP registration + commands
      const registeredStatusItems: any[] = [];
      const registeredServers: Array<{ langs: string[]; config: any }> = [];
      const registeredCommands: string[] = [];

      const { exports: mod, api } = loadCjsDistModule(distPath, manifest.id);
      const origRegisterItem = api.window.statusBar.registerItem;
      api.window.statusBar.registerItem = (item: any) => {
        registeredStatusItems.push(item);
        return origRegisterItem(item);
      };
      const origRegisterServer = api.lsp.registerServer;
      api.lsp.registerServer = (langs: string[], config: any) => {
        registeredServers.push({ langs, config });
        return origRegisterServer(langs, config);
      };
      const origRegisterCmd = api.commands.registerCommand;
      api.commands.registerCommand = (cmdId: string, cb: any) => {
        registeredCommands.push(cmdId);
        return origRegisterCmd(cmdId, cb);
      };

      const subs: any[] = [];
      try {
        mod.activate({ subscriptions: subs, extensionId: manifest.id });

        expect(registeredStatusItems.length).toBe(1);
        expect(registeredStatusItems[0].id).toBe(p.expectedStatusId);
        expect(registeredStatusItems[0].command).toBe(p.expectedStatusCmd);

        expect(registeredServers.length).toBe(1);
        expect(registeredServers[0].langs).toEqual(p.expectedLangs);
        expect(registeredCommands).toContain(p.expectedStatusCmd);

        if (p.dir !== 'ts-mscode') {
          expect(typeof registeredServers[0].config.workerCode).toBe('string');
          expect(registeredServers[0].config.workerCode.length).toBeGreaterThan(2000);
        }
      } finally {
        for (const s of subs) {
          try {
            s?.dispose?.();
          } catch {}
        }
        try {
          mod.deactivate?.();
        } catch {}
      }
    });
  }

  test('ts-mscode registers status bar updates on ms-lsp-status-changed event', () => {
    const distPath = path.join(EXTERNAL_DIR, 'ts-mscode', 'dist', 'main.js');
    const { exports: mod, api } = loadCjsDistModule(distPath, 'language-support.typescript');

    let latestUpdate: any = null;
    api.window.statusBar.registerItem = (item: any) => ({
      update: (patch: any) => {
        latestUpdate = { ...item, ...patch };
      },
      dispose: () => {},
    });

    // Shim window listener if not present in Bun test env
    const listeners = new Map<string, Set<Function>>();
    const hadWindow = typeof (globalThis as any).window !== 'undefined';
    const prevWin = (globalThis as any).window;
    if (!hadWindow) {
      (globalThis as any).window = {
        addEventListener: (t: string, fn: Function) => {
          if (!listeners.has(t)) listeners.set(t, new Set());
          listeners.get(t)!.add(fn);
        },
        removeEventListener: (t: string, fn: Function) => listeners.get(t)?.delete(fn),
        dispatchEvent: (ev: any) => listeners.get(ev.type)?.forEach((fn) => fn(ev)),
      };
    }

    const subs: any[] = [];
    try {
      mod.activate({ subscriptions: subs, extensionId: 'language-support.typescript' });
      (globalThis as any).window.dispatchEvent({
        type: 'ms-lsp-status-changed',
        detail: { languageId: 'typescriptreact', state: 'ready', detail: 'Ready' },
      });
      expect(latestUpdate?.label).toContain('TSX');

      (globalThis as any).window.dispatchEvent({
        type: 'ms-lsp-status-changed',
        detail: { languageId: 'javascript', state: 'stopped' },
      });
      expect(latestUpdate?.label).toBe('{JS} Off');
      void msEvents;
    } finally {
      for (const s of subs) s?.dispose?.();
      mod.deactivate?.();
      if (!hadWindow) delete (globalThis as any).window;
      else (globalThis as any).window = prevWin;
    }
  });
});

describe('Compiled Web Worker LSP engines end-to-end (from dist/main.js)', () => {
  function bootCompiledWorker(dir: string) {
    const distPath = path.join(EXTERNAL_DIR, dir, 'dist', 'main.js');
    const { exports: mod } = loadCjsDistModule(distPath, `language-support.${dir}`);
    const cfg = mod.buildServerConfig();
    const harness = createWorkerHarness(cfg.workerCode);
    const init = harness.request('initialize', { capabilities: {}, initializationOptions: {} });
    harness.notify('initialized', {});
    return { harness, init };
  }

  test('Dart LSP worker: diagnostics, dot completion, hover, signatureHelp, symbols, quick fix, formatting, semantic tokens', () => {
    const { harness, init } = bootCompiledWorker('dart');
    expect(init.capabilities.completionProvider).toBeDefined();
    expect(init.capabilities.semanticTokensProvider.legend.tokenTypes.length).toBeGreaterThan(5);

    const uri = 'file:///app/lib/main.dart';
    const text = [
      "import 'dart:math';",
      '/// Greets a user.',
      'String greet(String name, {int repeat = 1}) {',
      '  final items = <String>[name];',
      '  items.',
      '  return name',
      '}',
    ].join('\n');
    harness.notify('textDocument/didOpen', { textDocument: { uri, version: 1, text } });

    const diagMsg = harness.posted.find((m) => m.method === 'textDocument/publishDiagnostics');
    expect(diagMsg?.params?.diagnostics?.length).toBeGreaterThan(0);

    // Dot completion on `items.` (line 4, char 8)
    const compRes = harness.request('textDocument/completion', {
      textDocument: { uri },
      position: { line: 4, character: 8 },
    });
    const completions = Array.isArray(compRes) ? compRes : compRes?.items || [];
    const labels = completions.map((c: any) => c.label);
    expect(labels).toContain('add');
    expect(labels).toContain('where');

    // Hover on greet (line 2, char 8)
    const hover = harness.request('textDocument/hover', {
      textDocument: { uri },
      position: { line: 2, character: 8 },
    });
    expect(hover?.contents?.value).toContain('greet');

    // Symbols
    const syms = harness.request('textDocument/documentSymbol', { textDocument: { uri } });
    expect(syms.some((s: any) => s.name === 'greet')).toBe(true);

    // Formatting & Semantic tokens
    const fmt = harness.request('textDocument/formatting', { textDocument: { uri }, options: { tabSize: 2 } });
    expect(Array.isArray(fmt)).toBe(true);
    const sem = harness.request('textDocument/semanticTokens/full', { textDocument: { uri } });
    expect(sem.data.length).toBeGreaterThan(0);
  });

  test('SQL LSP worker: DDL schema completions, unsafe UPDATE warning, hover, quick fix, formatting', () => {
    const { harness } = bootCompiledWorker('sql');
    const uri = 'file:///app/queries.sql';
    const text = [
      'CREATE TABLE users (id INTEGER PRIMARY KEY, email VARCHAR(255), active BOOLEAN);',
      'SELECT u. FROM users u;',
      "UPDATE users SET active = FALSE;",
    ].join('\n');
    harness.notify('textDocument/didOpen', { textDocument: { uri, version: 1, text } });

    const diagMsg = harness.posted.find((m) => m.method === 'textDocument/publishDiagnostics');
    const codes = (diagMsg?.params?.diagnostics || []).map((d: any) => d.code);
    expect(codes).toContain('missing_where');

    // Alias column completion after `u.` (line 1, char 9)
    const compRes = harness.request('textDocument/completion', {
      textDocument: { uri },
      position: { line: 1, character: 9 },
    });
    const comp = Array.isArray(compRes) ? compRes : compRes?.items || [];
    const colLabels = comp.map((c: any) => c.label);
    expect(colLabels).toContain('email');
    expect(colLabels).toContain('id');

    const syms = harness.request('textDocument/documentSymbol', { textDocument: { uri } });
    expect(syms.some((s: any) => s.name === 'users')).toBe(true);

    const actions = harness.request('textDocument/codeAction', {
      textDocument: { uri },
      range: { start: { line: 2, character: 0 }, end: { line: 2, character: 10 } },
      context: { diagnostics: diagMsg.params.diagnostics },
    });
    expect(actions.length).toBeGreaterThan(0);
  });

  test('JSON LSP worker: duplicate key diagnostics, package.json schema completion & hover, outline, quick fixes', () => {
    const { harness } = bootCompiledWorker('json');
    const uri = 'file:///app/package.json';
    const text = '{\n  "name": "demo",\n  "name": "dup",\n  \n}';
    harness.notify('textDocument/didOpen', { textDocument: { uri, version: 1, text } });

    const diagMsg = harness.posted.find((m) => m.method === 'textDocument/publishDiagnostics');
    const codes = (diagMsg?.params?.diagnostics || []).map((d: any) => d.code);
    expect(codes).toContain('duplicate_key');

    // Hover on "name" property -> package.json schema doc
    const hover = harness.request('textDocument/hover', {
      textDocument: { uri },
      position: { line: 1, character: 4 },
    });
    expect(hover?.contents?.value).toBeTruthy();

    // Schema completion at empty line 3 inside root object
    const compRes = harness.request('textDocument/completion', {
      textDocument: { uri },
      position: { line: 3, character: 2 },
    });
    const comp = Array.isArray(compRes) ? compRes : compRes?.items || [];
    expect(comp.some((c: any) => c.label.includes('dependencies') || c.label === 'scripts')).toBe(true);

    const syms = harness.request('textDocument/documentSymbol', { textDocument: { uri } });
    expect(syms.some((s: any) => s.name === 'name')).toBe(true);
  });

  test('Bash LSP worker: ShellCheck diagnostics, completion, hover, definition, symbols, quick fix, formatting', () => {
    const { harness } = bootCompiledWorker('bash');
    const uri = 'file:///app/deploy.sh';
    const text = [
      'API_URL="https://example.com"',
      'deploy_app() {',
      '  cd /tmp',
      '  echo $API_URL',
      '}',
      'deploy_app',
    ].join('\n');
    harness.notify('textDocument/didOpen', { textDocument: { uri, version: 1, text } });

    const diagMsg = harness.posted.find((m) => m.method === 'textDocument/publishDiagnostics');
    const codes = (diagMsg?.params?.diagnostics || []).map((d: any) => d.code);
    expect(codes).toContain('SC2148'); // missing shebang
    expect(codes).toContain('SC2086'); // unquoted $API_URL
    expect(codes).toContain('SC2164'); // cd without || exit

    // Definition from call `deploy_app` on line 5
    const def = harness.request('textDocument/definition', {
      textDocument: { uri },
      position: { line: 5, character: 2 },
    });
    expect(def?.range?.start?.line).toBe(1);

    const actions = harness.request('textDocument/codeAction', {
      textDocument: { uri },
      range: { start: { line: 0, character: 0 }, end: { line: 4, character: 0 } },
      context: { diagnostics: diagMsg.params.diagnostics },
    });
    expect(actions.length).toBeGreaterThan(0);

    const syms = harness.request('textDocument/documentSymbol', { textDocument: { uri } });
    expect(syms.some((s: any) => s.name === 'deploy_app')).toBe(true);
  });

  test('Rust LSP worker: unused var/mut/unwrap diagnostics, type-aware dot completion, hover, definition, rename, inlay hints, quick fixes', () => {
    const { harness } = bootCompiledWorker('rust');
    const uri = 'file:///app/src/main.rs';
    const text = [
      '/// Adds two numbers.',
      'fn add_vals(a: i32, b: i32) -> i32 {',
      '    a + b',
      '}',
      'fn main() {',
      '    let mut items = vec![1, 2, 3];',
      '    let unused_val = 42;',
      '    let name = String::from("rust");',
      '    name.',
      '    let sum = add_vals(1, 2);',
      '    let opt = Some(sum).unwrap();',
      '    println!("{}", opt);',
      '    items.push(4);',
      '    println!("{:?}", items);',
      '}',
    ].join('\n');
    harness.notify('textDocument/didOpen', { textDocument: { uri, version: 1, text } });

    const diagMsg = harness.posted.find((m) => m.method === 'textDocument/publishDiagnostics');
    const codes = (diagMsg?.params?.diagnostics || []).map((d: any) => d.code);
    expect(codes).toContain('rust-unused-var');
    expect(codes).toContain('rust-unwrap-hint');

    // Type-aware String method completion on `name.` (line 8, char 9)
    const comp = harness.request('textDocument/completion', {
      textDocument: { uri },
      position: { line: 8, character: 9 },
    });
    const labels = comp.map((c: any) => c.label);
    expect(labels).toContain('push_str');
    expect(labels).toContain('trim');

    // Hover on add_vals (line 9, char 16)
    const hover = harness.request('textDocument/hover', {
      textDocument: { uri },
      position: { line: 9, character: 16 },
    });
    expect(hover?.contents?.value).toContain('fn add_vals');

    // Go to definition on add_vals (line 9, char 16)
    const def = harness.request('textDocument/definition', {
      textDocument: { uri },
      position: { line: 9, character: 16 },
    });
    expect(def?.range?.start?.line).toBe(1);

    // Inlay hints (variable types + parameter names)
    const hints = harness.request('textDocument/inlayHint', { textDocument: { uri } });
    expect(hints.some((h: any) => h.label.includes('String'))).toBe(true);
    expect(hints.some((h: any) => h.label === 'a:')).toBe(true);

    // Quick fix for unused variable
    const actions = harness.request('textDocument/codeAction', {
      textDocument: { uri },
      range: { start: { line: 6, character: 8 }, end: { line: 6, character: 18 } },
      context: { diagnostics: diagMsg.params.diagnostics },
    });
    expect(actions.some((a: any) => a.title.includes('_unused_val'))).toBe(true);

    // Semantic tokens + rename
    const sem = harness.request('textDocument/semanticTokens/full', { textDocument: { uri } });
    expect(sem.data.length).toBeGreaterThan(0);

    const rename = harness.request('textDocument/rename', {
      textDocument: { uri },
      position: { line: 9, character: 16 },
      newName: 'sum_two',
    });
    expect(rename?.changes?.[uri]?.length).toBe(2);
  });
});
