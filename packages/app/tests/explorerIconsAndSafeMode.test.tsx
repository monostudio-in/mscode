// packages/app/tests/explorerIconsAndSafeMode.test.tsx
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface TestGlobal {
  window?: Window & { __MS_SAFE_MODE__?: boolean; MsSafeModeNative?: unknown };
  document?: unknown;
  localStorage?: Storage;
}

const g = globalThis as unknown as TestGlobal;

// Ensure browser-like storage and minimal DOM globals exist in Bun test runner
if (typeof g.window === 'undefined') {
  g.window = globalThis as unknown as NonNullable<TestGlobal['window']>;
}
if (typeof g.document === 'undefined') {
  g.document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    getElementById: () => null,
    createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, style: {} }),
    head: { appendChild: () => {} },
    visibilityState: 'visible',
    documentElement: {
      setAttribute: () => {},
      getAttribute: () => null,
      dataset: {} as Record<string, string>,
      classList: { contains: () => false, add: () => {}, remove: () => {} },
    },
    body: { setAttribute: () => {}, style: {} },
  };
}
if (typeof g.localStorage === 'undefined') {
  const store = new Map<string, string>();
  g.localStorage = {
    get length() {
      return store.size;
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    getItem(k: string) {
      return store.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
    removeItem(k: string) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };
}

mock.module('virtual:optional-builtin-extensions', () => ({
  OPTIONAL_TS_BUILTIN: null,
  OPTIONAL_HTML_CSS_BUILTIN: null,
}));
mock.module('@/features/lsp/workers/tsLsp.worker.ts?worker', () => ({
  default: class MockWorker {},
}));
mock.module('@/features/lsp/workers/webLsp.worker.ts?worker', () => ({
  default: class MockWorker {},
}));

const { workbenchSection } = await import('@/features/settings/config/branchs/workbench/workbenchSettings');
const { parseJSONC } = await import('@/utils/jsoncUtils');
const { Collapsible } = await import('@/ui/components/Collapsible/Collapsible');
const { FileIcon } = await import('@/ui/components/FileIcon/DefaultIconTheme');
const { ROW_HEIGHT } = await import('@/features/explorer/components/FileTree/constant/constants');
const { AppErrorBoundary } = await import('@/ui/components/ErrorBoundary/ErrorBoundary');
const {
  clearBootPendingCount,
  detectEarlySafeModeSource,
  readBootPendingCount,
  setSafeModePendingFlag,
} = await import('@/core/services/storageService');
const {
  applySafeMode,
  enterSafeModeRuntime,
  isSafeModeActive,
  markBootSucceeded,
  resetSafeModeForTests,
  useSafeModeStore,
} = await import('@/core/services/safeModeService');
const { useTabStore } = await import('@/store/tabStore');
const { useEditorViewStateStore } = await import('@/features/editor/store/editorViewStateStore');
const { useSettingsStore } = await import('@/features/settings/store/settingsStore');
const { useSidebarStore } = await import('@/store/sidebarStore');
const { useExtensionStore } = await import('@/features/extensions/store/extensionStore');
const { ExtensionHost } = await import('@/features/extensions/services/extensionHost');

describe('Explorer & Git Folder Icons, Sizing & Padding', () => {
  it('enables workbench.explorer.showFolderIcons by default', () => {
    const setting = workbenchSection.properties['workbench.explorer.showFolderIcons'];
    expect(setting).toBeDefined();
    expect(setting?.defaultValue).toBe(true);
  });

  it('hides chevron icon when Collapsible hideIcon is true while preserving default visibility when false', () => {
    const htmlHidden = renderToStaticMarkup(
      <Collapsible title="src" hideIcon={true}>
        <div>child</div>
      </Collapsible>,
    );
    expect(htmlHidden).not.toContain('ms-collapsible-icon');

    const htmlShown = renderToStaticMarkup(
      <Collapsible title="src" hideIcon={false}>
        <div>child</div>
      </Collapsible>,
    );
    expect(htmlShown).toContain('ms-collapsible-icon');
  });

  it('scales FileIcon folder font size to 140% when scale={1.4} is passed and preserves 16px/default file icon', () => {
    const folderHtml = renderToStaticMarkup(
      <FileIcon name="components" isDir={true} isOpen={false} scale={1.4} />,
    );
    expect(folderHtml).toContain('font-size:140%');
    expect(folderHtml).toContain('width:22.4px');
    expect(folderHtml).toContain('height:22.4px');

    const fileHtml = renderToStaticMarkup(
      <FileIcon name="index.ts" isDir={false} />,
    );
    expect(fileHtml).toContain('font-size:135%');
  });

  it('uses 5px 0 padding, 14.3px font size, and synced ROW_HEIGHT=32 in FileTree styles', () => {
    expect(ROW_HEIGHT).toBe(32);
    const cssPath = resolve(
      import.meta.dir,
      '../src/features/explorer/components/FileTree/FileTree.css',
    );
    const css = readFileSync(cssPath, 'utf8');
    expect(css).toContain('padding: 5px 0;');
    expect(css).toContain('font-size: 14.3px;');
  });
});

describe('JSONC & Settings Crash Resilience', () => {
  it('parseJSONC returns plain objects safely for arrays, primitives, and invalid JSON', () => {
    expect(parseJSONC('null')).toEqual({});
    expect(parseJSONC('[1, 2, 3]')).toEqual({});
    expect(parseJSONC('"hello"')).toEqual({});
    expect(parseJSONC('42')).toEqual({});
    expect(parseJSONC('{ invalid json')).toEqual({});
    expect(parseJSONC('{\n // comment\n "workbench.theme": "dracula",\n}')).toEqual({
      'workbench.theme': 'dracula',
    });
  });

  it('AppErrorBoundary renders non-destructive Safe Mode recovery screen when child throws', () => {
    const err = new Error('Simulated crash in Settings page mode');
    const derived = AppErrorBoundary.getDerivedStateFromError(err);
    expect(derived.hasError).toBe(true);
    expect(derived.error).toBe(err);

    const eb = new AppErrorBoundary({ children: null });
    eb.state = {
      hasError: true,
      error: err,
      componentStack: '\n at SettingsView',
      showDetails: true,
    };
    const html = renderToStaticMarkup(eb.render() as React.ReactElement);
    expect(html).toContain('Recovery Mode');
    expect(html).toContain('Open in Safe Mode');
    expect(html).toContain('Your settings, keybindings, project files, and unsaved edits remain safely preserved.');
    expect(html).toContain('Simulated crash in Settings page mode');
  });
});

describe('Non-Destructive Safe Mode & Crash-Loop Detection', () => {
  beforeEach(() => {
    localStorage.clear();
    if (typeof g.window !== 'undefined') {
      delete g.window.__MS_SAFE_MODE__;
      delete g.window.MsSafeModeNative;
    }
    resetSafeModeForTests();
    useTabStore.getState().clearTabs();
    useEditorViewStateStore.setState({ viewStates: {} });
  });

  it('detects boot crash loop when bootPendingCount >= 2 and clears cleanly on markBootSucceeded', () => {
    localStorage.setItem('mscode.bootPendingCount', '2');
    expect(readBootPendingCount()).toBe(2);
    expect(detectEarlySafeModeSource()).toBe('crash-loop');

    markBootSucceeded();
    expect(readBootPendingCount()).toBe(0);
    expect(detectEarlySafeModeSource()).toBeNull();
  });

  it('detects manual localStorage Safe Mode flag and preserves user settings & dirty edits', async () => {
    setSafeModePendingFlag(true);
    expect(detectEarlySafeModeSource()).toBe('shortcut');

    // Populate user settings, devtool state, dirty file buffer, and extension sidebar panel
    useSettingsStore.setState({
      userOverrides: { 'editor.fontSize': 18, 'workbench.settings.layout': 'paginated' },
    });
    localStorage.setItem('mscode-extensions-v2', JSON.stringify({ state: { records: {} } }));
    localStorage.setItem('suger-panel-state', '{"broken":true}');
    useSidebarStore.setState({ activePanel: 'custom.extension.panel' });

    useTabStore.setState({
      tabs: [{ id: '/ws/broken.ts', type: 'code', title: 'broken.ts', filePath: '/ws/broken.ts' }],
      activeTabId: '/ws/broken.ts',
      recentTabIds: ['/ws/broken.ts'],
    });
    useEditorViewStateStore.setState({
      viewStates: {
        '/ws/broken.ts': {
          cursorLine: 1,
          cursorCol: 1,
          scrollTop: 0,
          foldedLines: [],
          content: 'const unsaved = true;',
          isDirty: true,
        },
      },
    });

    const dirtyItems = await applySafeMode('/ws', 'shortcut');

    // Open tabs closed safely
    expect(useTabStore.getState().tabs).toEqual([]);
    // Dirty edits still preserved in viewStates and reported in dirtyItems
    expect(dirtyItems.length).toBe(1);
    expect(dirtyItems[0]?.filePath).toBe('/ws/broken.ts');
    expect(useEditorViewStateStore.getState().viewStates['/ws/broken.ts']?.content).toBe('const unsaved = true;');
    expect(useEditorViewStateStore.getState().viewStates['/ws/broken.ts']?.isDirty).toBe(true);

    // User settings & extension records preserved; only transient suger devtool key cleared
    expect(useSettingsStore.getState().userOverrides['editor.fontSize']).toBe(18);
    expect(localStorage.getItem('mscode-extensions-v2')).not.toBeNull();
    expect(localStorage.getItem('suger-panel-state')).toBeNull();

    // Non-core extension sidebar panel resets in memory to 'files'
    expect(useSidebarStore.getState().activePanel).toBe('files');
    expect(useSafeModeStore.getState().active).toBe(true);
    expect(useSafeModeStore.getState().extensionsSuspended).toBe(true);
    clearBootPendingCount();
  });

  it('suspends ExtensionHost activation and wakeUpByEvent when Safe Mode is active', async () => {
    enterSafeModeRuntime('crash-loop');
    expect(isSafeModeActive()).toBe(true);

    let initCalled = false;
    let activateCalled = false;
    const origInit = ExtensionHost.initAllEnabledExtensions;
    const origActivate = ExtensionHost.activateExtension;
    ExtensionHost.initAllEnabledExtensions = async () => {
      initCalled = true;
    };
    ExtensionHost.activateExtension = async () => {
      activateCalled = true;
    };

    try {
      useExtensionStore.setState({
        allExtensions: [
          {
            id: 'test.ext',
            name: 'Test Ext',
            version: '1.0.0',
            publisher: 'test',
            description: '',
            downloads: 0,
            rating: 0,
            storeDir: 'store/test.ext',
            activates: ['onCommand:test.run'],
          } as unknown as import('@/features/extensions/types').ExtensionMetadata,
        ],
        records: {
          'test.ext': {
            state: 'installed-enabled',
            installedAt: Date.now(),
            version: '1.0.0',
            installedFrom: 'store/test.ext',
          },
        },
      });

      await useExtensionStore.getState().wakeUpByEvent('onCommand:test.run');
      expect(activateCalled).toBe(false);

      // Reset allExtensions to exercise initExtensions()
      useExtensionStore.setState({ allExtensions: [] });
      await useExtensionStore.getState().initExtensions();
      expect(initCalled).toBe(false);
    } finally {
      ExtensionHost.initAllEnabledExtensions = origInit;
      ExtensionHost.activateExtension = origActivate;
    }
  });
});
