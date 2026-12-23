// src/features/search/SearchEditorView.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createMonoEditor,
  type IModelDeltaDecoration,
  type IMonoEditor,
  languages,
  monoThemeService,
  registerBuiltinThemes,
  Uri,
} from '@monostudio/editor';
import type { CustomEditorComponentProps } from '@/core/extensionAPI/registry/editorRegistry';
import { fs } from '@/core/fileSystem';
import {
  DEFAULT_SEARCH_MAX_RESULTS,
  searchEngine,
  splitSearchExcludePatterns,
} from '@/core/services/searchService';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import {
  getEffectiveSettingsForLanguage,
  useSettingsStore,
} from '@/features/settings/store/settingsStore';
import { buildMonoEditorOptions } from '@/features/editor/mono/monoOptions';
import { monoKeybindingBridge } from '@/core/keybindings/monoKeybindingBridge';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useTabStore } from '@/store/tabStore';
import { useNavigationStore } from '@/store/navigationStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useSearchStore, type SearchFileResult } from './store/searchStore';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import { getDisplayBaseName, isSafUri } from '@/features/workspace/workspacePathResolver';
import {
  applyHunkEditToFileContent,
  buildSearchMatchHunks,
  DEFAULT_SEARCH_EDITOR_STATE,
  dismissSearchResultByFilePath,
  formatCompactHunkLineNumber,
  formatSearchEditorPathLabel,
  readPreferredSearchEditorUiMode,
  type PersistedSearchEditorState,
  type SearchEditorUiMode,
  type SearchMatchHunk,
  writePreferredSearchEditorUiMode,
} from './searchEditorUtils';
import './SearchEditorView.css';

const INITIAL_VISIBLE_FILES = 25;
const VISIBLE_FILES_STEP = 25;
const MAX_CONCURRENT_FILE_READS = 4;

function guessLanguageForSearchFile(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop()?.toLowerCase() || '';
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile') return 'makefile';
  const ext = base.includes('.') ? base.split('.').pop() || '' : '';
  const map: Record<string, string> = {
    js: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'typescript', mts: 'typescript', cts: 'typescript',
    tsx: 'typescriptreact', jsx: 'javascriptreact',
    py: 'python', php: 'php', java: 'java', kt: 'kotlin',
    rs: 'rust', go: 'go', c: 'c', cpp: 'cpp', cs: 'csharp',
    html: 'html', css: 'css', scss: 'scss', less: 'less',
    json: 'json', jsonc: 'jsonc', md: 'markdown', markdown: 'markdown',
    sh: 'shellscript', sql: 'sql', yaml: 'yaml', yml: 'yaml', toml: 'toml',
  };
  if (ext && map[ext]) return map[ext];
  if (ext) {
    try {
      const dotExt = `.${ext}`;
      const matched = languages.getLanguages?.().find((l: any) => l?.extensions?.includes(dotExt));
      if (matched?.id) return matched.id;
    } catch {
      /* ignore */
    }
  }
  return 'plaintext';
}

function buildFallbackPreviewHunks(file: SearchFileResult): SearchMatchHunk[] {
  return file.matches.map((m, idx) => ({
    id: `preview-${m.id}-${idx}`,
    startLine: m.line,
    endLine: m.line,
    text: m.preview,
    matches: [
      {
        hunkLine: 1,
        startColumn: Math.max(1, m.column),
        endColumn: Math.max(1, m.column + Math.max(1, m.matchLength)),
        fileLine: m.line,
      },
    ],
  }));
}

const ContextLinesToggleGlyph: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
    style={{ display: 'block' }}
  >
    <path
      d="M2.5 3.5H13.5M2.5 6.5H9.5M2.5 9.5H13.5M2.5 12.5H9.5"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
    />
  </svg>
);

interface SearchFileGroup {
  filePath: string;
  fileName: string;
  expanded: boolean;
  matchCount: number;
  hunks: SearchMatchHunk[];
}

interface SearchResultMonoCellProps {
  tabId: string;
  filePath: string;
  hunk: SearchMatchHunk;
  settings: Record<string, unknown>;
  compactMode: boolean;
  themeVersion: number;
  scrollRootRef: React.RefObject<HTMLDivElement | null>;
  onCellSaved: (filePath: string, nextContent: string) => void;
  onJumpToFile: (filePath: string, line: number, column?: number) => void;
}

const SearchResultMonoCell: React.FC<SearchResultMonoCellProps> = React.memo(
  ({
    tabId,
    filePath,
    hunk,
    settings,
    compactMode,
    themeVersion,
    scrollRootRef,
    onCellSaved,
    onJumpToFile,
  }) => {
    const wrapRef = useRef<HTMLDivElement>(null);
    const hostRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<IMonoEditor | null>(null);
    const decorationIdsRef = useRef<string[]>([]);
    const hunkRef = useRef<SearchMatchHunk>(hunk);
    const startLineRef = useRef<number>(hunk.startLine);
    const endLineRef = useRef<number>(hunk.endLine);
    const matchesRef = useRef(hunk.matches);
    const matchedFileLinesRef = useRef<Set<number>>(new Set());
    const matchedHunkLinesRef = useRef<Set<number>>(new Set());
    const lastEditedTextRef = useRef<string | null>(null);
    const lastDiskSyncedTextRef = useRef<string>(hunk.text);
    const isApplyingExternalRef = useRef(false);
    const saveTimerRef = useRef<number | null>(null);
    const onCellSavedRef = useRef(onCellSaved);
    onCellSavedRef.current = onCellSaved;

    const [isNearViewport, setIsNearViewport] = useState<boolean>(
      () => typeof IntersectionObserver === 'undefined',
    );
    const [hasLocalEdits, setHasLocalEdits] = useState(false);

    hunkRef.current = hunk;
    matchesRef.current = hunk.matches;

    const matchedFileLines = useMemo(() => {
      const set = new Set<number>();
      for (const m of hunk.matches) {
        set.add(m.fileLine);
      }
      return set;
    }, [hunk.matches]);

    const matchedHunkLines = useMemo(() => {
      const set = new Set<number>();
      for (const m of hunk.matches) {
        set.add(m.hunkLine);
      }
      return set;
    }, [hunk.matches]);

    matchedFileLinesRef.current = matchedFileLines;
    matchedHunkLinesRef.current = matchedHunkLines;

    const computeCellHeight = useCallback(
      (lineCount: number) => {
        const fontSize = Number(settings['editor.fontSize'] ?? 13);
        const rawLh = Number(settings['editor.lineHeight'] ?? 0);
        const lineHeight =
          rawLh > 0 && rawLh < 8
            ? Math.round(fontSize * rawLh)
            : rawLh > 0
              ? Math.round(rawLh)
              : Math.round(fontSize * 1.45);
        const topPad = compactMode ? 0 : 4;
        const bottomPad = compactMode ? 2 : 6;
        return Math.max(24, lineCount * Math.max(16, lineHeight) + topPad + bottomPad);
      },
      [compactMode, settings],
    );

    const [cellHeight, setCellHeight] = useState<number>(() =>
      computeCellHeight(Math.max(1, hunk.text.split(/\r?\n/).length)),
    );

    const language = useMemo(() => guessLanguageForSearchFile(filePath), [filePath]);

    // Observe viewport proximity so only visible/nearby cells allocate a live MonoEditor canvas
    useEffect(() => {
      const el = wrapRef.current;
      if (!el || typeof IntersectionObserver === 'undefined') {
        setIsNearViewport(true);
        return;
      }
      const io = new IntersectionObserver(
        (entries) => {
          const visible = entries.some((e) => e.isIntersecting);
          if (visible) {
            setIsNearViewport(true);
          } else {
            const ed = editorRef.current;
            const keepAlive =
              Boolean(ed?.hasTextFocus?.()) ||
              saveTimerRef.current !== null ||
              hasLocalEdits;
            if (!keepAlive) {
              setIsNearViewport(false);
            }
          }
        },
        {
          root: scrollRootRef.current ?? null,
          rootMargin: '420px 0px',
        },
      );
      io.observe(el);
      return () => io.disconnect();
    }, [scrollRootRef, hasLocalEdits]);

    const shouldMountEditor = isNearViewport || hasLocalEdits;

    const applyMatchDecorations = useCallback(
      (ed: IMonoEditor, foregroundColor?: string) => {
        try {
          const decos: IModelDeltaDecoration[] = matchesRef.current.map((m) => ({
            range: {
              startLineNumber: m.hunkLine,
              startColumn: m.startColumn,
              endLineNumber: m.hunkLine,
              endColumn: m.endColumn,
            },
            options: {
              isWholeLine: false,
              monoBackgroundColor: 'rgba(234, 92, 0, 0.35)',
              ...(compactMode ? {} : { monoBorderColor: 'rgba(234, 92, 0, 0.72)' }),
            },
          }));
          if (compactMode) {
            for (const hunkLine of matchedHunkLinesRef.current) {
              decos.push({
                range: {
                  startLineNumber: hunkLine,
                  startColumn: 1,
                  endLineNumber: hunkLine,
                  endColumn: 1,
                },
                options: {
                  isWholeLine: true,
                  monoLineNumberBold: true,
                  ...(foregroundColor ? { monoLineNumberColor: foregroundColor } : {}),
                },
              });
            }
          }
          decorationIdsRef.current = ed.deltaDecorations(decorationIdsRef.current, decos);
        } catch {
          /* ignore decoration failure */
        }
      },
      [compactMode],
    );

    const recomputeHeight = useCallback(
      (ed: IMonoEditor) => {
        const lines = Math.max(
          1,
          ed.getModel()?.getLineCount?.() ?? ed.getValue().split(/\r?\n/).length,
        );
        const next = computeCellHeight(lines);
        setCellHeight(next);
        requestAnimationFrame(() => ed.layout());
      },
      [computeCellHeight],
    );

    const activateCellEditor = useCallback(
      (ed: IMonoEditor) => {
        commands.setActiveEditor?.(ed as any);
        (window as any).__monoEditor = ed;
        useActiveEditorStore.getState().setActiveEditor(ed, tabId);
      },
      [tabId],
    );

    // Mount / dispose MonoEditor ONLY when entering/leaving viewport or changing file/language/mode
    // NEVER depend on hunk.text / startLine / endLine so typing never remounts the editor or jumps cursor!
    useEffect(() => {
      if (!shouldMountEditor) return;
      const host = hostRef.current;
      if (!host) return;

      const curHunk = hunkRef.current;
      startLineRef.current = curHunk.startLine;
      endLineRef.current = curHunk.endLine;

      registerBuiltinThemes();
      const themePartial = monoThemeService.toPartialEditorTheme();
      const effective = getEffectiveSettingsForLanguage(settings as Record<string, any>, language);
      const monoOpts = buildMonoEditorOptions(effective);

      const minChars = Math.max(
        String(curHunk.endLine).length + (compactMode ? 1 : 0),
        typeof monoOpts.lineNumbersMinChars === 'number' ? monoOpts.lineNumbersMinChars : 3,
      );

      const initialValue = lastEditedTextRef.current ?? curHunk.text;

      const editor = createMonoEditor(host, {
        ...monoOpts,
        uri: isSafUri(filePath) ? Uri.parse(filePath) : Uri.file(filePath),
        value: initialValue,
        language,
        theme: compactMode
          ? {
              ...themePartial,
              ...(themePartial.background ? { gutterBackground: themePartial.background } : {}),
            }
          : themePartial,
        lineNumbers: (n: number) => {
          const actual = startLineRef.current + n - 1;
          return compactMode
            ? formatCompactHunkLineNumber(actual, matchedFileLinesRef.current)
            : String(actual);
        },
        lineNumbersMinChars: minChars,
        folding: false,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        stickyScroll: { enabled: false },
        renderLineHighlight: compactMode ? 'none' : monoOpts.renderLineHighlight,
        padding: compactMode ? { top: 0, bottom: 2 } : { top: 4, bottom: 4 },
        scrollbar: {
          ...(monoOpts.scrollbar ?? {}),
          vertical: 'hidden',
          horizontal: 'hidden',
          horizontalScrollbarSize: 0,
          verticalMinLines: 0,
          alwaysConsumeMouseWheel: false,
        },
        teardrops: {
          ...(monoOpts.teardrops ?? {}),
          hideOnBlur: true,
        },
      });

      editorRef.current = editor;
      monoKeybindingBridge.attach(editor);
      applyMatchDecorations(editor, themePartial.foreground);
      recomputeHeight(editor);

      const subFocus = editor.onDidFocusEditorText?.(() => {
        activateCellEditor(editor);
      });

      const subChange = editor.onDidChangeModelContent((ev) => {
        if (isApplyingExternalRef.current) return;
        recomputeHeight(editor);
        activateCellEditor(editor);
        const nextText = ev.value;
        lastEditedTextRef.current = nextText;
        setHasLocalEdits(true);

        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
        }
        saveTimerRef.current = window.setTimeout(async () => {
          saveTimerRef.current = null;
          try {
            const diskText = await fs.readFile(filePath);
            const { nextFullContent, nextEndLine } = applyHunkEditToFileContent(
              diskText,
              startLineRef.current,
              endLineRef.current,
              nextText,
            );
            endLineRef.current = nextEndLine;
            lastDiskSyncedTextRef.current = nextText;
            await fs.writeFile(filePath, nextFullContent);

            const openEditors = useActiveEditorStore.getState().getEditorsForTab(filePath);
            for (const entry of openEditors) {
              if (entry.editor !== editor && entry.editor.getValue() !== nextFullContent) {
                const pos = entry.editor.getPosition?.();
                entry.editor.setValue(nextFullContent);
                if (pos) entry.editor.setPosition?.(pos);
              }
            }
            const existingVs = useEditorViewStateStore.getState().viewStates[filePath];
            if (existingVs) {
              useEditorViewStateStore.getState().updateViewState(filePath, {
                content: nextFullContent,
                isDirty: false,
              });
            }
            onCellSavedRef.current(filePath, nextFullContent);
          } catch (err) {
            console.error('[SearchEditor] Failed saving cell edit:', err);
          }
        }, 280);
      });

      const ro = new ResizeObserver(() => {
        if (host.clientWidth > 0 && host.clientHeight > 0) {
          editor.layout();
        }
      });
      ro.observe(host);

      return () => {
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        ro.disconnect();
        subFocus?.dispose();
        subChange.dispose();
        if ((window as any).__monoEditor === editor) {
          (window as any).__monoEditor = null;
        }
        if (useActiveEditorStore.getState().activeEditor === editor) {
          useActiveEditorStore.getState().setActiveEditor(null, null);
        }
        editor.dispose();
        editorRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shouldMountEditor, filePath, language, compactMode, tabId]);

    // Update external content / hunk bounds safely WITHOUT ever wiping active user cursor or Undo stack
    useEffect(() => {
      startLineRef.current = hunk.startLine;
      const ed = editorRef.current;
      if (!ed) {
        setCellHeight(computeCellHeight(Math.max(1, hunk.text.split(/\r?\n/).length)));
        return;
      }

      const isSelfEditEcho =
        lastEditedTextRef.current !== null && lastEditedTextRef.current === hunk.text;
      const hasExternalChange = hunk.text !== lastDiskSyncedTextRef.current;
      if (
        !isSelfEditEcho &&
        hasExternalChange &&
        saveTimerRef.current === null &&
        !ed.hasTextFocus?.() &&
        ed.getValue() !== hunk.text
      ) {
        isApplyingExternalRef.current = true;
        try {
          endLineRef.current = hunk.endLine;
          lastEditedTextRef.current = null;
          lastDiskSyncedTextRef.current = hunk.text;
          ed.setValue(hunk.text);
        } finally {
          isApplyingExternalRef.current = false;
        }
      } else if (isSelfEditEcho || !hasExternalChange) {
        lastDiskSyncedTextRef.current = hunk.text;
      }
      applyMatchDecorations(ed, monoThemeService.toPartialEditorTheme().foreground);
      recomputeHeight(ed);
    }, [
      hunk.text,
      hunk.startLine,
      hunk.endLine,
      hunk.matches,
      applyMatchDecorations,
      recomputeHeight,
      computeCellHeight,
    ]);

    // Sync live editor.* settings, hunk bounds & theme changes onto mounted MonoEditor cell
    useEffect(() => {
      const ed = editorRef.current;
      if (!ed) return;
      const themePartial = monoThemeService.toPartialEditorTheme();
      const effective = getEffectiveSettingsForLanguage(settings as Record<string, any>, language);
      const monoOpts = buildMonoEditorOptions(effective);
      ed.updateOptions({
        ...monoOpts,
        theme: compactMode
          ? {
              ...themePartial,
              ...(themePartial.background ? { gutterBackground: themePartial.background } : {}),
            }
          : themePartial,
        lineNumbers: (n: number) => {
          const actual = startLineRef.current + n - 1;
          return compactMode
            ? formatCompactHunkLineNumber(actual, matchedFileLinesRef.current)
            : String(actual);
        },
        lineNumbersMinChars: Math.max(
          String(Math.max(endLineRef.current, hunk.endLine)).length + (compactMode ? 1 : 0),
          typeof monoOpts.lineNumbersMinChars === 'number' ? monoOpts.lineNumbersMinChars : 3,
        ),
        folding: false,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        stickyScroll: { enabled: false },
        renderLineHighlight: compactMode ? 'none' : monoOpts.renderLineHighlight,
        padding: compactMode ? { top: 0, bottom: 2 } : { top: 4, bottom: 4 },
        scrollbar: {
          ...(monoOpts.scrollbar ?? {}),
          vertical: 'hidden',
          horizontal: 'auto',
          verticalMinLines: 0,
          alwaysConsumeMouseWheel: false,
        },
        teardrops: {
          ...(monoOpts.teardrops ?? {}),
          hideOnBlur: true,
        },
      });
      applyMatchDecorations(ed, themePartial.foreground);
      recomputeHeight(ed);
    }, [
      settings,
      language,
      compactMode,
      themeVersion,
      hunk.startLine,
      hunk.endLine,
      matchedFileLines,
      applyMatchDecorations,
      recomputeHeight,
    ]);

    return (
      <div
        ref={wrapRef}
        className="ms-search-editor-hunk-wrap"
        onPointerDownCapture={() => {
          // Blur header <input> before focusing MonoEditor so Undo / Ctrl+Z always hits this cell
          const active = document.activeElement as HTMLElement | null;
          if (active && active.closest('.ms-search-editor-header')) {
            active.blur();
          }
          if (editorRef.current) {
            activateCellEditor(editorRef.current);
          }
        }}
      >
        {!compactMode && (
          <div className="ms-search-editor-hunk-bar">
            <span>
              {t('Lines {0}–{1} ({2} match)', hunk.startLine, hunk.endLine, hunk.matches.length)}
            </span>
            <button
              type="button"
              className="ms-search-editor-hunk-jump"
              onClick={() =>
                onJumpToFile(
                  filePath,
                  hunk.matches[0]?.fileLine ?? hunk.startLine,
                  hunk.matches[0]?.startColumn ?? 1,
                )
              }
            >
              {t('Open Line {0}', hunk.matches[0]?.fileLine ?? hunk.startLine)}
            </button>
          </div>
        )}
        {shouldMountEditor ? (
          <div
            ref={hostRef}
            className="ms-search-editor-cell-host"
            style={{ height: `${cellHeight}px` }}
          />
        ) : (
          <div
            className="ms-search-editor-cell-placeholder"
            style={{ height: `${cellHeight}px` }}
          >
            {hunk.text.split(/\r?\n/).slice(0, 3).map((ln, idx) => (
              <div key={idx} className="ms-search-editor-placeholder-line">
                <span className="ms-search-editor-placeholder-ln">
                  {hunk.startLine + idx}
                </span>
                <span className="ms-search-editor-placeholder-code">{ln || ' '}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  },
);

interface CompactSearchFilePathProps {
  label: string;
  filePath: string;
  onOpenFile: () => void;
  onDismissFile: () => void;
}

const CompactSearchFilePath: React.FC<CompactSearchFilePathProps> = ({
  label,
  filePath,
  onOpenFile,
  onDismissFile,
}) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);
  const [isSelectionArmed, setIsSelectionArmed] = useState(false);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const selectFullPathText = useCallback(() => {
    const el = textRef.current;
    if (!el || typeof window === 'undefined') return;
    setIsSelectionArmed(true);
    requestAnimationFrame(() => {
      try {
        el.focus({ preventScroll: true });
        const sel = window.getSelection();
        if (!sel) return;
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      } catch {
        /* ignore selection error */
      }
    });
  }, []);

  useEffect(() => {
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Backspace' && e.key !== 'Delete') return;
      const el = textRef.current;
      const row = rowRef.current;
      if (!el || !row) return;
      const active = document.activeElement;
      const sel = window.getSelection();
      const selInPath =
        Boolean(sel && sel.rangeCount > 0 && !sel.isCollapsed) &&
        (el.contains(sel!.anchorNode) || el.contains(sel!.focusNode));
      if (selInPath || active === el || active === row) {
        e.preventDefault();
        e.stopPropagation();
        sel?.removeAllRanges();
        setIsSelectionArmed(false);
        onDismissFile();
      }
    };
    window.addEventListener('keydown', onWindowKeyDown, true);
    return () => window.removeEventListener('keydown', onWindowKeyDown, true);
  }, [onDismissFile]);

  useEffect(() => () => clearLongPressTimer(), [clearLongPressTimer]);

  return (
    <div
      ref={rowRef}
      className="ms-search-editor-compact-path"
      title={filePath}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        suppressClickRef.current = false;
        downPosRef.current = { x: e.clientX, y: e.clientY };
        clearLongPressTimer();
        longPressTimerRef.current = window.setTimeout(() => {
          longPressTimerRef.current = null;
          suppressClickRef.current = true;
          selectFullPathText();
        }, 400);
      }}
      onPointerMove={(e) => {
        if (!downPosRef.current) return;
        const dist = Math.hypot(
          e.clientX - downPosRef.current.x,
          e.clientY - downPosRef.current.y,
        );
        if (dist > 8) {
          clearLongPressTimer();
          downPosRef.current = null;
        }
      }}
      onPointerUp={() => {
        clearLongPressTimer();
        downPosRef.current = null;
      }}
      onPointerCancel={() => {
        clearLongPressTimer();
        downPosRef.current = null;
      }}
      onContextMenu={(e) => {
        if (suppressClickRef.current) {
          e.preventDefault();
        }
      }}
      onClick={() => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        const sel = window.getSelection();
        if (
          sel &&
          !sel.isCollapsed &&
          textRef.current &&
          (textRef.current.contains(sel.anchorNode) || textRef.current.contains(sel.focusNode))
        ) {
          return;
        }
        onOpenFile();
      }}
    >
      <span
        ref={textRef}
        className="ms-search-editor-compact-path-text"
        tabIndex={0}
        contentEditable={isSelectionArmed ? 'plaintext-only' : false}
        suppressContentEditableWarning
        spellCheck={false}
        onBeforeInput={(e) => {
          const inputType = (e.nativeEvent as InputEvent | undefined)?.inputType || '';
          e.preventDefault();
          if (inputType.startsWith('delete')) {
            window.getSelection()?.removeAllRanges();
            setIsSelectionArmed(false);
            onDismissFile();
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Backspace' || e.key === 'Delete') {
            e.preventDefault();
            e.stopPropagation();
            window.getSelection()?.removeAllRanges();
            setIsSelectionArmed(false);
            onDismissFile();
          } else if (e.key === 'Escape') {
            window.getSelection()?.removeAllRanges();
            setIsSelectionArmed(false);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            onOpenFile();
          }
        }}
        onBlur={() => {
          setIsSelectionArmed(false);
        }}
      >
        {label}
      </span>
    </div>
  );
};

interface LazyFileCardObserverProps {
  filePath: string;
  scrollRootRef: React.RefObject<HTMLDivElement | null>;
  onNeedFileContent: (filePath: string) => void;
  children: React.ReactNode;
}

const LazyFileCardObserver: React.FC<LazyFileCardObserverProps> = ({
  filePath,
  scrollRootRef,
  onNeedFileContent,
  children,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const requestedRef = useRef(false);

  useEffect(() => {
    requestedRef.current = false;
  }, [filePath]);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      if (!requestedRef.current) {
        requestedRef.current = true;
        onNeedFileContent(filePath);
      }
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !requestedRef.current) {
          requestedRef.current = true;
          onNeedFileContent(filePath);
          io.disconnect();
        }
      },
      {
        root: scrollRootRef.current ?? null,
        rootMargin: '320px 0px',
      },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [filePath, onNeedFileContent, scrollRootRef]);

  return (
    <div ref={ref} className="ms-search-editor-card-slot">
      {children}
    </div>
  );
};

export const SearchEditorView: React.FC<CustomEditorComponentProps> = ({ tabId }) => {
  useLocale();
  const settings = useSettingsStore((s) => s.settings);
  const workspacePath = useExplorerStore((s) => s.workspacePath);
  const { addTab } = useTabStore();

  const initialState = useMemo<PersistedSearchEditorState>(() => {
    const preferredMode = readPreferredSearchEditorUiMode();
    const savedRaw = useEditorViewStateStore.getState().viewStates[tabId]?.content;
    if (savedRaw) {
      try {
        const parsed = JSON.parse(savedRaw);
        if (parsed && typeof parsed === 'object') {
          return {
            ...DEFAULT_SEARCH_EDITOR_STATE,
            ...parsed,
            uiMode:
              parsed.uiMode === 'basic' || parsed.uiMode === 'compact'
                ? parsed.uiMode
                : preferredMode,
          };
        }
      } catch {
        /* ignore */
      }
    }
    const sidebarSearch = useSearchStore.getState();
    return {
      ...DEFAULT_SEARCH_EDITOR_STATE,
      uiMode: preferredMode,
      query: sidebarSearch.searchQuery || '',
      replace: sidebarSearch.replaceQuery || '',
      include: sidebarSearch.includeQuery || '',
      exclude: sidebarSearch.excludeQuery || '',
      matchCase: sidebarSearch.matchCase,
      wholeWord: sidebarSearch.wholeWord,
      useRegex: sidebarSearch.useRegex,
    };
  }, [tabId]);

  const [query, setQuery] = useState(initialState.query);
  const [replace, setReplace] = useState(initialState.replace);
  const [include, setInclude] = useState(initialState.include);
  const [exclude, setExclude] = useState(initialState.exclude);
  const [matchCase, setMatchCase] = useState(initialState.matchCase);
  const [wholeWord, setWholeWord] = useState(initialState.wholeWord);
  const [useRegex, setUseRegex] = useState(initialState.useRegex);
  const [enableContext, setEnableContext] = useState(initialState.enableContext);
  const [contextLines, setContextLines] = useState(initialState.contextLines);
  const [uiMode, setUiMode] = useState<SearchEditorUiMode>(initialState.uiMode);
  const [isReplaceOpen, setIsReplaceOpen] = useState(false);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [isModeMenuOpen, setIsModeMenuOpen] = useState(false);

  const [isSearching, setIsSearching] = useState(false);
  const [isTruncated, setIsTruncated] = useState(false);
  const [rawResults, setRawResults] = useState<SearchFileResult[]>([]);
  const [fileContents, setFileContents] = useState<Record<string, string>>({});
  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({});
  const [visibleLimit, setVisibleLimit] = useState<number>(INITIAL_VISIBLE_FILES);
  const [themeVersion, setThemeVersion] = useState<number>(0);

  const searchRunIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const modeMenuWrapRef = useRef<HTMLDivElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);

  // Lazy bounded file-read queue
  const readQueueRef = useRef<string[]>([]);
  const readInFlightRef = useRef<Set<string>>(new Set());
  const readCompletedRef = useRef<Set<string>>(new Set());

  const isCompact = uiMode === 'compact';

  // Keep MonoEditor cell themes & editor canvas background synchronized when MS Code theme changes
  useEffect(() => {
    registerBuiltinThemes();
    const unsub = monoThemeService.onDidChangeColorTheme(() => {
      setThemeVersion((v) => v + 1);
    });
    return () => unsub.dispose();
  }, []);

  const editorCanvasStyle = useMemo(() => {
    const partial = monoThemeService.toPartialEditorTheme();
    const style: React.CSSProperties & Record<string, string> = {};
    if (partial.background) {
      style['--ms-editor-background'] = partial.background;
      style.background = partial.background;
    }
    if (partial.foreground) {
      style['--ms-editor-foreground'] = partial.foreground;
    }
    return style;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [themeVersion, settings['workbench.theme'], settings['workbench.colorTheme']]);

  // Close mode switcher menu when clicking outside
  useEffect(() => {
    if (!isModeMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (modeMenuWrapRef.current && !modeMenuWrapRef.current.contains(e.target as Node)) {
        setIsModeMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [isModeMenuOpen]);

  // Persist query & options to viewStateStore
  useEffect(() => {
    const payload: PersistedSearchEditorState = {
      query,
      replace,
      include,
      exclude,
      matchCase,
      wholeWord,
      useRegex,
      enableContext,
      contextLines,
      uiMode,
    };
    useEditorViewStateStore.getState().updateViewState(tabId, {
      content: JSON.stringify(payload),
      isDirty: false,
    });
  }, [
    tabId,
    query,
    replace,
    include,
    exclude,
    matchCase,
    wholeWord,
    useRegex,
    enableContext,
    contextLines,
    uiMode,
  ]);

  const pumpReadQueue = useCallback((expectedRunId: number) => {
    if (searchRunIdRef.current !== expectedRunId) return;
    while (
      readInFlightRef.current.size < MAX_CONCURRENT_FILE_READS &&
      readQueueRef.current.length > 0
    ) {
      const targetPath = readQueueRef.current.shift()!;
      if (readInFlightRef.current.has(targetPath) || readCompletedRef.current.has(targetPath)) {
        continue;
      }
      readInFlightRef.current.add(targetPath);
      void fs
        .readFile(targetPath)
        .then((text) => {
          if (searchRunIdRef.current !== expectedRunId) return;
          readCompletedRef.current.add(targetPath);
          setFileContents((prev) =>
            prev[targetPath] === text ? prev : { ...prev, [targetPath]: text },
          );
        })
        .catch(() => {
          readCompletedRef.current.add(targetPath);
        })
        .finally(() => {
          readInFlightRef.current.delete(targetPath);
          if (searchRunIdRef.current === expectedRunId) {
            pumpReadQueue(expectedRunId);
          }
        });
    }
  }, []);

  const requestFileContent = useCallback(
    (filePath: string) => {
      if (readCompletedRef.current.has(filePath) || readInFlightRef.current.has(filePath)) return;
      if (!readQueueRef.current.includes(filePath)) {
        readQueueRef.current.push(filePath);
      }
      pumpReadQueue(searchRunIdRef.current);
    },
    [pumpReadQueue],
  );

  const handleChangeUiMode = useCallback((nextMode: SearchEditorUiMode) => {
    setUiMode(nextMode);
    writePreferredSearchEditorUiMode(nextMode);
    setIsModeMenuOpen(false);
  }, []);

  const runSearch = useCallback(async () => {
    abortControllerRef.current?.abort();
    const runId = ++searchRunIdRef.current;

    readQueueRef.current = [];
    readInFlightRef.current.clear();
    readCompletedRef.current.clear();

    if (!query.trim() || !workspacePath) {
      abortControllerRef.current = null;
      setRawResults([]);
      setFileContents({});
      setIsTruncated(false);
      setIsSearching(false);
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsSearching(true);
    setIsTruncated(false);
    setVisibleLimit(INITIAL_VISIBLE_FILES);

    const defaultExcludes: string[] =
      (settings['workbench.search.exclude'] as string[]) || [
        '.git',
        'node_modules',
        'dist',
        'build',
        '.*',
      ];
    const includes = include
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const customExcludes = exclude
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const resolved = splitSearchExcludePatterns(defaultExcludes, customExcludes, includes);

    try {
      const response = await searchEngine.search({
        basePath: workspacePath,
        query,
        isRegex: useRegex,
        matchCase,
        wholeWord,
        ignoreDirs: resolved.ignoreDirs,
        ignoreExtensions: resolved.ignoreExtensions,
        includes: resolved.includes,
        excludes: resolved.excludes,
        maxResults: DEFAULT_SEARCH_MAX_RESULTS,
        signal: controller.signal,
      });

      if (controller.signal.aborted || searchRunIdRef.current !== runId) return;

      const results = response.results || [];
      setFileContents({});
      setRawResults(results);
      setIsTruncated(Boolean(response.truncated));
      setExpandedFiles((prev) => {
        const next: Record<string, boolean> = {};
        for (const f of results) {
          next[f.filePath] = prev[f.filePath] ?? true;
        }
        return next;
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        console.error('[SearchEditor] Search failed:', err);
      }
    } finally {
      if (searchRunIdRef.current === runId) {
        setIsSearching(false);
      }
    }
  }, [query, workspacePath, settings, include, exclude, useRegex, matchCase, wholeWord]);

  // Cancel active search on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Debounce live search when query or options change
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runSearch();
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, matchCase, wholeWord, useRegex, include, exclude, workspacePath]);

  const fileGroups = useMemo<SearchFileGroup[]>(() => {
    return rawResults.map((file) => {
      const loadedContent = fileContents[file.filePath];
      const hunks =
        loadedContent !== undefined
          ? buildSearchMatchHunks(loadedContent, file.matches, {
              enableContext,
              contextLines,
            })
          : buildFallbackPreviewHunks(file);
      return {
        filePath: file.filePath,
        fileName: file.fileName,
        expanded: expandedFiles[file.filePath] ?? true,
        matchCount: file.matches.length,
        hunks,
      };
    });
  }, [rawResults, fileContents, enableContext, contextLines, expandedFiles]);

  const visibleFileGroups = useMemo(
    () => fileGroups.slice(0, visibleLimit),
    [fileGroups, visibleLimit],
  );

  // Progressively load more file groups on scroll
  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || visibleLimit >= fileGroups.length) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleLimit((prev) => Math.min(fileGroups.length, prev + VISIBLE_FILES_STEP));
        }
      },
      {
        root: scrollBodyRef.current ?? null,
        rootMargin: '250px 0px',
      },
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [fileGroups.length, visibleLimit]);

  const totalMatches = useMemo(
    () => fileGroups.reduce((sum, g) => sum + g.matchCount, 0),
    [fileGroups],
  );

  const openFileAt = useCallback(
    (filePath: string, line = 1, column = 1) => {
      useNavigationStore.getState().setNavigation(filePath, line, column);
      const name = getDisplayBaseName(filePath, filePath);
      addTab({ id: filePath, type: 'code', title: name, filePath });
    },
    [addTab],
  );

  const handleCellSaved = useCallback((filePath: string, nextContent: string) => {
    readCompletedRef.current.add(filePath);
    setFileContents((prev) => ({ ...prev, [filePath]: nextContent }));
  }, []);

  const handleDismissFile = useCallback((filePath: string) => {
    setRawResults((prev) => dismissSearchResultByFilePath(prev, filePath));
  }, []);

  const handleToggleCollapseAll = useCallback(() => {
    if (fileGroups.length === 0) return;
    const allCollapsedNow = fileGroups.every((g) => !g.expanded);
    const next: Record<string, boolean> = {};
    fileGroups.forEach((g) => {
      next[g.filePath] = allCollapsedNow;
    });
    setExpandedFiles(next);
  }, [fileGroups]);

  const handleClearSearch = useCallback(() => {
    abortControllerRef.current?.abort();
    searchRunIdRef.current++;
    setQuery('');
    setRawResults([]);
    setFileContents({});
    setIsTruncated(false);
    setIsSearching(false);
  }, []);

  const handleReplaceInFile = useCallback(
    async (fileResult: SearchFileResult) => {
      if (!fileResult.matches.length) return;
      try {
        const content = await fs.readFile(fileResult.filePath);
        const lines = content.split('\n');
        const sorted = [...fileResult.matches].sort((a, b) =>
          a.line !== b.line ? b.line - a.line : b.column - a.column,
        );
        for (const m of sorted) {
          const lineIdx = m.line - 1;
          const colIdx = m.column - 1;
          if (lineIdx >= 0 && lineIdx < lines.length) {
            const lineText = lines[lineIdx]!;
            lines[lineIdx] =
              lineText.slice(0, colIdx) + replace + lineText.slice(colIdx + m.matchLength);
          }
        }
        await fs.writeFile(fileResult.filePath, lines.join('\n'));
        void runSearch();
      } catch (err) {
        console.error('[SearchEditor] Replace failed:', err);
      }
    },
    [replace, runSearch],
  );

  const handleReplaceAllFiles = useCallback(async () => {
    for (const file of rawResults) {
      await handleReplaceInFile(file);
    }
  }, [rawResults, handleReplaceInFile]);

  const allCollapsed = fileGroups.length > 0 && fileGroups.every((g) => !g.expanded);

  const statusLabel = isSearching
    ? t('Searching...')
    : query.trim()
      ? t('{0} results in {1} files', totalMatches, fileGroups.length)
      : t('Enter a search pattern to search across the workspace');

  const renderModeSwitcher = () => (
    <div className="ms-search-editor-mode-wrap" ref={modeMenuWrapRef}>
      <button
        type="button"
        className={`ms-search-editor-icon-btn${isModeMenuOpen ? ' active' : ''}`}
        title={t('Search Editor UI Mode')}
        onClick={() => setIsModeMenuOpen((v) => !v)}
      >
        <Icon name="menu" size={14} />
      </button>
      {isModeMenuOpen && (
        <div className="ms-search-editor-mode-menu" role="menu">
          <button
            type="button"
            role="menuitemradio"
            aria-checked={uiMode === 'compact'}
            className={`ms-search-editor-mode-item${uiMode === 'compact' ? ' active' : ''}`}
            onClick={() => handleChangeUiMode('compact')}
          >
            <span>{t('Compact UI')}</span>
            {uiMode === 'compact' && <Icon name="check" size={13} />}
          </button>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={uiMode === 'basic'}
            className={`ms-search-editor-mode-item${uiMode === 'basic' ? ' active' : ''}`}
            onClick={() => handleChangeUiMode('basic')}
          >
            <span>{t('Basic UI')}</span>
            {uiMode === 'basic' && <Icon name="check" size={13} />}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div
      className={`ms-search-editor${isCompact ? ' ms-search-editor--compact' : ''}`}
      style={editorCanvasStyle}
    >
      <div className="ms-search-editor-header">
        <div className="ms-search-editor-top-row">
          <button
            type="button"
            className="ms-search-editor-icon-btn"
            style={{ marginTop: '2px' }}
            title={t('Toggle Replace')}
            onClick={() => setIsReplaceOpen((v) => !v)}
          >
            <Icon name={isReplaceOpen ? 'chevron-down' : 'chevron-right'} size={15} />
          </button>

          <div className="ms-search-editor-fields">
            <div className="ms-search-editor-input-wrap">
              <input
                type="text"
                className="ms-search-editor-input"
                placeholder={t('Search in workspace...')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runSearch();
                }}
              />
              <button
                type="button"
                className={`ms-search-editor-icon-btn${matchCase ? ' active' : ''}`}
                title={t('Match Case')}
                onClick={() => setMatchCase((v) => !v)}
              >
                Aa
              </button>
              <button
                type="button"
                className={`ms-search-editor-icon-btn${wholeWord ? ' active' : ''}`}
                title={t('Match Whole Word')}
                onClick={() => setWholeWord((v) => !v)}
              >
                <Icon name="whole-word" size={14} />
              </button>
              <button
                type="button"
                className={`ms-search-editor-icon-btn${useRegex ? ' active' : ''}`}
                title={t('Use Regular Expression')}
                onClick={() => setUseRegex((v) => !v)}
              >
                .*
              </button>
            </div>

            {isReplaceOpen && (
              <div className="ms-search-editor-input-wrap">
                <input
                  type="text"
                  className="ms-search-editor-input"
                  placeholder={t('Replace with...')}
                  value={replace}
                  onChange={(e) => setReplace(e.target.value)}
                />
                <button
                  type="button"
                  className="ms-search-editor-action-btn primary"
                  disabled={rawResults.length === 0}
                  onClick={() => void handleReplaceAllFiles()}
                >
                  <Icon name="replace-all" size={13} />
                  <span>{t('Replace All')}</span>
                </button>
              </div>
            )}
          </div>

          {isCompact ? (
            <div className="ms-search-editor-compact-trailing">
              <button
                type="button"
                className={`ms-search-editor-icon-btn${isDetailsOpen ? ' active' : ''}`}
                title={t('Toggle Search Details')}
                onClick={() => setIsDetailsOpen((v) => !v)}
              >
                <Icon name="ellipsis" size={15} />
              </button>
              {enableContext && (
                <input
                  type="number"
                  min={0}
                  max={20}
                  aria-label={t('Context Lines')}
                  title={t('Context Lines')}
                  className="ms-search-editor-compact-context-num"
                  value={contextLines}
                  onChange={(e) => {
                    const n = Number.parseInt(e.target.value || '0', 10);
                    setContextLines(Number.isFinite(n) ? Math.max(0, Math.min(20, n)) : 0);
                  }}
                />
              )}
              {renderModeSwitcher()}
              <button
                type="button"
                className={`ms-search-editor-icon-btn${enableContext ? ' active' : ''}`}
                title={t('Toggle Context Lines')}
                onClick={() => setEnableContext((v) => !v)}
              >
                <ContextLinesToggleGlyph size={14} />
              </button>
            </div>
          ) : (
            <div className="ms-search-editor-compact-trailing">
              <button
                type="button"
                className={`ms-search-editor-icon-btn${isDetailsOpen ? ' active' : ''}`}
                title={t('Toggle Search Details')}
                onClick={() => setIsDetailsOpen((v) => !v)}
              >
                <Icon name="ellipsis" size={15} />
              </button>
              {renderModeSwitcher()}
            </div>
          )}
        </div>

        {isCompact ? (
          <div className="ms-search-editor-compact-bar">
            <div className="ms-search-editor-compact-actions">
              <button
                type="button"
                className="ms-search-editor-plain-icon-btn"
                title={t('Search Again')}
                onClick={() => void runSearch()}
                disabled={isSearching || !query.trim()}
              >
                <Icon name="refresh" size={14} />
              </button>
              <button
                type="button"
                className="ms-search-editor-plain-icon-btn"
                title={allCollapsed ? t('Expand All') : t('Collapse All')}
                disabled={fileGroups.length === 0}
                onClick={handleToggleCollapseAll}
              >
                <Icon name={allCollapsed ? 'expand-all' : 'collapse-all'} size={14} />
              </button>
              <button
                type="button"
                className="ms-search-editor-plain-icon-btn"
                title={t('Clear')}
                disabled={!query && rawResults.length === 0}
                onClick={handleClearSearch}
              >
                <Icon name="clear-all" size={14} />
              </button>
            </div>
            <span className="ms-search-editor-compact-status">{statusLabel}</span>
          </div>
        ) : (
          <div className="ms-search-editor-controls-row">
            <div className="ms-search-editor-context-group">
              <label className="ms-search-editor-check">
                <input
                  type="checkbox"
                  checked={enableContext}
                  onChange={(e) => setEnableContext(e.target.checked)}
                />
                <span>{t('Context Lines')}</span>
              </label>
              {enableContext && (
                <input
                  type="number"
                  min={0}
                  max={20}
                  className="ms-search-editor-context-num"
                  value={contextLines}
                  onChange={(e) => {
                    const n = Number.parseInt(e.target.value || '0', 10);
                    setContextLines(Number.isFinite(n) ? Math.max(0, Math.min(20, n)) : 0);
                  }}
                />
              )}
            </div>

            <div className="ms-search-editor-context-group">
              <button
                type="button"
                className="ms-search-editor-action-btn"
                onClick={() => void runSearch()}
                disabled={isSearching || !query.trim()}
              >
                <Icon name="refresh" size={13} />
                <span>{t('Search Again')}</span>
              </button>
              <button
                type="button"
                className="ms-search-editor-action-btn"
                disabled={fileGroups.length === 0}
                onClick={handleToggleCollapseAll}
              >
                <Icon name={allCollapsed ? 'expand-all' : 'collapse-all'} size={13} />
                <span>{allCollapsed ? t('Expand All') : t('Collapse All')}</span>
              </button>
              <button
                type="button"
                className="ms-search-editor-action-btn"
                disabled={!query && rawResults.length === 0}
                onClick={handleClearSearch}
              >
                <Icon name="clear-all" size={13} />
                <span>{t('Clear')}</span>
              </button>
            </div>
          </div>
        )}

        {isDetailsOpen && (
          <div className="ms-search-editor-details-grid">
            <div>
              <div className="ms-search-editor-detail-label">{t('files to include')}</div>
              <div className="ms-search-editor-input-wrap">
                <input
                  type="text"
                  className="ms-search-editor-input"
                  placeholder="e.g. *.ts, src/**"
                  value={include}
                  onChange={(e) => setInclude(e.target.value)}
                />
              </div>
            </div>
            <div>
              <div className="ms-search-editor-detail-label">{t('files to exclude')}</div>
              <div className="ms-search-editor-input-wrap">
                <input
                  type="text"
                  className="ms-search-editor-input"
                  placeholder="e.g. node_modules, dist"
                  value={exclude}
                  onChange={(e) => setExclude(e.target.value)}
                />
              </div>
            </div>
          </div>
        )}

        {!isCompact && (
          <div className="ms-search-editor-status">
            <span>{statusLabel}</span>
          </div>
        )}
      </div>

      <div ref={scrollBodyRef} className="ms-search-editor-body" style={editorCanvasStyle}>
        {isTruncated && !isSearching && (
          <div className="ms-search-editor-truncated-banner" role="status">
            <Icon name="warning" size={13} />
            <span>{t('Showing first {0} matches. Refine your query for more.', totalMatches)}</span>
          </div>
        )}

        {!workspacePath ? (
          <div className="ms-search-editor-empty">
            {t('Open a workspace folder to search files.')}
          </div>
        ) : fileGroups.length === 0 && query.trim() && !isSearching ? (
          <div className="ms-search-editor-empty">{t('No results found.')}</div>
        ) : isCompact ? (
          visibleFileGroups.map((group) => {
            const firstMatch = group.hunks[0]?.matches[0];
            const pathLabel = formatSearchEditorPathLabel(group.filePath, workspacePath);
            return (
              <LazyFileCardObserver
                key={group.filePath}
                filePath={group.filePath}
                scrollRootRef={scrollBodyRef}
                onNeedFileContent={requestFileContent}
              >
                <div className="ms-search-editor-compact-group">
                  <CompactSearchFilePath
                    label={pathLabel}
                    filePath={group.filePath}
                    onOpenFile={() =>
                      openFileAt(
                        group.filePath,
                        firstMatch?.fileLine ?? group.hunks[0]?.startLine ?? 1,
                        firstMatch?.startColumn ?? 1,
                      )
                    }
                    onDismissFile={() => handleDismissFile(group.filePath)}
                  />
                  {group.expanded && (
                    <div className="ms-search-editor-compact-hunks">
                      {group.hunks.map((hunk, hunkIdx) => (
                        <SearchResultMonoCell
                          key={`${group.filePath}::${hunkIdx}`}
                          tabId={tabId}
                          filePath={group.filePath}
                          hunk={hunk}
                          settings={settings}
                          compactMode
                          themeVersion={themeVersion}
                          scrollRootRef={scrollBodyRef}
                          onCellSaved={handleCellSaved}
                          onJumpToFile={openFileAt}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </LazyFileCardObserver>
            );
          })
        ) : (
          visibleFileGroups.map((group) => (
            <LazyFileCardObserver
              key={group.filePath}
              filePath={group.filePath}
              scrollRootRef={scrollBodyRef}
              onNeedFileContent={requestFileContent}
            >
              <div className="ms-search-editor-file-card">
                <div
                  className="ms-search-editor-file-header"
                  onClick={() =>
                    setExpandedFiles((prev) => ({
                      ...prev,
                      [group.filePath]: !group.expanded,
                    }))
                  }
                >
                  <div className="ms-search-editor-file-title">
                    <Icon
                      name={group.expanded ? 'chevron-down' : 'chevron-right'}
                      size={15}
                    />
                    <FileIcon name={group.fileName} isDir={false} />
                    <span className="ms-search-editor-fullpath" title={group.filePath}>
                      {group.filePath}
                    </span>
                  </div>

                  <div
                    className="ms-search-editor-file-meta"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="ms-search-editor-count">{group.matchCount}</span>
                    {isReplaceOpen && (
                      <button
                        type="button"
                        className="ms-search-editor-icon-btn"
                        title={t('Replace in File')}
                        onClick={() => {
                          const target = rawResults.find((r) => r.filePath === group.filePath);
                          if (target) void handleReplaceInFile(target);
                        }}
                      >
                        <Icon name="replace-all" size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="ms-search-editor-icon-btn"
                      title={t('Open File')}
                      onClick={() => openFileAt(group.filePath, group.hunks[0]?.startLine ?? 1)}
                    >
                      <Icon name="go-to-file" size={14} />
                    </button>
                    <button
                      type="button"
                      className="ms-search-editor-icon-btn"
                      title={t('Dismiss')}
                      onClick={() => handleDismissFile(group.filePath)}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </div>
                </div>

                {group.expanded && (
                  <div>
                    {group.hunks.map((hunk, hunkIdx) => (
                      <SearchResultMonoCell
                        key={`${group.filePath}::${hunkIdx}`}
                        tabId={tabId}
                        filePath={group.filePath}
                        hunk={hunk}
                        settings={settings}
                        compactMode={false}
                        themeVersion={themeVersion}
                        scrollRootRef={scrollBodyRef}
                        onCellSaved={handleCellSaved}
                        onJumpToFile={openFileAt}
                      />
                    ))}
                  </div>
                )}
              </div>
            </LazyFileCardObserver>
          ))
        )}

        {visibleLimit < fileGroups.length && (
          <div ref={loadMoreSentinelRef} className="ms-search-editor-load-more">
            <button
              type="button"
              className="ms-search-editor-action-btn"
              onClick={() =>
                setVisibleLimit((prev) => Math.min(fileGroups.length, prev + VISIBLE_FILES_STEP))
              }
            >
              <span>
                {t('Show more files ({0} remaining)', fileGroups.length - visibleLimit)}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
