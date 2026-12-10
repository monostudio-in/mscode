import { describe, expect, test, mock } from 'bun:test';
import fsNode from 'node:fs';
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

const REPO_ROOT = path.resolve(import.meta.dir, '../../..');
const CPP_MSCODE_BUNDLE_PATH = path.join(REPO_ROOT, 'packages', 'extensions', 'cpp_mscode', 'dist', 'main.js');
const CPP_MSCODE_MANIFEST_PATH = path.join(REPO_ROOT, 'packages', 'extensions', 'cpp_mscode', 'manifest.json');

const { executeSandboxed } = await import('@/core/extensionAPI/sandbox/createSandbox');
const { createMSCodeAPI } = await import('@/core/extensionAPI/mscode');
const { parseJSONC } = await import('@/utils/jsoncUtils');
const { resolveManifestNls } = await import('@/features/extensions/services/extensionNls');
const { matchesActivationEvent } = await import('@/features/extensions/services/extensionHost');
const { syncExtensionConfigurations } = await import('@/features/extensions/services/extensionConfigSync');
const { fs: hostFs } = await import('@/core/fileSystem');
const { sidebarRegistry } = await import('@/core/extensionAPI/registry/sidebarRegistry');
const { useActivityBarStore } = await import('@/store/activityBarStore');

describe('Extension Host, Sandbox Interop, JSONC, and ConfigSync Regressions', () => {
  test('createApiModuleInterop supports { mscode }, default, and named destructuring from @mscode/api', async () => {
    const registeredCommands: string[] = [];
    const mockApi = {
      commands: {
        registerCommand: (id: string) => {
          registeredCommands.push(id);
          return { dispose: () => {} };
        },
      },
      window: { registerCustomTab: () => ({ dispose: () => {} }) },
      lsp: { registerServer: () => ({ dispose: () => {} }) },
    };

    const cjsBundle = `
      const { mscode } = require('@mscode/api');
      const apiDefault = require('@mscode/api').default;
      const { commands } = require('@mscode/api');
      exports.activate = function(ctx, apiArg) {
        if (!mscode || !mscode.window) throw new Error('missing destructured mscode');
        if (apiDefault !== apiArg) throw new Error('missing default interop');
        commands.registerCommand('test.destructured.ok');
        mscode.commands.registerCommand('test.mscode.ok');
      };
    `;

    const exportsObj = executeSandboxed(
      cjsBundle,
      mockApi,
      'ms-storage://extensions/interop.test/',
      'extensions/interop.test',
      'interop.test',
    );
    expect(typeof exportsObj.activate).toBe('function');
    await (exportsObj.activate as any)({ subscriptions: [] }, mockApi);
    expect(registeredCommands).toContain('test.destructured.ok');
    expect(registeredCommands).toContain('test.mscode.ok');
  });

  test('built cpp_mscode bundle activates in sandbox without missing runtime API error and registers clangd LSP + cpp-panel', async () => {
    expect(fsNode.existsSync(CPP_MSCODE_BUNDLE_PATH)).toBe(true);
    const bundleCode = fsNode.readFileSync(CPP_MSCODE_BUNDLE_PATH, 'utf-8');
    const cppManifest = JSON.parse(fsNode.readFileSync(CPP_MSCODE_MANIFEST_PATH, 'utf-8'));

    const liveApi = createMSCodeAPI('language-support.cpp');
    const originalRegisterServer = liveApi.lsp.registerServer;
    const lspRegistrations: Array<{ languages: string[]; command?: unknown }> = [];
    liveApi.lsp.registerServer = (languages: string[], config: any) => {
      lspRegistrations.push({ languages, command: config?.command });
      return originalRegisterServer(languages, config);
    };

    try {
      const exportsObj = executeSandboxed(
        bundleCode,
        liveApi,
        'ms-storage://extensions/language-support.cpp/',
        'extensions/language-support.cpp',
        'language-support.cpp',
      );
      expect(typeof exportsObj.activate).toBe('function');

      const subscriptions: Array<{ dispose: () => void }> = [];
      // Test legacy 1-arg call signature too (just context, resolving @mscode/api via require)
      await exportsObj.activate!({
        subscriptions,
        extensionId: 'language-support.cpp',
        extensionPath: 'ms-storage://extensions/language-support.cpp/',
        extension: {
          id: 'language-support.cpp',
          extensionPath: 'ms-storage://extensions/language-support.cpp/',
          manifestJSON: cppManifest,
          isActive: true,
        },
      });

      expect(lspRegistrations.length).toBe(1);
      expect(lspRegistrations[0].languages).toEqual(['c', 'cpp']);

      const panel = sidebarRegistry.getPanel('cpp-panel');
      expect(panel).toBeDefined();
      expect(panel!.sections.length).toBeGreaterThan(0);
      expect(panel!.header?.title).toBe('C/C++');
      const headerActions = Array.isArray(panel!.header?.actions) ? panel!.header!.actions : [];
      expect(headerActions.length).toBe(2);
      for (const act of headerActions) {
        expect(typeof act.label).toBe('string');
        expect(act.label!.length).toBeGreaterThan(0);
      }

      for (const sub of subscriptions) sub.dispose();
      await exportsObj.deactivate?.();
    } finally {
      sidebarRegistry.unregisterPanel('cpp-panel');
    }
  });

  test('parseJSONC handles escaped trailing backslashes, comments, BOM, and trailing commas', () => {
    const sample = `\uFEFF{
      // Path with even number of trailing backslashes before closing quote
      "winPath": "C:\\\\Users\\\\demo\\\\",
      /* block comment with "fake quotes" and */
      "escapedQuote": "hello \\"world\\"",
      "arr": [
        "one",
        "two",
      ],
      "nested": {
        "flag": true,
      },
    }`;
    const parsed = parseJSONC(sample);
    expect(parsed.winPath).toBe('C:\\Users\\demo\\');
    expect(parsed.escapedQuote).toBe('hello "world"');
    expect(parsed.arr).toEqual(['one', 'two']);
    expect(parsed.nested).toEqual({ flag: true });
  });

  test('resolveManifestNls avoids raw view.title fallback when manifest.nls.json is missing', () => {
    const raw = {
      id: 'cranonic.mscode-lamp',
      name: '%displayName%',
      displayName: '%displayName%',
      description: '%description%',
      contributes: {
        activityBar: [
          {
            id: 'lamp-panel',
            title: '%view.title%',
            icon: 'server',
          },
        ],
      },
    };

    const withoutNls = resolveManifestNls(raw, { defaultNls: {}, baseNls: {}, exactNls: {} });
    expect((withoutNls.contributes as any).activityBar[0].title).toBe('Mscode Lamp');
    expect(withoutNls.name).toBe('Mscode Lamp');

    const withNls = resolveManifestNls(raw, {
      defaultNls: {
        displayName: 'LAMP Stack',
        description: 'Apache/PHP/MySQL tools',
        'view.title': 'LAMP Server',
      },
      baseNls: {},
      exactNls: {},
    });
    expect((withNls.contributes as any).activityBar[0].title).toBe('LAMP Server');
    expect(withNls.displayName).toBe('LAMP Stack');
  });

  test('matchesActivationEvent supports implicit onView activation from contributes.activityBar', () => {
    expect(
      matchesActivationEvent(
        ['onLanguage:c', 'onLanguage:cpp'],
        'onView:cpp-panel',
        { activityBar: [{ id: 'cpp-panel', title: 'C/C++', icon: 'code' }] },
      ),
    ).toBe(true);

    expect(
      matchesActivationEvent(
        ['onLanguage:c'],
        'onView:other-panel',
        { activityBar: [{ id: 'cpp-panel', title: 'C/C++', icon: 'code' }] },
      ),
    ).toBe(false);
  });

  test('syncExtensionConfigurations serializes concurrent calls, resolves fallback view title, and preserves live panels', async () => {
    const origReadFile = hostFs.readFile;
    const origExists = hostFs.exists;

    const lampManifest = {
      id: 'cranonic.mscode-lamp',
      name: 'LAMP Stack',
      version: '1.0.0',
      contributes: {
        activityBar: [
          {
            id: 'lamp-panel',
            title: '%view.title%',
            icon: 'server',
            position: 'top',
          },
        ],
      },
    };

    (hostFs as any).exists = async (p: string) => {
      if (p.endsWith('extensions/cranonic.mscode-lamp/manifest.json')) return true;
      return false;
    };
    (hostFs as any).readFile = async (p: string) => {
      if (p.endsWith('extensions/cranonic.mscode-lamp/manifest.json')) {
        return JSON.stringify(lampManifest);
      }
      throw new Error(`Not found: ${p}`);
    };

    const extList = [
      {
        id: 'cranonic.mscode-lamp',
        name: 'LAMP Stack',
        version: '1.0.0',
        description: 'LAMP',
        storeDir: 'extensions/cranonic.mscode-lamp',
      },
    ];
    const activeRecords = {
      'cranonic.mscode-lamp': {
        state: 'installed-enabled' as const,
        installedFrom: 'extensions/cranonic.mscode-lamp',
        version: '1.0.0',
        installedAt: 1,
        updatedAt: 1,
      },
    };

    try {
      // 1. Concurrent config sync passes (simulating parallel startup / locale refresh)
      await Promise.all([
        syncExtensionConfigurations(extList as any, activeRecords, { silentL10n: true }),
        syncExtensionConfigurations(extList as any, activeRecords, { silentL10n: true }),
      ]);

      const abItem = useActivityBarStore.getState().topItems.find((i) => i.id === 'lamp-panel');
      expect(abItem).toBeDefined();
      expect(abItem!.label).toBe('LAMP Stack');

      // 2. Extension activates and populates live panel with React sections
      const api = createMSCodeAPI('cranonic.mscode-lamp');
      api.window.sidebar.registerPanel({
        activityBarId: 'lamp-panel',
        header: { title: 'LAMP Server' },
        sections: [{ id: 'lamp.services', title: 'Services', content: () => null }],
      });

      // 3. Subsequent config sync rescan must NOT overwrite or wipe the live panel
      await syncExtensionConfigurations(extList as any, activeRecords, { silentL10n: true });
      const livePanel = sidebarRegistry.getPanel('lamp-panel') as any;
      expect(livePanel).toBeDefined();
      expect(livePanel._ownerId).toBe('cranonic.mscode-lamp');
      expect(livePanel.header?.title).toBe('LAMP Server');
      expect(livePanel.sections.length).toBe(1);

      // 4. Disabling extension cleanly tears down activity bar & sidebar panel
      await syncExtensionConfigurations(
        extList as any,
        {
          'cranonic.mscode-lamp': {
            ...activeRecords['cranonic.mscode-lamp'],
            state: 'installed-disabled',
          },
        },
        { silentL10n: true },
      );
      expect(useActivityBarStore.getState().topItems.find((i) => i.id === 'lamp-panel')).toBeUndefined();
      expect(sidebarRegistry.getPanel('lamp-panel')).toBeUndefined();
    } finally {
      (hostFs as any).readFile = origReadFile;
      (hostFs as any).exists = origExists;
      sidebarRegistry.unregisterPanel('lamp-panel');
    }
  });
});
