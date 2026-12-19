// src/core/services/fileSaveService.ts
// Centralized file saving service for both manual saves (Ctrl+S, Save All, Close-Save)
// and multi-mode Auto Save (afterDelay, onFocusChange, onWindowChange).

import { useTabStore } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useFilePickerStore } from '@/store/filePickerStore';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import {
  getEffectiveSettingsForLanguage,
  useSettingsStore,
} from '@/features/settings/store/settingsStore';
import { runCodeActionsOnSave } from '@/features/editor/mono/codeActionsOnSave';
import { runFormatOnSave } from '@/features/editor/mono/formatOnSave';
import { markMonoEditorSaved } from '@/features/editor/hooks/useMonoEditorBridge';
import { recordFileEdited } from '@/core/services/fileMetadataService';
import { deleteFileBackup } from '@/core/services/storageService';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { fs } from '@/core/fileSystem';
import { getOpenWithSourceUri } from '@/core/bootstrap/openWithIntentHandler';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import { projectAnalyticsService } from '@/core/services/projectAnalyticsService';
import {
  clearExternalConflictForTab,
  getDiskBaseline,
  isTrackableDiskFile,
  promptSaveConflictConfirmation,
  reportExternalConflict,
  setDiskBaseline,
  useExternalConflictStore,
} from '@/core/services/externalFileSyncService';
import {
  computeContentFingerprint,
  migrateCleanContentFingerprint,
  setCleanContentFingerprint,
} from '@/core/utils/contentFingerprint';

import { extractUserSnippetLanguageId, userSnippetsService } from '@/core/services/userSnippetsService';
import { getVirtualDocument, isReadOnlyVirtualDocument } from '@/core/services/virtualDocumentRegistry';
import { isWorkspaceLaunchFilePath, reloadWorkspaceLaunchConfigs } from '@/features/debug/launchConfigSync';
import {
  clearUntitledLanguageDetectionLock,
  resolveSaveAsDefaults,
  SAVE_AS_FILTERS,
} from '@/features/editor/utils/untitledLanguageAutoDetect';
import { toast } from '@/store/toastStore';

async function handlePostSaveSideEffects(
  savedPath: string,
  workspacePath: string | null,
): Promise<void> {
  void projectAnalyticsService.recordCodingSave(savedPath, workspacePath);

  const userSnippetLang = extractUserSnippetLanguageId(savedPath);
  if (userSnippetLang) {
    await userSnippetsService.loadSnippetsForLanguage(userSnippetLang);
    return;
  }

  if (!workspacePath) return;
  if (isWorkspaceLaunchFilePath(savedPath, workspacePath)) {
    await reloadWorkspaceLaunchConfigs();
    return;
  }
  const settings = useSettingsStore.getState().settings;
  const folderName = workspaceConfigService.getConfigFolderName(settings);
  if (!workspaceConfigService.isWorkspaceConfigFile(savedPath, workspacePath, folderName)) {
    return;
  }

  const lower = savedPath.toLowerCase();
  if (lower.endsWith('/settings.json')) {
    await useSettingsStore.getState().loadWorkspaceSettings(workspacePath, 'editor');
    const latestSettings = useSettingsStore.getState().settings;
    const latestFolder = workspaceConfigService.getConfigFolderName(latestSettings);
    await workspaceConfigService.ensureWorkspaceGitignore(workspacePath, {
      folderName: latestFolder,
      ignoreLocal: latestSettings['workbench.workspace.gitignoreLocal'] !== false,
      ignoreConfigFolder: Boolean(latestSettings['workbench.workspace.gitignoreConfigFolder']),
    });
  } else if (lower.includes('/snippets/')) {
    await workspaceConfigService.loadWorkspaceSnippets(workspacePath, folderName);
  }
}

const savingTabLocks = new Set<string>();

async function cleanupBackupForFile(
  workspacePath: string | null,
  filePath: string,
): Promise<void> {
  const tabWs = useTabStore.getState().currentWorkspacePath;
  await deleteFileBackup(workspacePath, filePath).catch(() => {});
  if (tabWs !== workspacePath) {
    await deleteFileBackup(tabWs, filePath).catch(() => {});
  }
}

export function isUntitledPath(filePath?: string | null): boolean {
  if (!filePath) return true;
  const trimmed = filePath.trim();
  return trimmed === '' || trimmed.startsWith('untitled');
}

export function isInternalPath(filePath?: string | null): boolean {
  if (!filePath) return false;
  return filePath.startsWith('mscode://');
}

function trimTrailingWhitespaceText(text: string): string {
  return text.replace(/[ \t]+(\r?\n|$)/g, '$1');
}

export interface SaveTabOptions {
  /** When true, skips untitled/virtual/readOnly files and avoids interactive prompts. */
  isAutoSave?: boolean;
  /** Skip formatOnSave (e.g. when saving silently or already formatted). */
  skipFormat?: boolean;
  /** Bypass external-change overwrite confirmation (user explicitly confirmed overwrite). */
  forceOverwrite?: boolean;
}

/**
 * Saves a specific tab by ID to disk (or prompts Save As for untitled files when manual).
 * Returns `true` if saved (or nothing needed saving), `false` if cancelled or failed.
 */
export async function saveTabById(
  tabId: string,
  options: SaveTabOptions = {},
): Promise<boolean> {
  if (!tabId) return false;
  if (savingTabLocks.has(tabId)) return true;

  const { tabs, updateTab, updateTabPaths } = useTabStore.getState();
  const { viewStates, setTabDirty } = useEditorViewStateStore.getState();
  const tab = tabs.find((t) => t.id === tabId);
  if (!tab?.filePath) return false;

  const virtualDoc = getVirtualDocument(tab.filePath);
  const isReadOnlyDoc = Boolean(tab.readOnly || virtualDoc?.readOnly || isReadOnlyVirtualDocument(tab.filePath));

  // Never auto-save read-only tabs or virtual internal buffers
  if (options.isAutoSave) {
    if (isReadOnlyDoc) return false;
    if (isUntitledPath(tab.filePath) || isInternalPath(tab.filePath)) return false;
  }

  if (isReadOnlyDoc) {
    toast.warning(`${tab.title || 'Document'} is read-only and cannot be saved.`);
    return false;
  }

  savingTabLocks.add(tabId);
  try {
    const workspacePath = useExplorerStore.getState().workspacePath;
    const settings = useSettingsStore.getState().settings as Record<string, unknown>;
    const folderName = workspaceConfigService.getConfigFolderName(settings);

    // 1. Untitled file (interactive Save As on manual save)
    if (isUntitledPath(tab.filePath)) {
      const baseTitle = tab.title === tabId ? 'untitled' : tab.title;
      const monoEditorForLang = useActiveEditorStore.getState().getEditorForTab(tabId);
      const detectedLang =
        monoEditorForLang?.getLanguageId?.() ||
        viewStates[tabId]?.languageId ||
        viewStates[tab.filePath]?.languageId ||
        'plaintext';
      const { defaultName: defaultFileName, defaultFilterIndex } = resolveSaveAsDefaults(
        baseTitle,
        detectedLang,
      );
      const newPath = await useFilePickerStore.getState().showPicker({
        mode: 'saveAs',
        title: 'Save As...',
        defaultPath: workspacePath || 'ROOT',
        defaultName: defaultFileName,
        defaultFilterIndex,
        fileNamePlaceholder: 'Enter file name...',
        filters: SAVE_AS_FILTERS,
      } as any);

      if (!newPath || typeof newPath !== 'string') {
        return false; // User cancelled Save As
      }

      const monoEditor = useActiveEditorStore.getState().getEditorForTab(tabId);
      const activeCmdEditor = commands.getActiveEditor();
      let content = '';
      if (monoEditor) content = monoEditor.getValue();
      else if (activeCmdEditor?.getModel()) content = activeCmdEditor.getModel()!.getValue();
      else content = viewStates[tabId]?.content || '';

      if (settings['files.trimTrailingWhitespace']) {
        content = trimTrailingWhitespaceText(content);
      }

      await fs.writeFile(newPath, content);
      setDiskBaseline(newPath, content);
      useExternalConflictStore.getState().clearConflict(tabId);
      useExternalConflictStore.getState().clearConflict(newPath);
      recordFileEdited(newPath, workspacePath);

      const finalFileName = newPath.split('/').pop() || defaultFileName;
      if (updateTabPaths) {
        updateTabPaths(tabId, newPath);
      } else if (updateTab) {
        updateTab(tabId, {
          id: newPath,
          filePath: newPath,
          title: finalFileName,
          icon: undefined,
        } as any);
      }

      useTabStore.getState().updateTab(newPath, {
        title: finalFileName,
        icon: undefined,
        filePath: newPath,
      });

      useEditorViewStateStore.getState().migrateViewState(tabId, newPath, {
        content,
        isDirty: false,
        baseContentFingerprint: computeContentFingerprint(content),
      });
      migrateCleanContentFingerprint(tabId, newPath);
      setCleanContentFingerprint(newPath, content);
      setTabDirty(newPath, false);
      markMonoEditorSaved(
        useActiveEditorStore.getState().getEditorForTab(tabId) ??
          useActiveEditorStore.getState().getEditorForTab(newPath),
        newPath,
        content,
      );

      clearUntitledLanguageDetectionLock(tabId);
      await cleanupBackupForFile(workspacePath, tab.filePath);
      await useEditorViewStateStore.getState().saveToStorage();
      void handlePostSaveSideEffects(newPath, workspacePath);
      msEvents.emit('onDidSaveTextDocument', { filePath: newPath, isAutoSave: false });
      try {
        await commands.executeCommand('workbench.files.action.refreshFilesExplorer');
      } catch {
        useExplorerStore.getState().triggerRefresh();
      }
      return true;
    }

    // Helper: detect if disk content changed externally before writing
    const checkPreSaveConflict = async (contentToWrite: string): Promise<string | null> => {
      if (options.forceOverwrite || !isTrackableDiskFile(tab.filePath)) return null;
      const existingConflict = useExternalConflictStore.getState().conflicts[tabId];
      const baseline = getDiskBaseline(tab.filePath);
      let currentDisk: string | null = null;
      try {
        currentDisk = await fs.readFile(tab.filePath);
      } catch {
        currentDisk = existingConflict?.diskContent ?? null;
      }
      if (currentDisk === null) return null;
      if (currentDisk === contentToWrite) return null;
      if (existingConflict || (baseline !== undefined && currentDisk !== baseline)) {
        return currentDisk;
      }
      return null;
    };

    // 2. Real file backed by a mounted MonoEditor instance
    const monoEditor = useActiveEditorStore.getState().getEditorForTab(tabId);
    if (monoEditor) {
      const preFormatContent = monoEditor.getValue();
      const conflictDisk = await checkPreSaveConflict(preFormatContent);
      if (conflictDisk !== null) {
        if (options.isAutoSave) {
          reportExternalConflict(tabId, tab.filePath, conflictDisk, 'watch');
          return false;
        }
        savingTabLocks.delete(tabId);
        return await promptSaveConflictConfirmation(
          tabId,
          tab.filePath,
          conflictDisk,
          () => saveTabById(tabId, { ...options, forceOverwrite: true }),
        );
      }

      const saveEffectiveSettings = getEffectiveSettingsForLanguage(
        settings as Record<string, any>,
        monoEditor.getLanguageId?.(),
      );

      if (!tab.readOnly) {
        await runCodeActionsOnSave(monoEditor, saveEffectiveSettings, Boolean(options.isAutoSave));
      }

      if (!options.skipFormat && !tab.readOnly) {
        await runFormatOnSave(monoEditor, tab.filePath, saveEffectiveSettings, async (p) => {
          try {
            return await fs.readFile(p);
          } catch {
            return null;
          }
        });
      }

      let latestContent = monoEditor.getValue();
      if (settings['files.trimTrailingWhitespace']) {
        const trimmed = trimTrailingWhitespaceText(latestContent);
        if (trimmed !== latestContent) {
          const prevPos = monoEditor.getPosition();
          const prevScroll = monoEditor.getScrollTop();
          monoEditor.setValue(trimmed);
          if (prevPos) monoEditor.setPosition(prevPos);
          monoEditor.setScrollTop(prevScroll);
          latestContent = trimmed;
        }
      }

      if (virtualDoc) {
        if (!virtualDoc.write) {
          toast.warning(`${virtualDoc.title} is read-only and cannot be saved.`);
          return false;
        }
        await virtualDoc.write(latestContent);
      } else {
        if (
          workspacePath &&
          workspaceConfigService.isWorkspaceConfigFile(tab.filePath, workspacePath, folderName)
        ) {
          await workspaceConfigService.ensureConfigDir(workspacePath, folderName);
        }
        await fs.writeFile(tab.filePath, latestContent);
        const mappedSourceUri = getOpenWithSourceUri(tab.filePath);
        if (mappedSourceUri && mappedSourceUri !== tab.filePath) {
          await fs.writeFile(mappedSourceUri, latestContent);
        }
      }
      clearExternalConflictForTab(tabId);
      setDiskBaseline(tab.filePath, latestContent);
      useEditorViewStateStore.getState().updateViewState(tabId, {
        content: latestContent,
        isDirty: false,
        baseContentFingerprint: computeContentFingerprint(latestContent),
      });
      setCleanContentFingerprint(tabId, latestContent);
      recordFileEdited(tab.filePath, workspacePath);
      setTabDirty(tabId, false);
      markMonoEditorSaved(monoEditor, tabId, latestContent);
      await cleanupBackupForFile(workspacePath, tab.filePath);
      await useEditorViewStateStore.getState().saveToStorage();
      void handlePostSaveSideEffects(tab.filePath, workspacePath);
      msEvents.emit('onDidSaveTextDocument', {
        filePath: tab.filePath,
        isAutoSave: Boolean(options.isAutoSave),
      });
      return true;
    }

    // 3. Real file not currently mounted (e.g. background tab in viewStates)
    const cachedContent = viewStates[tabId]?.content;
    if (cachedContent !== undefined) {
      const contentToWrite = settings['files.trimTrailingWhitespace']
        ? trimTrailingWhitespaceText(cachedContent)
        : cachedContent;

      const conflictDisk = await checkPreSaveConflict(contentToWrite);
      if (conflictDisk !== null) {
        if (options.isAutoSave) {
          reportExternalConflict(tabId, tab.filePath, conflictDisk, 'watch');
          return false;
        }
        savingTabLocks.delete(tabId);
        return await promptSaveConflictConfirmation(
          tabId,
          tab.filePath,
          conflictDisk,
          () => saveTabById(tabId, { ...options, forceOverwrite: true }),
        );
      }

      if (virtualDoc) {
        if (!virtualDoc.write) {
          toast.warning(`${virtualDoc.title} is read-only and cannot be saved.`);
          return false;
        }
        await virtualDoc.write(contentToWrite);
      } else {
        if (
          workspacePath &&
          workspaceConfigService.isWorkspaceConfigFile(tab.filePath, workspacePath, folderName)
        ) {
          await workspaceConfigService.ensureConfigDir(workspacePath, folderName);
        }
        await fs.writeFile(tab.filePath, contentToWrite);
        const mappedSourceUri = getOpenWithSourceUri(tab.filePath);
        if (mappedSourceUri && mappedSourceUri !== tab.filePath) {
          await fs.writeFile(mappedSourceUri, contentToWrite);
        }
      }
      clearExternalConflictForTab(tabId);
      setDiskBaseline(tab.filePath, contentToWrite);
      useEditorViewStateStore.getState().updateViewState(tabId, {
        content: contentToWrite,
        isDirty: false,
        baseContentFingerprint: computeContentFingerprint(contentToWrite),
      });
      setCleanContentFingerprint(tabId, contentToWrite);
      recordFileEdited(tab.filePath, workspacePath);
      setTabDirty(tabId, false);
      await cleanupBackupForFile(workspacePath, tab.filePath);
      await useEditorViewStateStore.getState().saveToStorage();
      void handlePostSaveSideEffects(tab.filePath, workspacePath);
      msEvents.emit('onDidSaveTextDocument', {
        filePath: tab.filePath,
        isAutoSave: Boolean(options.isAutoSave),
      });
      return true;
    }

    return true;
  } catch (err) {
    console.error(`[fileSaveService] Failed to save ${tab.filePath}:`, err);
    if (!options.isAutoSave) {
      toast.error(`Failed to save ${tab.title || tab.filePath}`);
    }
    return false;
  } finally {
    savingTabLocks.delete(tabId);
  }
}

/**
 * Saves all dirty tabs (or a subset of tab IDs).
 * Returns `true` if all targeted dirty tabs saved cleanly, `false` if any failed/cancelled.
 */
export async function saveAllDirtyTabs(
  tabIds?: string[],
  options: SaveTabOptions = {},
): Promise<boolean> {
  const { tabs } = useTabStore.getState();
  const { viewStates } = useEditorViewStateStore.getState();
  const targetIds = tabIds ?? tabs.map((t) => t.id);

  let allOk = true;
  for (const id of targetIds) {
    if (!viewStates[id]?.isDirty) continue;
    const ok = await saveTabById(id, options);
    if (!ok) allOk = false;
  }
  return allOk;
}
