// src/core/services/externalFileSyncService.ts
//
// Detects external disk modifications (e.g. edits made in Termux, git checkout,
// formatters, or while MS Code was closed) and coordinates:
//  - dirty tab indicator + non-intrusive editor conflict banner
//  - native DiffEditor comparison ("Show Changes")
//  - safe reload from disk or guarded overwrite confirmation before save

import { create } from 'zustand';
import { fs } from '@/core/fileSystem';
import { useTabStore } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useModalStore } from '@/store/modalStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { getFileMetadata } from '@/core/services/fileMetadataService';
import { markMonoEditorSaved } from '@/features/editor/hooks/useMonoEditorBridge';
import { deleteFileBackup } from '@/core/services/storageService';

export type ExternalChangeDiffBase = 'editor' | 'disk' | 'timestamp';

export interface ExternalFileConflict {
  tabId: string;
  filePath: string;
  diskContent: string;
  detectedAt: number;
  source: 'startup' | 'watch' | 'save';
}

interface ExternalConflictState {
  conflicts: Record<string, ExternalFileConflict>;
  setConflict: (tabId: string, conflict: ExternalFileConflict) => void;
  clearConflict: (tabId: string) => void;
  clearAll: () => void;
}

export const useExternalConflictStore = create<ExternalConflictState>((set) => ({
  conflicts: {},
  setConflict: (tabId, conflict) =>
    set((state) => ({
      conflicts: { ...state.conflicts, [tabId]: conflict },
    })),
  clearConflict: (tabId) =>
    set((state) => {
      if (!state.conflicts[tabId]) return state;
      const next = { ...state.conflicts };
      delete next[tabId];
      return { conflicts: next };
    }),
  clearAll: () => set({ conflicts: {} }),
}));

/** Last known on-disk content per file path. */
const diskBaselineByPath = new Map<string, string>();

/** Prevent duplicate toast alerts for the same (tabId, diskContent). */
const lastNotifiedDiskByTab = new Map<string, string>();

/** Guards handleEditorChange from marking dirty during programmatic disk reload. */
const reloadingTabs = new Set<string>();

/** Avoid overlapping async disk reads for the same tab. */
const checkingTabs = new Set<string>();

/** Exact epoch ms of the latest user edit in the editor buffer per tabId. */
const editorModifiedAtByTab = new Map<string, number>();

export function markEditorBufferModified(tabId: string, timestamp: number = Date.now()): void {
  editorModifiedAtByTab.set(tabId, timestamp);
}

export function isTrackableDiskFile(filePath?: string | null): boolean {
  if (!filePath) return false;
  const trimmed = filePath.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('untitled')) return false;
  if (trimmed.startsWith('mscode://')) return false;
  if (trimmed.startsWith('diff-external:')) return false;
  return true;
}

export function isTabReloadingFromDisk(tabId: string): boolean {
  return reloadingTabs.has(tabId);
}

export function setDiskBaseline(filePath: string, content: string): void {
  if (!isTrackableDiskFile(filePath)) return;
  diskBaselineByPath.set(filePath, content);
}

export function getDiskBaseline(filePath: string): string | undefined {
  return diskBaselineByPath.get(filePath);
}

export function clearDiskBaseline(filePath?: string | null): void {
  if (!filePath) return;
  diskBaselineByPath.delete(filePath);
}

export function clearExternalConflictForTab(tabId: string, filePath?: string | null): void {
  useExternalConflictStore.getState().clearConflict(tabId);
  lastNotifiedDiskByTab.delete(tabId);
  editorModifiedAtByTab.delete(tabId);
  if (filePath) {
    diskBaselineByPath.delete(filePath);
  }
}

function getDisplayFileName(filePath: string): string {
  let clean = filePath;
  if (clean.startsWith('content://')) {
    const docMatch = clean.match(/\/document\/([^?#]+)/);
    if (docMatch?.[1]) {
      try {
        clean = decodeURIComponent(decodeURIComponent(docMatch[1]));
      } catch {
        try {
          clean = decodeURIComponent(docMatch[1]);
        } catch {
          /* ignore */
        }
      }
    }
  } else if (clean.includes('%2F') || clean.includes('%2f')) {
    try {
      clean = decodeURIComponent(clean);
    } catch {
      /* ignore */
    }
  }
  const parts = clean.split(/[/\\:]/).filter(Boolean);
  return parts[parts.length - 1] || filePath;
}

function getParentPathForStat(filePath: string): string | null {
  if (!filePath) return null;
  if (filePath.startsWith('content://')) {
    const docIdx = filePath.indexOf('/document/');
    if (docIdx < 0) return null;
    const prefix = filePath.slice(0, docIdx + '/document/'.length);
    const encodedDoc = filePath.slice(docIdx + '/document/'.length);
    let decoded = encodedDoc;
    try {
      decoded = decodeURIComponent(encodedDoc);
    } catch {
      /* ignore */
    }
    const lastSlash = decoded.lastIndexOf('/');
    if (lastSlash <= 0) return null;
    const parentDecoded = decoded.slice(0, lastSlash);
    return `${prefix}${encodeURIComponent(parentDecoded)}`;
  }
  const normalized = filePath.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = normalized.lastIndexOf('/');
  if (idx < 0) return null;
  return idx === 0 ? '/' : normalized.slice(0, idx);
}

async function resolveDiskMtimeMs(filePath: string, fallbackMs: number): Promise<number> {
  try {
    const parentPath = getParentPathForStat(filePath);
    if (!parentPath) return fallbackMs;
    const entries = await fs.readDir(parentPath);
    const fileName = getDisplayFileName(filePath);
    const match =
      entries.find((e) => e.path === filePath) ??
      entries.find((e) => !e.isDirectory && e.name === fileName);
    if (match?.mtime && Number.isFinite(match.mtime) && match.mtime > 0) {
      return match.mtime;
    }
  } catch {
    /* fallback to detectedAt */
  }
  return fallbackMs;
}

function getEditorLastModifiedMs(tabId: string, filePath: string): number {
  const inMem = editorModifiedAtByTab.get(tabId);
  if (inMem && inMem > 0) return inMem;
  const viewStateTime = useEditorViewStateStore.getState().viewStates[tabId]?.lastModifiedAt;
  if (viewStateTime && viewStateTime > 0) return viewStateTime;
  const metaTime = getFileMetadata(filePath)?.lastEdited;
  if (metaTime && metaTime > 0) return metaTime;
  return 0;
}

/**
 * Opens MS Code's native DiffEditor comparing the open editor buffer and the
 * external on-disk file, respecting `#files.externalChangeDiffBase#`:
 *  - `'editor'` (default): Base = Editor, Updated = Disk
 *  - `'disk'`: Base = Disk, Updated = Editor
 *  - `'timestamp'`: Older version = Base, Most recently modified = Updated
 */
export async function openExternalChangeDiff(
  tabId: string,
  filePath: string,
  diskContentOverride?: string,
): Promise<void> {
  const conflict = useExternalConflictStore.getState().conflicts[tabId];
  const diskContent = diskContentOverride ?? conflict?.diskContent;
  if (diskContent === undefined) return;

  const monoEditor = useActiveEditorStore.getState().getEditorForTab(tabId);
  const localContent =
    monoEditor?.getValue() ??
    useEditorViewStateStore.getState().viewStates[tabId]?.content ??
    '';

  const mode =
    (useSettingsStore.getState().settings['files.externalChangeDiffBase'] as ExternalChangeDiffBase) ||
    'editor';

  let useDiskAsBase = false;
  if (mode === 'disk') {
    useDiskAsBase = true;
  } else if (mode === 'timestamp') {
    const editorMs = getEditorLastModifiedMs(tabId, filePath);
    const diskMs = await resolveDiskMtimeMs(filePath, conflict?.detectedAt ?? Date.now());
    // Whichever was updated most recently must NOT be the base:
    // if editor is strictly newer than disk → disk is base, editor is updated.
    // if disk is newer or equal → editor is base, disk is updated.
    useDiskAsBase = editorMs > diskMs;
  }

  const originalContent = useDiskAsBase ? diskContent : localContent;
  const modifiedContent = useDiskAsBase ? localContent : diskContent;
  const directionLabel = useDiskAsBase ? 'Disk → Editor' : 'Editor → Disk';

  const fileName = getDisplayFileName(filePath);
  useTabStore.getState().addTab({
    id: `diff-external:${filePath}`,
    type: 'diff',
    title: `${directionLabel}: ${fileName}`,
    filePath,
    icon: 'diff',
    showBreadcrumb: false,
    diffData: {
      originalContent,
      modifiedContent,
      readOnly: true,
      filePath,
    },
  });
}

/**
 * Replaces the open tab's buffer with the latest on-disk content, clears dirty
 * state & conflict warnings, and drops any stale hot-exit backup.
 */
export async function reloadTabFromDisk(
  tabId: string,
  filePath: string,
  preloadedDiskContent?: string,
): Promise<boolean> {
  if (!isTrackableDiskFile(filePath)) return false;

  try {
    const diskContent =
      preloadedDiskContent !== undefined
        ? preloadedDiskContent
        : await fs.readFile(filePath);

    reloadingTabs.add(tabId);
    try {
      setDiskBaseline(filePath, diskContent);

      const monoEditor = useActiveEditorStore.getState().getEditorForTab(tabId);
      if (monoEditor) {
        const prevPos = monoEditor.getPosition();
        const prevScroll = monoEditor.getScrollTop();
        if (monoEditor.getValue() !== diskContent) {
          monoEditor.setValue(diskContent);
        }
        if (prevPos) {
          try {
            monoEditor.setPosition(prevPos);
          } catch {
            /* ignore clamped pos */
          }
        }
        monoEditor.setScrollTop(prevScroll);
        markMonoEditorSaved(monoEditor, tabId);
      }

      useEditorViewStateStore.getState().updateViewState(tabId, {
        content: diskContent,
        isDirty: false,
      });

      useExternalConflictStore.getState().clearConflict(tabId);
      lastNotifiedDiskByTab.delete(tabId);

      const workspacePath = useExplorerStore.getState().workspacePath;
      await deleteFileBackup(workspacePath, filePath).catch(() => {});

      return true;
    } finally {
      reloadingTabs.delete(tabId);
    }
  } catch (err) {
    console.warn(`[externalFileSync] Reload failed for ${filePath}:`, err);
    return false;
  }
}

/**
 * Records an external modification conflict, ensures the tab is marked dirty,
 * and shows a non-blocking warning notification with Show Changes / Reload actions.
 */
export function reportExternalConflict(
  tabId: string,
  filePath: string,
  diskContent: string,
  source: 'startup' | 'watch' | 'save',
): void {
  useExternalConflictStore.getState().setConflict(tabId, {
    tabId,
    filePath,
    diskContent,
    detectedAt: Date.now(),
    source,
  });

  // Always mark tab dirty when editor buffer diverges from disk
  useEditorViewStateStore.getState().setTabDirty(tabId, true);

  // Deduplicate toast alerts for identical disk content
  if (lastNotifiedDiskByTab.get(tabId) === diskContent) return;
  lastNotifiedDiskByTab.set(tabId, diskContent);

  const fileName = getDisplayFileName(filePath);
  useNotificationStore.getState().addNotification({
    type: 'warning',
    title: 'File Changed on Disk',
    message: `"${fileName}" was modified outside MS Code. Editor still holds the previous version.`,
    source: 'explorer',
    icon: 'warning',
    actions: [
      {
        label: 'Show Changes',
        onClick: () => openExternalChangeDiff(tabId, filePath, diskContent),
      },
      {
        label: 'Reload New',
        onClick: () => {
          void reloadTabFromDisk(tabId, filePath, diskContent);
        },
      },
    ],
  });
}

/**
 * Checks whether a real file on disk has diverged from the editor's baseline/buffer.
 */
export async function checkTabExternalChange(
  tabId: string,
  filePath: string,
  source: 'startup' | 'watch' = 'watch',
): Promise<boolean> {
  if (!isTrackableDiskFile(filePath)) return false;
  if (checkingTabs.has(tabId) || reloadingTabs.has(tabId)) return false;

  checkingTabs.add(tabId);
  try {
    let diskContent: string;
    try {
      diskContent = await fs.readFile(filePath);
    } catch {
      return false;
    }

    const monoEditor = useActiveEditorStore.getState().getEditorForTab(tabId);
    const viewState = useEditorViewStateStore.getState().viewStates[tabId];
    const currentBuffer = monoEditor ? monoEditor.getValue() : viewState?.content;

    if (currentBuffer === undefined) {
      setDiskBaseline(filePath, diskContent);
      return false;
    }

    if (currentBuffer === diskContent) {
      setDiskBaseline(filePath, diskContent);
      useExternalConflictStore.getState().clearConflict(tabId);
      lastNotifiedDiskByTab.delete(tabId);
      return false;
    }

    const baseline = getDiskBaseline(filePath);

    // Divergence cases:
    // 1. Startup/reopen with cached buffer that differs from disk (baseline not yet recorded)
    // 2. Disk changed since baseline (file was edited externally while open)
    const diskChangedExternally =
      baseline === undefined
        ? source === 'startup'
        : diskContent !== baseline;

    if (diskChangedExternally) {
      reportExternalConflict(tabId, filePath, diskContent, source);
      return true;
    }

    return false;
  } finally {
    checkingTabs.delete(tabId);
  }
}

/**
 * Shows an interactive confirmation prompt before saving over a file that has
 * been modified on disk. Lets the user inspect the Diff first, overwrite disk
 * (keeping editor content), reload new disk content, or cancel.
 */
export async function promptSaveConflictConfirmation(
  tabId: string,
  filePath: string,
  diskContent: string,
  onOverwrite: () => Promise<boolean>,
): Promise<boolean> {
  // Ensure banner is also visible in editor
  useExternalConflictStore.getState().setConflict(tabId, {
    tabId,
    filePath,
    diskContent,
    detectedAt: Date.now(),
    source: 'save',
  });
  useEditorViewStateStore.getState().setTabDirty(tabId, true);

  const fileName = getDisplayFileName(filePath);
  const choice = await useModalStore.getState().showModal({
    title: 'File Changed on Disk',
    message:
      `"${fileName}" was updated externally on disk.\n\n` +
      `Saving now will overwrite the newer disk file with the editor's current content.`,
    iconName: 'warning',
    buttons: ['Show Changes', 'Overwrite Disk', 'Reload New', 'Cancel'],
  });

  if (choice === 'Show Changes') {
    openExternalChangeDiff(tabId, filePath, diskContent);
    return false;
  }
  if (choice === 'Overwrite Disk') {
    return await onOverwrite();
  }
  if (choice === 'Reload New') {
    await reloadTabFromDisk(tabId, filePath, diskContent);
    return false;
  }
  return false;
}
