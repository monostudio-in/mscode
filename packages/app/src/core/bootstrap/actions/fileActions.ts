// src/core/bootstrap/actions/fileActions.ts
// Save, New File, Rename File
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useTabStore } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { isUntitledPath, saveTabById, saveAllDirtyTabs } from '@/core/services/fileSaveService';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { handleLanguageClick } from '@/features/statusbar/items/language';
import { useStatusHubStore } from '@/features/statusbar/store/statusHubStore';
import { usePaletteStore } from '@/store/paletteStore';
import { customEditorRegistry, DEFAULT_TEXT_EDITOR_ID } from '@/core/extensionAPI/registry/editorRegistry';
import { t } from '@/core/l10n';

let isSavingActiveFile = false;

export function registerFileActions(): void {
  commands.registerCommand(
    'workbench.action.files.save',
    async () => {
      if (isSavingActiveFile) return;
      isSavingActiveFile = true;
      try {
        const { activeTabId } = useTabStore.getState();
        if (!activeTabId) return;
        await saveTabById(activeTabId, { isAutoSave: false });
      } finally {
        isSavingActiveFile = false;
      }
    },
    { title: 'Save File', category: 'File', icon: 'save', shortcut: 'Ctrl+S' },
  );

  commands.registerCommand(
    'workbench.action.files.saveAll',
    async () => {
      await saveAllDirtyTabs(undefined, { isAutoSave: false });
    },
    { title: 'Save All Files', category: 'File', icon: 'save-all' },
  );

  commands.registerCommand(
    'workbench.action.renameActiveFile',
    () => {
      const { tabs, activeTabId } = useTabStore.getState();
      const active = tabs.find(t => t.id === activeTabId);
      if (active && isUntitledPath(active.filePath)) {
        void saveTabById(active.id, { isAutoSave: false });
        return;
      }
      window.dispatchEvent(new CustomEvent('ms-open-rename-modal'));
    },
    { title: 'File: Rename Active File', category: 'File', icon: 'edit' },
  );

  commands.registerCommand(
    'workbench.action.compareActiveFile',
    async () => {
      const { useCompareModalStore } = await import('@/features/compare/compareModalStore');
      useCompareModalStore.getState().openForActiveFile();
    },
    { title: 'Compare: Compare Active File...', category: 'File', icon: 'files' },
  );

  commands.registerCommand(
    'workbench.action.files.newUntitledFile',
    () => {
      const { tabs, addTab } = useTabStore.getState();
      // Human-facing number: next free Untitled-N among open tabs
      let counter = 1;
      while (tabs.some(t => t.title === `Untitled-${counter}`)) counter++;
      // Unique id every time so we never reuse a stale viewState / Monaco model
      // from a previously closed untitled buffer.
      const tabId = `untitled-${counter}-${Date.now()}`;

      // Seed an empty buffer BEFORE the editor mounts (prevents "old code" flash)
      useEditorViewStateStore.getState().updateViewState(tabId, {
        content: '',
        isDirty: false,
      });

      addTab({
        id: tabId,
        type: 'code',
        title: `Untitled-${counter}`,
        filePath: tabId,
        icon: 'new-file',
      });
    },
    { title: 'New File', category: 'File', icon: 'new-file', shortcut: 'Ctrl+N' },
  );

  commands.registerCommand(
    'workbench.actions.view.problems',
    () => {
      useTermisStore.getState().setActiveView('problems');
    },
    { title: 'View: Focus on Problems View', category: 'View' },
  );

  commands.registerCommand(
    'workbench.action.editor.changeLanguageMode',
    () => {
      const activeEditor = useActiveEditorStore.getState().activeEditor;
      if (activeEditor) {
        handleLanguageClick(activeEditor as any);
      }
    },
    { title: 'Syntax Highlight: Change Language Mode', category: 'Editor', icon: 'symbol-color' },
  );

  commands.registerCommand(
    'workbench.action.openStatusHub',
    () => {
      useStatusHubStore.getState().open();
    },
    { title: 'Status: Open Status Hub', category: 'View', icon: 'pulse' },
  );

  const openEditorSwitcher = (targetTabId?: string) => {
    const { tabs, activeTabId, updateTab } = useTabStore.getState();
    const resolvedId = targetTabId ?? activeTabId;
    const tab = tabs.find((entry) => entry.id === resolvedId);
    if (!tab) return;

    const editors = customEditorRegistry.listEditorsForFile(tab.filePath || tab.title);
    if (editors.length === 0) return;

    const currentId = tab.customEditorId || DEFAULT_TEXT_EDITOR_ID;
    usePaletteStore.getState().openQuickPick(
      t('Select Editor for "{0}"', tab.title),
      editors.map((ed) => ({
        id: ed.id,
        label: ed.displayName,
        description: ed.id === currentId ? t('Active') : ed.description,
        leftIcon: ed.icon || 'file-code',
      })),
      (selected) => {
        if (!selected) return;
        const nextTitle =
          selected.id === 'mscode.searchEditor' && tab.title.startsWith('Untitled-')
            ? 'Search Editor'
            : tab.title;
        updateTab(tab.id, {
          customEditorId: selected.id,
          title: nextTitle,
          icon:
            selected.id === 'mscode.searchEditor'
              ? 'search'
              : selected.id === 'mscode.markdownEditor'
                ? 'markdown'
                : tab.icon,
        });
      },
    );
  };

  commands.registerCommand(
    'workbench.action.reopenWith',
    (targetTabId?: string) => openEditorSwitcher(typeof targetTabId === 'string' ? targetTabId : undefined),
    { title: 'View: Reopen Editor With...', category: 'View', icon: 'symbol-misc' },
  );

  commands.registerCommand(
    'workbench.action.editor.selectEditor',
    (targetTabId?: string) => openEditorSwitcher(typeof targetTabId === 'string' ? targetTabId : undefined),
    { title: 'Select an Editor', category: 'View', icon: 'symbol-misc' },
  );

  commands.registerCommand(
    'search.action.openNewEditor',
    () => {
      const { tabs, addTab } = useTabStore.getState();
      let counter = 1;
      while (tabs.some((tab) => tab.title === `Search-${counter}`)) counter++;
      const tabId = `search-editor-${counter}-${Date.now()}`;
      addTab({
        id: tabId,
        type: 'code',
        customEditorId: 'mscode.searchEditor',
        title: `Search-${counter}`,
        filePath: `mscode://search/${tabId}.code-search`,
        icon: 'search',
      });
    },
    { title: 'Search Editor: Open New Search Editor', category: 'Search', icon: 'search' },
  );

  commands.registerCommand(
    'workbench.action.openFile',
    async (rawPath?: string) => {
      if (typeof rawPath !== 'string' || !rawPath.trim()) return;
      let resolved = rawPath.trim().replace(/\\/g, '/');
      const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(resolved);
      if (!hasScheme && !resolved.startsWith('/')) {
        const { useExplorerStore } = await import('@/features/explorer/store/exploreStore');
        const ws = useExplorerStore.getState().workspacePath || '';
        if (ws) {
          resolved = `${ws.replace(/\/+$/, '')}/${resolved.replace(/^\/+/, '')}`;
        }
      }
      const title = resolved.split('/').pop() || resolved;
      useTabStore.getState().addTab({
        id: resolved,
        type: 'code',
        title,
        filePath: resolved,
      });
    },
    { title: 'File: Open File', category: 'File', icon: 'file' },
  );

  // Live editor font zoom (Ctrl+= / Ctrl++ / Ctrl+- / Ctrl+0)
  const adjustEditorFontSize = async (delta: number | 'reset') => {
    const { useSettingsStore } = await import('@/features/settings/store/settingsStore');
    const st = useSettingsStore.getState();
    const curRaw = Number(st.settings['editor.fontSize']);
    const cur = Number.isFinite(curRaw) && curRaw > 0 ? curRaw : 14;
    const next = delta === 'reset' ? 14 : Math.max(6, Math.min(72, Math.round(cur + delta)));
    st.updateSetting('editor.fontSize', next);
  };

  commands.registerCommand(
    'editor.action.fontZoomIn',
    () => { void adjustEditorFontSize(1); },
    { title: 'Editor: Zoom In Font Size', category: 'View', shortcut: 'Ctrl+=' },
  );
  commands.registerCommand(
    'editor.action.fontZoomOut',
    () => { void adjustEditorFontSize(-1); },
    { title: 'Editor: Zoom Out Font Size', category: 'View', shortcut: 'Ctrl+-' },
  );
  commands.registerCommand(
    'editor.action.fontZoomReset',
    () => { void adjustEditorFontSize('reset'); },
    { title: 'Editor: Reset Font Size', category: 'View', shortcut: 'Ctrl+0' },
  );
}
