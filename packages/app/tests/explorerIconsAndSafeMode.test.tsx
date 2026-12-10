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
  OPTIONAL_CPP_BUILTIN: null,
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

  it('uses 8px default vertical padding, 14.3px font size, centralized Android touch-active styling, and ROW_HEIGHT=38 in FileTree styles', () => {
    expect(ROW_HEIGHT).toBe(38);
    const cssPath = resolve(
      import.meta.dir,
      '../src/features/explorer/components/FileTree/FileTree.css',
    );
    const css = readFileSync(cssPath, 'utf8');
    expect(css).toContain('padding: var(--ms-explorer-padding-y, 8px) 0;');
    expect(css).toContain('font-size: var(--ms-explorer-font-size, 14.3px);');
    expect(css).not.toContain('.ms-file-item:hover');

    const touchCssPath = resolve(import.meta.dir, '../src/core/theme/touchEffects.css');
    const touchCss = readFileSync(touchCssPath, 'utf8');
    expect(touchCss).toContain('.ms-touch-item.ms-touch-active');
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

  it('centralizes Android touch feedback in touchEffects.css with 4 selectable modes and zero hover across all 6 lists', async () => {
    const touchCss = readFileSync(
      resolve(import.meta.dir, '../src/core/theme/touchEffects.css'),
      'utf8',
    );
    expect(touchCss).toContain('transform: scale(var(--ms-touch-scale, 0.985));');
    expect(touchCss).toContain("data-touch-effect='android'");
    expect(touchCss).toContain("data-touch-effect='ripple'");
    expect(touchCss).toContain("data-touch-effect='highlight'");
    expect(touchCss).toContain("data-touch-effect='bounce'");

    const { workbenchSection } = await import(
      '@/features/settings/config/branchs/workbench/workbenchSettings'
    );
    const touchSetting = workbenchSection.properties['workbench.list.touchEffect'];
    expect(touchSetting?.defaultValue).toBe('android');
    expect(touchSetting?.options?.map((o: any) => o.value)).toEqual([
      'android',
      'ripple',
      'highlight',
      'bounce',
    ]);

    // Verify zero sticky :hover rules on list rows across all 6 list surfaces
    const noHoverChecks: Array<[string, string]> = [
      ['../src/features/settings/components/SettingItem.css', '.ms-settings-item:hover'],
      ['../src/ui/components/ContextMenu/ContextMenu.css', '.ms-context-menu-item:hover'],
      ['../src/features/explorer/components/FileTree/FileTree.css', '.ms-file-item:hover'],
      ['../src/features/extensions/ExtensionsPanel.css', '.ms-ext-card:hover'],
      ['../src/ui/components/FilePicker/FilePicker.css', '.ms-filepicker-item:hover'],
      ['../src/ui/components/Notification/Notification.css', '.ms-notif-header:hover'],
    ];
    for (const [relPath, forbiddenHover] of noHoverChecks) {
      const css = readFileSync(resolve(import.meta.dir, relPath), 'utf8');
      expect(css).not.toContain(forbiddenHover);
    }

    // Verify all 6 list components reuse the centralized `.ms-touch-item` class
    const touchClassChecks = [
      '../src/features/settings/components/SettingItem.tsx',
      '../src/ui/components/ContextMenu/ContextMenu.tsx',
      '../src/features/explorer/components/FileTree/components/TreeNode.tsx',
      '../src/features/extensions/components/ExtensionCard.tsx',
      '../src/ui/components/FilePicker/FilePickerList.tsx',
      '../src/ui/components/Notification/NotificationUI.tsx',
    ];
    for (const relPath of touchClassChecks) {
      const tsx = readFileSync(resolve(import.meta.dir, relPath), 'utf8');
      expect(tsx).toContain('ms-touch-item');
    }
  });
});

describe('Context Menu Default, Fold Persistence, Status Bar Overhaul, Status Hub & Explorer Suggestions', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('registers contextMenu itemHeight=40 and all session, statusBar, topBar, and explorer input settings', async () => {
    const { workbenchSection } = await import(
      '@/features/settings/config/branchs/workbench/workbenchSettings'
    );
    const props = workbenchSection.properties;

    expect(props['workbench.contextMenu.itemHeight']?.defaultValue).toBe(40);
    expect(props['workbench.session.restoreEditorFolds']?.defaultValue).toBe(true);
    expect(props['workbench.session.restoreEditorCursor']?.defaultValue).toBe(true);
    expect(props['workbench.session.restoreEditorScroll']?.defaultValue).toBe(true);
    expect(props['workbench.session.restoreEditorZoom']?.defaultValue).toBe(true);
    expect(props['workbench.session.restoreTabScroll']?.defaultValue).toBe(true);
    expect(props['workbench.session.restoreExplorerScroll']?.defaultValue).toBe(true);
    expect(props['workbench.session.restoreExpandedFolders']?.defaultValue).toBe(true);

    expect(props['workbench.statusBar.height']?.defaultValue).toBe(24);
    expect(props['workbench.statusBar.backgroundMode']?.defaultValue).toBe('auto');
    expect(props['workbench.statusBar.foregroundMode']?.defaultValue).toBe('auto');
    expect(props['workbench.statusBar.position']?.enum).toEqual(['bottom', 'top', 'left', 'right']);
    expect(props['workbench.statusBar.split']?.defaultValue).toBe('noSplit');
    expect(props['workbench.statusBar.split']?.enum).toEqual(['noSplit', 'top', 'left', 'right']);
    expect(props['workbench.statusBar.items.notifications']?.defaultValue).toBe(true);
    expect(props['workbench.statusBar.customItems']?.defaultValue).toEqual([]);

    const topBarDefaults = props['workbench.topBar.actions']?.defaultValue as Array<{ id?: string; command?: string }>;
    expect(topBarDefaults.some((a) => a.command === 'workbench.action.editor.changeLanguageMode')).toBe(true);
    expect(topBarDefaults.some((a) => a.command === 'workbench.action.openStatusHub')).toBe(true);

    expect(props['workbench.explorer.inputMode']?.defaultValue).toBe('inline');
    expect(props['workbench.explorer.inputSuggestions.enabled']?.defaultValue).toBe(true);
    expect(props['workbench.explorer.inputSuggestions.style']?.defaultValue).toBe('both');
  });

  it('persists and restores editor folded lines (collapsedLines) across restarts', async () => {
    useEditorViewStateStore.setState({ currentWorkspacePath: '/ws-folds', viewStates: {} });
    useEditorViewStateStore.getState().updateViewState('/ws-folds/main.ts', {
      isDirty: false,
      cursorLine: 10,
      cursorColumn: 3,
      collapsedLines: [4, 18, 42],
    });
    await useEditorViewStateStore.getState().saveToStorage();

    useEditorViewStateStore.setState({ currentWorkspacePath: null, viewStates: {} });
    await useEditorViewStateStore.getState().initViewStates('/ws-folds');
    expect(useEditorViewStateStore.getState().viewStates['/ws-folds/main.ts']?.collapsedLines).toEqual([
      4, 18, 42,
    ]);
  });

  it('partitions split status bar items accurately, filters item toggles, resolves custom commands, and hides overflowing items', async () => {
    const {
      computeOverflowSplit,
      filterVisibleStatusBarItems,
      partitionStatusBarItems,
      resolveCustomStatusBarItems,
    } = await import('@/features/statusbar/utils/statusBarLayout');

    const executed: string[] = [];
    const customItems = resolveCustomStatusBarItems(
      [
        {
          id: 'fmt',
          label: 'Prettier',
          icon: 'check',
          command: 'editor.action.formatDocument',
          alignment: 'right',
        },
      ],
      (cmd) => executed.push(cmd),
    );
    expect(customItems).toHaveLength(1);
    customItems[0]!.onClick?.();
    expect(executed).toEqual(['editor.action.formatDocument']);

    const mockItems = [
      { id: 'git.branch', alignment: 'left' as const, priority: 10050, label: 'main' },
      { id: 'problems-error', alignment: 'left' as const, priority: 10000, label: '2' },
      { id: 'cursor-pos', alignment: 'right' as const, priority: 100, label: 'Ln 32, Col 6' },
      { id: 'indent', alignment: 'right' as const, priority: 80, label: 'Spc: 2' },
      { id: 'encoding', alignment: 'right' as const, priority: 70, label: 'UTF-8' },
      { id: 'eol', alignment: 'right' as const, priority: 60, label: 'CRLF' },
      { id: 'quick-keyboard', alignment: 'right' as const, priority: 45, icon: 'keyboard' },
      { id: 'lsp-status', alignment: 'right' as const, priority: 55, label: '{js}' },
      { id: 'ext.golive', alignment: 'right' as const, priority: 40, label: 'Go Live' },
      { id: 'notif-bell', alignment: 'right' as const, priority: 1000, pinned: true, icon: 'bell' },
      ...customItems,
    ];

    // Toggle off notifications via settings
    const filtered = filterVisibleStatusBarItems(
      mockItems,
      { 'workbench.statusBar.items.notifications': false },
      () => true,
    );
    expect(filtered.some((i) => i.id === 'notif-bell')).toBe(false);

    // Split mode moves ONLY basic options to splitItems, leaving left + extensions + custom on primary
    const split = partitionStatusBarItems(filtered, 'top');
    expect(split.splitItems.map((i) => i.id)).toEqual([
      'quick-keyboard',
      'eol',
      'encoding',
      'indent',
      'cursor-pos',
    ]);
    expect(split.primaryLeft.map((i) => i.id)).toEqual(['git.branch', 'problems-error']);
    expect(split.primaryRight.map((i) => i.id)).toEqual(['lsp-status', 'ext.golive', 'custom.fmt']);

    // Overflow split: total = 240px, available = 150px, more button = 40px -> budget = 110px
    const overflow = computeOverflowSplit([60, 50, 70, 60], 150, 40, [false, false, false, false]);
    expect(overflow.visibleIndices).toEqual([0, 1]);
    expect(overflow.overflowIndices).toEqual([2, 3]);

    // When everything fits, no overflow indices are returned
    const fitsAll = computeOverflowSplit([40, 40, 40], 200, 40);
    expect(fitsAll.visibleIndices).toEqual([0, 1, 2]);
    expect(fitsAll.overflowIndices).toEqual([]);
  });

  it('renders StatusHubModal with Git first, Problems & Terminal strip, Metro tiles, and zero horizontal overflow even when status bar is hidden', async () => {
    const { StatusHubModal } = await import('@/features/statusbar/StatusHubModal');
    const { useStatusHubStore } = await import('@/features/statusbar/store/statusHubStore');
    const { useStatusBarStore } = await import('@/features/statusbar/store/statusBarStore');

    const mockItems = {
      'git.branch': { id: 'git.branch', alignment: 'left' as const, priority: 10050, icon: 'git-branch', label: 'main' },
      'problems-error': { id: 'problems-error', alignment: 'left' as const, priority: 10000, icon: 'error', label: '3' },
      'problems-warn': { id: 'problems-warn', alignment: 'left' as const, priority: 9990, icon: 'warning', label: '1' },
      'cursor-pos': { id: 'cursor-pos', alignment: 'right' as const, priority: 100, label: 'Ln 14, Col 2' },
      'lang-mode': { id: 'lang-mode', alignment: 'right' as const, priority: 50, label: 'typescript' },
    };

    useSettingsStore.setState((s) => ({
      settings: { ...s.settings, 'workbench.statusBar.visible': false },
    }));
    useStatusBarStore.setState({ items: mockItems });
    useStatusHubStore.getState().open();
    expect(useStatusHubStore.getState().isOpen).toBe(true);

    const html = renderToStaticMarkup(
      React.createElement(StatusHubModal, {
        forceOpen: useStatusHubStore.getState().isOpen,
        itemsOverride: useStatusBarStore.getState().items,
      }),
    );
    expect(html).toContain('ms-status-hub-sheet');
    expect(html).toContain('main');
    expect(html).toContain('Terminal');
    expect(html).toContain('Ln 14, Col 2');
    expect(html).toContain('typescript');
    // Git section must appear before Diagnostics & Terminal, which appears before Metro grid
    expect(html.indexOf('ms-status-hub-git-row')).toBeLessThan(html.indexOf('ms-status-hub-priority-grid'));
    expect(html.indexOf('ms-status-hub-priority-grid')).toBeLessThan(html.indexOf('ms-status-hub-metro-grid'));

    const hubCss = readFileSync(
      resolve(import.meta.dir, '../src/features/statusbar/StatusHubModal.css'),
      'utf8',
    );
    expect(hubCss).toContain('overflow-y: auto;');
    expect(hubCss).toContain('overflow-x: hidden;');
    useStatusHubStore.getState().close();
    expect(useStatusHubStore.getState().isOpen).toBe(false);
  });

  it('computes memory-bounded Explorer suggestions with sibling extensions, path segments, rename swaps, and ghost text', async () => {
    const {
      clearExplorerSuggestionCache,
      computeExplorerSuggestions,
      computeGhostSuffix,
      getExplorerSuggestionCacheSize,
      setCachedShallowDir,
    } = await import('@/features/explorer/utils/explorerInputSuggestions');

    const loadedDirEntries = {
      '/proj': [
        { path: '/proj/components', isDirectory: true },
        { path: '/proj/index.tsx', isDirectory: false },
        { path: '/proj/App.tsx', isDirectory: false },
        { path: '/proj/App.css', isDirectory: false },
      ],
      '/proj/components': [
        { path: '/proj/components/Button.tsx', isDirectory: false },
        { path: '/proj/components/Card.tsx', isDirectory: false },
      ],
    };

    // 1. Sibling extension inference on New File
    const fileSugs = computeExplorerSuggestions({
      query: 'Header',
      kind: 'newFile',
      parentPath: '/proj',
      loadedDirEntries,
    });
    expect(fileSugs.some((s) => s.insertText === 'Header.tsx')).toBe(true);
    expect(computeGhostSuffix('Header', 'Header.tsx')).toBe('.tsx');

    // 2. Path segment suggestion into existing folder
    const pathSugs = computeExplorerSuggestions({
      query: 'comp',
      kind: 'newFile',
      parentPath: '/proj',
      loadedDirEntries,
    });
    expect(pathSugs[0]?.insertText).toBe('components/');
    expect(computeGhostSuffix('comp', pathSugs[0]?.insertText)).toBe('onents/');

    // 3. Rename mode suggests extension swaps and excludes unchanged name
    const renameSugs = computeExplorerSuggestions({
      query: 'App.',
      kind: 'rename',
      parentPath: '/proj',
      initialValue: 'App.tsx',
      loadedDirEntries,
    });
    expect(renameSugs.some((s) => s.insertText === 'App.ts')).toBe(true);
    expect(renameSugs.some((s) => s.insertText === 'App.tsx')).toBe(false);

    // 4. Bounded LRU cache caps memory strictly at 20 directories
    clearExplorerSuggestionCache();
    for (let i = 0; i < 30; i++) {
      setCachedShallowDir(`/proj/dir-${i}`, [{ path: `/proj/dir-${i}/a.ts`, isDirectory: false }]);
    }
    expect(getExplorerSuggestionCacheSize()).toBeLessThanOrEqual(20);
  });

  it('keeps notification bell fixed at far right, sizes left side to content, and uses dark/light non-blue status bar theme colors', async () => {
    const { partitionStatusBarItems } = await import('@/features/statusbar/utils/statusBarLayout');
    const { mscodeDarkTheme } = await import('@/core/theme/themes/mscode-dark');
    const { mscodeLightTheme } = await import('@/core/theme/themes/mscode-light');

    const items = [
      { id: 'notif-bell', alignment: 'right' as const, priority: 1000, pinned: true, icon: 'bell' },
      { id: 'cursor-pos', alignment: 'right' as const, priority: 100, label: 'Ln 1, Col 1' },
      { id: 'indent', alignment: 'right' as const, priority: 80, label: 'Spc: 2' },
      { id: 'problems-error', alignment: 'left' as const, priority: 10000, label: '0' },
    ];

    const res = partitionStatusBarItems(items, 'noSplit');
    expect(res.primaryRight.map((i) => i.id)).toEqual(['cursor-pos', 'indent', 'notif-bell']);

    const sbCss = readFileSync(
      resolve(import.meta.dir, '../src/features/statusbar/StatusBar.css'),
      'utf8',
    );
    expect(sbCss).toContain('--ms-status-bar-bg');
    expect(sbCss).toContain('--ms-statusbar-bar-bg');
    expect(sbCss).toContain('--ms-statusbar-bg');
    expect(sbCss).toContain('.ms-statusbar-side-wrapper.align-left.is-horizontal {\n  flex: 0 1 auto;');
    expect(sbCss).toContain('.ms-statusbar-pinned-group');

    expect(mscodeDarkTheme.uiColors['ms-statusbar-bar-bg']).toBe('#252526');
    expect(mscodeDarkTheme.uiColors['ms-statusbar-bar-fg']).toBe('#cccccc');
    expect(mscodeLightTheme.uiColors['ms-statusbar-bar-bg']).toBe('#f3f3f3');
    expect(mscodeLightTheme.uiColors['ms-statusbar-bar-fg']).toBe('#333333');
  });
});



