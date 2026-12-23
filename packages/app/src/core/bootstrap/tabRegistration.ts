// src/core/bootstrap/tabRegistration.ts
import { lazy } from 'react';
import { tabRegistry } from '@/core/extensionAPI/registry/tabRegistry';

// Keep primary code editor eager; lazy-load secondary views so cold start parses less JS
import { CodeEditor } from '@/features/editor';
import { customEditorRegistry, DEFAULT_TEXT_EDITOR_ID } from '@/core/extensionAPI/registry/editorRegistry';
import { installCustomEditorGlobal } from '@/core/extensionAPI/modules/window/customEditorAPI';

const MenuInspector = lazy(() =>
  import('@/features/developer/components/MenuInspector/MenuInspector').then((m) => ({
    default: m.MenuInspector,
  })),
);
const KeybindingsView = lazy(() =>
  import('@/features/keybindings/KeybindingsView').then((m) => ({
    default: m.KeybindingsView,
  })),
);
const SettingsView = lazy(() =>
  import('@/features/settings/SettingsView').then((m) => ({
    default: m.SettingsView,
  })),
);
const TermisPanel = lazy(() =>
  import('@/features/termis/TermisPanel').then((m) => ({
    default: m.TermisPanel,
  })),
);
const DiffEditor = lazy(() =>
  import('@/features/editor/components/DiffEditor/DiffEditor').then((m) => ({
    default: m.DiffEditor,
  })),
);
const ExtensionDetailPage = lazy(() =>
  import('@/features/extensions/detail/ExtensionDetailPage').then((m) => ({
    default: m.ExtensionDetailPage,
  })),
);
const GitGraphView = lazy(() =>
  import('@/features/git/components/GitGraphView').then((m) => ({
    default: m.GitGraphView,
  })),
);
const MergeEditorView = lazy(() =>
  import('@/features/git/ui/merge/MergeEditorView').then((m) => ({
    default: m.MergeEditorView,
  })),
);
const BrowserView = lazy(() =>
  import('@/features/browser/components/BrowserView').then((m) => ({
    default: m.BrowserView,
  })),
);
const MarkdownBlockEditor = lazy(() =>
  import('@/features/editor/custom/MarkdownBlockEditor').then((m) => ({
    default: m.MarkdownBlockEditor,
  })),
);
const SearchEditorView = lazy(() =>
  import('@/features/search/SearchEditorView').then((m) => ({
    default: m.SearchEditorView,
  })),
);
const ReleaseNotesTab = lazy(() =>
  import('@/features/about/ReleaseNotesTab').then((m) => ({
    default: m.ReleaseNotesTab,
  })),
);
const ThirdPartyNoticesTab = lazy(() =>
  import('@/features/about/ThirdPartyNoticesTab').then((m) => ({
    default: m.ThirdPartyNoticesTab,
  })),
);

export function bootstrapTab() {
  // 1. Menu Page
  tabRegistry.registerTab('menus', MenuInspector);

  // 2. Core Editor Views
  tabRegistry.registerTab('code', CodeEditor);
  tabRegistry.registerTab('diff', DiffEditor);
  tabRegistry.registerTab('gitGraph', GitGraphView);
  tabRegistry.registerTab('mergeEditor', MergeEditorView);

  // 2.5 Built-in Multi-Editor Switcher Providers
  customEditorRegistry.registerEditor({
    id: DEFAULT_TEXT_EDITOR_ID,
    displayName: 'Text Editor (default)',
    description: 'Standard Mono source code editor',
    icon: 'file-code',
    selector: ['*'],
    priority: 100,
    component: CodeEditor,
  });
  customEditorRegistry.registerEditor({
    id: 'mscode.markdownEditor',
    displayName: 'Markdown Editor',
    description: 'Live hybrid Markdown preview (cursor line shows raw Markdown)',
    icon: 'markdown',
    selector: ['.md', '.markdown', '.mdx', '*'],
    priority: 80,
    component: MarkdownBlockEditor,
  });
  customEditorRegistry.registerEditor({
    id: 'mscode.searchEditor',
    displayName: 'Search Editor',
    description: 'Interactive workspace search results with MonoEditor code cells',
    icon: 'search',
    selector: ['.code-search', '*'],
    priority: 75,
    component: SearchEditorView,
  });
  installCustomEditorGlobal();

  // 3. System Utility Views
  tabRegistry.registerTab('settings', SettingsView);
  tabRegistry.registerTab('keybindings', KeybindingsView);
  tabRegistry.registerTab('termis', TermisPanel);
  tabRegistry.registerTab('browser', BrowserView);

  // 4. Extension Management
  tabRegistry.registerTab('extension', ExtensionDetailPage);

  // 5. About & Release Documentation
  tabRegistry.registerTab('changelog', ReleaseNotesTab);
  tabRegistry.registerTab('thirdPartyNotices', ThirdPartyNoticesTab);
}

/** Prefetch heavy secondary tabs on idle after app ready so first open stays instant. */
export function prefetchSecondaryTabsIdle(): void {
  const run = () => {
    void import('@/features/settings/SettingsView');
    void import('@/features/search/SearchEditorView');
    void import('@/features/git/components/GitGraphView');
  };
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    (window as Window & { requestIdleCallback: (cb: () => void) => number }).requestIdleCallback(run);
  } else {
    setTimeout(run, 1500);
  }
}