// src/features/editor/hooks/useEditorGitBlame.ts

import { useEffect } from 'react';
import {
  computeGutterDiffHunks,
  type IModelDeltaDecoration,
  type IMonoEditor,
} from '@monostudio/editor';
import { GitBackend } from '@/features/git/core/GitBackend';
import { formatBlameRelativeTime, type GitBlameLine } from '@/features/git/core/modules/gitBlame';
import { useGitStore } from '@/features/git/store/gitStore';
import { getCwd } from '@/features/git/store/_helpers';
import { openFileCommitDiff } from '@/features/git/utils/openCommitDiff';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useStatusBarStore } from '@/features/statusbar/store/statusBarStore';
import { useTabStore } from '@/store/tabStore';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { isInternalPath, isUntitledPath } from '@/core/services/fileSaveService';
import { t } from '@/core/l10n';

const STATUS_ITEM_ID = 'git.blame.status';

function resolveBlameForEditorLine(
  blameMap: Map<number, GitBlameLine>,
  blameBaseText: string | null,
  currentText: string,
  lineNumber: number,
): GitBlameLine | null {
  if (blameBaseText === null || currentText === blameBaseText) {
    return blameMap.get(lineNumber) ?? null;
  }

  const hunks = computeGutterDiffHunks(blameBaseText, currentText);
  let delta = 0;

  for (const h of hunks) {
    if (h.kind === 'deleted') {
      if (lineNumber > h.anchorLineNumber) {
        delta -= h.originalLines.length;
      }
      continue;
    }

    if (lineNumber >= h.modifiedStartLineNumber && lineNumber <= h.modifiedEndLineNumber) {
      return {
        line: lineNumber,
        hash: '0000000000000000000000000000000000000000',
        shortHash: '0000000',
        author: 'You',
        authorTime: 0,
        summary: t('Uncommitted changes'),
        isUncommitted: true,
      };
    }

    if (lineNumber > h.modifiedEndLineNumber) {
      const modCount = h.modifiedEndLineNumber - h.modifiedStartLineNumber + 1;
      delta += modCount - h.originalLines.length;
    } else {
      break;
    }
  }

  const origLine = lineNumber - delta;
  if (origLine < 1) return null;
  return blameMap.get(origLine) ?? null;
}

function formatInlineBlameLabel(info: GitBlameLine): string {
  if (info.isUncommitted) {
    return `  ${t('You, Uncommitted')} • ${info.summary}`;
  }
  const relTime = formatBlameRelativeTime(info.authorTime);
  const meta = relTime ? `${info.author}, ${relTime}` : info.author;
  const rawSummary = info.summary ? ` • ${info.summary}` : '';
  const combined = `  ${meta}${rawSummary}`;
  return combined.length > 72 ? `${combined.slice(0, 71)}…` : combined;
}

function updateBlameStatusBar(
  visible: boolean,
  cwd: string,
  filePath: string,
  info: GitBlameLine | null,
): void {
  const store = useStatusBarStore.getState();
  const exists = Boolean(store.items[STATUS_ITEM_ID]);
  if (!visible || !info) {
    if (exists) store.updateItem(STATUS_ITEM_ID, { hidden: true });
    return;
  }

  const relTime = info.isUncommitted ? t('Uncommitted') : formatBlameRelativeTime(info.authorTime);
  const label = relTime ? `${info.author} (${relTime})` : info.author;
  const tooltip = info.isUncommitted
    ? t('Uncommitted changes on this line')
    : `${info.author}${relTime ? ` • ${relTime}` : ''}\n${info.shortHash}: ${info.summary}\n${t('Click to inspect commit diff')}`;

  const item = {
    id: STATUS_ITEM_ID,
    alignment: 'right' as const,
    priority: 90,
    hidden: false,
    icon: 'git-commit',
    label,
    tooltip,
    onClick: () => {
      if (!info.isUncommitted && cwd && filePath) {
        void openFileCommitDiff(cwd, filePath, {
          hash: info.hash,
          shortHash: info.shortHash,
        });
      }
    },
  };

  if (!exists) store.registerItem(item);
  else store.updateItem(STATUS_ITEM_ID, item);
}

/**
 * Single-shot cached per-file `git blame --line-porcelain` with active-line
 * inline annotation + optional Status Bar blame attribution.
 */
export function useEditorGitBlame(
  editor: IMonoEditor | null,
  tabId: string,
  filePath: string,
): void {
  useEffect(() => {
    if (!editor || !filePath || isInternalPath(filePath) || isUntitledPath(filePath)) {
      return;
    }

    let disposed = false;
    let decorationIds: string[] = [];
    let blameMap = new Map<number, GitBlameLine>();
    let blameBaseText: string | null = null;
    let activeCwd = '';
    let cursorTimer: ReturnType<typeof setTimeout> | null = null;
    let blameStale = false;
    const isTabActiveNow = () => useTabStore.getState().activeTabId === tabId;

    const clearDecorations = () => {
      if (decorationIds.length > 0) {
        try {
          decorationIds = editor.deltaDecorations(decorationIds, []);
        } catch {
          decorationIds = [];
        }
      }
    };

    const renderActiveLine = () => {
      if (disposed) return;
      const settings = useSettingsStore.getState().settings;
      const gitEnabled = settings['git.enabled'] ?? true;
      const inlineEnabled = gitEnabled && (settings['git.blame.enabled'] ?? true);
      const statusEnabled = gitEnabled && (settings['git.blame.statusBar'] ?? false);
      const isTabActive = isTabActiveNow();
      if (!isTabActive) return;

      if ((!inlineEnabled && !statusEnabled) || blameMap.size === 0) {
        clearDecorations();
        updateBlameStatusBar(false, activeCwd, filePath, null);
        return;
      }

      const pos = editor.getPosition();
      const lineNumber = pos?.lineNumber ?? 1;
      const info = resolveBlameForEditorLine(blameMap, blameBaseText, editor.getValue(), lineNumber);

      if (inlineEnabled && info) {
        const deco: IModelDeltaDecoration = {
          range: { startLineNumber: lineNumber, startColumn: 1, endLineNumber: lineNumber, endColumn: 1 },
          options: {
            monoAfterText: formatInlineBlameLabel(info),
          },
        };
        decorationIds = editor.deltaDecorations(decorationIds, [deco]);
      } else {
        clearDecorations();
      }

      if (isTabActive) {
        updateBlameStatusBar(statusEnabled, activeCwd, filePath, info);
      }
    };

    const loadBlame = async () => {
      const git = useGitStore.getState();
      const settings = useSettingsStore.getState().settings;
      const gitEnabled = settings['git.enabled'] ?? true;
      const cwd = getCwd() || '';

      if (!gitEnabled || !git.isGitRepo || !cwd || !filePath.startsWith(`${cwd}/`)) {
        activeCwd = '';
        blameMap = new Map();
        blameBaseText = null;
        clearDecorations();
        if (useTabStore.getState().activeTabId === tabId) {
          updateBlameStatusBar(false, '', filePath, null);
        }
        return;
      }

      activeCwd = cwd;
      const nextMap = await GitBackend.getFileBlame(cwd, filePath);
      if (disposed) return;
      blameMap = nextMap;
      blameBaseText = editor.getValue();
      renderActiveLine();
    };

    if (isTabActiveNow()) {
      void loadBlame();
    } else {
      blameStale = true;
    }

    const subCursor = editor.onDidChangeCursorPosition(() => {
      if (!isTabActiveNow()) return;
      if (cursorTimer) clearTimeout(cursorTimer);
      cursorTimer = setTimeout(() => {
        cursorTimer = null;
        renderActiveLine();
      }, 45);
    });

    const subContent = editor.onDidChangeModelContent(() => {
      if (!isTabActiveNow()) return;
      if (cursorTimer) clearTimeout(cursorTimer);
      cursorTimer = setTimeout(() => {
        cursorTimer = null;
        renderActiveLine();
      }, 120);
    });

    const unsubSave = msEvents.on('onDidSaveTextDocument', (saved?: unknown) => {
      const savedObj =
        saved && typeof saved === 'object'
          ? (saved as { filePath?: unknown; path?: unknown; uri?: unknown })
          : null;
      const savedPath =
        typeof saved === 'string'
          ? saved
          : typeof savedObj?.filePath === 'string'
            ? savedObj.filePath
            : typeof savedObj?.path === 'string'
              ? savedObj.path
              : typeof savedObj?.uri === 'string'
                ? savedObj.uri
                : '';
      if (!savedPath || savedPath === filePath || savedPath.endsWith(filePath)) {
        if (isTabActiveNow()) void loadBlame();
        else blameStale = true;
      }
    });

    const unsubGit = msEvents.on('onDidChangeGitState', () => {
      if (isTabActiveNow()) void loadBlame();
      else blameStale = true;
    });

    const unsubSettings = useSettingsStore.subscribe((s, prev) => {
      if (
        s.settings['git.enabled'] !== prev.settings['git.enabled'] ||
        s.settings['git.blame.enabled'] !== prev.settings['git.blame.enabled'] ||
        s.settings['git.blame.statusBar'] !== prev.settings['git.blame.statusBar']
      ) {
        renderActiveLine();
      }
    });

    const unsubTab = useTabStore.subscribe((s, prev) => {
      if (s.activeTabId !== prev.activeTabId && s.activeTabId === tabId) {
        if (blameStale) {
          blameStale = false;
          void loadBlame();
        } else {
          renderActiveLine();
        }
      }
    });

    return () => {
      disposed = true;
      if (cursorTimer) clearTimeout(cursorTimer);
      subCursor.dispose();
      subContent.dispose();
      unsubSave();
      unsubGit();
      unsubSettings();
      unsubTab();
      clearDecorations();
      if (useTabStore.getState().activeTabId === tabId) {
        updateBlameStatusBar(false, '', filePath, null);
      }
    };
  }, [editor, tabId, filePath]);
}
