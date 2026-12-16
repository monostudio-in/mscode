// src/core/bootstrap/tabRegistration.ts

import { tabRegistry } from '@/core/extensionAPI/registry/tabRegistry';

// ─── Import Core Views ───
import { MenuInspector } from '@/features/developer/components/MenuInspector/MenuInspector';
import { KeybindingsView } from '@/features/keybindings/KeybindingsView';
import { SettingsView } from '@/features/settings/SettingsView'; 
import { TermisPanel } from '@/features/termis/TermisPanel';
import { CodeEditor } from '@/features/editor';
import { DiffEditor } from '@/features/editor/components/DiffEditor/DiffEditor';
import { ExtensionDetailPage } from '@/features/extensions/detail/ExtensionDetailPage';
import { GitGraphView } from '@/features/git/components/GitGraphView';
import { BrowserView } from '@/features/browser/components/BrowserView';
import { customEditorRegistry, DEFAULT_TEXT_EDITOR_ID } from '@/core/extensionAPI/registry/editorRegistry';
import { installCustomEditorGlobal } from '@/core/extensionAPI/modules/window/customEditorAPI';
import { MarkdownBlockEditor } from '@/features/editor/custom/MarkdownBlockEditor';
import { SearchEditorView } from '@/features/search/SearchEditorView';

export function bootstrapTab() {
  
  // 1. Menu Page
  tabRegistry.registerTab('menus', MenuInspector);
  
  // 2. Core Editor Views
  tabRegistry.registerTab('code', CodeEditor);
  tabRegistry.registerTab('diff', DiffEditor);
  tabRegistry.registerTab('gitGraph', GitGraphView);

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
  
}