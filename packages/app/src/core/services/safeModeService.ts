// src/core/services/safeModeService.ts
// Handles non-destructive Safe Mode launches (Android app shortcut, crash-loop recovery,
// or ErrorBoundary recovery):
//   1. Suspends third-party / runtime ExtensionHost activation while keeping installed records & schemas intact
//   2. Never deletes or overwrites user settings, keybindings, workspace configs, project files, or unsaved dirty edits
//   3. Preserves every dirty file's unsaved edits safely in viewStates AND hot-exit `.bak` backups
//   4. Closes all previously open tabs without discarding any dirty data
//   5. Exposes reactive Safe Mode state for the recovery banner & actionable dirty-file reopen notification

import { create } from 'zustand';
import { fs } from '@/core/fileSystem';
import { useTabStore } from '@/store/tabStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useNotificationStore } from '@/store/notificationStore';
import {
  clearBootPendingCount,
  detectEarlySafeModeSource,
  getDirtyBackupFiles,
  loadFileBackup,
  loadWorkspaceState,
  saveFileBackup,
  setSafeModePendingFlag,
} from '@/core/services/storageService';
import { isTrackableDiskFile } from '@/core/services/externalFileSyncService';

export type SafeModeReason = 'shortcut' | 'crash-loop' | 'error-boundary' | null;

export interface SafeModeDirtyItem {
  id: string;
  filePath: string;
  title: string;
}

interface SafeModeStoreState {
  active: boolean;
  reason: SafeModeReason;
  extensionsSuspended: boolean;
  dirtyItems: SafeModeDirtyItem[];
  bannerDismissed: boolean;
  dismissBanner: () => void;
}

let runtimeSafeModeActive = false;

export const useSafeModeStore = create<SafeModeStoreState>((set) => ({
  active: false,
  reason: null,
  extensionsSuspended: false,
  dirtyItems: [],
  bannerDismissed: false,
  dismissBanner: () => set({ bannerDismissed: true }),
}));

/**
 * Synchronously checks whether the current session is running in Safe Mode
 * (including early boot flags before React initialization finishes).
 */
export function isSafeModeActive(): boolean {
  if (runtimeSafeModeActive || useSafeModeStore.getState().active) {
    return true;
  }
  const early = detectEarlySafeModeSource();
  if (early) {
    runtimeSafeModeActive = true;
    return true;
  }
  return false;
}

export function enterSafeModeRuntime(reason: SafeModeReason = 'shortcut'): void {
  runtimeSafeModeActive = true;
  useSafeModeStore.setState((prev) => ({
    active: true,
    reason: prev.reason ?? reason,
    extensionsSuspended: true,
    bannerDismissed: false,
  }));
}

export function markBootSucceeded(): void {
  clearBootPendingCount();
}

export function triggerRestartNormally(): void {
  setSafeModePendingFlag(false);
  clearBootPendingCount();
  if (typeof window !== 'undefined') {
    (window as Window & { __MS_SAFE_MODE__?: boolean }).__MS_SAFE_MODE__ = false;
    window.location.reload();
  }
}

export function resetSafeModeForTests(): void {
  runtimeSafeModeActive = false;
  useSafeModeStore.setState({
    active: false,
    reason: null,
    extensionsSuspended: false,
    dirtyItems: [],
    bannerDismissed: false,
  });
}

const CORE_SAFE_PANELS = new Set([
  'explorer',
  'search',
  'git',
  'extensions',
  'termis',
  'settings',
]);

function getDisplayName(filePath: string): string {
  const clean = filePath.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] || filePath;
}

/**
 * Executes the non-destructive Safe Mode recovery flow:
 * - Marks Safe Mode & extension suspension active
 * - Never deletes or overwrites user settings, keybindings, or unsaved edits in dirty files
 * - Closes all open tabs (avoiding re-mounting broken editor/view tabs on startup)
 * - Notifies the user cleanly with quick-reopen actions for any dirty files
 */
export async function applySafeMode(
  workspacePath: string | null,
  reason?: SafeModeReason,
): Promise<SafeModeDirtyItem[]> {
  const resolvedReason: SafeModeReason =
    reason ??
    useSafeModeStore.getState().reason ??
    detectEarlySafeModeSource() ??
    'shortcut';

  enterSafeModeRuntime(resolvedReason);

  const tabStore = useTabStore.getState();
  const viewStateStore = useEditorViewStateStore.getState();
  const openTabs = [...tabStore.tabs];
  const viewStates = { ...viewStateStore.viewStates };

  const dirtyMap = new Map<string, SafeModeDirtyItem>();

  // 1. Inspect currently mounted tabs, persisted workspace tab state (important when initTabs was skipped),
  //    AND persisted editor viewStates for dirty/diverged buffers.
  const candidateEntries = new Map<
    string,
    { id: string; filePath: string; title: string; content?: string; isDirty?: boolean }
  >();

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

  try {
    const persistedWs = await loadWorkspaceState(workspacePath);
    if (persistedWs && Array.isArray(persistedWs.tabs)) {
      for (const tab of persistedWs.tabs) {
        if (!tab || typeof tab !== 'object' || typeof tab.id !== 'string') continue;
        const fp = typeof tab.filePath === 'string' && tab.filePath ? tab.filePath : tab.id;
        if (candidateEntries.has(fp)) continue;
        const vs = viewStates[tab.id] ?? viewStates[fp];
        if (vs && (vs.isDirty || vs.content !== undefined)) {
          candidateEntries.set(fp, {
            id: tab.id,
            filePath: fp,
            title: typeof tab.title === 'string' && tab.title ? tab.title : getDisplayName(fp),
            content: vs.content,
            isDirty: vs.isDirty,
          });
        }
      }
    }
  } catch {
    /* ignore unreadable workspace state */
  }

  for (const [id, vs] of Object.entries(viewStates)) {
    if (!vs) continue;
    if ((vs.isDirty || vs.content !== undefined) && !candidateEntries.has(id)) {
      candidateEntries.set(id, {
        id,
        filePath: id,
        title: getDisplayName(id),
        content: vs.content,
        isDirty: vs.isDirty,
      });
    }
  }

  for (const entry of candidateEntries.values()) {
    let stillDirty = Boolean(entry.isDirty);

    // Verify buffer against disk when possible so stale clean caches aren't false-flagged
    if (entry.content !== undefined && isTrackableDiskFile(entry.filePath)) {
      try {
        const diskContent = await fs.readFile(entry.filePath);
        stillDirty = entry.content !== diskContent;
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

  // 3. Close all previously open tabs without deleting any dirty backups, viewStates, or user settings
  useTabStore.getState().clearTabs();
  await useTabStore.getState().saveTabsToStorage();

  // Keep in-memory sidebar on a built-in core panel if activePanel came from a suspended extension
  const curPanel = useSidebarStore.getState().activePanel;
  if (curPanel && !CORE_SAFE_PANELS.has(curPanel)) {
    useSidebarStore.setState({ activePanel: 'explorer' });
  }

  // Ensure transient external devtool keys stay cleared in Safe Mode without touching MS Code user data
  if (typeof localStorage !== 'undefined') {
    try {
      const removeKeys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (/^suger/i.test(k) || /^eruda/i.test(k))) {
          removeKeys.push(k);
        }
      }
      for (const k of removeKeys) {
        localStorage.removeItem(k);
      }
    } catch {
      /* ignore */
    }
  }

  const dirtyList = Array.from(dirtyMap.values());
  useSafeModeStore.setState({
    active: true,
    reason: resolvedReason,
    extensionsSuspended: true,
    dirtyItems: dirtyList,
    bannerDismissed: false,
  });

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
        `All open tabs were closed and extensions/devtools paused while keeping your settings and unsaved edits safe for ${shownNames}${overflow}.`,
      source: 'Safe Mode',
      icon: 'shield',
      actions: [
        {
          label:
            dirtyList.length === 1
              ? `Open ${dirtyList[0]!.title}`
              : `Open Dirty Files (${dirtyList.length})`,
          onClick: openDirtyFiles,
        },
        {
          label: 'Restart Normally',
          variant: 'type2',
          onClick: triggerRestartNormally,
        },
      ],
    });
    notifStore.updateNotification(notifId, { collapsed: false });
  } else {
    notifStore.addNotification({
      id: notifId,
      type: 'info',
      title:
        resolvedReason === 'crash-loop'
          ? 'Safe Mode Activated After Boot Failure'
          : 'Opened in Safe Mode',
      message:
        'Extensions and external devtools are paused and previous tabs were closed. All user settings, keybindings, and files remain intact.',
      source: 'Safe Mode',
      icon: 'shield',
      actions: [
        {
          label: 'Restart Normally',
          onClick: triggerRestartNormally,
        },
      ],
    });
    setTimeout(() => useNotificationStore.getState().dismissToast(notifId), 6000);
  }

  return dirtyList;
}
