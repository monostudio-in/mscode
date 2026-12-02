// src/features/editor/hooks/useFileLoader.ts
//
// Responsibility: Load file content from disk (or view state cache) on mount.
// Writes back to view state cache on every editor change.
// Returns: { initialContent, isLoading, handleEditorChange }

import { useState, useEffect, useRef } from 'react';
import { fs } from '@/core/fileSystem';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { userKeybindingStore } from '@/core/keybindings/userKeybindingStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { recordFileEdited, recordFileOpened } from '@/core/services/fileMetadataService';
import {
  clearExternalConflictForTab,
  isTabReloadingFromDisk,
  isTrackableDiskFile,
  markEditorBufferModified,
  reportExternalConflict,
  setDiskBaseline,
  useExternalConflictStore,
} from '@/core/services/externalFileSyncService';
import {
  hasCleanContentFingerprint,
  matchesCleanContentFingerprint,
  setCleanContentFingerprint,
} from '@/core/utils/contentFingerprint';
import { guardActiveTabIfBinaryOrOversized } from '@/core/services/binaryFileGuard';
import { useTabStore } from '@/store/tabStore';
import { loadFileBackup } from '@/core/services/storageService';

interface UseFileLoaderOptions {
  tabId:    string;
  filePath: string;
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
    const isRealDiskFile = isTrackableDiskFile(filePath) && filePath !== 'mscode://internal/keybindings.json';

    if (!isUntitled) {
      recordFileOpened(filePath, useExplorerStore.getState().workspacePath);
    }

    // If we already have cached content, do NOT flip isLoading → true (that used to
    // unmount Monaco and race with setModel → InstantiationService disposed).
    const cached = useEditorViewStateStore.getState().viewStates[tabId]?.content;
    if (cached === undefined) {
      setIsLoading(true);
    } else {
      setInitialContent(cached);
      setIsLoading(false);
    }

    (async () => {
      const currentViewState = useEditorViewStateStore.getState().viewStates[tabId];
      let content = currentViewState?.content;

      if (content === undefined) {
        try {
          // Virtual File Interception
          if (filePath === 'mscode://internal/keybindings.json') {
            content = userKeybindingStore.getRawText();
          } else if (isUntitled) {
            // Brand-new buffer — no disk path yet
            content = '';
          } else {
            content = await fs.readFile(filePath);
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
          // Check whether a preserved hot-exit dirty backup exists (e.g. after Safe Mode closed tabs)
          const wsPath = useExplorerStore.getState().workspacePath;
          const preservedBackup =
            isRealDiskFile ? await loadFileBackup(wsPath, filePath) : null;
          if (!mounted) return;

          if (preservedBackup !== null && preservedBackup !== content) {
            const diskSnapshot = content;
            content = preservedBackup;
            setCleanContentFingerprint(tabId, diskSnapshot);
            updateViewState(tabId, { content: preservedBackup, isDirty: true });
            reportExternalConflict(tabId, filePath, diskSnapshot, 'startup');
          } else {
            setCleanContentFingerprint(tabId, content);
            updateViewState(tabId, { content, isDirty: false });
            if (isRealDiskFile) {
              clearExternalConflictForTab(tabId);
              if (content !== '// File not found.') setDiskBaseline(filePath, content);
            }
          }
        }
      } else if (isRealDiskFile) {
        // Cached content exists (e.g. after app restart / session restore):
        // Verify against disk immediately so external updates never go unnoticed.
        try {
          const diskContent = await fs.readFile(filePath);
          if (!mounted) return;
          const tabState = useTabStore.getState();
          const currentTab = tabState.tabs.find((t) => t.id === tabId);
          const isActive = tabState.activeTabId === tabId;
          if (guardActiveTabIfBinaryOrOversized(currentTab, diskContent, isActive)) {
            return;
          }
          setCleanContentFingerprint(tabId, diskContent);
          if (diskContent === content) {
            setDiskBaseline(filePath, diskContent);
            clearExternalConflictForTab(tabId);
            updateViewState(tabId, { isDirty: false });
          } else {
            // Disk differs from cached buffer: mark tab dirty & warn with Diff/Reload options
            updateViewState(tabId, { isDirty: true });
            reportExternalConflict(tabId, filePath, diskContent, 'startup');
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
        updateViewState(tabId, { content: value, isDirty: false });
        return;
      }
      const now = Date.now();
      const hasExternalConflict = Boolean(useExternalConflictStore.getState().conflicts[tabId]);
      const matchesClean =
        !hasExternalConflict &&
        hasCleanContentFingerprint(tabId) &&
        matchesCleanContentFingerprint(tabId, value);
      const isDirty = !matchesClean;

      if (isDirty) {
        markEditorBufferModified(tabId, now);
      }
      updateViewState(tabId, {
        content: value,
        isDirty,
        ...(isDirty ? { lastModifiedAt: now } : {}),
      });
      if (isDirty && now - lastEditRecordRef.current >= 1500) {
        lastEditRecordRef.current = now;
        recordFileEdited(filePath, useExplorerStore.getState().workspacePath);
      }
    }
  };

  return { initialContent, isLoading, handleEditorChange };
}