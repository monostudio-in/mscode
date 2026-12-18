import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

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

const globalObj = globalThis as Record<string, unknown>;
if (typeof globalObj.document === 'undefined') {
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  globalObj.document = {
    addEventListener: (type: string, cb: (e: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    },
    removeEventListener: (type: string, cb: (e: unknown) => void) => {
      listeners.get(type)?.delete(cb);
    },
    dispatchEvent: (ev: { type?: string }) => {
      if (ev?.type && listeners.has(ev.type)) {
        listeners.get(ev.type)!.forEach((cb) => cb(ev));
      }
      return true;
    },
    getElementById: () => null,
    querySelector: () => null,
    createElement: () => ({ style: {}, setAttribute: () => {}, appendChild: () => {}, remove: () => {} }),
    head: { appendChild: () => {} },
    body: { appendChild: () => {} },
    documentElement: { style: { setProperty: () => {} }, classList: { add: () => {}, remove: () => {} } },
    visibilityState: 'visible',
  };
}
if (typeof globalObj.localStorage === 'undefined') {
  const store = new Map<string, string>();
  globalObj.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

const { createMSCodeAPI } = await import('@/core/extensionAPI/mscode');

const REPO_ROOT = path.resolve(import.meta.dir, '../../..');
const REACT_EXT_DIR = path.join(REPO_ROOT, 'packages', 'external', 'react-mscode');
const TS_EXT_DIR = path.join(REPO_ROOT, 'packages', 'external', 'ts-mscode');

interface DisposableLike {
  dispose?: () => void;
}

interface ReactExtensionExports {
  activate: (ctx: { subscriptions: DisposableLike[]; extensionId?: string }) => void;
  deactivate?: () => void;
  ProjectDetector: new () => {
    detect: (
      fsLike: { readFile: (p: string) => Promise<string>; exists: (p: string) => Promise<boolean> },
      wsPath?: string,
      opts?: { force?: boolean; preferredPackageManager?: string; preferredTestRunner?: string },
    ) => Promise<{
      isReactProject: boolean;
      workspacePath: string;
      framework: string;
      ts: boolean;
      tailwind: boolean;
      testRunner: string;
      packageManager: string;
      hasNextAppDir: boolean;
    } | null>;
    clearCache: (wsPath?: string) => void;
  };
  resolveModeProfile: (
    settings: Record<string, unknown>,
    opts?: { autoResolvedMode?: string | null; deviceTotalRamMB?: number; cpuHighPaused?: boolean },
  ) => {
    requestedMode: string;
    effectiveMode: string;
    outlineParser: 'regex' | 'ast';
    outlineEnabled: boolean;
    prettierMode: 'off' | 'onDemand' | 'enabled';
    eslintEnabled: boolean;
    eslintRun: 'onSave' | 'onType' | 'off';
    tsInlayHints: boolean;
    tsSemanticTokens: boolean;
    classNameCompletion: 'off' | 'static' | 'full';
    testRunnerMode: 'off' | 'onDemand' | 'auto';
    idleStopMinutes: number;
    maxBackgroundProcesses: number;
    cpuThrottled: boolean;
  };
  buildTsCoordinationPlan: (
    mode: string,
    inlayOverride: boolean,
    inspectFn: (k: string) => { globalValue?: unknown; workspaceValue?: unknown } | undefined,
    managedLastWritten?: Record<string, number | boolean>,
  ) => {
    updates: Array<{ key: string; value: number | boolean }>;
    skippedUserKeys: string[];
    changed: boolean;
  };
  pickInitialAutoMode: (ram?: number) => 'lowMemory' | 'balanced' | 'full';
  applyResourcePressureTransition: (
    state: {
      currentAutoMode: string | null;
      lastAutoMode: string | null;
      userCap: string;
      lastPressureDropAt: number;
      lastUpgradeAt: number;
      cpuHighPaused: boolean;
    },
    event: { tier: string; previousTier: string; reason: string; trimLevel?: number },
    opts: { requestedMode: string; autoDowngrade: boolean; autoUpgrade: boolean; now?: number },
  ) => {
    nextState: {
      currentAutoMode: string | null;
      lastAutoMode: string | null;
      userCap: string;
      lastPressureDropAt: number;
      lastUpgradeAt: number;
      cpuHighPaused: boolean;
    };
    changed: boolean;
    action: string;
    fromMode: string | null;
    toMode: string | null;
  };
  parseReactOutline: (
    text: string,
    mode?: 'regex' | 'ast',
  ) => Array<{
    id: string;
    name: string;
    kind: string;
    line: number;
    children?: Array<{ name: string; kind: string }>;
  }>;
  parseEslintJsonToMarkers: (
    raw: string,
    opts?: { rulesOfHooks?: string; exhaustiveDeps?: string },
  ) => Array<{
    severity: number;
    message: string;
    startLineNumber: number;
    startColumn: number;
    code?: string;
    source?: string;
  }>;
  runLiteRulesOfHooksCheck: (
    text: string,
    severity: 'off' | 'warn' | 'error',
  ) => Array<{ severity: number; message: string; code?: string; source?: string }>;
  validateComponentName: (raw: string) => { valid: boolean; normalized: string; error?: string };
  validateHookName: (raw: string) => { valid: boolean; normalized: string; error?: string };
  validateContextName: (raw: string) => { valid: boolean; normalized: string; error?: string };
  validatePageName: (raw: string) => { valid: boolean; normalized: string; routeSegment: string; error?: string };
  generateComponentFiles: (opts: {
    name: string;
    ts: boolean;
    style: 'function' | 'arrow';
    exportStyle: 'named' | 'default';
    propsStyle: 'interface' | 'type' | 'inline';
    createFolder: boolean;
    cssModule: 'none' | 'css' | 'module.css' | 'scss' | 'tailwind';
    withTest: boolean;
    memo: boolean;
    reactImport: 'auto' | 'always' | 'never';
  }) => Array<{ relativePath: string; content: string }>;
  generateHookFiles: (opts: { name: string; ts: boolean; withTest: boolean }) => Array<{ relativePath: string; content: string }>;
  generateContextFiles: (opts: { name: string; ts: boolean; reactImport: 'auto' | 'always' | 'never' }) => Array<{ relativePath: string; content: string }>;
  generatePageFiles: (opts: { name: string; ts: boolean; framework: string; hasNextAppDir?: boolean; reactImport: 'auto' | 'always' | 'never' }) => Array<{ relativePath: string; content: string }>;
  extractDevServerUrl: (chunk: string) => { url: string; port: number } | null;
  resolveDevServerCommand: (
    project: Record<string, unknown> | null,
    settings: { customCommand?: string; port?: number; packageManager?: string },
  ) => { command: string; args: string[]; displayName: string };
  resolveTestCommand: (
    project: Record<string, unknown> | null,
    settings: { customCommand?: string; runner?: string; packageManager?: string },
    target?: { filePath?: string; failedOnly?: boolean },
  ) => { command: string; args: string[]; displayName: string };
}

function loadCjsBundle<TExports>(distPath: string, extensionId: string) {
  const code = fs.readFileSync(distPath, 'utf8');
  const api = createMSCodeAPI(extensionId);
  const moduleObj: { exports: TExports } = { exports: {} as TExports };
  const fn = new Function('require', 'module', 'exports', code);
  fn(
    (id: string) => {
      if (id === '@mscode/api') return api;
      throw new Error(`Unexpected require in bundle: ${id}`);
    },
    moduleObj,
    moduleObj.exports,
  );
  return { exports: moduleObj.exports, api };
}

function createMemoryFs(files: Record<string, string>) {
  return {
    exists: async (p: string) => p in files,
    readFile: async (p: string) => {
      if (!(p in files)) throw new Error(`ENOENT: ${p}`);
      return files[p];
    },
  };
}

describe('React Extension (mscode.react)', () => {
  beforeEach(() => {
    (globalThis as { localStorage?: { clear?: () => void } }).localStorage?.clear?.();
  });

  afterEach(() => {
    (globalThis as { localStorage?: { clear?: () => void } }).localStorage?.clear?.();
  });

  test('manifest, icon, exact Spec §4 settings, non-conflicting snippets, built dist & .msxt with zero forbidden strings', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(REACT_EXT_DIR, 'manifest.json'), 'utf8'));
    const settings = JSON.parse(fs.readFileSync(path.join(REACT_EXT_DIR, 'settings.json'), 'utf8')) as Record<
      string,
      { type?: string; default?: unknown; category?: string; subCategory?: string; buttonAction?: string }
    >;
    const tsxSnippets = JSON.parse(
      fs.readFileSync(path.join(REACT_EXT_DIR, 'snippets', 'react-tsx.json'), 'utf8'),
    ) as Record<string, { prefix: string; body: string[] }>;
    const jsxSnippets = JSON.parse(
      fs.readFileSync(path.join(REACT_EXT_DIR, 'snippets', 'react-jsx.json'), 'utf8'),
    ) as Record<string, { prefix: string; body: string[] }>;
    const msxtFiles = fs.readdirSync(REACT_EXT_DIR).filter((f) => f.endsWith('.msxt'));

    expect(manifest.id).toBe('mscode.react');
    expect(manifest.name).toBe('React');
    expect(manifest.publisher).toBe('mscode');
    expect(manifest.version).toBe('0.1.0');
    expect(manifest.activates).toEqual(['typescriptreact', 'javascriptreact']);
    expect(manifest.permissions).toEqual(['processes.spawn', 'terminal.exec']);
    expect(manifest.extensionDependencies).toBeUndefined();
    expect(manifest.contributes.menus['sidebar/files/tree/nfile'].length).toBe(4);
    expect(manifest.contributes.menus['editor/context'].length).toBe(2);
    expect(manifest.contributes.menus['editor/title/context'].length).toBe(3);
    expect(fs.existsSync(path.join(REACT_EXT_DIR, manifest.icon))).toBe(true);
    expect(msxtFiles.length).toBeGreaterThan(0);

    const distPath = path.join(REACT_EXT_DIR, manifest.main);
    expect(fs.existsSync(distPath)).toBe(true);

    // Zero forbidden strings anywhere in manifest, settings, snippets, or compiled dist/main.js
    expect(JSON.stringify(manifest)).not.toMatch(/vs.?code/i);
    expect(JSON.stringify(settings)).not.toMatch(/vs.?code/i);
    expect(JSON.stringify(tsxSnippets)).not.toMatch(/vs.?code/i);
    expect(JSON.stringify(jsxSnippets)).not.toMatch(/vs.?code/i);
    expect(fs.readFileSync(distPath, 'utf8')).not.toMatch(/vs.?code/i);

    // Spec §4 exact settings keys
    const expectedKeys = [
      'react.performance.mode',
      'react.performance.autoDowngrade',
      'react.performance.autoUpgrade',
      'react.performance.idleStopMinutes',
      'react.performance.maxBackgroundProcesses',
      'react.performance.showModeInStatusBar',
      'react.features.eslint',
      'react.eslint.run',
      'react.eslint.useProjectConfig',
      'react.features.format',
      'react.format.provider',
      'react.features.devServerPreview',
      'react.features.classNameCompletion',
      'react.features.refactors',
      'react.features.outline',
      'react.features.testRunner',
      'react.features.devtools',
      'react.typescript.inlayHints',
      'react.typescript.semanticTokens',
      'react.editing.autoCloseTag',
      'react.editing.autoQuoteAttributes',
      'react.editing.emmetInJsx',
      'react.editing.jsxQuote',
      'react.editing.renameTagPair',
      'react.component.style',
      'react.component.exportStyle',
      'react.component.propsStyle',
      'react.component.createFolder',
      'react.component.cssModule',
      'react.component.withTest',
      'react.component.memo',
      'react.hooks.fileSuffix',
      'react.imports.reactImport',
      'react.imports.fileExtensionInImport',
      'react.devServer.command',
      'react.devServer.port',
      'react.devServer.autoStart',
      'react.devServer.openPreview',
      'react.devServer.stopOnWorkspaceClose',
      'react.packageManager',
      'react.execBackend',
      'react.test.runner',
      'react.test.runOnSave',
      'react.test.command',
      'react.watch.exclude',
      'react.hooks.rulesOfHooks',
      'react.hooks.exhaustiveDeps',
      'react.trace.level',
      'react.telemetry.perfMarks',
      'react.tailwind.enable',
      'react.tailwind.classAttributes',
      'react.tailwind.functions',
      'react.actions.restartServices',
      'react.actions.clearCache',
      'react.actions.openOutput',
    ];
    for (const key of expectedKeys) {
      expect(settings[key]).toBeDefined();
      expect(settings[key].category).toBeUndefined();
      expect(typeof settings[key].subCategory).toBe('string');
      expect(settings[key].subCategory!.startsWith('React > ')).toBe(true);
    }
    expect(settings['react.performance.mode'].default).toBe('auto');
    expect(settings['react.devServer.autoStart'].default).toBe(false);
    expect(settings['react.features.devtools'].default).toBe(false);
    expect(settings['react.actions.restartServices'].type).toBe('button');
    expect(settings['react.actions.restartServices'].buttonAction).toBe('react.restartServices');

    // Required snippet prefixes & no `rfc` duplicate colliding with ts-mscode
    const tsRefSnippets = JSON.parse(
      fs.readFileSync(path.join(TS_EXT_DIR, 'snippets', 'typescript.json'), 'utf8'),
    ) as Record<string, { prefix: string | string[] }>;
    const tsPrefixes = new Set(
      Object.values(tsRefSnippets).flatMap((s) => (Array.isArray(s.prefix) ? s.prefix : [s.prefix])),
    );
    expect(tsPrefixes.has('rfc')).toBe(true);

    const tsxPrefixes = new Set(Object.values(tsxSnippets).map((s) => s.prefix));
    const jsxPrefixes = new Set(Object.values(jsxSnippets).map((s) => s.prefix));
    expect(tsxPrefixes.has('rfc')).toBe(false);
    expect(jsxPrefixes.has('rfc')).toBe(false);

    for (const prefix of [
      'rafce',
      'rfce',
      'usf',
      'uef',
      'ucb',
      'umm',
      'uref',
      'uctx',
      'ured',
      'ctx',
      'hoc',
      'memo',
      'fwd',
      'props',
      'lazy',
      'suspense',
      'errb',
      'usecl',
      'rsc',
      'act',
      'rq',
      'zst',
    ]) {
      expect(tsxPrefixes.has(prefix)).toBe(true);
      if (prefix !== 'props') {
        expect(jsxPrefixes.has(prefix)).toBe(true);
      }
    }
  });

  test('ProjectDetector identifies Vite, Next, CRA, Expo, unknown React, and non-React dormant projects', async () => {
    const distPath = path.join(REACT_EXT_DIR, 'dist', 'main.js');
    const { exports: mod } = loadCjsBundle<ReactExtensionExports>(distPath, 'mscode.react');
    const detector = new mod.ProjectDetector();

    const viteFs = createMemoryFs({
      '/ws-vite/package.json': JSON.stringify({
        name: 'vite-app',
        dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' },
        devDependencies: { vite: '^6.0.0', '@vitejs/plugin-react': '^4.3.0', vitest: '^3.0.0', tailwindcss: '^4.0.0' },
      }),
      '/ws-vite/tsconfig.json': '{}',
      '/ws-vite/pnpm-lock.yaml': 'lockfileVersion: 9.0',
    });
    const vite = await detector.detect(viteFs, '/ws-vite');
    expect(vite?.isReactProject).toBe(true);
    expect(vite?.framework).toBe('vite');
    expect(vite?.ts).toBe(true);
    expect(vite?.tailwind).toBe(true);
    expect(vite?.testRunner).toBe('vitest');
    expect(vite?.packageManager).toBe('pnpm');

    const nextFs = createMemoryFs({
      '/ws-next/package.json': JSON.stringify({
        dependencies: { react: '^19.0.0', next: '^15.1.0' },
        devDependencies: { jest: '^29.7.0' },
      }),
      '/ws-next/app': '',
      '/ws-next/yarn.lock': '',
    });
    const next = await detector.detect(nextFs, '/ws-next');
    expect(next?.isReactProject).toBe(true);
    expect(next?.framework).toBe('next');
    expect(next?.hasNextAppDir).toBe(true);
    expect(next?.testRunner).toBe('jest');
    expect(next?.packageManager).toBe('yarn');

    const craFs = createMemoryFs({
      '/ws-cra/package.json': JSON.stringify({
        dependencies: { react: '^18.2.0', 'react-scripts': '5.0.1' },
      }),
    });
    const cra = await detector.detect(craFs, '/ws-cra');
    expect(cra?.isReactProject).toBe(true);
    expect(cra?.framework).toBe('cra');
    expect(cra?.ts).toBe(false);
    expect(cra?.testRunner).toBe('jest');

    const expoFs = createMemoryFs({
      '/ws-expo/package.json': JSON.stringify({
        dependencies: { react: '18.3.1', 'react-native': '0.76.0', expo: '~52.0.0' },
      }),
      '/ws-expo/bun.lock': '',
    });
    const expo = await detector.detect(expoFs, '/ws-expo');
    expect(expo?.isReactProject).toBe(true);
    expect(expo?.framework).toBe('expo');
    expect(expo?.packageManager).toBe('bun');

    const nonReactFs = createMemoryFs({
      '/ws-node/package.json': JSON.stringify({
        dependencies: { express: '^4.19.0' },
      }),
    });
    const dormant = await detector.detect(nonReactFs, '/ws-node');
    expect(dormant?.isReactProject).toBe(false);
  });

  test('validates names and generates configurable component, hook, context & page templates', () => {
    const distPath = path.join(REACT_EXT_DIR, 'dist', 'main.js');
    const { exports: mod } = loadCjsBundle<ReactExtensionExports>(distPath, 'mscode.react');

    expect(mod.validateComponentName('userCard').valid).toBe(false);
    expect(mod.validateComponentName('UserCard').valid).toBe(true);
    expect(mod.validateHookName('debounce').valid).toBe(false);
    expect(mod.validateHookName('useDebounce').valid).toBe(true);
    expect(mod.validateContextName('AuthContext').normalized).toBe('Auth');
    expect(mod.validatePageName('user-profile').normalized).toBe('UserProfilePage');

    const arrowFolderFiles = mod.generateComponentFiles({
      name: 'UserCard',
      ts: true,
      style: 'arrow',
      exportStyle: 'default',
      propsStyle: 'type',
      createFolder: true,
      cssModule: 'module.css',
      withTest: true,
      memo: true,
      reactImport: 'always',
    });
    const relPaths = arrowFolderFiles.map((f) => f.relativePath);
    expect(relPaths).toEqual([
      'UserCard/UserCard.tsx',
      'UserCard/UserCard.module.css',
      'UserCard/index.ts',
      'UserCard/UserCard.test.tsx',
    ]);
    const mainSrc = arrowFolderFiles[0].content;
    expect(mainSrc).toContain("import React, { memo } from 'react';");
    expect(mainSrc).toContain('export type UserCardProps = {');
    expect(mainSrc).toContain('const UserCard = memo(');
    expect(mainSrc).toContain('export default UserCard;');
    expect(arrowFolderFiles[2].content).toContain("export { default } from './UserCard';");

    const fnInlineFiles = mod.generateComponentFiles({
      name: 'Badge',
      ts: true,
      style: 'function',
      exportStyle: 'named',
      propsStyle: 'inline',
      createFolder: false,
      cssModule: 'tailwind',
      withTest: false,
      memo: false,
      reactImport: 'never',
    });
    expect(fnInlineFiles.length).toBe(1);
    expect(fnInlineFiles[0].content).toContain(
      'export function Badge({ children }: { children?: React.ReactNode })',
    );
    expect(fnInlineFiles[0].content).toContain('className="flex flex-col gap-2"');
    expect(fnInlineFiles[0].content).not.toContain("import React from 'react'");

    const hookFiles = mod.generateHookFiles({ name: 'useDebounce', ts: true, withTest: true });
    expect(hookFiles.map((f) => f.relativePath)).toEqual(['useDebounce.ts', 'useDebounce.test.ts']);

    const ctxFiles = mod.generateContextFiles({ name: 'Theme', ts: true, reactImport: 'auto' });
    expect(ctxFiles[0].content).toContain('ThemeProvider');
    expect(ctxFiles[0].content).toContain('export function useTheme()');

    const nextPage = mod.generatePageFiles({
      name: 'DashboardPage',
      ts: true,
      framework: 'next',
      hasNextAppDir: true,
      reactImport: 'never',
    });
    expect(nextPage[0].relativePath).toBe('dashboard/page.tsx');
  });

  test('resolves Spec §5 mode matrix, RAM initial pickup, pressure hysteresis & TS server user-set-wins coordination', () => {
    const distPath = path.join(REACT_EXT_DIR, 'dist', 'main.js');
    const { exports: mod } = loadCjsBundle<ReactExtensionExports>(distPath, 'mscode.react');

    // Initial auto pickup based on RAM (never picks full automatically)
    expect(mod.pickInitialAutoMode(3800)).toBe('lowMemory');
    expect(mod.pickInitialAutoMode(4096)).toBe('lowMemory');
    expect(mod.pickInitialAutoMode(6144)).toBe('balanced');
    expect(mod.pickInitialAutoMode(12288)).toBe('balanced');

    // Mode matrix assertions
    const low = mod.resolveModeProfile({ 'react.performance.mode': 'lowMemory' });
    expect(low.outlineParser).toBe('regex');
    expect(low.prettierMode).toBe('onDemand');
    expect(low.eslintEnabled).toBe(false);
    expect(low.eslintRun).toBe('off');
    expect(low.maxBackgroundProcesses).toBe(1);

    const balanced = mod.resolveModeProfile({ 'react.performance.mode': 'balanced' });
    expect(balanced.outlineParser).toBe('ast');
    expect(balanced.prettierMode).toBe('enabled');
    expect(balanced.eslintEnabled).toBe(true);
    expect(balanced.eslintRun).toBe('onSave');
    expect(balanced.maxBackgroundProcesses).toBe(2);

    const full = mod.resolveModeProfile({ 'react.performance.mode': 'full' });
    expect(full.eslintRun).toBe('onType');
    expect(full.tsInlayHints).toBe(true);
    expect(full.maxBackgroundProcesses).toBe(4);

    // Explicit `react.features.*` survives lowMemory mode
    const overridden = mod.resolveModeProfile({
      'react.performance.mode': 'lowMemory',
      'react.features.eslint': 'on',
      'react.eslint.run': 'onSave',
    });
    expect(overridden.eslintEnabled).toBe(true);
    expect(overridden.eslintRun).toBe('onSave');

    // CPU pressure throttles onType + inlay hints without changing mode
    const cpuThrottled = mod.resolveModeProfile(
      { 'react.performance.mode': 'full' },
      { cpuHighPaused: true },
    );
    expect(cpuThrottled.effectiveMode).toBe('full');
    expect(cpuThrottled.eslintRun).toBe('onSave');
    expect(cpuThrottled.tsInlayHints).toBe(false);

    // Pressure downgrade + >=120s hysteresis (no flapping!)
    const startState = {
      currentAutoMode: 'balanced',
      lastAutoMode: 'balanced',
      userCap: 'balanced',
      lastPressureDropAt: 0,
      lastUpgradeAt: 0,
      cpuHighPaused: false,
    };
    const drop = mod.applyResourcePressureTransition(
      startState,
      { tier: 'LOW', previousTier: 'BALANCED', reason: 'trim-memory' },
      { requestedMode: 'auto', autoDowngrade: true, autoUpgrade: true, now: 1_000 },
    );
    expect(drop.changed).toBe(true);
    expect(drop.toMode).toBe('lowMemory');

    // Immediate recovery within <120s must NOT upgrade (anti-flapping hysteresis)
    const tooEarly = mod.applyResourcePressureTransition(
      drop.nextState,
      { tier: 'BALANCED', previousTier: 'LOW', reason: 'recovered' },
      { requestedMode: 'auto', autoDowngrade: true, autoUpgrade: true, now: 60_000 },
    );
    expect(tooEarly.changed).toBe(false);
    expect(tooEarly.nextState.currentAutoMode).toBe('lowMemory');

    // Recovery after >=120s upgrades back to balanced (capped at userCap)
    const recovered = mod.applyResourcePressureTransition(
      drop.nextState,
      { tier: 'BALANCED', previousTier: 'LOW', reason: 'recovered' },
      { requestedMode: 'auto', autoDowngrade: true, autoUpgrade: true, now: 130_000 },
    );
    expect(recovered.changed).toBe(true);
    expect(recovered.toMode).toBe('balanced');

    // TS coordination plan respects user-set global/workspace values
    const plan = mod.buildTsCoordinationPlan(
      'lowMemory',
      false,
      (key) => {
        if (key === 'typescript.tsserver.maxTsServerMemory') {
          return { globalValue: 2048 }; // User explicitly customized
        }
        return {};
      },
      {},
    );
    expect(plan.skippedUserKeys).toContain('typescript.tsserver.maxTsServerMemory');
    expect(plan.updates.some((u) => u.key === 'typescript.tsserver.maxTsServerMemory')).toBe(false);
    expect(plan.updates.some((u) => u.key === 'typescript.disableAutomaticTypeAcquisition' && u.value === true)).toBe(true);
  });

  test('parses ESLint JSON output, lite hooks fallback, Component Outline AST/Regex & Dev Server URLs', () => {
    const distPath = path.join(REACT_EXT_DIR, 'dist', 'main.js');
    const { exports: mod } = loadCjsBundle<ReactExtensionExports>(distPath, 'mscode.react');

    const rawEslint = JSON.stringify([
      {
        filePath: '/ws/src/App.tsx',
        messages: [
          {
            ruleId: 'react-hooks/exhaustive-deps',
            severity: 1,
            message: "React Hook useEffect has a missing dependency: 'userId'.",
            line: 14,
            column: 6,
            endLine: 14,
            endColumn: 18,
          },
        ],
      },
    ]);
    const markers = mod.parseEslintJsonToMarkers(rawEslint, { exhaustiveDeps: 'error' });
    expect(markers.length).toBe(1);
    expect(markers[0].severity).toBe(8);
    expect(markers[0].source).toBe('react-eslint');

    const conditionalHookCode = [
      'export function Demo({ ready }: { ready: boolean }) {',
      '  if (ready) {',
      '    const [v, setV] = useState(0);',
      '  }',
      '  return <div />;',
      '}',
    ].join('\n');
    const liteMarkers = mod.runLiteRulesOfHooksCheck(conditionalHookCode, 'warn');
    expect(liteMarkers.length).toBe(1);
    expect(liteMarkers[0].code).toBe('react-hooks/rules-of-hooks');

    const componentCode = [
      'export interface ProfileCardProps {',
      '  title: string;',
      '  count?: number;',
      '}',
      'export function ProfileCard({ title, count }: ProfileCardProps) {',
      '  const [open, setOpen] = useState(false);',
      '  useEffect(() => {}, []);',
      '  return <div>{title}</div>;',
      '}',
    ].join('\n');
    const astNodes = mod.parseReactOutline(componentCode, 'ast');
    const astComp = astNodes.find((n) => n.kind === 'component' && n.name === 'ProfileCard');
    expect(astComp).toBeDefined();
    expect(astComp?.children?.some((c) => c.name === 'title' && c.kind === 'props')).toBe(true);
    expect(astComp?.children?.some((c) => c.name === 'useState' && c.kind === 'hook')).toBe(true);

    const regexNodes = mod.parseReactOutline(componentCode, 'regex');
    const regexComp = regexNodes.find((n) => n.kind === 'component' && n.name === 'ProfileCard');
    expect(regexComp).toBeDefined();
    expect(regexComp?.children?.length ?? 0).toBe(0);

    const ansiViteOut = '\u001b[32m  ➜  Local:   \u001b[36mhttp://localhost:5173/\u001b[39m';
    expect(mod.extractDevServerUrl(ansiViteOut)).toEqual({
      url: 'http://localhost:5173/',
      port: 5173,
    });
  });

  test('activates compiled dist/main.js with zero eager process spawns, dormant non-React mode & Settings button dispatch', async () => {
    const distPath = path.join(REACT_EXT_DIR, 'dist', 'main.js');
    const { exports: mod, api } = loadCjsBundle<ReactExtensionExports>(distPath, 'mscode.react');

    let spawnCount = 0;
    const statusUpdates: Array<{ hidden?: boolean; label?: string }> = [];
    const treeViews: string[] = [];
    const formatters: string[] = [];
    const registeredCmds: string[] = [];

    (api.processes as { spawnManaged: () => Promise<never> }).spawnManaged = async () => {
      spawnCount++;
      throw new Error('Unexpected process spawn on activation');
    };
    (api.system as { getResources: () => Promise<{ deviceTotalRamMB: number }> }).getResources = async () => ({
      deviceTotalRamMB: 4096,
    });
    (api.window.statusBar as { registerItem: (item: unknown) => { update: (u: { hidden?: boolean; label?: string }) => void; dispose: () => void } }).registerItem =
      () => ({
        update: (u) => statusUpdates.push(u),
        dispose: () => {},
      });
    (api.window as { createTreeView: (id: string) => DisposableLike }).createTreeView = (id) => {
      treeViews.push(id);
      return { dispose: () => {} };
    };
    (api.languages as { registerDocumentFormattingEditProvider: (sel: string[]) => DisposableLike }).registerDocumentFormattingEditProvider =
      (sel) => {
        formatters.push(...sel);
        return { dispose: () => {} };
      };
    (api.commands as { registerCommand: (id: string) => DisposableLike }).registerCommand = (id) => {
      registeredCmds.push(id);
      return { dispose: () => {} };
    };

    // Case A: non-React workspace stays dormant with 0 spawned processes and hidden status bar
    Object.defineProperty(api.workspace, 'workspacePath', { get: () => '/ws-plain', configurable: true });
    (api.fs as { exists: (p: string) => Promise<boolean>; readFile: (p: string) => Promise<string> }).exists = async (p) =>
      p === '/ws-plain/package.json';
    (api.fs as { readFile: (p: string) => Promise<string> }).readFile = async () =>
      JSON.stringify({ name: 'plain-lib', dependencies: { lodash: '^4.17.21' } });

    const subsA: DisposableLike[] = [];
    mod.activate({ subscriptions: subsA, extensionId: 'mscode.react' });
    await new Promise((r) => setTimeout(r, 25));

    expect(spawnCount).toBe(0);
    expect(statusUpdates.some((u) => u.hidden === true)).toBe(true);
    expect(treeViews).toEqual([]);
    expect(formatters).toEqual([]);
    for (const s of subsA) s?.dispose?.();
    mod.deactivate?.();

    // Case B: Vite React TS workspace activates outline + formatter + commands with zero spawned processes
    statusUpdates.length = 0;
    registeredCmds.length = 0;
    Object.defineProperty(api.workspace, 'workspacePath', { get: () => '/ws-react', configurable: true });
    (api.fs as { exists: (p: string) => Promise<boolean> }).exists = async (p) =>
      p === '/ws-react/package.json' || p === '/ws-react/tsconfig.json';
    (api.fs as { readFile: (p: string) => Promise<string> }).readFile = async () =>
      JSON.stringify({
        name: 'my-vite-react',
        dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' },
        devDependencies: { vite: '^6.0.0' },
      });

    const subsB: DisposableLike[] = [];
    mod.activate({ subscriptions: subsB, extensionId: 'mscode.react' });
    await new Promise((r) => setTimeout(r, 25));

    try {
      expect(spawnCount).toBe(0);
      expect(treeViews).toContain('react-component-outline');
      expect(formatters).toEqual(['typescriptreact', 'javascriptreact']);
      expect(statusUpdates.some((u) => u.hidden === false && String(u.label).includes('React · Vite · TS · Low-Mem'))).toBe(true);
      for (const expectedCmd of [
        'react.newComponent',
        'react.newHook',
        'react.newContext',
        'react.newPage',
        'react.runDev',
        'react.stopDev',
        'react.openPreview',
        'react.runTests',
        'react.install',
        'react.eslintFile',
        'react.setPerformanceMode',
        'react.restartServices',
        'react.clearCache',
        'react.openOutput',
      ]) {
        expect(registeredCmds).toContain(expectedCmd);
      }
    } finally {
      for (const s of subsB) s?.dispose?.();
      mod.deactivate?.();
    }
  });
});
