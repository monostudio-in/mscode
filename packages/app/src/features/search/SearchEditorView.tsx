// src/features/search/SearchEditorView.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createMonoEditor,
  type IMonoEditor,
  languages,
  monoThemeService,
  registerBuiltinThemes,
  Uri,
} from '@mono/editor';
import type { CustomEditorComponentProps } from '@/core/extensionAPI/registry/editorRegistry';
import { fs } from '@/core/fileSystem';
import { searchEngine } from '@/core/services/searchService';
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
import { t } from '@/core/l10n';
import {
  applyHunkEditToFileContent,
  buildSearchMatchHunks,
  DEFAULT_SEARCH_EDITOR_STATE,
  type PersistedSearchEditorState,
  type SearchMatchHunk,
} from './searchEditorUtils';
import './SearchEditorView.css';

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
  onCellSaved: (filePath: string, nextContent: string) => void;
  onJumpToFile: (filePath: string, line: number, column?: number) => void;
}

const SearchResultMonoCell: React.FC<SearchResultMonoCellProps> = React.memo(
  ({ tabId, filePath, hunk, settings, onCellSaved, onJumpToFile }) => {
    const hostRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<IMonoEditor | null>(null);
    const decorationIdsRef = useRef<string[]>([]);
    const endLineRef = useRef<number>(hunk.endLine);
    const saveTimerRef = useRef<number | null>(null);
    const [cellHeight, setCellHeight] = useState<number>(() => {
      const lineCount = Math.max(1, hunk.text.split(/\r?\n/).length);
      return Math.min(380, Math.max(46, lineCount * 19 + 14));
    });

    const language = useMemo(() => guessLanguageForSearchFile(filePath), [filePath]);

    const applyMatchDecorations = useCallback(
      (ed: IMonoEditor) => {
        try {
          decorationIdsRef.current = ed.deltaDecorations(
            decorationIdsRef.current,
            hunk.matches.map((m) => ({
              range: {
                startLineNumber: m.hunkLine,
                startColumn: m.startColumn,
                endLineNumber: m.hunkLine,
                endColumn: m.endColumn,
              },
              options: {
                isWholeLine: false,
                monoBackgroundColor: 'rgba(234, 92, 0, 0.35)',
                monoBorderColor: 'rgba(234, 92, 0, 0.72)',
              },
            })),
          );
        } catch {
          /* ignore decoration failure */
        }
      },
      [hunk.matches],
    );

    const recomputeHeight = useCallback((ed: IMonoEditor) => {
      const lines = Math.max(
        1,
        ed.getModel()?.getLineCount?.() ?? ed.getValue().split(/\r?\n/).length,
      );
      const lineHeight = Number(settings['editor.lineHeight'] ?? 0) || Math.round(Number(settings['editor.fontSize'] ?? 13) * 1.45);
      const next = Math.min(400, Math.max(46, lines * Math.max(16, lineHeight) + 14));
      setCellHeight(next);
      requestAnimationFrame(() => ed.layout());
    }, [settings]);

    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      endLineRef.current = hunk.endLine;

      registerBuiltinThemes();
      const themePartial = monoThemeService.toPartialEditorTheme();
      const effective = getEffectiveSettingsForLanguage(settings as Record<string, any>, language);
      const monoOpts = buildMonoEditorOptions(effective);

      const minChars = Math.max(
        String(hunk.endLine).length,
        typeof monoOpts.lineNumbersMinChars === 'number' ? monoOpts.lineNumbersMinChars : 3,
      );

      const editor = createMonoEditor(host, {
        ...monoOpts,
        uri: Uri.file(filePath),
        value: hunk.text,
        language,
        theme: themePartial,
        lineNumbers: (n: number) => String(hunk.startLine + n - 1),
        lineNumbersMinChars: minChars,
        folding: false,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        stickyScroll: { enabled: false },
        scrollbar: {
          ...(monoOpts.scrollbar ?? {}),
          vertical: 'hidden',
          horizontal: 'auto',
          verticalMinLines: 0,
        },
      });

      editorRef.current = editor;
      monoKeybindingBridge.attach(editor);
      applyMatchDecorations(editor);
      recomputeHeight(editor);

      const subFocus = editor.onDidFocusEditorText?.(() => {
        commands.setActiveEditor?.(editor as any);
        (window as any).__monoEditor = editor;
        useActiveEditorStore.getState().setActiveEditor(editor, tabId);
      });

      const subChange = editor.onDidChangeModelContent((ev) => {
        recomputeHeight(editor);
        const nextText = ev.value;
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
        }
        saveTimerRef.current = window.setTimeout(async () => {
          try {
            const diskText = await fs.readFile(filePath);
            const { nextFullContent, nextEndLine } = applyHunkEditToFileContent(
              diskText,
              hunk.startLine,
              endLineRef.current,
              nextText,
            );
            endLineRef.current = nextEndLine;
            await fs.writeFile(filePath, nextFullContent);
            // Keep any open code tab editor / viewState synced cleanly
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
            onCellSaved(filePath, nextFullContent);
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
        }
        ro.disconnect();
        subFocus?.dispose();
        subChange.dispose();
        if ((window as any).__monoEditor === editor) {
          (window as any).__monoEditor = null;
        }
        editor.dispose();
        editorRef.current = null;
      };
      // Re-mount cleanly when the underlying hunk definition updates
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filePath, hunk.id, hunk.startLine, hunk.text, language]);

    // Sync live editor.* settings onto mounted MonoEditor cell
    useEffect(() => {
      const ed = editorRef.current;
      if (!ed) return;
      const effective = getEffectiveSettingsForLanguage(settings as Record<string, any>, language);
      const monoOpts = buildMonoEditorOptions(effective);
      ed.updateOptions({
        ...monoOpts,
        lineNumbers: (n: number) => String(hunk.startLine + n - 1),
        lineNumbersMinChars: Math.max(
          String(hunk.endLine).length,
          typeof monoOpts.lineNumbersMinChars === 'number' ? monoOpts.lineNumbersMinChars : 3,
        ),
        folding: false,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        stickyScroll: { enabled: false },
        scrollbar: {
          ...(monoOpts.scrollbar ?? {}),
          vertical: 'hidden',
          horizontal: 'auto',
          verticalMinLines: 0,
        },
      });
      recomputeHeight(ed);
    }, [settings, language, hunk.startLine, hunk.endLine, recomputeHeight]);

    return (
      <div className="ms-search-editor-hunk-wrap">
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
        <div
          ref={hostRef}
          className="ms-search-editor-cell-host"
          style={{ height: `${cellHeight}px` }}
        />
      </div>
    );
  },
);

export const SearchEditorView: React.FC<CustomEditorComponentProps> = ({ tabId }) => {
  const settings = useSettingsStore((s) => s.settings);
  const workspacePath = useExplorerStore((s) => s.workspacePath);
  const { addTab } = useTabStore();

  const initialState = useMemo<PersistedSearchEditorState>(() => {
    const savedRaw = useEditorViewStateStore.getState().viewStates[tabId]?.content;
    if (savedRaw) {
      try {
        const parsed = JSON.parse(savedRaw);
        if (parsed && typeof parsed === 'object') {
          return { ...DEFAULT_SEARCH_EDITOR_STATE, ...parsed };
        }
      } catch {
        /* ignore */
      }
    }
    const sidebarSearch = useSearchStore.getState();
    return {
      ...DEFAULT_SEARCH_EDITOR_STATE,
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
  const [isReplaceOpen, setIsReplaceOpen] = useState(false);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);

  const [isSearching, setIsSearching] = useState(false);
  const [rawResults, setRawResults] = useState<SearchFileResult[]>([]);
  const [fileContents, setFileContents] = useState<Record<string, string>>({});
  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({});
  const searchRunIdRef = useRef(0);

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
    };
    useEditorViewStateStore.getState().updateViewState(tabId, {
      content: JSON.stringify(payload),
      isDirty: false,
    });
  }, [tabId, query, replace, include, exclude, matchCase, wholeWord, useRegex, enableContext, contextLines]);

  const runSearch = useCallback(async () => {
    const runId = ++searchRunIdRef.current;
    if (!query.trim() || !workspacePath) {
      setRawResults([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    const defaultExcludes: string[] =
      (settings['workbench.search.exclude'] as string[]) || ['.git', 'node_modules', 'dist', 'build', '.*'];
    const includes = include.split(',').map((s) => s.trim()).filter(Boolean);
    const customExcludes = exclude.split(',').map((s) => s.trim()).filter(Boolean);
    const finalExcludes = [...defaultExcludes, ...customExcludes].filter(
      (ex) => !includes.some((inc) => inc.includes(ex) || ex.includes(inc)),
    );

    try {
      const response = await searchEngine.search({
        basePath: workspacePath,
        query,
        isRegex: useRegex,
        matchCase,
        wholeWord,
        includes,
        excludes: finalExcludes,
      } as any);
      if (searchRunIdRef.current !== runId) return;

      const results = response.results || [];
      setRawResults(results);

      const loaded: Record<string, string> = {};
      const nextExpanded: Record<string, boolean> = {};
      await Promise.all(
        results.slice(0, 60).map(async (file) => {
          try {
            loaded[file.filePath] = await fs.readFile(file.filePath);
          } catch {
            loaded[file.filePath] = file.matches.map((m) => m.preview).join('\n');
          }
          nextExpanded[file.filePath] = expandedFiles[file.filePath] ?? true;
        }),
      );
      if (searchRunIdRef.current !== runId) return;
      setFileContents(loaded);
      setExpandedFiles((prev) => ({ ...nextExpanded, ...prev }));
    } catch (err) {
      console.error('[SearchEditor] Search failed:', err);
    } finally {
      if (searchRunIdRef.current === runId) {
        setIsSearching(false);
      }
    }
  }, [query, workspacePath, settings, include, exclude, useRegex, matchCase, wholeWord, expandedFiles]);

  // Debounce live search when query or options change
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runSearch();
    }, 320);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, matchCase, wholeWord, useRegex, include, exclude, workspacePath]);

  const fileGroups = useMemo<SearchFileGroup[]>(() => {
    return rawResults.map((file) => {
      const content = fileContents[file.filePath] ?? file.matches.map((m) => m.preview).join('\n');
      const hunks = buildSearchMatchHunks(content, file.matches, {
        enableContext,
        contextLines,
      });
      return {
        filePath: file.filePath,
        fileName: file.fileName,
        expanded: expandedFiles[file.filePath] ?? true,
        matchCount: file.matches.length,
        hunks,
      };
    });
  }, [rawResults, fileContents, enableContext, contextLines, expandedFiles]);

  const totalMatches = useMemo(
    () => fileGroups.reduce((sum, g) => sum + g.matchCount, 0),
    [fileGroups],
  );

  const openFileAt = useCallback(
    (filePath: string, line = 1, column = 1) => {
      useNavigationStore.getState().setNavigation(filePath, line, column);
      const name = filePath.split(/[\\/]/).pop() || filePath;
      addTab({ id: filePath, type: 'code', title: name, filePath });
    },
    [addTab],
  );

  const handleCellSaved = useCallback((filePath: string, nextContent: string) => {
    setFileContents((prev) => ({ ...prev, [filePath]: nextContent }));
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

  return (
    <div className="ms-search-editor">
      <div className="ms-search-editor-header">
        <div className="ms-search-editor-top-row">
          <button
            type="button"
            className="ms-search-editor-icon-btn"
            style={{ marginTop: '3px' }}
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

          <button
            type="button"
            className={`ms-search-editor-icon-btn${isDetailsOpen ? ' active' : ''}`}
            style={{ marginTop: '3px' }}
            title={t('Toggle Search Details')}
            onClick={() => setIsDetailsOpen((v) => !v)}
          >
            <Icon name="ellipsis" size={15} />
          </button>
        </div>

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
              onClick={() => {
                const next: Record<string, boolean> = {};
                fileGroups.forEach((g) => {
                  next[g.filePath] = allCollapsed;
                });
                setExpandedFiles(next);
              }}
            >
              <Icon name={allCollapsed ? 'expand-all' : 'collapse-all'} size={13} />
              <span>{allCollapsed ? t('Expand All') : t('Collapse All')}</span>
            </button>
            <button
              type="button"
              className="ms-search-editor-action-btn"
              disabled={!query && rawResults.length === 0}
              onClick={() => {
                setQuery('');
                setRawResults([]);
              }}
            >
              <Icon name="clear-all" size={13} />
              <span>{t('Clear')}</span>
            </button>
          </div>
        </div>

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

        <div className="ms-search-editor-status">
          <span>
            {isSearching
              ? t('Searching...')
              : query.trim()
                ? t('{0} results in {1} files', totalMatches, fileGroups.length)
                : t('Enter a search pattern to search across the workspace')}
          </span>
        </div>
      </div>

      <div className="ms-search-editor-body">
        {!workspacePath ? (
          <div className="ms-search-editor-empty">
            {t('Open a workspace folder to search files.')}
          </div>
        ) : fileGroups.length === 0 && query.trim() && !isSearching ? (
          <div className="ms-search-editor-empty">{t('No results found.')}</div>
        ) : (
          fileGroups.map((group) => (
            <div key={group.filePath} className="ms-search-editor-file-card">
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
                    onClick={() =>
                      setRawResults((prev) => prev.filter((r) => r.filePath !== group.filePath))
                    }
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              </div>

              {group.expanded && (
                <div>
                  {group.hunks.map((hunk) => (
                    <SearchResultMonoCell
                      key={hunk.id}
                      tabId={tabId}
                      filePath={group.filePath}
                      hunk={hunk}
                      settings={settings}
                      onCellSaved={handleCellSaved}
                      onJumpToFile={openFileAt}
                    />
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
