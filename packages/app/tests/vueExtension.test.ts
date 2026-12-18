import { describe, expect, test, mock } from 'bun:test';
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
  globalObj.document = {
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
const { isStatusBarItemEnabledBySettings } = await import('@/features/statusbar/utils/statusBarLayout');
const { vueTemplateLocationAt, htmlEmmetSuggestions } = await import('@/core/services/lsp/providers/htmlEmmet');
const { useSettingsStore } = await import('@/features/settings/store/settingsStore');
const { useNotificationStore } = await import('@/store/notificationStore');

const REPO_ROOT = path.resolve(import.meta.dir, '../../..');
const VUE_EXT_DIR = path.join(REPO_ROOT, 'packages', 'external', 'vue-mscode');
const TS_EXT_DIR = path.join(REPO_ROOT, 'packages', 'external', 'ts-mscode');

interface DisposableLike {
  dispose?: () => void;
}

interface VueExtensionExports {
  activate: (ctx: { subscriptions: DisposableLike[]; extensionId: string }) => void;
  deactivate?: () => void;
  resolveVueOptions: (settings: Record<string, unknown>) => {
    mode: string;
    inlayHints: boolean;
    semanticTokens: boolean;
    initializationOptions: {
      vue: { hybridMode: boolean };
      watcher: { exclude: string[] };
      inlayHints: { destructuredProps: boolean };
    };
  };
}

interface TsExtensionExports {
  resolveTsOptions: (settings: Record<string, unknown>) => {
    initializationOptions: {
      plugins?: Array<{ name: string; location: string }>;
      tsserver: { pluginPaths?: string[] };
    };
  };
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

describe('Vue Extension (language-support.vue)', () => {
  test('manifest, icon, settings schema, snippets, built dist & .msxt with zero forbidden strings', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(VUE_EXT_DIR, 'manifest.json'), 'utf8'));
    const settings = JSON.parse(fs.readFileSync(path.join(VUE_EXT_DIR, 'settings.json'), 'utf8')) as Record<
      string,
      { category?: string; subCategory?: string }
    >;
    const snippets = JSON.parse(
      fs.readFileSync(path.join(VUE_EXT_DIR, 'snippets', 'vue.json'), 'utf8'),
    ) as Record<string, { prefix: string; body: string[] }>;
    const msxtFiles = fs.readdirSync(VUE_EXT_DIR).filter((f) => f.endsWith('.msxt'));

    expect(manifest.id).toBe('language-support.vue');
    expect(manifest.name).toBe('Vue');
    expect(manifest.activates).toEqual(['vue']);
    expect(manifest.permissions).toContain('terminal.exec');
    expect(manifest.extensionDependencies).toBeUndefined();
    expect(fs.existsSync(path.join(VUE_EXT_DIR, manifest.icon))).toBe(true);
    expect(msxtFiles.length).toBeGreaterThan(0);

    const distPath = path.join(VUE_EXT_DIR, manifest.main);
    expect(fs.existsSync(distPath)).toBe(true);

    // Zero VS Code mentions anywhere in manifest, settings, or built dist
    expect(JSON.stringify(manifest)).not.toMatch(/vs.?code/i);
    expect(JSON.stringify(settings)).not.toMatch(/vs.?code/i);
    expect(fs.readFileSync(distPath, 'utf8')).not.toMatch(/vs.?code/i);

    // Required settings & subCategory compliance
    for (const reqKey of [
      'vue.statusBar.enabled',
      'vue.server.mode',
      'vue.server.hybridMode',
      'vue.server.idleStopMs',
      'vue.trace.server',
      'vue.inlayHints.enabled',
      'vue.complete.casing.tags',
      'vue.complete.casing.props',
      'vue.suggest.componentNameCasing',
      'vue.autoInsert.dotValue',
      'vue.codeActions.enabled',
      'vue.format.enable',
    ]) {
      expect(settings[reqKey]).toBeDefined();
      expect(settings[reqKey].category).toBeUndefined();
      expect(typeof settings[reqKey].subCategory).toBe('string');
      expect(settings[reqKey].subCategory?.length).toBeGreaterThan(0);
    }

    // Required Vue snippet prefixes
    const snippetPrefixes = new Set(Object.values(snippets).map((s) => s.prefix));
    for (const prefix of [
      'vbase',
      'vbase-3',
      'vsetup',
      'vdefineProps',
      'vdefineEmits',
      'vdefineExpose',
      'vdefineModel',
      'vref',
      'vreactive',
      'vcomputed',
      'vwatch',
      'vonMounted',
      'vprovide',
      'vinject',
    ]) {
      expect(snippetPrefixes.has(prefix)).toBe(true);
    }
    const vsetupEntry = Object.values(snippets).find((s) => s.prefix === 'vsetup');
    expect(vsetupEntry?.body?.join('\n')).toContain('<script setup lang="ts">');
  });

  test('activates compiled dist/main.js cleanly, registers terminal-only Volar server, status bar & commands', () => {
    const distPath = path.join(VUE_EXT_DIR, 'dist', 'main.js');
    const { exports: mod, api } = loadCjsBundle<VueExtensionExports>(distPath, 'language-support.vue');

    const statusItems: Array<{ id?: string; command?: string }> = [];
    const registeredServers: Array<{
      langs: string[];
      config: {
        defaultMode?: string;
        serverCmd?: string;
        serverModeSetting?: string;
        workerId?: string;
        workerCode?: string;
        postInstall: string[];
      };
    }> = [];
    const registeredCmds: string[] = [];

    const statusBar = api.window.statusBar as {
      registerItem: (item: { id?: string; command?: string }) => {
        update: () => void;
        dispose: () => void;
      };
    };
    statusBar.registerItem = (item) => {
      statusItems.push(item);
      return { update: () => {}, dispose: () => {} };
    };
    (api.lsp as unknown as {
      registerServer: (langs: string[], config: typeof registeredServers[number]['config']) => DisposableLike;
    }).registerServer = (langs, config) => {
      registeredServers.push({ langs, config });
      return { dispose: () => {} };
    };
    (api.commands as unknown as { registerCommand: (cmdId: string) => DisposableLike }).registerCommand = (cmdId) => {
      registeredCmds.push(cmdId);
      return { dispose: () => {} };
    };

    const subs: DisposableLike[] = [];
    mod.activate({ subscriptions: subs, extensionId: 'language-support.vue' });
    try {
      expect(registeredServers.length).toBe(1);
      expect(registeredServers[0].langs).toEqual(['vue']);
      const cfg = registeredServers[0].config;
      expect(cfg.defaultMode).toBe('terminal');
      expect(cfg.serverCmd).toBe('vue-language-server --stdio');
      expect(cfg.serverModeSetting).toBe('vue.server.mode');
      expect(cfg.workerId).toBeUndefined();
      expect(cfg.workerCode).toBeUndefined();
      expect(cfg.postInstall.join('\n')).toContain('@vue/language-server@2.2.0');

      expect(statusItems.length).toBe(1);
      expect(statusItems[0].id).toBe('vue-lsp-status');
      expect(statusItems[0].command).toBe('vue.lspActions');
      expect(isStatusBarItemEnabledBySettings('vue-lsp-status', { 'workbench.statusBar.items.lsp': true })).toBe(true);
      expect(isStatusBarItemEnabledBySettings('vue-lsp-status', { 'workbench.statusBar.items.lsp': false })).toBe(false);

      for (const expectedCmd of [
        'vue.lspActions',
        'vue.startLanguageServer',
        'vue.stopLanguageServer',
        'vue.restartLanguageServer',
        'vue.selectServerMode',
        'vue.detectProject',
        'vue.runDevServer',
        'vue.openPreview',
        'vue.createProject',
        'vue.expandEmmet',
      ]) {
        expect(registeredCmds).toContain(expectedCmd);
      }
    } finally {
      for (const s of subs) s?.dispose?.();
      mod.deactivate?.();
    }
  });

  test('resolveVueOptions: low-memory cap (< 768) forces inlayHints & semanticTokens off, excludes heavy dirs', () => {
    const distPath = path.join(VUE_EXT_DIR, 'dist', 'main.js');
    const { exports: mod } = loadCjsBundle<VueExtensionExports>(distPath, 'language-support.vue');

    const defaultOpts = mod.resolveVueOptions({});
    expect(defaultOpts.mode).toBe('terminal');
    expect(defaultOpts.inlayHints).toBe(true);
    expect(defaultOpts.semanticTokens).toBe(false);
    expect(defaultOpts.initializationOptions.vue.hybridMode).toBe(false);
    expect(defaultOpts.initializationOptions.watcher.exclude).toContain('**/node_modules/**');
    expect(defaultOpts.initializationOptions.watcher.exclude).toContain('**/dist/**');
    expect(defaultOpts.initializationOptions.watcher.exclude).toContain('**/.mscode/**');

    const lowMemOpts = mod.resolveVueOptions({
      'typescript.tsserver.maxTsServerMemory': 512,
      'vue.inlayHints.enabled': true,
      'vue.semanticTokens.enabled': true,
    });
    expect(lowMemOpts.inlayHints).toBe(false);
    expect(lowMemOpts.semanticTokens).toBe(false);
    expect(lowMemOpts.initializationOptions.inlayHints.destructuredProps).toBe(false);
  });

  test('hybridMode toggle warns when TS/JS plugin support is missing', () => {
    const distPath = path.join(VUE_EXT_DIR, 'dist', 'main.js');
    const { exports: mod } = loadCjsBundle<VueExtensionExports>(distPath, 'language-support.vue');

    useSettingsStore.getState().updateSetting('vue.server.hybridMode', false);
    useSettingsStore.getState().updateSetting('typescript.tsserver.pluginPaths', []);
    useNotificationStore.getState().clearNotifications?.();

    const subs: DisposableLike[] = [];
    mod.activate({ subscriptions: subs, extensionId: 'language-support.vue' });
    try {
      useSettingsStore.getState().updateSetting('vue.server.hybridMode', true);
      const notifs = useNotificationStore.getState().notifications;
      const warned = notifs.some((n) => String(n.message || '').includes('Needs TS/JS extension plugin support'));
      expect(warned).toBe(true);
    } finally {
      useSettingsStore.getState().updateSetting('vue.server.hybridMode', false);
      for (const s of subs) s?.dispose?.();
      mod.deactivate?.();
    }
  });

  test('Vue template Emmet expands inside <template> and skips <script>, <style>, and <template lang="pug">', () => {
    const sfc = [
      '<template>',
      '  div.card',
      '</template>',
      '<script setup lang="ts">',
      'const a = 1',
      '</script>',
      '<style>',
      'body { margin: 0; }',
      '</style>',
    ].join('\n');

    const tplOffset = sfc.indexOf('div.card') + 'div.card'.length;
    expect(vueTemplateLocationAt(sfc, tplOffset)).toBe('text');
    const tplEmmet = htmlEmmetSuggestions('  div.card', 11, vueTemplateLocationAt(sfc, tplOffset));
    expect(tplEmmet.some((s) => s.insertText.includes('class="card"'))).toBe(true);

    const scriptOffset = sfc.indexOf('const a') + 5;
    expect(vueTemplateLocationAt(sfc, scriptOffset)).toBe('script');
    expect(htmlEmmetSuggestions('const a = 1', 12, vueTemplateLocationAt(sfc, scriptOffset))).toEqual([]);

    const styleOffset = sfc.indexOf('margin') + 3;
    expect(vueTemplateLocationAt(sfc, styleOffset)).toBe('style');

    const pugSfc = '<template lang="pug">\ndiv.card\n</template>';
    const pugOffset = pugSfc.indexOf('div.card') + 8;
    expect(vueTemplateLocationAt(pugSfc, pugOffset)).not.toBe('text');
  });

  test('useLspSync forwards vue.* settings and ts-mscode keeps hybrid plugins optional', () => {
    const lspSyncSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'packages', 'app', 'src', 'features', 'editor', 'hooks', 'useLspSync.ts'),
      'utf8',
    );
    expect(lspSyncSrc).toContain("key.startsWith('vue.')");
    expect(lspSyncSrc).toContain("vue: 'Vue'");

    const tsDistPath = path.join(TS_EXT_DIR, 'dist', 'main.js');
    const { exports: tsMod } = loadCjsBundle<TsExtensionExports>(tsDistPath, 'language-support.typescript');

    const defaultTs = tsMod.resolveTsOptions({});
    expect(defaultTs.initializationOptions.plugins).toBeUndefined();
    expect(defaultTs.initializationOptions.tsserver.pluginPaths).toBeUndefined();

    const withPlugins = tsMod.resolveTsOptions({
      'typescript.tsserver.pluginPaths': ['@vue/typescript-plugin'],
    });
    expect(withPlugins.initializationOptions.tsserver.pluginPaths).toEqual(['@vue/typescript-plugin']);
    expect(withPlugins.initializationOptions.plugins).toEqual([
      { name: '@vue/typescript-plugin', location: '@vue/typescript-plugin' },
    ]);
  });
});
