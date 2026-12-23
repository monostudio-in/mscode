import { useEffect, useRef } from 'react';
import {
  buildHunkPatch,
  computeGutterDiffHunks,
  MouseTargetType,
  normalizeGitRelPath,
  type IGutterDiffHunk,
  type IModelDeltaDecoration,
  type IMonoEditor,
} from '@monostudio/editor';
import { GitBackend } from '@/features/git/core/GitBackend';
import { useGitStore } from '@/features/git/store/gitStore';
import { openGitDiff } from '@/features/git/components/GitChangesSection';
import { getCwd } from '@/features/git/store/_helpers';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { isInternalPath, isUntitledPath } from '@/core/services/fileSaveService';
import { useNotificationStore } from '@/store/notificationStore';
import { useTabStore } from '@/store/tabStore';
import { t } from '@/core/l10n';
import { GitGutterPeekWidget } from '../mono/GitGutterPeekWidget';

function findHunkForLine(
  hunks: readonly IGutterDiffHunk[],
  lineNumber: number,
): IGutterDiffHunk | null {
  for (const h of hunks) {
    if (h.kind === 'deleted') {
      if (h.anchorLineNumber === lineNumber) return h;
    } else if (
      lineNumber >= h.modifiedStartLineNumber &&
      lineNumber <= h.modifiedEndLineNumber
    ) {
      return h;
    }
  }
  return null;
}

function buildRevertEdit(
  editor: IMonoEditor,
  hunk: IGutterDiffHunk,
) {
  const model = editor.getModel();
  const totalLines = Math.max(1, model.getLineCount());

  if (hunk.kind === 'added') {
    const start = Math.max(1, Math.min(totalLines, hunk.modifiedStartLineNumber));
    const end = Math.max(start, Math.min(totalLines, hunk.modifiedEndLineNumber));
    if (end < totalLines) {
      return {
        range: { startLineNumber: start, startColumn: 1, endLineNumber: end + 1, endColumn: 1 },
        text: '',
      };
    }
    if (start > 1) {
      const prevLen = model.getLineContent(start - 1).length;
      const endLen = model.getLineContent(end).length;
      return {
        range: {
          startLineNumber: start - 1,
          startColumn: prevLen + 1,
          endLineNumber: end,
          endColumn: endLen + 1,
        },
        text: '',
      };
    }
    const endLen = model.getLineContent(end).length;
    return {
      range: { startLineNumber: 1, startColumn: 1, endLineNumber: end, endColumn: endLen + 1 },
      text: '',
    };
  }

  if (hunk.kind === 'modified') {
    const start = Math.max(1, Math.min(totalLines, hunk.modifiedStartLineNumber));
    const end = Math.max(start, Math.min(totalLines, hunk.modifiedEndLineNumber));
    const endLen = model.getLineContent(end).length;
    return {
      range: { startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn: endLen + 1 },
      text: hunk.originalLines.join('\n'),
    };
  }

  // Deleted lines restoration
  if (hunk.deleteEdge === 'top') {
    return {
      range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 },
      text: `${hunk.originalLines.join('\n')}\n`,
    };
  }
  const anchor = Math.max(1, Math.min(totalLines, hunk.anchorLineNumber));
  const anchorLen = model.getLineContent(anchor).length;
  return {
    range: {
      startLineNumber: anchor,
      startColumn: anchorLen + 1,
      endLineNumber: anchor,
      endColumn: anchorLen + 1,
    },
    text: `\n${hunk.originalLines.join('\n')}`,
  };
}

/**
 * Connects a mounted MonoEditor instance to Git gutter change bars (added/modified/deleted)
 * and the floating hunk diff peek widget.
 */
export function useEditorGitDecorations(
  editor: IMonoEditor | null,
  filePath: string,
  tabReadOnly: boolean,
  tabId?: string,
): void {
  const readOnlyRef = useRef(tabReadOnly);
  readOnlyRef.current = tabReadOnly;

  useEffect(() => {
    if (!editor || !filePath || isInternalPath(filePath) || isUntitledPath(filePath)) {
      return;
    }

    let disposed = false;
    let decorationIds: string[] = [];
    let baseText: string | null = null;
    let isUntracked = false;
    let activeCwd = '';
    let hunks: IGutterDiffHunk[] = [];
    let peekOpenIndex: number | null = null;
    let diffTimer: ReturnType<typeof setTimeout> | null = null;
    let needsReload = false;
    let needsRecompute = false;
    let gutterTapStart: { x: number; y: number; lineNumber: number } | null = null;
    const isTabActiveNow = () => !tabId || useTabStore.getState().activeTabId === tabId;

    const clearDecorations = () => {
      if (decorationIds.length > 0) {
        try {
          decorationIds = editor.deltaDecorations(decorationIds, []);
        } catch {
          decorationIds = [];
        }
      }
    };

    let peekWidget: GitGutterPeekWidget | null = null;

    const closePeek = () => {
      peekOpenIndex = null;
      if (peekWidget) {
        peekWidget.update({ hunk: null, totalHunks: 0, canStage: false, canRevert: false });
        try {
          editor.removeContentWidget(peekWidget);
        } catch {
          /* ignore */
        }
      }
    };

    const showHunkPeek = (index: number) => {
      if (!hunks.length) {
        closePeek();
        return;
      }
      const clamped = ((index % hunks.length) + hunks.length) % hunks.length;
      const hunk = hunks[clamped]!;
      peekOpenIndex = clamped;

      if (!peekWidget) {
        peekWidget = new GitGutterPeekWidget({
          onPrevHunk: () => {
            if (peekOpenIndex !== null && hunks.length > 0) {
              const target = (peekOpenIndex - 1 + hunks.length) % hunks.length;
              const targetLine = hunks[target]?.anchorLineNumber ?? 1;
              editor.revealLineInCenter(targetLine);
              showHunkPeek(target);
            }
          },
          onNextHunk: () => {
            if (peekOpenIndex !== null && hunks.length > 0) {
              const target = (peekOpenIndex + 1) % hunks.length;
              const targetLine = hunks[target]?.anchorLineNumber ?? 1;
              editor.revealLineInCenter(targetLine);
              showHunkPeek(target);
            }
          },
          onStageHunk: async (targetHunk) => {
            if (!activeCwd || baseText === null || isUntracked) return;
            try {
              const rel = normalizeGitRelPath(activeCwd, filePath);
              const patch = buildHunkPatch(rel, baseText, editor.getValue(), targetHunk);
              if (!patch) return;
              await GitBackend.applyPatch(activeCwd, patch, { cached: true });
              await reloadIndexBase(true);
              void useGitStore.getState().refresh();
            } catch (e: any) {
              useNotificationStore.getState().addNotification({
                type: 'error',
                title: t('Stage Hunk Failed'),
                source: t('Git'),
                message: e?.message ?? String(e),
              });
            }
          },
          onRevertHunk: (targetHunk) => {
            if (readOnlyRef.current) return;
            const edit = buildRevertEdit(editor, targetHunk);
            editor.pushUndoStop();
            editor.executeEdits('git.revertHunk', [edit]);
            editor.pushUndoStop();
          },
          onOpenDiff: () => {
            closePeek();
            const name = filePath.split('/').pop() || filePath;
            void openGitDiff(
              { path: filePath, name, status: isUntracked ? 'untracked' : 'modified' },
              false,
            );
          },
          onClose: () => closePeek(),
        });
      }

      peekWidget.update({
        hunk,
        totalHunks: hunks.length,
        canStage: !isUntracked && baseText !== null && Boolean(activeCwd),
        canRevert: !isUntracked && !readOnlyRef.current,
      });
      editor.addContentWidget(peekWidget);
      editor.layoutContentWidget(peekWidget);
    };

    const recomputeDecorations = () => {
      if (disposed) return;
      if (isUntracked) {
        const lineCount = Math.max(1, editor.getModel().getLineCount());
        hunks = [];
        const decos: IModelDeltaDecoration[] =
          lineCount <= 5000
            ? [
                {
                  range: { startLineNumber: 1, startColumn: 1, endLineNumber: lineCount, endColumn: 1 },
                  options: {
                    linesDecorationsKind: 'added',
                    linesDecorationsColor: '#2ea043',
                    linesDecorationsClassName: 'git-gutter-added',
                  },
                },
              ]
            : [];
        decorationIds = editor.deltaDecorations(decorationIds, decos);
        if (peekOpenIndex !== null) closePeek();
        return;
      }

      if (baseText === null) {
        hunks = [];
        clearDecorations();
        if (peekOpenIndex !== null) closePeek();
        return;
      }

      const currentText = editor.getValue();
      if (currentText === baseText) {
        hunks = [];
        clearDecorations();
        if (peekOpenIndex !== null) closePeek();
        return;
      }

      hunks = computeGutterDiffHunks(baseText, currentText);
      const decos: IModelDeltaDecoration[] = hunks.map((h) => {
        if (h.kind === 'added') {
          return {
            range: {
              startLineNumber: h.modifiedStartLineNumber,
              startColumn: 1,
              endLineNumber: h.modifiedEndLineNumber,
              endColumn: 1,
            },
            options: {
              linesDecorationsKind: 'added',
              linesDecorationsColor: '#2ea043',
              linesDecorationsClassName: 'git-gutter-added',
            },
          };
        }
        if (h.kind === 'modified') {
          return {
            range: {
              startLineNumber: h.modifiedStartLineNumber,
              startColumn: 1,
              endLineNumber: h.modifiedEndLineNumber,
              endColumn: 1,
            },
            options: {
              linesDecorationsKind: 'modified',
              linesDecorationsColor: '#1b81a8',
              linesDecorationsClassName: 'git-gutter-modified',
            },
          };
        }
        return {
          range: {
            startLineNumber: h.anchorLineNumber,
            startColumn: 1,
            endLineNumber: h.anchorLineNumber,
            endColumn: 1,
          },
          options: {
            linesDecorationsKind: 'deleted',
            linesDecorationsColor: '#f14c4c',
            linesDecorationsClassName:
              h.deleteEdge === 'top' ? 'git-gutter-deleted-top' : 'git-gutter-deleted',
          },
        };
      });

      decorationIds = editor.deltaDecorations(decorationIds, decos);

      if (peekOpenIndex !== null) {
        if (hunks.length === 0) closePeek();
        else showHunkPeek(Math.min(peekOpenIndex, hunks.length - 1));
      }
    };

    const reloadIndexBase = async (keepPeek = false) => {
      const git = useGitStore.getState();
      const cwd = getCwd() || '';
      if (!git.isGitRepo || !cwd || !filePath.startsWith(`${cwd}/`)) {
        activeCwd = '';
        baseText = null;
        isUntracked = false;
        hunks = [];
        clearDecorations();
        closePeek();
        return;
      }

      activeCwd = cwd;
      const untrackedEntry = git.unstagedFiles.find(
        (f) => f.path === filePath && f.status === 'untracked',
      );
      if (untrackedEntry) {
        isUntracked = true;
        baseText = null;
        recomputeDecorations();
        return;
      }

      isUntracked = false;
      try {
        const fetched = await GitBackend.getFileContent(cwd, 'INDEX', filePath);
        if (disposed) return;
        baseText = fetched;
        recomputeDecorations();
        if (!keepPeek && peekOpenIndex !== null && hunks.length === 0) {
          closePeek();
        }
      } catch {
        if (disposed) return;
        baseText = null;
        hunks = [];
        clearDecorations();
        closePeek();
      }
    };

    if (isTabActiveNow()) {
      void reloadIndexBase();
    } else {
      needsReload = true;
    }

    const subContent = editor.onDidChangeModelContent(() => {
      if (diffTimer) clearTimeout(diffTimer);
      if (!isTabActiveNow()) {
        needsRecompute = true;
        return;
      }
      diffTimer = setTimeout(() => {
        diffTimer = null;
        recomputeDecorations();
      }, 180);
    });

    const subDown = editor.onMouseDown((e) => {
      const targetEl = e.target.element as EventTarget | null;
      if (peekWidget?.containsTarget(targetEl)) return;

      if (e.target.type === MouseTargetType.GUTTER_LINE_DECORATIONS && e.target.position) {
        gutterTapStart = {
          x: e.event.clientX,
          y: e.event.clientY,
          lineNumber: e.target.position.lineNumber,
        };
      } else {
        gutterTapStart = null;
        if (peekOpenIndex !== null) closePeek();
      }
    });

    const subUp = editor.onMouseUp((e) => {
      if (!gutterTapStart) return;
      const start = gutterTapStart;
      gutterTapStart = null;
      const dist = Math.hypot(e.event.clientX - start.x, e.event.clientY - start.y);
      if (dist > 10) return;

      const line = e.target.position?.lineNumber ?? start.lineNumber;
      const hunk = findHunkForLine(hunks, line);
      if (!hunk) {
        if (peekOpenIndex !== null) closePeek();
        return;
      }
      if (peekOpenIndex === hunk.index) {
        closePeek();
      } else {
        showHunkPeek(hunk.index);
      }
    });

    const subKey = editor.onKeyDown((e) => {
      if (e.key === 'Escape' && peekOpenIndex !== null) {
        e.preventDefault();
        closePeek();
      }
    });

    const unsubGit = msEvents.on('onDidChangeGitState', () => {
      if (!isTabActiveNow()) {
        needsReload = true;
        return;
      }
      void reloadIndexBase(true);
    });

    const unsubTab = tabId
      ? useTabStore.subscribe((s, prev) => {
          if (s.activeTabId !== prev.activeTabId && s.activeTabId === tabId) {
            if (needsReload) {
              needsReload = false;
              needsRecompute = false;
              void reloadIndexBase(true);
            } else if (needsRecompute) {
              needsRecompute = false;
              recomputeDecorations();
            }
          }
        })
      : null;

    return () => {
      disposed = true;
      if (diffTimer) clearTimeout(diffTimer);
      subContent.dispose();
      subDown.dispose();
      subUp.dispose();
      subKey.dispose();
      unsubGit();
      unsubTab?.();
      closePeek();
      clearDecorations();
    };
  }, [editor, filePath, tabId]);
}
