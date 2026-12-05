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

const { editingProperties } = await import('@/features/settings/config/branchs/editor/parts/editingSettings');
const { defaultKeybindings } = await import('@/core/keybindings/defaultKeybindings');
const { useGitStore } = await import('@/features/git/store/gitStore');
const { StatusBar } = await import('@/features/statusbar/StatusBar');

describe('Explorer & Git Folder Icons, Sizing & Padding', () => {
  it('enables workbench.explorer.showFolderIcons by default', () => {
    const setting = workbenchSection.properties['workbench.explorer.showFolderIcons'];
    expect(setting).toBeDefined();
    expect(setting?.defaultValue).toBe(true);
  });

  it('provides explorer spacing, folder icon size (130%), tab gap, and editor tabSize (2) defaults', () => {
    expect(editingProperties['editor.tabSize']?.defaultValue).toBe(2);
    expect(workbenchSection.properties['workbench.explorer.folderIconSize']?.defaultValue).toBe(130);
    expect(workbenchSection.properties['workbench.explorer.fontSize']?.defaultValue).toBe(14.3);
    expect(workbenchSection.properties['workbench.explorer.rowHeight']?.defaultValue).toBe(38);
    expect(workbenchSection.properties['workbench.explorer.rowPaddingY']?.defaultValue).toBe(8);
    expect(workbenchSection.properties['workbench.explorer.indent']?.defaultValue).toBe(22);
    expect(workbenchSection.properties['workbench.editor.tabGap']?.defaultValue).toBe(0);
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

  it('scales FileIcon folder font size to 130% when scale={1.3} is passed and preserves 16px/default file icon', () => {
    const folderHtml = renderToStaticMarkup(
      <FileIcon name="components" isDir={true} isOpen={false} scale={1.3} />,
    );
    expect(folderHtml).toContain('font-size:130%');
    expect(folderHtml).toContain('width:20.8px');
    expect(folderHtml).toContain('height:20.8px');

    const fileHtml = renderToStaticMarkup(
      <FileIcon name="index.ts" isDir={false} />,
    );
    expect(fileHtml).toContain('font-size:135%');
  });

  it('uses 8px default vertical padding, 14.3px font size, Android touch-active styling, and ROW_HEIGHT=38 in FileTree styles', () => {
    expect(ROW_HEIGHT).toBe(38);
    const cssPath = resolve(
      import.meta.dir,
      '../src/features/explorer/components/FileTree/FileTree.css',
    );
    const css = readFileSync(cssPath, 'utf8');
    expect(css).toContain('padding: var(--ms-explorer-padding-y, 8px) 0;');
    expect(css).toContain('font-size: var(--ms-explorer-font-size, 14.3px);');
    expect(css).toContain('.ms-file-item.ms-touch-active');
  });

  it('defaults Git SCM change folders to collapsed and toggles expansion cleanly', () => {
    useGitStore.getState().replaceExpandedChangeFolders({});
    expect(useGitStore.getState().expandedChangeFolders).toEqual({});

    useGitStore.getState().setChangeFolderExpanded('src/components', true);
    expect(useGitStore.getState().expandedChangeFolders['src/components']).toBe(true);

    useGitStore.getState().setExpandedChangeFolders(['src/components', 'src/utils'], true);
    expect(useGitStore.getState().expandedChangeFolders['src/utils']).toBe(true);

    useGitStore.getState().setExpandedChangeFolders(['src/components'], false);
    expect(useGitStore.getState().expandedChangeFolders['src/components']).toBeUndefined();
  });

  it('binds F2 (and not F5) to workbench.action.renameActiveFile and preserves StatusBar editor focus', () => {
    const renameBindings = defaultKeybindings.filter(
      (kb) => kb.command === 'workbench.action.renameActiveFile',
    );
    expect(renameBindings.some((kb) => kb.key === 'f2')).toBe(true);
    expect(renameBindings.some((kb) => kb.key === 'f5')).toBe(false);

    useSettingsStore.setState({ settings: { ...useSettingsStore.getState().settings, 'workbench.statusBar.visible': true } });
    const statusHtml = renderToStaticMarkup(<StatusBar />);
    expect(statusHtml).toContain('data-mono-keep-focus="true"');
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

    // Non-core extension sidebar panel resets in memory to 'explorer'
    expect(useSidebarStore.getState().activePanel).toBe('explorer');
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

describe('Initial Sidebar & Explorer Selection', () => {
  it('defaults activePanel to explorer and registers matching activity bar and sidebar panel', async () => {
    const { DEFAULT_SIDEBAR_PANEL, useSidebarStore } = await import('@/store/sidebarStore');
    const { bootstrapExplorer } = await import('@/features/explorer/Explorer');
    const { useActivityBarStore } = await import('@/store/activityBarStore');
    const { sidebarRegistry } = await import('@/core/extensionAPI/registry/sidebarRegistry');

    expect(DEFAULT_SIDEBAR_PANEL).toBe('explorer');

    // Fresh store init (no persisted sidebar snapshot)
    localStorage.removeItem('ms-sidebar-snapshot');
    useSidebarStore.setState({
      state: 'expanded',
      lastActiveState: 'expanded',
      activePanel: DEFAULT_SIDEBAR_PANEL,
      initialized: false,
    });
    await useSidebarStore.getState().initSidebar();

    expect(useSidebarStore.getState().state).toBe('expanded');
    expect(useSidebarStore.getState().activePanel).toBe('explorer');
    expect(useSidebarStore.getState().initialized).toBe(true);

    // Clicking legacy 'files' normalizes to 'explorer' rather than leaving sidebar blank
    useSidebarStore.setState({ activePanel: 'search', state: 'expanded' });
    useSidebarStore.getState().clickActivityIcon('files');
    expect(useSidebarStore.getState().activePanel).toBe('explorer');

    bootstrapExplorer();
    const activePanel = useSidebarStore.getState().activePanel;
    const explorerActivity = useActivityBarStore
      .getState()
      .topItems.find((item) => item.id === activePanel && item.openSidebarContent);
    const explorerPanel = sidebarRegistry.getPanel(activePanel);

    expect(explorerActivity).toBeDefined();
    expect(explorerActivity?.id).toBe('explorer');
    expect(explorerPanel).toBeDefined();
    expect(explorerPanel?.activityBarId).toBe('explorer');
  });
});

describe('Save/Reload ViewState Sanitization, Explorer Active Effect & UI Session Persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    useEditorViewStateStore.setState({ currentWorkspacePath: null, viewStates: {} });
    useTabStore.getState().clearTabs();
  });

  it('strips cached content from clean disk files on save/hydration while preserving dirty drafts and untitled buffers', async () => {
    const { sanitizeViewStatesForPersistence } = await import(
      '@/features/editor/store/editorViewStateStore'
    );
    const { computeContentFingerprint } = await import('@/core/utils/contentFingerprint');

    const fp = computeContentFingerprint('console.log("saved");');
    const sanitized = sanitizeViewStatesForPersistence({
      '/ws/T.js': {
        content: 'console.log("saved");',
        isDirty: false,
        cursorLine: 14,
        cursorColumn: 7,
        scrollPos: 320,
        scrollLeft: 48,
        zoomFontSize: 19,
        baseContentFingerprint: fp,
      },
      '/ws/dirty.js': {
        content: 'const draft = 1;',
        isDirty: true,
        cursorLine: 2,
        cursorColumn: 5,
        baseContentFingerprint: computeContentFingerprint('const draft = 0;'),
      },
      'untitled-1': {
        content: 'scratchpad',
        isDirty: false,
      },
    });

    // Clean disk file must NOT persist stale content, but keeps cursor/scroll/zoom/fingerprint
    expect(sanitized['/ws/T.js']?.content).toBeUndefined();
    expect(sanitized['/ws/T.js']?.isDirty).toBe(false);
    expect(sanitized['/ws/T.js']?.cursorLine).toBe(14);
    expect(sanitized['/ws/T.js']?.cursorColumn).toBe(7);
    expect(sanitized['/ws/T.js']?.scrollPos).toBe(320);
    expect(sanitized['/ws/T.js']?.scrollLeft).toBe(48);
    expect(sanitized['/ws/T.js']?.zoomFontSize).toBe(19);
    expect(sanitized['/ws/T.js']?.baseContentFingerprint).toEqual(fp);

    // Dirty file and untitled buffer preserve content for hot-exit recovery
    expect(sanitized['/ws/dirty.js']?.content).toBe('const draft = 1;');
    expect(sanitized['/ws/dirty.js']?.isDirty).toBe(true);
    expect(sanitized['untitled-1']?.content).toBe('scratchpad');

    // Simulate legacy poisoned localStorage snapshot with stale content on a clean disk file
    localStorage.setItem(
      'ms-editor-view-state-snapshot',
      JSON.stringify({
        '/ws': {
          savedAt: Date.now() + 10_000,
          viewStates: {
            '/ws/T.js': {
              content: 'OLD STALE CONTENT',
              isDirty: false,
              cursorLine: 22,
              cursorColumn: 9,
              scrollPos: 410,
              scrollLeft: 24,
              zoomFontSize: 17,
            },
          },
        },
      }),
    );

    await useEditorViewStateStore.getState().initViewStates('/ws');
    const hydrated = useEditorViewStateStore.getState().viewStates['/ws/T.js'];
    expect(hydrated?.content).toBeUndefined();
    expect(hydrated?.isDirty).toBe(false);
    expect(hydrated?.cursorLine).toBe(22);
    expect(hydrated?.cursorColumn).toBe(9);
    expect(hydrated?.scrollPos).toBe(410);
    expect(hydrated?.scrollLeft).toBe(24);
    expect(hydrated?.zoomFontSize).toBe(17);
  });

  it('persists and restores editor cursor/selection/scroll/zoom, tab bar scroll, and explorer scroll across restart', async () => {
    const { useExplorerStore } = await import('@/features/explorer/store/exploreStore');

    // 1. Editor view state persistence round-trip
    useEditorViewStateStore.setState({ currentWorkspacePath: '/ws-persist', viewStates: {} });
    useEditorViewStateStore.getState().updateViewState('/ws-persist/app.ts', {
      content: 'saved text',
      isDirty: false,
      cursorLine: 42,
      cursorColumn: 12,
      selection: {
        startLineNumber: 42,
        startColumn: 4,
        endLineNumber: 42,
        endColumn: 12,
      },
      scrollPos: 980,
      scrollLeft: 64,
      zoomFontSize: 21,
    });
    await useEditorViewStateStore.getState().saveToStorage();

    // Simulate cold restart
    useEditorViewStateStore.setState({ currentWorkspacePath: null, viewStates: {} });
    await useEditorViewStateStore.getState().initViewStates('/ws-persist');
    const restoredEd = useEditorViewStateStore.getState().viewStates['/ws-persist/app.ts'];
    expect(restoredEd?.content).toBeUndefined();
    expect(restoredEd?.cursorLine).toBe(42);
    expect(restoredEd?.cursorColumn).toBe(12);
    expect(restoredEd?.selection?.startColumn).toBe(4);
    expect(restoredEd?.selection?.endColumn).toBe(12);
    expect(restoredEd?.scrollPos).toBe(980);
    expect(restoredEd?.scrollLeft).toBe(64);
    expect(restoredEd?.zoomFontSize).toBe(21);

    // 2. Tab bar horizontal scroll persistence round-trip
    useTabStore.setState({ currentWorkspacePath: '/ws-persist' });
    useTabStore.getState().setTabBarScrollLeft(275);
    useTabStore.getState().clearTabs();
    await useTabStore.getState().initTabs('/ws-persist');
    expect(useTabStore.getState().tabBarScrollLeft).toBe(275);

    // 3. Explorer vertical + horizontal scroll persistence round-trip
    useExplorerStore.setState({ workspacePath: '/ws-persist', workspaceName: 'ws-persist' });
    useExplorerStore.getState().setExplorerScroll(540, 18);
    useExplorerStore.setState({ explorerScrollTop: 0, explorerScrollLeft: 0 });
    await useExplorerStore.getState().setWorkspace('ws-persist', '/ws-persist');
    expect(useExplorerStore.getState().explorerScrollTop).toBe(540);
    expect(useExplorerStore.getState().explorerScrollLeft).toBe(18);
  });

  it('matches Explorer active/touch feedback to the Settings list scale + subtle neutral tint', () => {
    const cssPath = resolve(
      import.meta.dir,
      '../src/features/explorer/components/FileTree/FileTree.css',
    );
    const css = readFileSync(cssPath, 'utf8');
    expect(css).toContain('transform: scale(0.985);');
    expect(css).toContain(
      'background-color: color-mix(in srgb, var(--ms-text-main, #ffffff) 8%, var(--ms-bg-side, transparent)) !important;',
    );
    expect(css).not.toContain('box-shadow: inset 3px 0 0 var(--ms-accent);');
  });
});


