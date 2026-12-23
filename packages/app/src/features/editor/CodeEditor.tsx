// Default engine: Mono Editor (canvas).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createMonoEditor,
  extractSelectedUrl,
  type IMonoEditor,
  languages,
  monoThemeService,
  OPEN_IN_BROWSER_COMMAND,
  registerBuiltinThemes,
  Uri,
} from '@monostudio/editor';
import { useProblemsStore } from '@/features/termis/components/problems/store/problemsStore';
import {
  getEffectiveSettingsForLanguage,
  onDidChangeSettingsText,
  useSettingsStore,
  USER_SETTINGS_VIRTUAL_URI,
} from '@/features/settings/store/settingsStore';
import { useFileLoader } from './hooks/useFileLoader';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { useTerminalBoot } from '@/features/termis/components/terminal/hooks/useTerminalBoot';
import { useMonoPaletteProviders } from './hooks/useMonoPaletteProviders';
import { useMonoEditorBridge, markMonoEditorSaved } from './hooks/useMonoEditorBridge';
import { useEditorGitDecorations } from './hooks/useEditorGitDecorations';
import { useEditorGitBlame } from './hooks/useEditorGitBlame';
import { useEditorDebugDecorations } from '@/features/debug/editor/useEditorDebugDecorations';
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
import { isUntitledPath, saveTabById } from '@/core/services/fileSaveService';
import { shouldIgnoreStaleGroupFocus, useEditorPartStore } from '@/features/workbench/editorPartStore';
import { DEFAULT_GROUP_ID } from '@/features/workbench/types';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { getTextEditorSnapshotForView } from '@/core/extensionAPI/modules/window/editorAPI';
import {
  getVirtualDocument,
  subscribeVirtualDocument,
} from '@/core/services/virtualDocumentRegistry';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import {
  clearUntitledLanguageDetectionLock,
  createInitialUntitledAutoDetectState,
  evaluateUntitledLanguageStep,
  isUntitledLanguageDetectionLocked,
  UNTITLED_AUTODETECT_DEBOUNCE_MS,
  type UntitledAutoDetectState,
} from './utils/untitledLanguageAutoDetect';
import { t } from '@/core/l10n';
import './CodeEditor.css';

interface CodeEditorProps {
  tabId: string;
  filePath: string;
  groupId?: string;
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

export const CodeEditor: React.FC<CodeEditorProps> = ({
  tabId,
  filePath,
  groupId = DEFAULT_GROUP_ID,
  tab,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<IMonoEditor | null>(null);
  const isSyncingSiblingRef = useRef(false);
  const [paletteHost, setPaletteHost] = useState<IMonoEditor | null>(null);
  const settings = useSettingsStore((s) => s.settings);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const activeGroupId = useEditorPartStore((s) => s.activeGroupId);
  const isFocusedView = activeGroupId === groupId && activeTabId === tabId;
  const virtualDoc = getVirtualDocument(filePath);
  const tabReadOnly =
    useTabStore((s) => Boolean(s.tabs.find((t) => t.id === tabId)?.readOnly)) ||
    Boolean(virtualDoc?.readOnly);
  const updateViewState = useEditorViewStateStore((s) => s.updateViewState);
  const { initialContent, isLoading, handleEditorChange } = useFileLoader({ tabId, filePath });
  const externalConflict = useExternalConflictStore((s) => s.conflicts[tabId]);
  const [bannerDismissedAt, setBannerDismissedAt] = useState<number>(0);
  const [settingsSyncConflict, setSettingsSyncConflict] = useState<{ text: string; detectedAt: number } | null>(null);
  const isUntitled = isUntitledPath(filePath);
  const [hasTypedInUntitled, setHasTypedInUntitled] = useState<boolean>(false);
  const untitledDetectStateRef = useRef<UntitledAutoDetectState>(
    createInitialUntitledAutoDetectState(),
  );
  const untitledDetectTimerRef = useRef<number | null>(null);
  const prevUntitledLenRef = useRef<number>(0);
  const stableHostSizeRef = useRef<{ width: number; maxHeight: number }>({ width: 0, maxHeight: 0 });
  const [untitledHintTop, setUntitledHintTop] = useState<number | null>(null);

  useTerminalBoot();
  useMonoPaletteProviders(isFocusedView ? paletteHost : null);
  useMonoEditorBridge({
    editor: paletteHost,
    tabId,
    filePath,
    groupId,
    settings: settings as Record<string, unknown>,
    isLoading,
    tabReadOnly,
  });
  useLspSync(paletteHost, tabId);
  useEditorGitDecorations(paletteHost, filePath, tabReadOnly, tabId);
  useEditorGitBlame(paletteHost, tabId, filePath);
  const debugOverlay = useEditorDebugDecorations(paletteHost, filePath);
  useMergeConflictCodeLens(paletteHost, filePath, tabReadOnly);

  const language = useMemo(
    () => virtualDoc?.language ?? guessLanguage(filePath),
    [filePath, virtualDoc?.language],
  );

  // Keep active editor store synced when this group+tab becomes active
  useEffect(() => {
    if (isFocusedView && editorRef.current) {
      useActiveEditorStore.getState().setActiveEditor(editorRef.current, tabId, groupId);
      commands.setActiveEditor?.(editorRef.current as any);
      (window as any).__monoEditor = editorRef.current;
    }
  }, [isFocusedView, tabId, groupId, paletteHost]);

  // Detect external disk changes on tab activation, window focus, visibility return, and gentle poll
  useEffect(() => {
    if (isLoading || !isFocusedView || !filePath) return;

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
    useActiveEditorStore.getState().registerEditor(tabId, editor, groupId);
    const curPart = useEditorPartStore.getState();
    if (curPart.activeGroupId === groupId && curPart.groups[groupId]?.activeEditorId === tabId) {
      useActiveEditorStore.getState().setActiveEditor(editor, tabId, groupId);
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

    // Open selected link/URL in Mono Browser by default
    const subOpenInBrowser = editor.registerCommand(OPEN_IN_BROWSER_COMMAND, () => {
      const sel = editor.getSelection?.();
      const model = editor.getModel?.();
      if (!sel || !model || typeof model.getValueInRange !== 'function') return;
      const url = extractSelectedUrl(model.getValueInRange(sel));
      if (!url) return;
      void commands.executeCommand('mscode.browser.open', url);
    });

    // Focus handoff: focusing text inside a split pane immediately activates its EditorGroup
    // Guard against stale WebView focus events fired after switching to another split group.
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

    // Visible ranges change notification (coalesced via rAF)
    let visibleRangeRaf: number | null = null;
    const subScroll = editor.onDidScrollChange?.(() => {
      if (visibleRangeRaf !== null) return;
      visibleRangeRaf = requestAnimationFrame(() => {
        visibleRangeRaf = null;
        const snap = getTextEditorSnapshotForView(groupId, tabId);
        if (snap) {
          msEvents.emit('onDidChangeTextEditorVisibleRanges', {
            textEditor: snap,
            visibleRanges: snap.visibleRanges,
          });
        }
      });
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

    const runUntitledAutoDetect = (text: string) => {
      if (!isUntitled || isUntitledLanguageDetectionLocked(tabId)) return;
      const step = evaluateUntitledLanguageStep(text, untitledDetectStateRef.current);
      untitledDetectStateRef.current = step.state;
      if (step.nextLanguage) {
        const currentLang = editor.getLanguageId?.() ?? 'plaintext';
        if (currentLang !== step.nextLanguage) {
          editor.setLanguageId(step.nextLanguage);
          if (
            step.nextLanguage === 'html' ||
            step.nextLanguage === 'handlebars' ||
            step.nextLanguage === 'razor' ||
            step.nextLanguage === 'vue'
          ) {
            ensureHtmlEmmetRegistered(step.nextLanguage);
          }
          if (filePath) updateViewState(filePath, { languageId: step.nextLanguage });
          updateViewState(tabId, { languageId: step.nextLanguage });
        }
      }
    };

    const sub = editor.onDidChangeModelContent((e) => {
      if (isUntitled) {
        const prevLen = prevUntitledLenRef.current;
        const nextLen = e.value.length;
        const delta = nextLen - prevLen;
        prevUntitledLenRef.current = nextLen;

        if (nextLen > 0) {
          setHasTypedInUntitled(true);
        }

        if (!isUntitledLanguageDetectionLocked(tabId)) {
          if (untitledDetectTimerRef.current !== null) {
            window.clearTimeout(untitledDetectTimerRef.current);
            untitledDetectTimerRef.current = null;
          }
          // If user cleared the buffer back to blank, re-enable detection cleanly
          if (nextLen === 0) {
            untitledDetectStateRef.current = createInitialUntitledAutoDetectState();
          } else if (!untitledDetectStateRef.current.locked) {
            const isPasteOrBulk = prevLen === 0 && (delta >= 16 || e.value.includes('\n'));
            if (isPasteOrBulk) {
              runUntitledAutoDetect(e.value);
            } else {
              const snapshot = e.value;
              untitledDetectTimerRef.current = window.setTimeout(() => {
                untitledDetectTimerRef.current = null;
                runUntitledAutoDetect(snapshot);
              }, UNTITLED_AUTODETECT_DEBOUNCE_MS);
            }
          }
        }
      }
      if (isSyncingSiblingRef.current) return;
      handleEditorChange(e.value);
      // Propagate live edits to any sibling split view showing the exact same file
      const siblings = useActiveEditorStore.getState().getEditorsForTab(tabId);
      for (const sib of siblings) {
        if (sib.editor === editor) continue;
        if (sib.editor.getValue() !== e.value) {
          const savedPos = sib.editor.getPosition?.();
          const savedScrollTop = sib.editor.getScrollTop?.();
          const savedScrollLeft = sib.editor.getScrollLeft?.();
          isSyncingSiblingRef.current = true;
          try {
            sib.editor.setValue(e.value);
            if (savedPos) sib.editor.setPosition?.(savedPos);
            if (typeof savedScrollTop === 'number') sib.editor.setScrollTop?.(savedScrollTop);
            if (typeof savedScrollLeft === 'number') sib.editor.setScrollLeft?.(savedScrollLeft);
          } finally {
            isSyncingSiblingRef.current = false;
          }
        }
      }
    });

    const updateStableHintTop = () => {
      if (!isUntitled) return;
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w <= 0 || h <= 0) return;
      const prev = stableHostSizeRef.current;
      // Reset max height on orientation/width change; ignore soft-keyboard vertical shrink
      if (prev.width === 0 || Math.abs(w - prev.width) > 40 || h > prev.maxHeight) {
        stableHostSizeRef.current = { width: w, maxHeight: h };
        setUntitledHintTop(Math.round(h * 0.42));
      }
    };
    updateStableHintTop();

    const ro = new ResizeObserver(() => {
      if (host.clientWidth <= 0 && host.clientHeight <= 0) return;
      updateStableHintTop();
      editor.layout();
    });
    ro.observe(host);

    if (curPart.activeGroupId === groupId && curPart.groups[groupId]?.activeEditorId === tabId) {
      editor.focus();
    }

    return () => {
      if (untitledDetectTimerRef.current !== null) {
        window.clearTimeout(untitledDetectTimerRef.current);
        untitledDetectTimerRef.current = null;
      }
      if (!isUntitled) {
        clearUntitledLanguageDetectionLock(tabId);
      }
      if (visibleRangeRaf !== null) cancelAnimationFrame(visibleRangeRaf);
      ro.disconnect();
      sub.dispose();
      subFocus?.dispose();
      subScroll?.dispose();
      subGotoLine?.dispose();
      subGotoSymbol?.dispose();
      subViewProblems.dispose();
      subSave.dispose();
      subOpenInBrowser.dispose();
      useActiveEditorStore.getState().unregisterEditor(tabId, editor, groupId);
      const nextEditor = useActiveEditorStore.getState().activeEditor;
      commands.setActiveEditor?.(nextEditor as any);
      const w = window as any;
      if (w.__monoEditor === editor) w.__monoEditor = nextEditor || null;
      w.__monoEditors?.delete(editor);
      editor.dispose();
      editorRef.current = null;
      setPaletteHost(null);
    };
    // Mount once per group+tab/file; content/settings applied via other effects
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, filePath, groupId, isLoading]);

  // External content load (disk / cache)
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed || isLoading) return;
    if (isUntitled && initialContent.length > 0) {
      setHasTypedInUntitled(true);
    }
    if (ed.getValue() !== initialContent) {
      ed.setValue(initialContent);
    }
  }, [initialContent, isLoading, isUntitled]);

  // Bidirectional sync for virtual docs & UI -> settings.json editor tabs
  useEffect(() => {
    if (isLoading || !filePath) return;

    const applyIncomingText = (nextText: string, notifyConflictIfDirty: boolean) => {
      const ed = editorRef.current;
      if (!ed) return;
      if (ed.getValue() === nextText) {
        setSettingsSyncConflict(null);
        return;
      }
      const dirty = Boolean(useEditorViewStateStore.getState().viewStates[tabId]?.isDirty);
      if (dirty && notifyConflictIfDirty) {
        setSettingsSyncConflict({ text: nextText, detectedAt: Date.now() });
        return;
      }
      const savedPos = ed.getPosition?.();
      const savedTop = ed.getScrollTop?.();
      isSyncingSiblingRef.current = true;
      try {
        ed.setValue(nextText);
        if (savedPos) ed.setPosition?.(savedPos);
        if (typeof savedTop === 'number') ed.setScrollTop?.(savedTop);
      } finally {
        isSyncingSiblingRef.current = false;
      }
      updateViewState(tabId, { content: nextText, isDirty: false });
      markMonoEditorSaved(ed, tabId, nextText);
      setSettingsSyncConflict(null);
    };

    const isUserSettingsTab = filePath === USER_SETTINGS_VIRTUAL_URI;
    const unsubSettings = onDidChangeSettingsText((ev) => {
      if (ev.source === 'editor') return;
      if (ev.scope === 'user' && isUserSettingsTab) {
        applyIncomingText(ev.text, true);
        return;
      }
      if (ev.scope === 'workspace' && !isUserSettingsTab) {
        const ws = useSettingsStore.getState().workspacePath;
        const folderName = workspaceConfigService.getConfigFolderName(
          useSettingsStore.getState().settings,
        );
        if (
          ws &&
          filePath.replace(/\\/g, '/') ===
            workspaceConfigService.getFilePath(ws, 'settings.json', folderName).replace(/\\/g, '/')
        ) {
          applyIncomingText(ev.text, true);
        }
      }
    });

    const unsubVirtual =
      virtualDoc && !isUserSettingsTab
        ? subscribeVirtualDocument(filePath, (nextText) => {
            applyIncomingText(nextText, !virtualDoc.readOnly);
          })
        : undefined;

    return () => {
      unsubSettings();
      unsubVirtual?.();
    };
  }, [filePath, tabId, isLoading, virtualDoc, updateViewState]);

  // Language
  useEffect(() => {
    editorRef.current?.setLanguageId(language);
    if (language === 'html' || language === 'handlebars' || language === 'razor' || language === 'vue') {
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
      data-group-id={groupId}
      onPointerDownCapture={() => {
        const part = useEditorPartStore.getState();
        if (part.activeGroupId !== groupId) {
          part.focusGroup(groupId);
        }
        if (editorRef.current) {
          useActiveEditorStore.getState().setActiveEditor(editorRef.current, tabId, groupId);
        }
      }}
    >
      <Breadcrumbs
        editor={paletteHost}
        filePath={filePath}
        showBreadcrumb={tab?.showBreadcrumb !== false}
      />
      {settingsSyncConflict && (
        <div className="ms-external-conflict-banner" role="alert">
          <div className="ms-external-conflict-info">
            <Icon name="warning" size={14} color="#e5b822" />
            <span>{t('Settings changed from UI. Keep your edits or load the latest?')}</span>
          </div>
          <div className="ms-external-conflict-actions">
            <button
              type="button"
              className="ms-external-conflict-btn ms-external-conflict-btn--primary"
              onClick={() => {
                const ed = editorRef.current;
                if (ed) {
                  isSyncingSiblingRef.current = true;
                  try {
                    ed.setValue(settingsSyncConflict.text);
                  } finally {
                    isSyncingSiblingRef.current = false;
                  }
                  markMonoEditorSaved(ed, tabId, settingsSyncConflict.text);
                }
                updateViewState(tabId, { content: settingsSyncConflict.text, isDirty: false });
                setSettingsSyncConflict(null);
              }}
            >
              {t('Load latest')}
            </button>
            <button
              type="button"
              className="ms-external-conflict-btn"
              onClick={() => setSettingsSyncConflict(null)}
            >
              {t('Keep mine')}
            </button>
          </div>
        </div>
      )}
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
      {debugOverlay.exceptionBanner && (
        <div className="ms-debug-exception-banner" role="alert">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <Icon name="error" size={14} color="#f48771" />
            <strong style={{ whiteSpace: 'nowrap' }}>{debugOverlay.exceptionBanner.exceptionId}</strong>
            {debugOverlay.exceptionBanner.description ? (
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {debugOverlay.exceptionBanner.description}
              </span>
            ) : null}
          </div>
          <span className="ms-debug-bp-line">Ln {debugOverlay.exceptionBanner.line}</span>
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
      {isUntitled && !isLoading && !hasTypedInUntitled && initialContent.length === 0 && (
        <div
          className="ms-untitled-hint-overlay"
          aria-live="polite"
          style={
            untitledHintTop !== null
              ? ({ '--ms-untitled-hint-top': `${untitledHintTop}px` } as React.CSSProperties)
              : undefined
          }
        >
          <div className="ms-untitled-hint-card">
            <button
              type="button"
              className="ms-untitled-hint-action"
              onClick={() => {
                if (editorRef.current) {
                  useActiveEditorStore.getState().setActiveEditor(editorRef.current, tabId, groupId);
                }
                void commands.executeCommand('workbench.action.editor.changeLanguageMode');
              }}
            >
              <span className="ms-untitled-hint-glyph">{'{ }'}</span>
              <span className="ms-untitled-hint-link">{t('Select a Language')}</span>
            </button>

            <button
              type="button"
              className="ms-untitled-hint-action"
              onClick={() => {
                void commands.executeCommand('workbench.action.editor.selectEditor', tabId);
              }}
            >
              <Icon name="browser" size={14} className="ms-untitled-hint-icon" />
              <span className="ms-untitled-hint-link">{t('Text Editor (default)')}</span>
              <Icon name="chevron-down" size={12} className="ms-untitled-hint-chevron" />
              <span className="ms-untitled-hint-suffix">- {t('Select an editor')}</span>
            </button>

            <div className="ms-untitled-hint-caption">
              {t('Start typing to hide')}
            </div>
          </div>
        </div>
      )}
      {debugOverlay.hoverCard && (
        <div
          className="ms-debug-hover-card"
          style={{
            left: Math.min(Math.max(8, debugOverlay.hoverCard.x - 20), 260),
            top: Math.max(40, debugOverlay.hoverCard.y - 72),
          }}
          onMouseLeave={debugOverlay.dismissHover}
        >
          <span className="ms-debug-var-name">{debugOverlay.hoverCard.expression}</span>
          <span style={{ color: 'var(--ms-text-faded)' }}> = </span>
          <span>{debugOverlay.hoverCard.value}</span>
          {debugOverlay.hoverCard.type ? (
            <span className="ms-debug-var-type">{debugOverlay.hoverCard.type}</span>
          ) : null}
        </div>
      )}
    </div>
  );
};
