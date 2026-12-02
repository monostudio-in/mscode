// src/core/services/safeModeService.ts
// Handles "Open as Safe Mode" launches (Android app shortcut or live intent):
//   1. Preserves every dirty file's unsaved edits safely in viewStates AND hot-exit `.bak` backups
//   2. Closes all previously open tabs without discarding any dirty data
//   3. Inspects which files remain dirty and displays an actionable notification
//      so reopening any dirty file restores the unsaved buffer with the standard warning.

import { fs } from '@/core/fileSystem';
import { useTabStore } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useNotificationStore } from '@/store/notificationStore';
import {
  getDirtyBackupFiles,
  loadFileBackup,
  saveFileBackup,
} from '@/core/services/storageService';
import { isTrackableDiskFile } from '@/core/services/externalFileSyncService';

export interface SafeModeDirtyItem {
  id: string;
  filePath: string;
  title: string;
}

function getDisplayName(filePath: string): string {
  const clean = filePath.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] || filePath;
}

/**
 * Executes the Safe Mode recovery flow:
 * - Never deletes or overwrites unsaved edits in dirty files
 * - Closes all open tabs
 * - Notifies the user which files are still dirty (with quick reopen actions)
 */
export async function applySafeMode(workspacePath: string | null): Promise<SafeModeDirtyItem[]> {
  const tabStore = useTabStore.getState();
  const viewStateStore = useEditorViewStateStore.getState();
  const openTabs = [...tabStore.tabs];
  const viewStates = { ...viewStateStore.viewStates };

  const dirtyMap = new Map<string, SafeModeDirtyItem>();

  // 1. Inspect open tabs & persisted editor viewStates for dirty/diverged buffers
  const candidateEntries = new Map<string, { id: string; filePath: string; title: string; content?: string; isDirty?: boolean }>();

  for (const tab of openTabs) {
    const fp = tab.filePath || tab.id;
    const vs = viewStates[tab.id] ?? viewStates[fp];
    if (vs && (vs.isDirty || vs.content !== undefined)) {
      candidateEntries.set(fp, {
        id: tab.id,
        filePath: fp,
        title: tab.title || getDisplayName(fp),
        content: vs.content,
        isDirty: vs.isDirty,
      });
    }
  }

  for (const [id, vs] of Object.entries(viewStates)) {
    if (!vs) continue;
    if (vs.isDirty || (vs.content !== undefined && !candidateEntries.has(id))) {
      if (!candidateEntries.has(id)) {
        candidateEntries.set(id, {
          id,
          filePath: id,
          title: getDisplayName(id),
          content: vs.content,
          isDirty: vs.isDirty,
        });
      }
    }
  }

  for (const entry of candidateEntries.values()) {
    let stillDirty = Boolean(entry.isDirty);

    // Verify buffer against disk when possible so stale clean caches aren't false-flagged
    if (entry.content !== undefined && isTrackableDiskFile(entry.filePath)) {
      try {
        const diskContent = await fs.readFile(entry.filePath);
        if (entry.content !== diskContent) {
          stillDirty = true;
        } else {
          stillDirty = false;
        }
      } catch {
        // File might not exist on disk yet — preserve if marked dirty
      }
    }

    if (stillDirty) {
      // Ensure unsaved content is safely mirrored into hot-exit backup AND preserved in viewStates
      if (entry.content !== undefined) {
        await saveFileBackup(workspacePath, entry.filePath, entry.content);
        useEditorViewStateStore.getState().updateViewState(entry.id, {
          content: entry.content,
          isDirty: true,
        });
      }
      dirtyMap.set(entry.filePath, {
        id: entry.id,
        filePath: entry.filePath,
        title: entry.title,
      });
    }
  }

  // 2. Also inspect persisted hot-exit `.bak` backups (e.g. from previous Safe Mode launches)
  const backupEntries = await getDirtyBackupFiles(workspacePath);
  for (const bak of backupEntries) {
    if (dirtyMap.has(bak.filePath)) continue;
    try {
      const backupContent = await loadFileBackup(workspacePath, bak.filePath);
      if (backupContent === null) continue;

      let differsFromDisk = true;
      if (isTrackableDiskFile(bak.filePath)) {
        try {
          const diskContent = await fs.readFile(bak.filePath);
          differsFromDisk = backupContent !== diskContent;
        } catch {
          differsFromDisk = true;
        }
      }

      if (differsFromDisk) {
        useEditorViewStateStore.getState().updateViewState(bak.filePath, {
          content: backupContent,
          isDirty: true,
          lastModifiedAt: bak.updatedAt,
        });
        dirtyMap.set(bak.filePath, {
          id: bak.filePath,
          filePath: bak.filePath,
          title: getDisplayName(bak.filePath),
        });
      }
    } catch {
      /* ignore unreadable backup */
    }
  }

  // Persist preserved dirty viewStates before closing tabs
  await useEditorViewStateStore.getState().saveToStorage();

  // 3. Close all previously open tabs without deleting any dirty backups or viewStates
  useTabStore.getState().clearTabs();
  await useTabStore.getState().saveTabsToStorage();

  const dirtyList = Array.from(dirtyMap.values());
  const notifStore = useNotificationStore.getState();
  const notifId = 'safe_mode_status';
  notifStore.removeNotification(notifId);

  // 4. Notify user clearly about Safe Mode and any still-dirty files
  if (dirtyList.length > 0) {
    const previewLimit = 4;
    const shownNames = dirtyList.slice(0, previewLimit).map((d) => `"${d.title}"`).join(', ');
    const overflow =
      dirtyList.length > previewLimit ? ` and ${dirtyList.length - previewLimit} more` : '';

    const openDirtyFiles = () => {
      const { addTab } = useTabStore.getState();
      for (const item of dirtyList) {
        addTab({
          id: item.id,
          type: 'code',
          title: item.title,
          filePath: item.filePath,
        });
      }
      useNotificationStore.getState().removeNotification(notifId);
    };

    notifStore.addNotification({
      id: notifId,
      type: 'warning',
      title: `Safe Mode: ${dirtyList.length} Unsaved File${dirtyList.length === 1 ? '' : 's'} Still Dirty`,
      message:
        `All open tabs were closed in Safe Mode. Unsaved edits were kept safe for ${shownNames}${overflow}. ` +
        `Opening any of these files will restore your unsaved changes and show the conflict warning.`,
      source: 'Safe Mode',
      icon: 'warning',
      actions: [
        {
          label:
            dirtyList.length === 1
              ? `Open ${dirtyList[0].title}`
              : `Open Dirty Files (${dirtyList.length})`,
          onClick: openDirtyFiles,
        },
        {
          label: 'Dismiss',
          variant: 'type2',
          onClick: () => useNotificationStore.getState().removeNotification(notifId),
        },
      ],
    });
    notifStore.updateNotification(notifId, { collapsed: false });
  } else {
    notifStore.addNotification({
      id: notifId,
      type: 'info',
      title: 'Opened in Safe Mode',
      message: 'All previously open tabs were closed so you can start with a clean workspace.',
      source: 'Safe Mode',
      icon: 'shield',
    });
    setTimeout(() => useNotificationStore.getState().dismissToast(notifId), 5000);
  }

  return dirtyList;
}
