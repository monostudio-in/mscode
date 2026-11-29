// src/core/bootstrap/actions/fileActions.ts
// Save, New File, Rename File
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useTabStore } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useFilePickerStore } from '@/store/filePickerStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { runFormatOnSave } from '@/features/editor/mono/formatOnSave';
import { markMonoEditorSaved } from '@/features/editor/hooks/useMonoEditorBridge';
import { recordFileEdited } from '@/core/services/fileMetadataService';
import { fs } from '@/core/fileSystem';

let isSavingActiveFile = false;

export function registerFileActions(): void {
  commands.registerCommand(
    'workbench.action.files.save',
    async () => {
      if (isSavingActiveFile) return;
      isSavingActiveFile = true;
      try {
      const { activeTabId, tabs, updateTab } = useTabStore.getState();
      const { viewStates, setTabDirty } = useEditorViewStateStore.getState();
      if (!activeTabId) return;

      const activeTab = tabs.find(t => t.id === activeTabId);
      if (!activeTab?.filePath) return;

      const isUntitled =
        activeTab.filePath.startsWith('untitled') || activeTab.filePath.trim() === '';

      if (isUntitled) {
        const workspacePath = useExplorerStore.getState().workspacePath;
        const defaultFileName =
          activeTab.title === activeTabId ? 'untitled' : activeTab.title;

        const newPath = await useFilePickerStore.getState().showPicker({
          mode: 'saveAs',
          title: 'Save As...',
          defaultPath: workspacePath || 'ROOT',
          defaultName: defaultFileName,
          fileNamePlaceholder: 'Enter file name...',
          filters: [
            { label: 'All Files', extensions: [] },
            { label: 'Text File', extensions: ['txt'] },
            { label: 'JavaScript', extensions: ['js', 'jsx'] },
            { label: 'TypeScript', extensions: ['ts', 'tsx'] },
            { label: 'JSON', extensions: ['json'] },
            { label: 'HTML', extensions: ['html'] },
            { label: 'CSS', extensions: ['css'] },
          ],
        } as any);

        if (newPath && typeof newPath === 'string') {
          const editor = commands.getActiveEditor();
          let content = '';
          if (editor?.getModel()) content = editor.getModel()!.getValue();
          else content = viewStates[activeTabId]?.content || '';

          await fs.writeFile(newPath, content);
          recordFileEdited(newPath, workspacePath);

          const oldId = activeTabId;
          const finalFileName = newPath.split('/').pop() || defaultFileName;

          // Promote untitled → real path: tab id MUST become the absolute path
          // so Explorer clicks reuse this tab (addTab matches by id === file.path).
          const { updateTabPaths } = useTabStore.getState();
          if (updateTabPaths) {
            updateTabPaths(oldId, newPath);
          } else if (updateTab) {
            updateTab(oldId, {
              id: newPath,
              filePath: newPath,
              title: finalFileName,
              icon: undefined,
            } as any);
          }

          // Ensure title/icon after path migrate (updateTabPaths sets title from basename)
          useTabStore.getState().updateTab(newPath, {
            title: finalFileName,
            icon: undefined, // let tab UI derive from file name
            filePath: newPath,
          });

          // Move editor buffer cache untitled-N → real path
          useEditorViewStateStore.getState().migrateViewState(oldId, newPath, {
            content,
            isDirty: false,
          });
          setTabDirty(newPath, false);
          markMonoEditorSaved(
            useActiveEditorStore.getState().getEditorForTab(oldId) ??
              useActiveEditorStore.getState().getEditorForTab(newPath),
            newPath,
          );

          // Show new file in Explorer immediately
          try {
            await commands.executeCommand('workbench.files.action.refreshFilesExplorer');
          } catch {
            useExplorerStore.getState().triggerRefresh();
          }

          console.log('[System] Saved:', newPath);
        }
        return;
      }

      const monoEditor = useActiveEditorStore.getState().getEditorForTab(activeTabId);
      const editor = commands.getActiveEditor();
      if (
        editor &&
        editor !== monoEditor &&
        editor.getEditorType?.() !== 'mono' &&
        typeof editor.getAction === 'function'
      ) {
        const saveAction = editor.getAction('editor.action.save');
        if (saveAction) {
          await saveAction.run();
          return;
        }
      }

      if (monoEditor) {
        const settings = useSettingsStore.getState().settings as Record<string, unknown>;
        await runFormatOnSave(monoEditor, activeTab.filePath, settings, async (p) => {
          try {
            return await fs.readFile(p);
          } catch {
            return null;
          }
        });
        const latestContent = monoEditor.getValue();
        useEditorViewStateStore.getState().updateViewState(activeTabId, {
          content: latestContent,
          isDirty: false,
        });
        await fs.writeFile(activeTab.filePath, latestContent);
        recordFileEdited(activeTab.filePath, useExplorerStore.getState().workspacePath);
        setTabDirty(activeTabId, false);
        markMonoEditorSaved(monoEditor, activeTabId);
        return;
      }

      const content = viewStates[activeTabId]?.content;
      if (content !== undefined) {
        await fs.writeFile(activeTab.filePath, content);
        recordFileEdited(activeTab.filePath, useExplorerStore.getState().workspacePath);
        setTabDirty(activeTabId, false);
      }
      } finally {
        isSavingActiveFile = false;
      }
    },
    { title: 'Save File', category: 'File', icon: 'save', shortcut: 'Ctrl+S' },
  );

  commands.registerCommand(
    'workbench.action.renameActiveFile',
    () => {
      window.dispatchEvent(new CustomEvent('ms-open-rename-modal'));
      commands.executeCommand('workbench.files.action.refreshFilesExplorer');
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
}
