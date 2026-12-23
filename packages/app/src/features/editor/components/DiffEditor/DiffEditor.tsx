// src/features/editor/components/DiffEditor/DiffEditor.tsx
// Native MonoDiffEditor (@monostudio/editor) — supports Git hunk / selected-line staging & unstaging.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildSelectedLinesPatch,
  computeGutterDiffHunks,
  editor as monoEditorApi,
  monoThemeService,
  normalizeGitRelPath,
  registerBuiltinThemes,
  Uri,
  type IMonoDiffEditor,
  type IStandaloneTextModel,
} from '@monostudio/editor';

import { useTabStore } from '@/store/tabStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useThemeStore } from '@/core/theme/store/themeStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { GitBackend } from '@/features/git/core/GitBackend';
import { useGitStore } from '@/features/git/store/gitStore';
import { useNotificationStore } from '@/store/notificationStore';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Button } from '@/ui/components/Button/Button';
import { t, useLocale } from '@/core/l10n';
import { buildMonoEditorOptions } from '../../mono/monoOptions';
import { replaceTargetFileContent } from '@/features/compare/compareModalStore';
import { fs } from '@/core/fileSystem';
import '@/features/compare/CompareModal.css';
import {
  clearCleanContentFingerprint,
  matchesCleanContentFingerprint,
  setCleanContentFingerprint,
} from '@/core/utils/contentFingerprint';
import '../../CodeEditor.css';

export interface DiffEditorProps {
  tabId: string;
}

function guessDiffLanguage(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    js: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'typescript', tsx: 'typescript', jsx: 'javascript',
    py: 'python', java: 'java', kt: 'kotlin', rs: 'rust',
    go: 'go', c: 'c', cpp: 'cpp', h: 'c', hpp: 'cpp',
    html: 'html', htm: 'html', css: 'css', scss: 'scss',
    json: 'json', md: 'markdown', xml: 'xml', sh: 'shellscript',
    yaml: 'yaml', yml: 'yaml',
  };
  return map[ext] || 'plaintext';
}

export const DiffEditor: React.FC<DiffEditorProps> = ({ tabId }) => {
  useLocale();
  const tab = useTabStore((s) => s.tabs.find((tb) => tb.id === tabId));
  const diffData = tab?.diffData;
  const gitCtx = diffData?.gitDiffContext;
  const compareMeta = diffData?.compareMeta;

  const [originalContent, setOriginalContent] = useState('');
  const [modifiedContent, setModifiedContent] = useState('');
  const [baseSwapped, setBaseSwapped] = useState(false);
  const [language, setLanguage] = useState('plaintext');
  const [isReady, setIsReady] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const settings = useSettingsStore((s) => s.settings);
  const activeThemeId = useThemeStore((s) => s.activeThemeId);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const diffEditorRef = useRef<IMonoDiffEditor | null>(null);
  const modelsRef = useRef<{ orig: IStandaloneTextModel; mod: IStandaloneTextModel } | null>(null);

  // Load original & modified file content
  useEffect(() => {
    if (!diffData) return;
    const { originalContent: orig, modifiedContent: mod, filePath } = diffData;
    setLanguage(guessDiffLanguage(filePath));
    setBaseSwapped(false);

    const loadModified = async () => {
      const normalizedOrig = (orig || '').replace(/\r\n/g, '\n');
      let normalizedMod = '';
      if (mod !== null) {
        normalizedMod = mod.replace(/\r\n/g, '\n');
      } else if (filePath) {
        try {
          const raw = await fs.readFile(filePath);
          const rawStr =
            typeof raw === 'string'
              ? raw
              : raw && (raw as any).byteLength
                ? new TextDecoder().decode(raw as any)
                : raw && 'data' in raw
                  ? String((raw as any).data)
                  : String(raw);
          normalizedMod = rawStr.replace(/\r\n/g, '\n');
        } catch (err) {
          console.error('[DiffEditor] Failed to read local file:', err);
          normalizedMod = '';
        }
      }
      // For Compare tabs, make the ACTIVE file the base (left) by default so extra lines
      // in the comparing code appear as green additions (+). Switch Base flips sides.
      if (diffData.compareMeta && !diffData.gitDiffContext) {
        setOriginalContent(normalizedMod);
        setModifiedContent(normalizedOrig);
      } else {
        setOriginalContent(normalizedOrig);
        setModifiedContent(normalizedMod);
      }
      setIsReady(true);
    };
    void loadModified();
  }, [diffData]);

  // Mount MonoDiffEditor
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !isReady || !diffData) return;

    registerBuiltinThemes();
    const baseOpts = buildMonoEditorOptions(
      useSettingsStore.getState().settings as Record<string, unknown>,
    );

    const diffEditor = monoEditorApi.createDiffEditor(host, {
      ...baseOpts,
      readOnly: Boolean(diffData.readOnly),
      originalEditable: false,
      renderSideBySide: window.innerWidth > 768,
      ignoreTrimWhitespace: true,
      theme: monoThemeService.toPartialEditorTheme(),
    });
    diffEditorRef.current = diffEditor;

    const safeKey = diffData.filePath.replace(/[^a-zA-Z0-9._-]/g, '_');
    const origUri = Uri.parse(`inmemory://git-orig/${tabId}/${safeKey}`);
    const modUri = Uri.parse(`inmemory://git-mod/${tabId}/${safeKey}`);

    const origModel = monoEditorApi.createModel(originalContent, language, origUri);
    const modModel = monoEditorApi.createModel(modifiedContent, language, modUri);
    (origModel as any).__mscodeSkipLsp = true;
    (modModel as any).__mscodeSkipLsp = true;
    modelsRef.current = { orig: origModel, mod: modModel };

    diffEditor.setModel({ original: origModel, modified: modModel });

    const diffCleanKey = `diff:${tabId}:${diffData.filePath}`;
    if (diffData.modifiedContent === null && diffData.filePath) {
      setCleanContentFingerprint(diffCleanKey, modifiedContent);
    }

    const modifiedEditor = diffEditor.getModifiedEditor();
    const disposables: Array<{ dispose(): void }> = [];

    if (typeof modifiedEditor.addAction === 'function') {
      disposables.push(
        modifiedEditor.addAction({
          id: 'editor.action.save',
          label: 'Save File',
          keybindings: ['ctrl+s', 'meta+s'],
          run: async () => {
            if (diffData.modifiedContent === null && diffData.filePath) {
              const currentVal = modifiedEditor.getValue();
              await fs.writeFile(diffData.filePath, currentVal);
              setCleanContentFingerprint(diffCleanKey, currentVal);
              useEditorViewStateStore.getState().setTabDirty(diffData.filePath, false);
              void useGitStore.getState().refresh();
            }
          },
        }),
      );
    }

    if (diffData.modifiedContent === null && diffData.filePath) {
      disposables.push(
        modifiedEditor.onDidChangeModelContent(() => {
          const isDirty = !matchesCleanContentFingerprint(diffCleanKey, modifiedEditor.getValue());
          useEditorViewStateStore.getState().setTabDirty(diffData.filePath, isDirty);
        }),
      );
    }

    const ro = new ResizeObserver(() => diffEditor.layout());
    ro.observe(host);

    return () => {
      ro.disconnect();
      disposables.forEach((d) => d.dispose());
      clearCleanContentFingerprint(diffCleanKey);
      try {
        diffEditor.dispose();
      } catch {
        /* ignore */
      }
      try {
        origModel.dispose();
        modModel.dispose();
      } catch {
        /* ignore */
      }
      diffEditorRef.current = null;
      modelsRef.current = null;
    };
  }, [isReady, diffData, tabId, language, originalContent, modifiedContent]);

  // Live settings & theme updates
  useEffect(() => {
    const de = diffEditorRef.current;
    if (!de) return;
    const baseOpts = buildMonoEditorOptions(settings as Record<string, unknown>);
    de.updateOptions({
      ...baseOpts,
      readOnly: Boolean(diffData?.readOnly),
      originalEditable: false,
      theme: monoThemeService.toPartialEditorTheme(),
    });
  }, [settings, activeThemeId, diffData?.readOnly]);

  const applyPartialIndexChange = useCallback(async (mode: 'hunk' | 'selection') => {
    const de = diffEditorRef.current;
    const models = modelsRef.current;
    if (!de || !models || !gitCtx || busyAction) return;

    const { cwd, filePath, isStaged } = gitCtx;
    const origText = models.orig.getValue();
    const modText = models.mod.getValue();
    const rel = normalizeGitRelPath(cwd, filePath);

    const origEditor = de.getOriginalEditor();
    const modEditor = de.getModifiedEditor();
    const modSel = modEditor.getSelection();
    const origSel = origEditor.getSelection();

    const toLineRange = (sel: ReturnType<typeof modEditor.getSelection> | undefined | null) => {
      if (!sel) return null;
      const start = Math.min(sel.startLineNumber, sel.endLineNumber);
      const end = Math.max(sel.startLineNumber, sel.endLineNumber);
      return { startLineNumber: start, endLineNumber: end };
    };

    let patch = '';
    if (!isStaged) {
      // Working Tree diff: Original=INDEX, Modified=WorkingTree
      const modRange = toLineRange(modSel);
      const origRange = toLineRange(origSel);
      if (mode === 'selection') {
        patch = buildSelectedLinesPatch(rel, origText, modText, modRange, origRange);
      } else {
        const hunks = computeGutterDiffHunks(origText, modText);
        if (hunks.length === 0) return;
        const cursorLine = modRange?.startLineNumber ?? origRange?.startLineNumber ?? 1;
        const targetHunk =
          hunks.find((h) =>
            h.kind === 'deleted'
              ? h.anchorLineNumber === cursorLine
              : cursorLine >= h.modifiedStartLineNumber && cursorLine <= h.modifiedEndLineNumber,
          ) ?? hunks[0]!;
        const hunkModRange =
          targetHunk.modifiedEndLineNumber > 0
            ? { startLineNumber: targetHunk.modifiedStartLineNumber, endLineNumber: targetHunk.modifiedEndLineNumber }
            : null;
        const hunkOrigRange =
          targetHunk.originalEndLineNumber > 0
            ? { startLineNumber: targetHunk.originalStartLineNumber, endLineNumber: targetHunk.originalEndLineNumber }
            : null;
        patch = buildSelectedLinesPatch(rel, origText, modText, hunkModRange, hunkOrigRange);
      }
    } else {
      // Staged Index diff: Original=HEAD (left), Modified=INDEX (right).
      // Reverse the comparison to compute INDEX -> INDEX_with_selected_reverted_to_HEAD.
      const modRange = toLineRange(modSel);   // selection in INDEX
      const origRange = toLineRange(origSel); // selection in HEAD
      if (mode === 'selection') {
        patch = buildSelectedLinesPatch(rel, modText, origText, origRange, modRange);
      } else {
        const hunks = computeGutterDiffHunks(modText, origText);
        if (hunks.length === 0) return;
        const cursorLine = modRange?.startLineNumber ?? origRange?.startLineNumber ?? 1;
        const targetHunk =
          hunks.find((h) =>
            h.originalEndLineNumber > 0 &&
            cursorLine >= h.originalStartLineNumber &&
            cursorLine <= h.originalEndLineNumber,
          ) ?? hunks[0]!;
        const hunkHeadRange =
          targetHunk.modifiedEndLineNumber > 0
            ? { startLineNumber: targetHunk.modifiedStartLineNumber, endLineNumber: targetHunk.modifiedEndLineNumber }
            : null;
        const hunkIndexRange =
          targetHunk.originalEndLineNumber > 0
            ? { startLineNumber: targetHunk.originalStartLineNumber, endLineNumber: targetHunk.originalEndLineNumber }
            : null;
        patch = buildSelectedLinesPatch(rel, modText, origText, hunkHeadRange, hunkIndexRange);
      }
    }

    if (!patch) {
      useNotificationStore.getState().addNotification({
        type: 'info',
        title: t('Git Diff'),
        source: t('Git'),
        message: t('Move cursor or select changed lines inside a hunk first.'),
      });
      return;
    }

    setBusyAction(true);
    try {
      await GitBackend.applyPatch(cwd, patch, { cached: true });
      const nextIndex = await GitBackend.getFileContent(cwd, 'INDEX', filePath);
      if (!isStaged) {
        setOriginalContent((nextIndex || '').replace(/\r\n/g, '\n'));
      } else {
        setModifiedContent((nextIndex || '').replace(/\r\n/g, '\n'));
      }
      void useGitStore.getState().refresh();
    } catch (e: any) {
      useNotificationStore.getState().addNotification({
        type: 'error',
        title: isStaged ? t('Unstage Failed') : t('Stage Failed'),
        source: t('Git'),
        message: e?.message ?? t('Could not apply partial patch.'),
      });
    } finally {
      setBusyAction(false);
    }
  }, [gitCtx, busyAction]);

  const handleSwitchBase = useCallback(() => {
    if (!compareMeta || busyAction) return;
    const curOrig = modelsRef.current?.orig.getValue() ?? originalContent;
    const curMod = modelsRef.current?.mod.getValue() ?? modifiedContent;
    setOriginalContent(curMod);
    setModifiedContent(curOrig);
    setBaseSwapped((v) => !v);
  }, [compareMeta, busyAction, originalContent, modifiedContent]);

  const handleReplaceTarget = useCallback(async () => {
    if (!compareMeta || busyAction) return;
    const replacement = baseSwapped
      ? (modelsRef.current?.orig.getValue() ?? compareMeta.replaceContent)
      : (modelsRef.current?.mod.getValue() ?? compareMeta.replaceContent);
    setBusyAction(true);
    try {
      await replaceTargetFileContent(compareMeta.targetFilePath, replacement);
      const next = replacement.replace(/\r\n/g, '\n');
      setOriginalContent(next);
      setModifiedContent(next);
      useNotificationStore.getState().addNotification({
        type: 'success',
        title: t('Replaced'),
        source: t('Compare'),
        message: t('Replaced "{0}" with "{1}".', compareMeta.targetTitle, compareMeta.sourceLabel),
      });
    } catch (err: any) {
      useNotificationStore.getState().addNotification({
        type: 'error',
        title: t('Replace Failed'),
        source: t('Compare'),
        message: err?.message ?? t('Could not replace the target file.'),
      });
    } finally {
      setBusyAction(false);
    }
  }, [compareMeta, busyAction, baseSwapped]);

  if (!isReady || !diffData) return null;

  return (
    <div
      className="ms-code-editor-container"
      data-engine="mono-diff-editor"
      style={{
        height: '100%',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        background: 'var(--ms-editor-background, #1e1e1e)',
      }}
    >
      {compareMeta && !gitCtx && (
        <div className="ms-diff-compare-bar">
          <span className="ms-diff-compare-label">
            {baseSwapped ? (
              <><strong>{compareMeta.sourceLabel}</strong> ({t('Base')}) → <strong>{compareMeta.targetTitle}</strong></>
            ) : (
              <><strong>{compareMeta.targetTitle}</strong> ({t('Base')}) → <strong>{compareMeta.sourceLabel}</strong></>
            )}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
            <Button
              variant="type1"
              radius="4px"
              icon={<Icon name="git-compare" size={13} />}
              disabled={busyAction}
              onClick={handleSwitchBase}
              customStyle={{ padding: '3px 10px', fontSize: '11.5px', minHeight: '26px' }}
            >
              {t('Switch Base')}
            </Button>
            <Button
              variant="type2"
              radius="4px"
              icon={<Icon name="replace" size={13} />}
              disabled={busyAction}
              onClick={() => void handleReplaceTarget()}
              customStyle={{ padding: '3px 10px', fontSize: '11.5px', minHeight: '26px' }}
            >
              {t('Replace')}
            </Button>
          </div>
        </div>
      )}
      {gitCtx && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            padding: '4px 10px',
            borderBottom: '1px solid var(--ms-border-dark, #2d2d2d)',
            background: 'var(--ms-bg-secondary, rgba(0, 0, 0, 0.22))',
            fontSize: '11.5px',
            flexShrink: 0,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ color: 'var(--ms-text-faded)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {gitCtx.isStaged ? t('Staged Changes (HEAD ↔ Index)') : t('Working Tree Changes (Index ↔ Working Tree)')}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void applyPartialIndexChange('hunk')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '3px 8px',
                fontSize: '11px',
                borderRadius: '3px',
                border: '1px solid var(--ms-border-dark, #3c3c3c)',
                background: 'var(--ms-button-secondary-bg, #2c2c2e)',
                color: 'var(--ms-text-bright, #e5e5e5)',
                cursor: busyAction ? 'wait' : 'pointer',
                opacity: busyAction ? 0.6 : 1,
              }}
            >
              <Icon name={gitCtx.isStaged ? 'remove' : 'add'} size={12} />
              <span>{gitCtx.isStaged ? t('Unstage Hunk') : t('Stage Hunk')}</span>
            </button>
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void applyPartialIndexChange('selection')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '3px 8px',
                fontSize: '11px',
                borderRadius: '3px',
                border: '1px solid var(--ms-border-dark, #3c3c3c)',
                background: 'var(--ms-accent, #0078d4)',
                color: '#ffffff',
                cursor: busyAction ? 'wait' : 'pointer',
                opacity: busyAction ? 0.6 : 1,
              }}
            >
              <Icon name={gitCtx.isStaged ? 'remove' : 'check'} size={12} />
              <span>{gitCtx.isStaged ? t('Unstage Selected Lines') : t('Stage Selected Lines')}</span>
            </button>
          </div>
        </div>
      )}
      <div ref={hostRef} style={{ flex: 1, minHeight: 0, width: '100%' }} />
    </div>
  );
};