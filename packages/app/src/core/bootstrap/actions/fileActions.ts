// src/core/bootstrap/actions/fileActions.ts
// Save, New File, Rename File
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useTabStore } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { saveTabById, saveAllDirtyTabs } from '@/core/services/fileSaveService';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { handleLanguageClick } from '@/features/statusbar/items/language';
import { useStatusHubStore } from '@/features/statusbar/store/statusHubStore';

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
      window.dispatchEvent(new CustomEvent('ms-open-rename-modal'));
    },
    { title: 'File: Rename Active File', category: 'File', icon: 'edit' },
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
}
