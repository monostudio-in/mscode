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
          }
        } catch {
          content = isUntitled ? '' : '// File not found.';
        }
        if (mounted) updateViewState(tabId, { content, isDirty: false });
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
      updateViewState(tabId, { content: value, isDirty: true });
      const now = Date.now();
      if (now - lastEditRecordRef.current >= 1500) {
        lastEditRecordRef.current = now;
        recordFileEdited(filePath, useExplorerStore.getState().workspacePath);
      }
    }
  };

  return { initialContent, isLoading, handleEditorChange };
}