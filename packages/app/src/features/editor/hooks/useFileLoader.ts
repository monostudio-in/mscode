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
} from '@/core/services/externalFileSyncService';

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
        if (mounted) {
          updateViewState(tabId, { content, isDirty: false });
          if (isRealDiskFile) {
            clearExternalConflictForTab(tabId);
            if (content !== '// File not found.') setDiskBaseline(filePath, content);
          }
        }
      } else if (isRealDiskFile) {
        // Cached content exists (e.g. after app restart / session restore):
        // Verify against disk immediately so external updates never go unnoticed.
        try {
          const diskContent = await fs.readFile(filePath);
          if (!mounted) return;
          if (diskContent === content) {
            setDiskBaseline(filePath, diskContent);
            clearExternalConflictForTab(tabId);
          } else {
            // Disk differs from cached buffer: mark tab dirty & warn with Diff/Reload options
            updateViewState(tabId, { isDirty: true });
            reportExternalConflict(tabId, filePath, diskContent, 'startup');
          }
        } catch {
          // File may not exist on disk yet — keep cached buffer safely
        }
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
        updateViewState(tabId, { content: value, isDirty: false });
        return;
      }
      const now = Date.now();
      markEditorBufferModified(tabId, now);
      updateViewState(tabId, { content: value, isDirty: true, lastModifiedAt: now });
      if (now - lastEditRecordRef.current >= 1500) {
        lastEditRecordRef.current = now;
        recordFileEdited(filePath, useExplorerStore.getState().workspacePath);
      }
    }
  };

  return { initialContent, isLoading, handleEditorChange };
}