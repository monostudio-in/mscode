// Default engine: Mono Editor (canvas).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createMonoEditor,
  type IMonoEditor,
  languages,
  monoThemeService,
  registerBuiltinThemes,
  Uri,
} from '@mono/editor';
import { useProblemsStore } from '@/features/termis/components/problems/store/problemsStore';
import {
  getEffectiveSettingsForLanguage,
  useSettingsStore,
} from '@/features/settings/store/settingsStore';
import { useFileLoader } from './hooks/useFileLoader';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { useTerminalBoot } from '@/features/termis/components/terminal/hooks/useTerminalBoot';
import { useMonoPaletteProviders } from './hooks/useMonoPaletteProviders';
import { useMonoEditorBridge } from './hooks/useMonoEditorBridge';
import { useEditorGitDecorations } from './hooks/useEditorGitDecorations';
import { useEditorGitBlame } from './hooks/useEditorGitBlame';
import { useMergeConflictCodeLens } from './mono/mergeConflictProvider';
import { useLspSync } from './hooks/useLspSync';
import { buildMonoEditorOptions } from './mono/monoOptions';
import { usePaletteStore } from '@/store/paletteStore';
import { useTabStore } from '@/store/tabStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { monoKeybindingBridge } from '@/core/keybindings/monoKeybindingBridge';
import { Breadcrumbs } from './components/BreadCrumb/Breadcrumbs';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useQuickKeyboardStore } from '@/store/quickKeyboardStore';
import { ensureHtmlEmmetRegistered } from '@/core/services/lsp/providers/completion';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import {
  checkTabExternalChange,
  openExternalChangeDiff,
  reloadTabFromDisk,
  useExternalConflictStore,
} from '@/core/services/externalFileSyncService';
import { saveTabById } from '@/core/services/fileSaveService';
import './CodeEditor.css';

interface CodeEditorProps {
  tabId: string;
  filePath: string;
  tab?: { showBreadcrumb?: boolean; showStatusBar?: boolean; showQuickBar?: boolean };
}

function guessLanguage(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop()?.toLowerCase() || '';
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile') return 'makefile';

  const ext = base.includes('.') ? base.split('.').pop() || '' : '';
  const map: Record<string, string> = {
    js: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'typescript', mts: 'typescript', cts: 'typescript',
    tsx: 'typescriptreact', jsx: 'javascriptreact',
    py: 'python', pyw: 'python',
    php: 'php', phtml: 'php', php3: 'php', php4: 'php', php5: 'php',
    java: 'java', kt: 'kotlin', kts: 'kotlin', rs: 'rust',
    go: 'go', c: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', h: 'c', hpp: 'cpp', hh: 'cpp', hxx: 'cpp',
    cs: 'csharp', dart: 'dart', rb: 'ruby', swift: 'swift', lua: 'lua', scala: 'scala',
    html: 'html', htm: 'html', xhtml: 'html',
    css: 'css', scss: 'scss', less: 'less',
    json: 'json', jsonc: 'jsonc',
    md: 'markdown', markdown: 'markdown',
    xml: 'xml', svg: 'xml',
    sh: 'shellscript', bash: 'shellscript', zsh: 'shellscript',
    sql: 'sql',
    yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'ini',
    vue: 'vue', svelte: 'svelte',
  };
  if (ext && map[ext]) return map[ext];

  if (ext) {
    const dotExt = `.${ext}`;
    try {
      const matched = languages.getLanguages?.().find((l: any) =>
        l?.extensions?.includes(dotExt),
      );
      if (matched?.id) return matched.id;
    } catch {
      /* fallback */
    }
  }
  return 'plaintext';
}

export const CodeEditor: React.FC<CodeEditorProps> = ({ tabId, filePath, tab }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<IMonoEditor | null>(null);
  const [paletteHost, setPaletteHost] = useState<IMonoEditor | null>(null);
  const settings = useSettingsStore((s) => s.settings);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const tabReadOnly = useTabStore(
    (s) => Boolean(s.tabs.find((t) => t.id === tabId)?.readOnly),
  );
  const updateViewState = useEditorViewStateStore((s) => s.updateViewState);
  const { initialContent, isLoading, handleEditorChange } = useFileLoader({ tabId, filePath });
  const externalConflict = useExternalConflictStore((s) => s.conflicts[tabId]);
  const [bannerDismissedAt, setBannerDismissedAt] = useState<number>(0);

  useTerminalBoot();
  useMonoPaletteProviders(activeTabId === tabId ? paletteHost : null);
  useMonoEditorBridge({
    editor: paletteHost,
    tabId,
    filePath,
    settings: settings as Record<string, unknown>,
    isLoading,
    tabReadOnly,
  });
  useLspSync(paletteHost, tabId);
  useEditorGitDecorations(paletteHost, filePath, tabReadOnly, tabId);
  useEditorGitBlame(paletteHost, tabId, filePath);
  useMergeConflictCodeLens(paletteHost, filePath, tabReadOnly);

  const language = useMemo(() => guessLanguage(filePath), [filePath]);

  // Keep active editor store synced when tab becomes active
  useEffect(() => {
    if (activeTabId === tabId && editorRef.current) {
      useActiveEditorStore.getState().setActiveEditor(editorRef.current, tabId);
      commands.setActiveEditor?.(editorRef.current as any);
      (window as any).__monoEditor = editorRef.current;
    }
  }, [activeTabId, tabId, paletteHost]);

  // Detect external disk changes on tab activation, window focus, visibility return, and gentle poll
  useEffect(() => {
    if (isLoading || activeTabId !== tabId || !filePath) return;

    const runCheck = () => {
      if (document.visibilityState === 'hidden') return;
      void checkTabExternalChange(tabId, filePath, 'watch');
    };

    runCheck();
    window.addEventListener('focus', runCheck);
    const onVis = () => {
      if (document.visibilityState === 'visible') runCheck();
    };
    document.addEventListener('visibilitychange', onVis);
    const timer = window.setInterval(runCheck, 4000);

    return () => {
      window.removeEventListener('focus', runCheck);
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(timer);
    };
  }, [activeTabId, tabId, filePath, isLoading]);

  // Create / dispose editor
  useEffect(() => {
    const host = hostRef.current;
    if (!host || isLoading) return;

    registerBuiltinThemes();
    const themePartial = monoThemeService.toPartialEditorTheme();
    const effectiveSettings = {
      ...getEffectiveSettingsForLanguage(
        useSettingsStore.getState().settings as Record<string, any>,
        language,
      ),
    };
    const restoreZoom = useSettingsStore.getState().settings['workbench.session.restoreEditorZoom'] !== false;
    if (restoreZoom) {
      const savedViewStates = useEditorViewStateStore.getState().viewStates;
      const savedZoom =
        savedViewStates[tabId]?.zoomFontSize ?? savedViewStates[filePath]?.zoomFontSize;
      if (typeof savedZoom === 'number' && Number.isFinite(savedZoom) && savedZoom >= 6 && savedZoom <= 100) {
        effectiveSettings['editor.fontSize'] = savedZoom;
      }
    }
    const monoOpts = buildMonoEditorOptions(effectiveSettings);

    const modelUri = filePath
      ? /^(file|untitled|mscode):/i.test(filePath)
        ? Uri.parse(filePath)
        : Uri.file(filePath)
      : Uri.parse(`untitled:${tabId}`);

    const editor = createMonoEditor(host, {
      ...monoOpts,
      uri: modelUri,
      readOnly: Boolean(monoOpts.readOnly) || tabReadOnly,
      value: initialContent,
      language,
      theme: themePartial,
    });

    // Hydrate any already-computed workspace diagnostics for this file immediately
    if (filePath) {
      const existingMarkers = useProblemsStore.getState().getMarkersForFile(filePath);
      if (existingMarkers.length > 0) {
        try {
          editor.setModelMarkers('lsp', existingMarkers);
        } catch { /* ignore */ }
      }
    }

    editorRef.current = editor;
    setPaletteHost(editor);
    useActiveEditorStore.getState().registerEditor(tabId, editor);
    if (useTabStore.getState().activeTabId === tabId) {
      useActiveEditorStore.getState().setActiveEditor(editor, tabId);
    }
    monoKeybindingBridge.attach(editor);

    // Open MS Code's Problems panel from hover footer "View Problem" action
    const subViewProblems = editor.registerCommand('workbench.actions.view.problems', () => {
      void commands.executeCommand('termis.open.problems');
    });

    // Delegate editor.action.save (e.g., QuickKeyboardBar) to workbench save (runs formatOnSave)
    const subSave = editor.registerCommand('editor.action.save', () => {
      void commands.executeCommand('workbench.action.files.save');
    });

    // Expose active Mono editor for console/debugging
    const w = window as any;
    w.__monoEditor = editor;
    if (!w.__monoEditors) w.__monoEditors = new Set();
    w.__monoEditors.add(editor);

    // 2.2 External Go-to-Line & Go-to-Symbol delegation to Mono Studio's palette
    const subGotoLine = editor.onDidRequestGoToLine?.((ev) => {
      const lineNum = ev?.lineNumber ?? editor.getPosition()?.lineNumber ?? 1;
      usePaletteStore.setState({
        isOpen: true,
        isQuickPick: false,
        query: `:${lineNum}`,
      });
    });

    const subGotoSymbol = editor.onDidRequestGoToSymbol?.(() => {
      usePaletteStore.setState({
        isOpen: true,
        isQuickPick: false,
        query: '@',
      });
    });

    const sub = editor.onDidChangeModelContent((e) => {
      handleEditorChange(e.value);
    });

    const ro = new ResizeObserver(() => {
      if (host.clientWidth <= 0 && host.clientHeight <= 0) return;
      editor.layout();
    });
    ro.observe(host);

    if (useTabStore.getState().activeTabId === tabId) {
      editor.focus();
    }

    return () => {
      ro.disconnect();
      sub.dispose();
      subGotoLine?.dispose();
      subGotoSymbol?.dispose();
      subViewProblems.dispose();
      subSave.dispose();
      useActiveEditorStore.getState().unregisterEditor(tabId, editor);
      const nextEditor = useActiveEditorStore.getState().activeEditor;
      commands.setActiveEditor?.(nextEditor as any);
      const w = window as any;
      if (w.__monoEditor === editor) w.__monoEditor = nextEditor || null;
      w.__monoEditors?.delete(editor);
      editor.dispose();
      editorRef.current = null;
      setPaletteHost(null);
    };
    // Mount once per tab/file; content/settings applied via other effects
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, filePath, isLoading]);

  // External content load (disk / cache)
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed || isLoading) return;
    if (ed.getValue() !== initialContent) {
      ed.setValue(initialContent);
    }
  }, [initialContent, isLoading]);

  // Language
  useEffect(() => {
    editorRef.current?.setLanguageId(language);
    if (language === 'html' || language === 'handlebars' || language === 'razor') {
      ensureHtmlEmmetRegistered(language);
    }
    updateViewState(filePath, { languageId: language });
    updateViewState(tabId, { languageId: language });
  }, [language, filePath, tabId, updateViewState]);

  const handleEditorInteraction = () => {
    if (tab?.showQuickBar === false) return;
    useQuickKeyboardStore.getState().revealIfHiddenBySwipe();
  };

  return (
    <div
      className="ms-code-editor-container"
      style={{
        height: '100%',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        background: 'var(--ms-editor-background, #1e1e1e)',
      }}
      data-engine="mono-editor"
      data-tab-id={tabId}
    >
      <Breadcrumbs
        editor={paletteHost}
        filePath={filePath}
        showBreadcrumb={tab?.showBreadcrumb !== false}
      />
      {externalConflict && externalConflict.detectedAt !== bannerDismissedAt && (
        <div className="ms-external-conflict-banner" role="alert">
          <div className="ms-external-conflict-info">
            <Icon name="warning" size={14} color="#e5b822" />
            <span>File changed on disk. Editor holds an older/local version.</span>
          </div>
          <div className="ms-external-conflict-actions">
            <button
              type="button"
              className="ms-external-conflict-btn ms-external-conflict-btn--primary"
              onClick={() => openExternalChangeDiff(tabId, filePath, externalConflict.diskContent)}
            >
              Show Changes
            </button>
            <button
              type="button"
              className="ms-external-conflict-btn"
              onClick={() => void reloadTabFromDisk(tabId, filePath, externalConflict.diskContent)}
            >
              Reload New
            </button>
            <button
              type="button"
              className="ms-external-conflict-btn"
              onClick={() => void saveTabById(tabId, { forceOverwrite: true })}
            >
              Keep Mine
            </button>
            <button
              type="button"
              className="ms-external-conflict-close"
              title="Dismiss banner"
              onClick={() => setBannerDismissedAt(externalConflict.detectedAt)}
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        </div>
      )}
      {isLoading && (
        <div style={{ padding: 20, color: 'var(--ms-text-faded)', fontStyle: 'italic' }}>
          Loading…
        </div>
      )}
      <div
        ref={hostRef}
        style={{ flex: 1, minHeight: 0, width: '100%' }}
        onPointerDown={handleEditorInteraction}
        onTouchStart={handleEditorInteraction}
        onFocus={handleEditorInteraction}
      />
    </div>
  );
};
