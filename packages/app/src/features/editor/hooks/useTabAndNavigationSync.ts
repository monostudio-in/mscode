import { useEffect, useRef } from 'react';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useNavigationStore } from '@/store/navigationStore';

interface UseTabAndNavigationSyncParams {
  activeTabId: string | null;
  tabId: string;
  editorInstance: any;
  editorRef: React.MutableRefObject<any>;
  filePath: string;
  isMountedRef: React.MutableRefObject<boolean>;
  updateTeardrops: () => void;
}

export function useTabAndNavigationSync({
  activeTabId,
  tabId,
  editorInstance,
  editorRef,
  filePath,
  isMountedRef,
  updateTeardrops,
}: UseTabAndNavigationSyncParams) {
  const { pendingNavigation, clearNavigation } = useNavigationStore();
  const jumpDecorationIdsRef = useRef<string[]>([]);
  const jumpClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpModelListenerRef = useRef<{ dispose?: () => void } | null>(null);

  useEffect(() => {
    if (activeTabId === tabId && editorInstance && isMountedRef.current) {
      commands.setActiveEditor(editorInstance);

      const timer = setTimeout(() => {
        if (isMountedRef.current) {
          editorInstance.layout();
          updateTeardrops();
        }
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [activeTabId, tabId, editorInstance, updateTeardrops, filePath, isMountedRef]);

  useEffect(() => {
    return () => {
      if (jumpClearTimerRef.current) {
        clearTimeout(jumpClearTimerRef.current);
        jumpClearTimerRef.current = null;
      }
      jumpModelListenerRef.current?.dispose?.();
      jumpModelListenerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const editor = editorInstance || editorRef.current;
    if (!pendingNavigation || pendingNavigation.path !== filePath || !editor) {
      return;
    }

    const { line, column, matchLength, highlightMatch } = pendingNavigation;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    const clearJumpHighlights = (targetEditor: any) => {
      if (jumpClearTimerRef.current) {
        clearTimeout(jumpClearTimerRef.current);
        jumpClearTimerRef.current = null;
      }
      jumpModelListenerRef.current?.dispose?.();
      jumpModelListenerRef.current = null;
      if (jumpDecorationIdsRef.current.length > 0) {
        try {
          jumpDecorationIdsRef.current = targetEditor.deltaDecorations(jumpDecorationIdsRef.current, []);
        } catch {
          jumpDecorationIdsRef.current = [];
        }
      }
    };

    const applyNavigation = () => {
      if (cancelled || !isMountedRef.current) return;
      const model = editor.getModel?.();
      const lineCount = model?.getLineCount?.() ?? 0;

      // Wait briefly if a newly opened file is still loading its content into the model
      if (line > 1 && lineCount < line && attempts < 20) {
        attempts += 1;
        retryTimer = setTimeout(applyNavigation, 60);
        return;
      }

      const safeLine = Math.max(1, Math.min(line, Math.max(1, lineCount || line)));
      const maxCol = model?.getLineMaxColumn?.(safeLine) ?? Math.max(1, column + (matchLength ?? 0));
      const safeCol = Math.max(1, Math.min(column, maxCol));
      const endCol = matchLength && matchLength > 0
        ? Math.max(safeCol, Math.min(safeCol + matchLength, maxCol))
        : safeCol;

      try {
        editor.layout?.();
        editor.revealPositionInCenter?.({ lineNumber: safeLine, column: safeCol });
        if (endCol > safeCol && typeof editor.setSelection === 'function') {
          editor.setSelection({
            startLineNumber: safeLine,
            startColumn: safeCol,
            endLineNumber: safeLine,
            endColumn: endCol,
          });
        } else {
          editor.setPosition?.({ lineNumber: safeLine, column: safeCol });
        }
        editor.focus?.();
      } catch {
        // Ignore if editor is disposing
      }

      if ((highlightMatch || (matchLength && matchLength > 0)) && typeof editor.deltaDecorations === 'function') {
        clearJumpHighlights(editor);
        const decorations: any[] = [
          {
            range: {
              startLineNumber: safeLine,
              startColumn: 1,
              endLineNumber: safeLine,
              endColumn: maxCol,
            },
            options: {
              isWholeLine: true,
              className: 'ms-search-jump-line',
              monoBackgroundColor: 'rgba(234, 179, 8, 0.16)',
            },
          },
        ];

        if (endCol > safeCol) {
          decorations.push({
            range: {
              startLineNumber: safeLine,
              startColumn: safeCol,
              endLineNumber: safeLine,
              endColumn: endCol,
            },
            options: {
              inlineClassName: 'ms-search-jump-match',
              monoBackgroundColor: 'rgba(234, 179, 8, 0.42)',
              monoUnderline: 'solid',
              monoUnderlineColor: 'rgba(234, 179, 8, 0.85)',
            },
          });
        }

        try {
          jumpDecorationIdsRef.current = editor.deltaDecorations([], decorations);
          if (typeof editor.onDidChangeModelContent === 'function') {
            jumpModelListenerRef.current = editor.onDidChangeModelContent(() => {
              clearJumpHighlights(editor);
            });
          }
          jumpClearTimerRef.current = setTimeout(() => {
            if (isMountedRef.current) {
              clearJumpHighlights(editor);
            }
          }, 3500);
        } catch {
          // Ignore decoration errors on disposal
        }
      }

      clearNavigation();
    };

    retryTimer = setTimeout(applyNavigation, 50);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [pendingNavigation, filePath, editorInstance, clearNavigation, editorRef, isMountedRef]);
}