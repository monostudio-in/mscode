import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

import { resolveTemplateRuntimeState } from '../src/features/templates/templateHelpers.ts';
import { BUNDLED_TEMPLATES } from '../src/features/templates/bundledTemplates.ts';
import type { TemplateDefinition } from '../src/features/templates/types.ts';
import { TsLspEngine } from '../src/features/lsp/workers/tsLspEngine.ts';
import {
  buildServerConfig,
  resolveTsOptions,
} from '../../external/ts-mscode/serverConfig.js';
import { ANSI_ESCAPE_RE, extractActiveExpoUrls } from '../../external/expo-web/src/util/urls.ts';
import {
  normalizeWorkspacePath,
  parseExpoSession,
  serializeExpoSession,
  shouldReuseRunningServer,
  shouldShowExpoStatusBar,
} from '../../external/expo-web/src/state.ts';
import { buildQrModalHtml } from '../../external/expo-web/src/ui/QrModal.tsx';
import { isValidModalMessageOrigin } from '../src/store/extensionModalStore.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

function makeTemplate(runtimes: TemplateDefinition['runtimes']): TemplateDefinition {
  return {
    id: 'test-tpl',
    kind: 'terminal-scaffold',
    title: { en: 'Test Template' },
    description: { en: 'Test' },
    category: 'tools',
    tags: [],
    runtimes,
    scaffoldCommand: 'echo ok',
  };
}

describe('Template runtime disabling', () => {
  it('auto-selects native when alpine is disabled even if global setting is proot', () => {
    const tpl = makeTemplate({ recommended: 'alpine', supported: ['alpine', 'native'], disabled: ['alpine'] });
    const state = resolveTemplateRuntimeState(tpl, 'proot', null);
    assert.deepEqual(state.disabledRuntimes, ['alpine']);
    assert.deepEqual(state.enabledRuntimes, ['native']);
    assert.equal(state.effectiveRuntime, 'native');
    assert.equal(state.isRuntimeDisabled('alpine'), true);
    assert.equal(state.isRuntimeDisabled('native'), false);
  });

  it('ignores a user override that tries to select a disabled runtime', () => {
    const tpl = makeTemplate({ recommended: 'alpine', supported: ['alpine', 'native'], disabled: ['alpine'] });
    const state = resolveTemplateRuntimeState(tpl, 'native', 'alpine');
    assert.equal(state.effectiveRuntime, 'native');
  });

  it('prevents disabling every supported runtime at once', () => {
    const tpl = makeTemplate({ recommended: 'native', supported: ['alpine', 'native'], disabled: ['alpine', 'native'] });
    const state = resolveTemplateRuntimeState(tpl, 'native', null);
    assert.equal(state.enabledRuntimes.length, 2);
    assert.deepEqual(state.disabledRuntimes, []);
    assert.equal(state.effectiveRuntime, 'native');
  });

  it('respects user override when both runtimes are enabled', () => {
    const tpl = makeTemplate({ recommended: 'alpine', supported: ['alpine', 'native'] });
    const state = resolveTemplateRuntimeState(tpl, 'proot', 'native');
    assert.equal(state.effectiveRuntime, 'native');
    assert.deepEqual(state.disabledRuntimes, []);
  });
});

describe('mscode-sdk msce short template IDs & MSCode catalog sync', () => {
  const EXPECTED_SHORT_TO_DIR: Record<string, string> = {
    basic: 'basic',
    sidebar: 'sidebar',
    menu: 'menu-option',
    formatter: 'formatter',
    lsp: 'lsp',
    'color-theme': 'color-theme',
    'file-icon-theme': 'icon-theme',
    'product-icon-theme': 'product-icon-theme',
    snippets: 'snippets',
    'lang-pack': 'localization',
    modal: 'modal',
    'status-bar': 'status-bar',
    'custom-tab': 'custom-tab',
    tasks: 'tasks-terminal',
    browser: 'browser-preview',
    secrets: 'secrets-storage',
    mix: 'advanced-mix-api',
  };

  it('defines all 17 template directories inside packages/external/mscode-sdk/msce/templates', () => {
    const templatesDir = path.join(ROOT, 'packages/external/mscode-sdk/msce/templates');
    for (const [shortId, dirName] of Object.entries(EXPECTED_SHORT_TO_DIR)) {
      const fullPath = path.join(templatesDir, dirName);
      assert.equal(
        fs.existsSync(fullPath),
        true,
        `Missing msce template directory "${dirName}" for --${shortId}`,
      );
    }
  });

  it('registers all 17 short IDs in prompts.js TEMPLATE_ID_ALIASES', () => {
    const promptsSrc = fs.readFileSync(
      path.join(ROOT, 'packages/external/mscode-sdk/msce/lib/prompts.js'),
      'utf8',
    );
    for (const [shortId, dirName] of Object.entries(EXPECTED_SHORT_TO_DIR)) {
      assert.match(
        promptsSrc,
        new RegExp(`['"]?${shortId}['"]?\\s*:\\s*['"]${dirName}['"]`),
        `prompts.js missing alias ${shortId} -> ${dirName}`,
      );
      assert.match(
        promptsSrc,
        new RegExp(`shortId\\s*:\\s*['"]${shortId}['"]`),
        `prompts.js missing shortId "${shortId}"`,
      );
    }
  });

  it('syncs all 17 mono-extension options in bundledTemplates.ts and catalog/templates.json', () => {
    const bundledExt = BUNDLED_TEMPLATES.find((t) => t.id === 'mono-extension');
    assert.ok(bundledExt, 'mono-extension missing from bundledTemplates');
    const bundledIds = (bundledExt.choices?.[0]?.options || []).map((o) => o.value);
    for (const shortId of Object.keys(EXPECTED_SHORT_TO_DIR)) {
      assert.equal(bundledIds.includes(shortId), true, `bundledTemplates missing "${shortId}"`);
    }

    const catalogJson = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'packages/external/templates/catalog/templates.json'), 'utf8'),
    );
    const catalogExt = catalogJson.templates.find((t: TemplateDefinition) => t.id === 'mono-extension');
    assert.ok(catalogExt, 'mono-extension missing from templates.json');
    const catalogIds = (catalogExt.choices?.[0]?.options || []).map((o: { value: string }) => o.value);
    assert.deepEqual(catalogIds, bundledIds);
  });
});

describe('Expo Web dynamic URL parser & packaging', () => {
  it('parses busy-port shift and strips ANSI escape codes', () => {
    const chunk =
      '\x1b[32m› Metro waiting on exp://192.168.1.42:8082\x1b[39m\n' +
      '\x1b[36m› Web is waiting on http://localhost:8082\x1b[39m';
    const parsed = extractActiveExpoUrls(chunk);
    assert.equal(parsed.expoGoUrl, 'exp://192.168.1.42:8082');
    assert.equal(parsed.previewUrl, 'http://localhost:8082');
    assert.equal(parsed.port, 8082);
  });

  it('handles "Use port N instead" fallback', () => {
    const parsed = extractActiveExpoUrls('› Port 8081 is being used. Use port 8083 instead.');
    assert.equal(parsed.port, 8083);
    assert.equal(parsed.previewUrl, 'http://localhost:8083');
    assert.equal(parsed.expoGoUrl, 'exp://127.0.0.1:8083');
  });

  it('normalizes 0.0.0.0 preview host to localhost', () => {
    const parsed = extractActiveExpoUrls('Listening on http://0.0.0.0:8085');
    assert.equal(parsed.previewUrl, 'http://localhost:8085');
    assert.equal(parsed.port, 8085);
  });

  it('removes PreviewTabView and registers shared leftmost Run menu in expo-web', () => {
    const previewTabPath = path.join(ROOT, 'packages/external/expo-web/src/ui/PreviewTabView.tsx');
    assert.equal(fs.existsSync(previewTabPath), false, 'PreviewTabView.tsx should be deleted');

    const regViewsSrc = fs.readFileSync(
      path.join(ROOT, 'packages/external/expo-web/src/ui/registerViews.ts'),
      'utf8',
    );
    assert.match(regViewsSrc, /id:\s*'run'/);
    assert.match(regViewsSrc, /order:\s*-1000/);
    assert.match(regViewsSrc, /showOnlyWhenSubOptionAvailable:\s*true/);

    const manifest = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'packages/external/expo-web/manifest.json'), 'utf8'),
    );
    const showQrCmd = manifest.contributes.commands.find(
      (c: { id: string; title: string }) => c.id === 'expoWeb.showQr',
    );
    assert.ok(showQrCmd, 'expoWeb.showQr command must exist');
    assert.equal(/modal/i.test(showQrCmd.title), false, 'Command title must not contain "modal"');
  });

  it('exports ANSI_ESCAPE_RE and imports it in serverController', () => {
    assert.equal(
      '\x1b[32mStarting Expo\x1b[39m'.replace(ANSI_ESCAPE_RE, ''),
      'Starting Expo',
    );
    const serverSrc = fs.readFileSync(
      path.join(ROOT, 'packages/external/expo-web/src/core/serverController.ts'),
      'utf8',
    );
    assert.match(serverSrc, /import\s*\{[\s\S]*\bANSI_ESCAPE_RE\b[\s\S]*\}\s*from\s*['"]\.\.\/util\/urls['"]/);
  });

  it('hides Expo status bar item outside Expo projects with a when condition', () => {
    assert.equal(shouldShowExpoStatusBar({ project: null, status: 'stopped' }), false);
    assert.equal(
      shouldShowExpoStatusBar({
        project: {
          rootPath: '/tmp/py',
          name: 'py',
          hasAppJson: false,
          hasPackageJson: false,
          hasExpo: false,
          hasWebDeps: false,
          hasRouter: false,
          dependencies: {},
          devDependencies: {},
        },
        status: 'stopped',
      }),
      false,
    );
    assert.equal(
      shouldShowExpoStatusBar({
        project: {
          rootPath: '/tmp/expo',
          name: 'expo',
          hasAppJson: true,
          hasPackageJson: true,
          hasExpo: true,
          hasWebDeps: true,
          hasRouter: false,
          dependencies: { expo: '^52.0.0' },
          devDependencies: {},
        },
        status: 'stopped',
      }),
      true,
    );
    assert.equal(shouldShowExpoStatusBar({ project: null, status: 'starting' }), true);
    assert.equal(shouldShowExpoStatusBar({ project: null, status: 'running' }), true);

    const regViewsSrc = fs.readFileSync(
      path.join(ROOT, 'packages/external/expo-web/src/ui/registerViews.ts'),
      'utf8',
    );
    assert.match(regViewsSrc, /when:\s*EXPO_STATUS_WHEN/);
    assert.match(regViewsSrc, /hidden:\s*true/);
    assert.match(regViewsSrc, /setContext['"],\s*['"]expoWeb\.hasProject['"]/);
  });

  it('persists and parses Expo session metadata cleanly', () => {
    const raw = serializeExpoSession({
      rootPath: '/data/projects/my-expo///',
      port: 8082,
      previewUrl: 'http://localhost:8082',
      expoGoUrl: 'exp://192.168.1.10:8082',
      runMode: 'web',
      startedAt: 1700000000000,
    });
    const parsed = parseExpoSession(raw);
    assert.deepEqual(parsed, {
      rootPath: '/data/projects/my-expo',
      port: 8082,
      previewUrl: 'http://localhost:8082',
      expoGoUrl: 'exp://192.168.1.10:8082',
      runMode: 'web',
      startedAt: 1700000000000,
    });
    assert.equal(normalizeWorkspacePath('/a/b/'), '/a/b');
    assert.equal(parseExpoSession('{not-json'), null);
    assert.equal(parseExpoSession(JSON.stringify({ rootPath: '/a', port: 99999 })), null);
  });

  it('reuses running/starting servers on Play unless clearing cache or forcing restart', () => {
    assert.equal(shouldReuseRunningServer({ status: 'running', runMode: 'web' }, { mode: 'web' }), true);
    assert.equal(shouldReuseRunningServer({ status: 'starting', runMode: 'web' }, { mode: 'web' }), true);
    assert.equal(shouldReuseRunningServer({ status: 'running', runMode: 'web' }, {}), true);
    assert.equal(shouldReuseRunningServer({ status: 'running', runMode: 'web' }, { mode: 'device' }), false);
    assert.equal(shouldReuseRunningServer({ status: 'running', runMode: 'web' }, { clearCache: true, mode: 'web' }), false);
    assert.equal(shouldReuseRunningServer({ status: 'running', runMode: 'web' }, { forceRestart: true, mode: 'web' }), false);
    assert.equal(shouldReuseRunningServer({ status: 'stopped', runMode: 'web' }, { mode: 'web' }), false);
  });

  it('builds safe QR modal HTML with SVG QR, browser menu, and no hidden DOM mount', () => {
    const webHtml = buildQrModalHtml({
      previewUrl: 'http://localhost:8081',
      expoGoUrl: 'exp://127.0.0.1:8081',
      qrUrl: 'http://localhost:8081',
      isDeviceMode: false,
    });
    assert.match(webHtml, /<svg[^>]+role="img"/);
    assert.match(webHtml, /http:\/\/localhost:8081/);
    assert.match(webHtml, /Open in Mono Browser/);
    assert.match(webHtml, /Open in External Browser/);
    assert.equal(webHtml.includes('Open in Expo Go'), false);
    assert.equal(webHtml.includes('document.body.appendChild'), false);

    const deviceHtml = buildQrModalHtml({
      previewUrl: 'http://localhost:8082',
      expoGoUrl: 'exp://192.168.1.9:8082',
      qrUrl: 'exp://192.168.1.9:8082',
      isDeviceMode: true,
    });
    assert.match(deviceHtml, /exp:\/\/192\.168\.1\.9:8082/);
    assert.match(deviceHtml, /Open in Expo Go/);

    const escaped = buildQrModalHtml({
      previewUrl: 'http://localhost:8081/?x=<script>alert(1)</script>',
      expoGoUrl: 'exp://127.0.0.1:8081',
      qrUrl: 'http://localhost:8081',
      isDeviceMode: false,
    });
    assert.equal(escaped.includes('<script>alert(1)</script>'), false);
    assert.match(escaped, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  });

  it('wires Play-only auto-open, ui.customModal QR dialog, and restart-safe dispose', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'packages/external/expo-web/manifest.json'), 'utf8'),
    );
    assert.equal(manifest.permissions.includes('ui.customModal'), true);

    const regViewsSrc = fs.readFileSync(
      path.join(ROOT, 'packages/external/expo-web/src/ui/registerViews.ts'),
      'utf8',
    );
    assert.match(regViewsSrc, /expoWeb\.run-web[\s\S]*autoOpenBrowser:\s*true/);
    assert.match(regViewsSrc, /expoWeb\.run-device[\s\S]*autoOpenBrowser:\s*false[\s\S]*showQrModal:\s*true/);

    const serverSrc = fs.readFileSync(
      path.join(ROOT, 'packages/external/expo-web/src/core/serverController.ts'),
      'utf8',
    );
    assert.match(serverSrc, /showCustomModal/);
    const disposeBody = serverSrc.match(/export function disposeServerController\(\): void \{[\s\S]*?\n\}/)?.[0] || '';
    assert.ok(disposeBody, 'disposeServerController must exist');
    const disposeCode = disposeBody.replace(/\/\/.*$/gm, '');
    assert.equal(/\bstopExpoServer\(\)/.test(disposeCode), false, 'dispose must not kill surviving server');
  });

  it('allows parent origin for srcDoc custom modals only when nonce matches', () => {
    assert.equal(
      isValidModalMessageOrigin('http://localhost:3000', null, 'n123', 'n123', 'http://localhost:3000'),
      true,
    );
    assert.equal(
      isValidModalMessageOrigin('null', null, 'n123', 'n123', 'http://localhost:3000'),
      true,
    );
    assert.equal(
      isValidModalMessageOrigin('http://evil.example', null, 'n123', 'n123', 'http://localhost:3000'),
      false,
    );
    assert.equal(
      isValidModalMessageOrigin('http://localhost:3000', null, 'wrong', 'n123', 'http://localhost:3000'),
      false,
    );
    assert.equal(
      isValidModalMessageOrigin('http://localhost:3000', 'http://127.0.0.1:8081', 'n123', 'n123', 'http://localhost:3000'),
      false,
    );
  });
});

describe('ts-mscode defaults to terminal mode', () => {
  it('sets buildServerConfig().defaultMode and resolveTsOptions({}).mode to terminal', () => {
    assert.equal(buildServerConfig().defaultMode, 'terminal');
    assert.equal(resolveTsOptions({}).mode, 'terminal');
    assert.equal(resolveTsOptions({ 'typescript.server.mode': 'web-worker' }).mode, 'web-worker');
  });

  it('sets typescript.server.mode default to terminal in settings.json', () => {
    const settings = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'packages/external/ts-mscode/settings.json'), 'utf8'),
    );
    assert.equal(settings['typescript.server.mode'].default, 'terminal');
    assert.equal(settings['typescript.server.mode'].enum[0], 'terminal');
  });
});

describe('TsLspEngine hover docs & member completions for local imports', () => {
  it('returns hover JSDoc/signature and member completions on imported symbols', () => {
    const replies: Array<{ id?: number | string; result?: any; method?: string }> = [];
    const engine = new TsLspEngine({
      ts,
      send: (msg) => replies.push(msg),
    });

    const getReply = (id: number) => replies.find((m) => m.id === id)?.result;

    engine.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { rootUri: 'file:///workspace' },
    });

    const mathCode = [
      '/** Adds two numbers together. */',
      'export function add(a: number, b: number): number {',
      '  return a + b;',
      '}',
      'export const utils = {',
      '  /** Formats a numeric price as USD. */',
      '  formatPrice(value: number): string { return `$${value}`; },',
      '  version: "1.0.0",',
      '};',
    ].join('\n');

    const appCode = [
      "import { add, utils } from './math';",
      'const sum = add(1, 2);',
      'utils.',
    ].join('\n');

    engine.handleMessage({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: {
          uri: 'file:///workspace/math.ts',
          languageId: 'typescript',
          version: 1,
          text: mathCode,
        },
      },
    });

    engine.handleMessage({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: {
          uri: 'file:///workspace/app.ts',
          languageId: 'typescript',
          version: 1,
          text: appCode,
        },
      },
    });

    // Hover on imported `add` in line 1, col 13
    engine.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'textDocument/hover',
      params: {
        textDocument: { uri: 'file:///workspace/app.ts' },
        position: { line: 1, character: 13 },
      },
    });
    const hover = getReply(2);
    assert.ok(hover?.contents?.value, 'Expected hover content for imported function add');
    assert.match(hover.contents.value, /add\(a: number, b: number\): number/);
    assert.match(hover.contents.value, /Adds two numbers together/);

    // Member completion after `utils.` in line 2, col 6
    engine.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'textDocument/completion',
      params: {
        textDocument: { uri: 'file:///workspace/app.ts' },
        position: { line: 2, character: 6 },
      },
    });
    const completion = getReply(3);
    const items = completion?.items || [];
    const formatPriceItem = items.find((i: { label: string }) => i.label === 'formatPrice');
    const versionItem = items.find((i: { label: string }) => i.label === 'version');
    assert.ok(formatPriceItem, 'Expected formatPrice completion on imported utils object');
    assert.ok(versionItem, 'Expected version completion on imported utils object');

    // Resolve documentation for formatPrice completion
    engine.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'completionItem/resolve',
      params: formatPriceItem,
    });
    const resolved = getReply(4);
    assert.match(resolved?.detail || '', /formatPrice/);
    assert.match(resolved?.documentation?.value || resolved?.documentation || '', /Formats a numeric price/);
  });
});
