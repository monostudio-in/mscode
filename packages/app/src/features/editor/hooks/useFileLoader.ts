// src/features/editor/hooks/useFileLoader.ts
//
// Responsibility: Load file content from disk (or view state cache) on mount.
// Writes back to view state cache on every editor change.
// Returns: { initialContent, isLoading, handleEditorChange }

import { useState, useEffect, useRef } from 'react';
import { fs } from '@/core/fileSystem';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { getVirtualDocument, isVirtualDocument } from '@/core/services/virtualDocumentRegistry';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { recordFileEdited, recordFileOpened } from '@/core/services/fileMetadataService';
import {
  clearExternalConflictForTab,
  isTabReloadingFromDisk,
  isTrackableDiskFile,
  markEditorBufferModified,
  reconcileExternalConflictWithBuffer,
  reportExternalConflict,
  setDiskBaseline,
  useExternalConflictStore,
} from '@/core/services/externalFileSyncService';
import {
  computeContentFingerprint,
  fingerprintsEqual,
  hasCleanContentFingerprint,
  matchesCleanContentFingerprint,
  setCleanContentFingerprint,
} from '@/core/utils/contentFingerprint';
import { guardActiveTabIfBinaryOrOversized } from '@/core/services/binaryFileGuard';
import { useTabStore } from '@/store/tabStore';
import { deleteFileBackup, loadFileBackup } from '@/core/services/storageService';

interface UseFileLoaderOptions {
  tabId:    string;
  filePath: string;
}

async function loadBackupWithFallback(filePath: string): Promise<string | null> {
  const explorerWs = useExplorerStore.getState().workspacePath;
  const tabWs = useTabStore.getState().currentWorkspacePath;
  const primary = await loadFileBackup(explorerWs, filePath);
  if (primary !== null) return primary;
  if (tabWs !== explorerWs) {
    return await loadFileBackup(tabWs, filePath);
  }
  return null;
}

async function deleteBackupWithFallback(filePath: string): Promise<void> {
  const explorerWs = useExplorerStore.getState().workspacePath;
  const tabWs = useTabStore.getState().currentWorkspacePath;
  await deleteFileBackup(explorerWs, filePath).catch(() => {});
  if (tabWs !== explorerWs) {
    await deleteFileBackup(tabWs, filePath).catch(() => {});
  }
}

export function useFileLoader({ tabId, filePath }: UseFileLoaderOptions) {
  const [initialContent, setInitialContent] = useState('');
  const [isLoading,      setIsLoading]      = useState(true);
  const lastEditRecordRef = useRef<number>(0);

  const updateViewState = useEditorViewStateStore(state => state.updateViewState);

  useEffect(() => {
    let mounted = true;
    const isUntitled =
      !filePath ||
      filePath.startsWith('untitled');
    const virtualDoc = getVirtualDocument(filePath);
    const isRealDiskFile = isTrackableDiskFile(filePath) && !virtualDoc && !isVirtualDocument(filePath);

    if (!isUntitled) {
      recordFileOpened(filePath, useExplorerStore.getState().workspacePath);
    }

    const initialViewState = useEditorViewStateStore.getState().viewStates[tabId];
    // For real disk files, only treat cached content as an immediate buffer when it represents
    // genuine unsaved dirty edits; clean files must always load fresh from disk.
    const hasUsableCache = isRealDiskFile
      ? Boolean(initialViewState?.isDirty && initialViewState?.content !== undefined)
      : initialViewState?.content !== undefined;

    if (!hasUsableCache) {
      setIsLoading(true);
    } else {
      setInitialContent(initialViewState!.content!);
      setIsLoading(false);
    }

    (async () => {
      const currentViewState = useEditorViewStateStore.getState().viewStates[tabId];
      const hasDirtyBuffer = Boolean(
        isRealDiskFile && currentViewState?.isDirty && currentViewState?.content !== undefined,
      );
      const hasUntitledCachedContent = Boolean(
        isUntitled && typeof currentViewState?.content === 'string' && currentViewState.content.length > 0,
      );
      let content = isRealDiskFile
        ? (hasDirtyBuffer ? currentViewState!.content : undefined)
        : isUntitled
          ? (hasUntitledCachedContent ? currentViewState!.content : undefined)
          : currentViewState?.content;

      if (content === undefined) {
        let diskReadSucceeded = false;
        try {
          // Virtual File Interception
          if (virtualDoc) {
            content = await virtualDoc.read();
          } else if (isUntitled) {
            // Brand-new buffer — no disk path yet
            content = '';
          } else {
            content = await fs.readFile(filePath);
            diskReadSucceeded = true;
            setDiskBaseline(filePath, content);
          }
        } catch {
          content = isUntitled ? '' : '// File not found.';
        }
        if (!mounted) return;
        const tabState = useTabStore.getState();
        const currentTab = tabState.tabs.find((t) => t.id === tabId);
        const isActive = tabState.activeTabId === tabId;
        if (guardActiveTabIfBinaryOrOversized(currentTab, content, isActive)) {
          return;
        }
        if (mounted) {
          // Check whether a preserved hot-exit dirty backup exists (for real files AND untitled drafts)
          const preservedBackup = (isRealDiskFile || isUntitled)
            ? await loadBackupWithFallback(filePath)
            : null;
          if (!mounted) return;

          const diskFp = diskReadSucceeded ? computeContentFingerprint(content) : undefined;

          if (preservedBackup !== null && preservedBackup !== content) {
            const diskSnapshot = content;
            content = preservedBackup;
            if (!isUntitled) {
              setCleanContentFingerprint(tabId, diskSnapshot);
            } else {
              setCleanContentFingerprint(tabId, '');
            }
            const prevBaseFp = currentViewState?.baseContentFingerprint;
            const diskChangedExternally = Boolean(
              isRealDiskFile && diskFp && prevBaseFp && !fingerprintsEqual(prevBaseFp, diskFp),
            );
            updateViewState(tabId, {
              content: preservedBackup,
              isDirty: true,
              ...(diskFp && !prevBaseFp ? { baseContentFingerprint: diskFp } : {}),
            });
            useEditorViewStateStore.getState().scheduleSaveToStorage();
            if (diskChangedExternally) {
              reportExternalConflict(tabId, filePath, diskSnapshot, 'startup');
            } else {
              clearExternalConflictForTab(tabId);
              if (diskReadSucceeded) setDiskBaseline(filePath, diskSnapshot);
            }
          } else {
            if (preservedBackup !== null && isRealDiskFile) {
              // Stale backup matches disk identically — remove it
              void deleteBackupWithFallback(filePath);
            }
            setCleanContentFingerprint(tabId, content);
            updateViewState(tabId, {
              content,
              isDirty: false,
              ...(diskFp ? { baseContentFingerprint: diskFp } : {}),
            });
            if (isRealDiskFile) {
              clearExternalConflictForTab(tabId);
              if (diskReadSucceeded) setDiskBaseline(filePath, content);
            }
          }
        }
      } else if (isRealDiskFile) {
        // Genuine dirty unsaved buffer restored from session / Safe Mode / LRU:
        // Verify against disk immediately and only report conflict if disk actually diverged
        // from the base version the user edited against.
        try {
          const diskContent = await fs.readFile(filePath);
          if (!mounted) return;
          const tabState = useTabStore.getState();
          const currentTab = tabState.tabs.find((t) => t.id === tabId);
          const isActive = tabState.activeTabId === tabId;
          if (guardActiveTabIfBinaryOrOversized(currentTab, diskContent, isActive)) {
            return;
          }
          const diskFp = computeContentFingerprint(diskContent);
          setCleanContentFingerprint(tabId, diskContent);

          if (diskContent === content) {
            setDiskBaseline(filePath, diskContent);
            clearExternalConflictForTab(tabId);
            updateViewState(tabId, { isDirty: false, baseContentFingerprint: diskFp });
            void deleteBackupWithFallback(filePath);
            useEditorViewStateStore.getState().scheduleSaveToStorage();
          } else {
            const baseFp = currentViewState?.baseContentFingerprint;
            if (baseFp && fingerprintsEqual(baseFp, diskFp)) {
              // Disk is untouched since user began editing — restore dirty draft silently
              setDiskBaseline(filePath, diskContent);
              clearExternalConflictForTab(tabId);
              updateViewState(tabId, { isDirty: true });
            } else {
              // Disk changed externally while editor held unsaved edits
              updateViewState(tabId, { isDirty: true });
              reportExternalConflict(tabId, filePath, diskContent, 'startup');
            }
          }
        } catch {
          // File may not exist on disk yet — keep cached buffer safely
        }
      } else if (!currentViewState?.isDirty) {
        setCleanContentFingerprint(tabId, content);
      }

      if (mounted) {
        setInitialContent(content ?? '');
        setIsLoading(false);
      }
    })();

    return () => { mounted = false; };
  }, [filePath, tabId, updateViewState]);

  const handleEditorChange = (value: string | undefined) => {
    if (value !== undefined) {
      if (isTabReloadingFromDisk(tabId)) {
        setCleanContentFingerprint(tabId, value);
        updateViewState(tabId, {
          content: value,
          isDirty: false,
          baseContentFingerprint: computeContentFingerprint(value),
        });
        return;
      }
      const isUntitledBuf = !filePath || filePath.startsWith('untitled');
      const now = Date.now();
      const resolvedToDisk = isUntitledBuf ? false : reconcileExternalConflictWithBuffer(tabId, filePath, value);
      const hasExternalConflict =
        !resolvedToDisk && Boolean(useExternalConflictStore.getState().conflicts[tabId]);
      const matchesClean = isUntitledBuf
        ? value.length === 0
        : resolvedToDisk ||
          (!hasExternalConflict &&
            hasCleanContentFingerprint(tabId) &&
            matchesCleanContentFingerprint(tabId, value));
      const isDirty = !matchesClean;

      if (resolvedToDisk || (isUntitledBuf && value.length === 0)) {
        void deleteBackupWithFallback(filePath);
      }
      if (isDirty) {
        markEditorBufferModified(tabId, now);
      }
      updateViewState(tabId, {
        content: value,
        isDirty,
        ...(resolvedToDisk ? { baseContentFingerprint: computeContentFingerprint(value) } : {}),
        ...(isDirty ? { lastModifiedAt: now } : {}),
      });
      useEditorViewStateStore.getState().scheduleSaveToStorage();
      if (isDirty && now - lastEditRecordRef.current >= 1500) {
        lastEditRecordRef.current = now;
        recordFileEdited(filePath, useExplorerStore.getState().workspacePath);
      }
    }
  };

  return { initialContent, isLoading, handleEditorChange };
}