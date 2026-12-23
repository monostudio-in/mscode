// src/core/services/tabCloseGuard.ts
// Unified unsaved-changes confirmation guard for single tab close, Close Others,
// Close All, and Open/Close Folder actions using the existing GlobalModal store.

import { haptic } from '@monostudio/editor';
import { useTabStore, type Tab } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useModalStore } from '@/store/modalStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { deleteFileBackup } from '@/core/services/storageService';
import { saveTabById } from '@/core/services/fileSaveService';

export function getDirtyTabsFromIds(tabIds: string[]): Tab[] {
  const { tabs } = useTabStore.getState();
  const { viewStates } = useEditorViewStateStore.getState();
  const idSet = new Set(tabIds);
  return tabs.filter((t) => idSet.has(t.id) && Boolean(viewStates[t.id]?.isDirty));
}

function buildUnsavedMessage(dirtyTabs: Tab[], actionContext?: string): string {
  if (dirtyTabs.length === 1) {
    const name = dirtyTabs[0]!.title;
    return `Do you want to save the changes you made to "${name}"?\n\nYour changes will be lost if you don't save them.`;
  }

  const maxListed = 6;
  const listed = dirtyTabs
    .slice(0, maxListed)
    .map((t) => `• ${t.title}`)
    .join('\n');
  const overflow =
    dirtyTabs.length > maxListed ? `\n• …and ${dirtyTabs.length - maxListed} more` : '';
  const prefix = actionContext
    ? `You have ${dirtyTabs.length} unsaved files before ${actionContext}:`
    : `Do you want to save the changes to the following ${dirtyTabs.length} files?`;

  return `${prefix}\n\n${listed}${overflow}\n\nYour changes will be lost if you don't save them.`;
}

/**
 * Prompts the user if any tabs in `tabIds` have unsaved changes.
 * - Save / Save All: saves all dirty tabs first (aborts if user cancels Save As).
 * - Don't Save: clears dirty hot-exit backups and allows closing.
 * - Cancel / dismiss: aborts and returns `false`.
 *
 * Note: This function resolves whether closing may proceed and performs saves/discard cleanup,
 * without mutating `tabStore` when `closeAfterConfirm` is false (useful for folder switches).
 */
export async function confirmUnsavedBeforeClosing(
  tabIds: string[],
  options?: { actionContext?: string; closeAfterConfirm?: boolean },
): Promise<boolean> {
  const dirtyTabs = getDirtyTabsFromIds(tabIds);
  const closeAfter = options?.closeAfterConfirm ?? true;

  if (dirtyTabs.length === 0) {
    if (closeAfter) {
      haptic('medium');
      const store = useTabStore.getState();
      for (const id of tabIds) store.closeTab(id);
    }
    return true;
  }

  const isMulti = dirtyTabs.length > 1;
  const saveLabel = isMulti ? 'Save All' : 'Save';
  const discardLabel = "Don't Save";
  const cancelLabel = 'Cancel';

  const choice = await useModalStore.getState().showModal({
    title: isMulti ? `Unsaved Changes (${dirtyTabs.length})` : 'Unsaved Changes',
    message: buildUnsavedMessage(dirtyTabs, options?.actionContext),
    iconName: 'warning',
    buttons: [saveLabel, discardLabel, cancelLabel],
  });

  if (!choice || choice === cancelLabel) {
    return false;
  }

  if (choice === saveLabel) {
    for (const tab of dirtyTabs) {
      const saved = await saveTabById(tab.id, { isAutoSave: false });
      if (!saved) {
        // User cancelled Save As or save failed — abort close safely
        return false;
      }
    }
  } else if (choice === discardLabel) {
    const wsPath = useExplorerStore.getState().workspacePath;
    for (const tab of dirtyTabs) {
      if (tab.filePath) {
        await deleteFileBackup(wsPath, tab.filePath);
      }
      useEditorViewStateStore.getState().setTabDirty(tab.id, false);
    }
  }

  if (closeAfter) {
    haptic('medium');
    const store = useTabStore.getState();
    // Re-read current tabs because Save As may have migrated an untitled tab ID
    const currentTabIds = new Set(store.tabs.map((t) => t.id));
    for (const id of tabIds) {
      if (currentTabIds.has(id)) {
        store.closeTab(id);
      }
    }
    // Also close any promoted untitled tabs that were part of dirtyTabs
    for (const dirty of dirtyTabs) {
      if (currentTabIds.has(dirty.id)) {
        store.closeTab(dirty.id);
      }
    }
  }

  return true;
}

export async function requestCloseTab(tabId: string): Promise<boolean> {
  return confirmUnsavedBeforeClosing([tabId], { closeAfterConfirm: true });
}

export async function requestCloseOtherTabs(keepTabId: string): Promise<boolean> {
  const otherIds = useTabStore
    .getState()
    .tabs.filter((t) => t.id !== keepTabId)
    .map((t) => t.id);
  if (otherIds.length === 0) return true;
  return confirmUnsavedBeforeClosing(otherIds, {
    actionContext: 'closing other tabs',
    closeAfterConfirm: true,
  });
}

export async function requestCloseAllTabs(): Promise<boolean> {
  const allIds = useTabStore.getState().tabs.map((t) => t.id);
  if (allIds.length === 0) return true;
  const ok = await confirmUnsavedBeforeClosing(allIds, {
    actionContext: 'closing all tabs',
    closeAfterConfirm: false,
  });
  if (!ok) return false;
  haptic('medium');
  useTabStore.getState().clearTabs();
  return true;
}
