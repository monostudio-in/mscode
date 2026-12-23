// src/features/editor/custom/MarkdownBlockEditor.tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  type IMonoEditor,
  monoThemeService,
  registerBuiltinThemes,
  Uri,
} from '@monostudio/editor';
import {
  createLiveMarkdownEditor,
  type LiveMarkdownEditor,
  type LiveMarkdownMode,
} from '@monostudio/editor/preview';
import type { CustomEditorComponentProps } from '@/core/extensionAPI/registry/editorRegistry';
import { useFileLoader } from '@/features/editor/hooks/useFileLoader';
import { useMonoPaletteProviders } from '@/features/editor/hooks/useMonoPaletteProviders';
import { useMonoEditorBridge } from '@/features/editor/hooks/useMonoEditorBridge';
import { useLspSync } from '@/features/editor/hooks/useLspSync';
import { useEditorDebugDecorations } from '@/features/debug/editor/useEditorDebugDecorations';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { shouldIgnoreStaleGroupFocus, useEditorPartStore } from '@/features/workbench/editorPartStore';
import { DEFAULT_GROUP_ID } from '@/features/workbench/types';
import {
  getEffectiveSettingsForLanguage,
  useSettingsStore,
} from '@/features/settings/store/settingsStore';
import { buildMonoEditorOptions } from '@/features/editor/mono/monoOptions';
import { useTabStore } from '@/store/tabStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { monoKeybindingBridge } from '@/core/keybindings/monoKeybindingBridge';
import { Breadcrumbs } from '@/features/editor/components/BreadCrumb/Breadcrumbs';
import { useQuickKeyboardStore } from '@/store/quickKeyboardStore';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import './MarkdownBlockEditor.css';

function computeMarkdownStats(text: string): { lines: number; words: number } {
  const lines = text.length === 0 ? 1 : text.split(/\r?\n/).length;
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  return { lines, words };
}

export const MarkdownBlockEditor: React.FC<CustomEditorComponentProps> = ({
  tabId,
  filePath,
  groupId = DEFAULT_GROUP_ID,
  tab,
}) => {
  useLocale();
  const settings = useSettingsStore((s) => s.settings);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const activeGroupId = useEditorPartStore((s) => s.activeGroupId);
  const isFocusedView = activeGroupId === groupId && activeTabId === tabId;
  const tabReadOnly = useTabStore(
    (s) => Boolean(s.tabs.find((item) => item.id === tabId)?.readOnly) || Boolean(tab?.readOnly),
  );

  const { initialContent, isLoading, handleEditorChange } = useFileLoader({ tabId, filePath });

  const hostRef = useRef<HTMLDivElement>(null);
  const liveEditorRef = useRef<LiveMarkdownEditor | null>(null);
  const isSyncingExternalRef = useRef(false);

  const [monoEditor, setMonoEditor] = useState<IMonoEditor | null>(null);
  const [mode, setMode] = useState<LiveMarkdownMode>('live');
  const [stats, setStats] = useState<{ lines: number; words: number }>(() =>
    computeMarkdownStats(initialContent),
  );

  useMonoPaletteProviders(isFocusedView ? monoEditor : null);
  useMonoEditorBridge({
    editor: monoEditor,
    tabId,
    filePath,
    groupId,
    settings: settings as Record<string, unknown>,
    isLoading,
    tabReadOnly,
  });
  useLspSync(monoEditor, tabId);
  useEditorDebugDecorations(monoEditor, filePath);

  useEffect(() => {
    if (isFocusedView && monoEditor) {
      useActiveEditorStore.getState().setActiveEditor(monoEditor, tabId, groupId);
      commands.setActiveEditor?.(monoEditor as any);
      (window as any).__monoEditor = monoEditor;
    }
  }, [isFocusedView, monoEditor, tabId, groupId]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || isLoading) return;

    registerBuiltinThemes();
    const themePartial = monoThemeService.toPartialEditorTheme();
    const effectiveSettings = getEffectiveSettingsForLanguage(
      useSettingsStore.getState().settings as Record<string, any>,
      'markdown',
    );
    const monoOpts = buildMonoEditorOptions(effectiveSettings);

    const modelUri = filePath
      ? /^(file|untitled|mscode):/i.test(filePath)
        ? Uri.parse(filePath)
        : Uri.file(filePath)
      : Uri.parse(`untitled:${tabId}`);

    const liveEditor = createLiveMarkdownEditor(host, {
      uri: modelUri,
      value: initialContent,
      mode: 'live',
      readOnly: Boolean(monoOpts.readOnly) || tabReadOnly,
      theme: themePartial,
      editorOptions: monoOpts,
      placeholder: t('Start typing Markdown... (cursor line edits in Mono Editor)'),
    });

    const editor = liveEditor.getEditor();
    liveEditorRef.current = liveEditor;
    setMonoEditor(editor);
    setStats(computeMarkdownStats(initialContent));

    useActiveEditorStore.getState().registerEditor(tabId, editor, groupId);
    const curPart = useEditorPartStore.getState();
    if (curPart.activeGroupId === groupId && curPart.groups[groupId]?.activeEditorId === tabId) {
      useActiveEditorStore.getState().setActiveEditor(editor, tabId, groupId);
    }
    monoKeybindingBridge.attach(editor);

    const subSave = editor.registerCommand('editor.action.save', () => {
      void commands.executeCommand('workbench.action.files.save');
    });

    const subFocus = editor.onDidFocusEditorText?.(() => {
      if (shouldIgnoreStaleGroupFocus(groupId)) return;
      const hostEl = hostRef.current;
      const activeEl = document.activeElement;
      if (hostEl && activeEl instanceof Node && !hostEl.contains(activeEl)) {
        return;
      }
      const part = useEditorPartStore.getState();
      if (part.activeGroupId !== groupId) {
        part.focusGroup(groupId);
      }
      useActiveEditorStore.getState().setActiveEditor(editor, tabId, groupId);
      commands.setActiveEditor?.(editor as any);
      (window as any).__monoEditor = editor;
    });

    const subContent = liveEditor.onDidChangeModelContent((ev) => {
      setStats(computeMarkdownStats(ev.value));
      if (isSyncingExternalRef.current) return;
      handleEditorChange(ev.value);
    });

    const subMode = liveEditor.onDidChangeMode((nextMode) => {
      setMode(nextMode);
    });

    const w = window as any;
    w.__monoEditor = editor;
    if (!w.__monoEditors) w.__monoEditors = new Set();
    w.__monoEditors.add(editor);

    if (curPart.activeGroupId === groupId && curPart.groups[groupId]?.activeEditorId === tabId) {
      editor.focus();
    }

    return () => {
      subSave.dispose();
      subFocus?.dispose();
      subContent.dispose();
      subMode.dispose();
      useActiveEditorStore.getState().unregisterEditor(tabId, editor, groupId);
      const nextEditor = useActiveEditorStore.getState().activeEditor;
      commands.setActiveEditor?.(nextEditor as any);
      if (w.__monoEditor === editor) w.__monoEditor = nextEditor || null;
      w.__monoEditors?.delete(editor);
      liveEditor.dispose();
      liveEditorRef.current = null;
      setMonoEditor(null);
    };
    // Mount once per group+tab/file while loaded; external value & settings sync via dedicated hooks
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, filePath, groupId, isLoading]);

  // Sync external file loads/saves cleanly into MonoEditor without recreating it
  useEffect(() => {
    const liveEditor = liveEditorRef.current;
    if (!liveEditor || isLoading) return;
    if (liveEditor.getValue() !== initialContent) {
      isSyncingExternalRef.current = true;
      try {
        liveEditor.setValue(initialContent);
        setStats(computeMarkdownStats(initialContent));
      } finally {
        isSyncingExternalRef.current = false;
      }
    }
  }, [initialContent, isLoading]);

  const handleInteraction = useCallback(() => {
    if (tab?.showQuickBar === false) return;
    useQuickKeyboardStore.getState().revealIfHiddenBySwipe();
  }, [tab?.showQuickBar]);

  const handleApplyPrefix = useCallback(
    (prefix: string) => {
      if (tabReadOnly) return;
      liveEditorRef.current?.applyLinePrefix(prefix);
    },
    [tabReadOnly],
  );

  const handleWrapSelection = useCallback(
    (left: string, right: string, placeholder?: string) => {
      if (tabReadOnly) return;
      liveEditorRef.current?.wrapSelection(left, right, placeholder);
    },
    [tabReadOnly],
  );

  const handleInsertSnippet = useCallback(
    (snippet: string) => {
      if (tabReadOnly) return;
      liveEditorRef.current?.insertBlockSnippet(snippet);
    },
    [tabReadOnly],
  );

  const handleModeChange = useCallback((nextMode: LiveMarkdownMode) => {
    setMode(nextMode);
    liveEditorRef.current?.setMode(nextMode);
  }, []);

  if (isLoading) {
    return (
      <div className="ms-md-editor" style={{ justifyContent: 'center', alignItems: 'center' }}>
        <span className="ms-md-meta">{t('Loading...')}</span>
      </div>
    );
  }

  return (
    <div
      className="ms-md-editor"
      data-engine="mono-live-markdown"
      data-tab-id={tabId}
      data-group-id={groupId}
      onPointerDownCapture={() => {
        const part = useEditorPartStore.getState();
        if (part.activeGroupId !== groupId) {
          part.focusGroup(groupId);
        }
        if (monoEditor) {
          useActiveEditorStore.getState().setActiveEditor(monoEditor, tabId, groupId);
        }
      }}
    >
      <Breadcrumbs
        editor={monoEditor}
        filePath={filePath}
        showBreadcrumb={tab?.showBreadcrumb !== false}
      />
      <div className="ms-md-toolbar">
        <div className="ms-md-toolbar-group">
          <button type="button" className="ms-md-tool-btn" title={t('Heading 1')} disabled={tabReadOnly} onClick={() => handleApplyPrefix('# ')}>H1</button>
          <button type="button" className="ms-md-tool-btn" title={t('Heading 2')} disabled={tabReadOnly} onClick={() => handleApplyPrefix('## ')}>H2</button>
          <button type="button" className="ms-md-tool-btn" title={t('Heading 3')} disabled={tabReadOnly} onClick={() => handleApplyPrefix('### ')}>H3</button>
          <span className="ms-md-tool-sep" />
          <button type="button" className="ms-md-tool-btn" title={t('Bold')} disabled={tabReadOnly} onClick={() => handleWrapSelection('**', '**')}><strong>B</strong></button>
          <button type="button" className="ms-md-tool-btn" title={t('Italic')} disabled={tabReadOnly} onClick={() => handleWrapSelection('*', '*')}><em>I</em></button>
          <button type="button" className="ms-md-tool-btn" title={t('Strikethrough')} disabled={tabReadOnly} onClick={() => handleWrapSelection('~~', '~~')}><s>S</s></button>
          <button type="button" className="ms-md-tool-btn" title={t('Highlight')} disabled={tabReadOnly} onClick={() => handleWrapSelection('==', '==')}>==</button>
          <button type="button" className="ms-md-tool-btn" title={t('Inline Code')} disabled={tabReadOnly} onClick={() => handleWrapSelection('`', '`')}>{'</>'}</button>
          <button type="button" className="ms-md-tool-btn" title={t('Link')} disabled={tabReadOnly} onClick={() => handleWrapSelection('[', '](https://)', 'link')}>
            <Icon name="link" size={12} />
          </button>
          <span className="ms-md-tool-sep" />
          <button type="button" className="ms-md-tool-btn" title={t('Task List')} disabled={tabReadOnly} onClick={() => handleApplyPrefix('- [ ] ')}>[ ]</button>
          <button type="button" className="ms-md-tool-btn" title={t('Bullet List')} disabled={tabReadOnly} onClick={() => handleApplyPrefix('- ')}>•</button>
          <button type="button" className="ms-md-tool-btn" title={t('Numbered List')} disabled={tabReadOnly} onClick={() => handleApplyPrefix('1. ')}>1.</button>
          <button type="button" className="ms-md-tool-btn" title={t('Quote')} disabled={tabReadOnly} onClick={() => handleApplyPrefix('> ')}>&gt;</button>
          <button type="button" className="ms-md-tool-btn" title={t('Callout')} disabled={tabReadOnly} onClick={() => handleInsertSnippet('> [!NOTE]\n> ')}>!</button>
          <span className="ms-md-tool-sep" />
          <button type="button" className="ms-md-tool-btn" title={t('Code Block')} disabled={tabReadOnly} onClick={() => handleInsertSnippet('```\n\n```')}>{'{ }'}</button>
          <button type="button" className="ms-md-tool-btn" title={t('Table')} disabled={tabReadOnly} onClick={() => handleInsertSnippet('| Column 1 | Column 2 |\n| --- | --- |\n| Cell 1 | Cell 2 |')}>Tbl</button>
          <button type="button" className="ms-md-tool-btn" title={t('Math Block')} disabled={tabReadOnly} onClick={() => handleInsertSnippet('$$\nE = mc^2\n$$')}>$$</button>
          <button type="button" className="ms-md-tool-btn" title={t('Horizontal Rule')} disabled={tabReadOnly} onClick={() => handleInsertSnippet('---')}>—</button>
        </div>

        <div className="ms-md-toolbar-group">
          <span className="ms-md-meta">
            {t('{0} lines · {1} words', stats.lines, stats.words)}
          </span>
          <button
            type="button"
            className={`ms-md-tool-btn${mode === 'live' ? ' active' : ''}`}
            onClick={() => handleModeChange('live')}
            title={t('Live Preview (active line edits raw Markdown)')}
          >
            <Icon name="eye" size={13} />
            <span>{t('Live')}</span>
          </button>
          <button
            type="button"
            className={`ms-md-tool-btn${mode === 'source' ? ' active' : ''}`}
            onClick={() => handleModeChange('source')}
            title={t('Raw Markdown Source')}
          >
            <Icon name="code" size={13} />
            <span>{t('Source')}</span>
          </button>
        </div>
      </div>

      <div
        ref={hostRef}
        className="ms-md-mono-host"
        onPointerDown={handleInteraction}
        onTouchStart={handleInteraction}
        onFocus={handleInteraction}
      />
    </div>
  );
};
