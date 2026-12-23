// src/features/termis/components/output/hooks/useOutputEditor.ts
// Read-only output log viewer powered by Mono Editor (@monostudio/editor).

import { useEffect, useRef } from 'react';
import {
  createMonoEditor,
  editor as monoEditorApi,
  monoThemeService,
  registerBuiltinThemes,
  type IMonoEditor,
} from '@monostudio/editor';
import {
  useOutputStore,
  getOrCreateModel,
  retainOutputChannelViewer,
} from '../store/outputStore';

import { ensureLogLanguageRegistered } from '../utils/logTokensProvider';

const setupLogLanguage = (): void => {
  ensureLogLanguageRegistered();
};

export function useOutputEditor(containerRef: React.RefObject<HTMLDivElement | null>) {
  const editorRef = useRef<IMonoEditor | null>(null);
  const autoScrollRef = useRef(true);
  const activeChannel = useOutputStore((s) => s.activeChannel);

  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;

    registerBuiltinThemes();
    setupLogLanguage();

    const model = getOrCreateModel(activeChannel);
    const editor = createMonoEditor(host, {
      model,
      readOnly: true,
      language: 'log',
      theme: monoThemeService.toPartialEditorTheme(),
      lineNumbers: 'off',
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      wordWrap: 'off',
      folding: false,
      renderLineHighlight: 'none',
      fontSize: 12,
      fontFamily: "'Fira Code', 'Cascadia Code', Consolas, monospace",
      links: true,
      maxTokenizationLineLength: 1000,
      scrollbar: {
        vertical: 'visible',
        horizontal: 'auto',
      },
    });

    editorRef.current = editor;

    const scrollDisposable = editor.onDidScrollChange((e) => {
      const totalHeight = editor.getScrollHeight();
      const visibleBot = e.scrollTop + editor.getLayoutInfo().height;
      autoScrollRef.current = totalHeight - visibleBot < 50;
    });

    const ro = new ResizeObserver(() => editor.layout());
    ro.observe(host);

    return () => {
      ro.disconnect();
      scrollDisposable.dispose();
      editor.dispose();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    const release = retainOutputChannelViewer(activeChannel);
    const editor = editorRef.current;
    if (editor) {
      const model = getOrCreateModel(activeChannel);
      editor.setModel(model);
      if (autoScrollRef.current) {
        editor.revealLine(model.getLineCount());
      }
    }
    return release;
  }, [activeChannel]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const model = getOrCreateModel(activeChannel);
    let rafId: number | null = null;
    const disposable = model.onDidChangeContent(() => {
      if (!autoScrollRef.current || rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        editor.revealLine(model.getLineCount());
      });
    });
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      disposable.dispose();
    };
  }, [activeChannel]);

  void monoEditorApi;
  return { editorRef, autoScrollRef };
}
