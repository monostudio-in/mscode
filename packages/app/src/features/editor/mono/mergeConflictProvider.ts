// src/features/editor/mono/mergeConflictProvider.ts

import { useEffect, useRef } from 'react';
import {
  languages,
  type IModelDeltaDecoration,
  type IMonoEditor,
} from '@monostudio/editor';
import { t } from '@/core/l10n';
import { useTabStore } from '@/store/tabStore';

export interface MergeConflictBlock {
  /** 1-indexed line of `<<<<<<<` */
  startLine: number;
  /** 1-indexed line of optional `|||||||` (diff3 common ancestor), or null */
  baseStartLine: number | null;
  /** 1-indexed line of `=======` */
  separatorLine: number;
  /** 1-indexed line of `>>>>>>>` */
  endLine: number;
  currentLabel: string;
  incomingLabel: string;
  currentLines: string[];
  incomingLines: string[];
}

export interface ConflictModelReader {
  getLineCount?(): number;
  getLineContent?(lineNumber: number): string;
}

const START_MARKER_RE = /^<<<<<<<(?:\s+(.*))?$/;
const BASE_MARKER_RE = /^\|\|\|\|\|\|\|(?:\s+(.*))?$/;
const SEP_MARKER_RE = /^=======\s*$/;
const END_MARKER_RE = /^>>>>>>>(?:\s+(.*))?$/;

/**
 * Parses Git conflict blocks (`<<<<<<<` / optional `|||||||` / `=======` / `>>>>>>>`)
 * from any line-readable editor model.
 */
export function parseMergeConflicts(model: ConflictModelReader): MergeConflictBlock[] {
  if (typeof model.getLineCount !== 'function' || typeof model.getLineContent !== 'function') {
    return [];
  }
  const lineCount = model.getLineCount();
  const blocks: MergeConflictBlock[] = [];

  let activeStart: { line: number; label: string } | null = null;
  let baseStartLine: number | null = null;
  let separatorLine: number | null = null;

  for (let ln = 1; ln <= lineCount; ln++) {
    const line = model.getLineContent(ln);
    const ch = line.charCodeAt(0);

    // Fast path: ignore lines not starting with '<', '|', '=', or '>'
    if (ch !== 60 && ch !== 124 && ch !== 61 && ch !== 62) continue;

    if (ch === 60) {
      const mStart = START_MARKER_RE.exec(line);
      if (mStart) {
        activeStart = { line: ln, label: (mStart[1] || '').trim() || 'HEAD' };
        baseStartLine = null;
        separatorLine = null;
        continue;
      }
    }

    if (!activeStart) continue;

    if (ch === 124 && separatorLine === null && baseStartLine === null) {
      if (BASE_MARKER_RE.test(line)) {
        baseStartLine = ln;
        continue;
      }
    }

    if (ch === 61 && separatorLine === null) {
      if (SEP_MARKER_RE.test(line)) {
        separatorLine = ln;
        continue;
      }
    }

    if (ch === 62 && separatorLine !== null) {
      const mEnd = END_MARKER_RE.exec(line);
      if (mEnd) {
        const endLine = ln;
        const incomingLabel = (mEnd[1] || '').trim() || 'Incoming';

        const currentEndLine = baseStartLine !== null ? baseStartLine - 1 : separatorLine - 1;
        const currentLines: string[] = [];
        for (let i = activeStart.line + 1; i <= currentEndLine; i++) {
          currentLines.push(model.getLineContent(i));
        }

        const incomingLines: string[] = [];
        for (let i = separatorLine + 1; i <= endLine - 1; i++) {
          incomingLines.push(model.getLineContent(i));
        }

        blocks.push({
          startLine: activeStart.line,
          baseStartLine,
          separatorLine,
          endLine,
          currentLabel: activeStart.label,
          incomingLabel,
          currentLines,
          incomingLines,
        });

        activeStart = null;
        baseStartLine = null;
        separatorLine = null;
      }
    }
  }

  return blocks;
}

const CMD_ACCEPT_CURRENT = 'git.mergeConflict.acceptCurrent';
const CMD_ACCEPT_INCOMING = 'git.mergeConflict.acceptIncoming';
const CMD_ACCEPT_BOTH = 'git.mergeConflict.acceptBoth';
const CMD_COMPARE = 'git.mergeConflict.compare';

let providerRegistered = false;

export function ensureMergeConflictCodeLensProvider(): void {
  if (providerRegistered) return;
  providerRegistered = true;

  languages.registerCodeLensProvider('*', {
    provideCodeLenses(model) {
      // Skip diff/internal preview models so DiffEditor panes don't show conflict CodeLenses twice
      const uriStr = String(model.uri?.toString?.() ?? model.uri ?? '');
      if (uriStr.startsWith('inmemory://git-')) return { lenses: [] };

      const blocks = parseMergeConflicts(model);
      if (blocks.length === 0) return { lenses: [] };

      const lenses = blocks.flatMap((block) => {
        const range = {
          startLineNumber: block.startLine,
          startColumn: 1,
          endLineNumber: block.startLine,
          endColumn: 1,
        };
        const args = [block.startLine];
        return [
          {
            range,
            command: {
              id: CMD_ACCEPT_CURRENT,
              title: t('Accept Current Change'),
              arguments: args,
            },
          },
          {
            range,
            command: {
              id: CMD_ACCEPT_INCOMING,
              title: t('Accept Incoming Change'),
              arguments: args,
            },
          },
          {
            range,
            command: {
              id: CMD_ACCEPT_BOTH,
              title: t('Accept Both Changes'),
              arguments: args,
            },
          },
          {
            range,
            command: {
              id: CMD_COMPARE,
              title: t('Compare Changes'),
              arguments: args,
            },
          },
        ];
      });

      return { lenses };
    },
  });
}

function applyConflictResolution(
  editor: IMonoEditor,
  anchorStartLine: number,
  mode: 'current' | 'incoming' | 'both',
): void {
  const model = editor.getModel();
  const blocks = parseMergeConflicts(model);
  const block = blocks.find((b) => b.startLine === anchorStartLine);
  if (!block) return;

  const replacementLines =
    mode === 'current'
      ? block.currentLines
      : mode === 'incoming'
        ? block.incomingLines
        : [...block.currentLines, ...block.incomingLines];

  const totalLines = Math.max(1, model.getLineCount());
  const endLineLen = model.getLineContent(block.endLine).length;

  let editRange: {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
  };
  let text: string;

  if (replacementLines.length > 0) {
    editRange = {
      startLineNumber: block.startLine,
      startColumn: 1,
      endLineNumber: block.endLine,
      endColumn: endLineLen + 1,
    };
    text = replacementLines.join('\n');
  } else if (block.endLine < totalLines) {
    editRange = {
      startLineNumber: block.startLine,
      startColumn: 1,
      endLineNumber: block.endLine + 1,
      endColumn: 1,
    };
    text = '';
  } else if (block.startLine > 1) {
    const prevLen = model.getLineContent(block.startLine - 1).length;
    editRange = {
      startLineNumber: block.startLine - 1,
      startColumn: prevLen + 1,
      endLineNumber: block.endLine,
      endColumn: endLineLen + 1,
    };
    text = '';
  } else {
    editRange = {
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: block.endLine,
      endColumn: endLineLen + 1,
    };
    text = '';
  }

  editor.pushUndoStop();
  editor.executeEdits('git.mergeConflict', [{ range: editRange, text }]);
  editor.pushUndoStop();
}

/**
 * Attaches merge-conflict CodeLens resolution commands & subtle whole-line region
 * highlights to a mounted MonoEditor instance.
 */
export function useMergeConflictCodeLens(
  editor: IMonoEditor | null,
  filePath: string,
  tabReadOnly: boolean,
): void {
  const readOnlyRef = useRef(tabReadOnly);
  readOnlyRef.current = tabReadOnly;

  useEffect(() => {
    ensureMergeConflictCodeLensProvider();
    if (!editor) return;

    let decorationIds: string[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;

    const refreshConflictHighlights = () => {
      const model = editor.getModel();
      const blocks = parseMergeConflicts(model);
      if (blocks.length === 0) {
        if (decorationIds.length > 0) {
          try {
            decorationIds = editor.deltaDecorations(decorationIds, []);
          } catch {
            decorationIds = [];
          }
        }
        return;
      }

      const decos: IModelDeltaDecoration[] = [];
      for (const b of blocks) {
        decos.push({
          range: { startLineNumber: b.startLine, startColumn: 1, endLineNumber: b.startLine, endColumn: 1 },
          options: { isWholeLine: true, monoBackgroundColor: 'rgba(64, 200, 174, 0.22)' },
        });
        const currEnd = (b.baseStartLine ?? b.separatorLine) - 1;
        if (currEnd >= b.startLine + 1) {
          decos.push({
            range: { startLineNumber: b.startLine + 1, startColumn: 1, endLineNumber: currEnd, endColumn: 1 },
            options: { isWholeLine: true, monoBackgroundColor: 'rgba(64, 200, 174, 0.09)' },
          });
        }
        if (b.baseStartLine !== null && b.separatorLine - 1 >= b.baseStartLine) {
          decos.push({
            range: { startLineNumber: b.baseStartLine, startColumn: 1, endLineNumber: b.separatorLine - 1, endColumn: 1 },
            options: { isWholeLine: true, monoBackgroundColor: 'rgba(255, 255, 255, 0.05)' },
          });
        }
        if (b.endLine - 1 >= b.separatorLine + 1) {
          decos.push({
            range: { startLineNumber: b.separatorLine + 1, startColumn: 1, endLineNumber: b.endLine - 1, endColumn: 1 },
            options: { isWholeLine: true, monoBackgroundColor: 'rgba(64, 166, 255, 0.09)' },
          });
        }
        decos.push({
          range: { startLineNumber: b.endLine, startColumn: 1, endLineNumber: b.endLine, endColumn: 1 },
          options: { isWholeLine: true, monoBackgroundColor: 'rgba(64, 166, 255, 0.22)' },
        });
      }
      decorationIds = editor.deltaDecorations(decorationIds, decos);
    };

    refreshConflictHighlights();

    const subContent = editor.onDidChangeModelContent(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        refreshConflictHighlights();
      }, 120);
    });

    const dCurr = editor.registerCommand(
      CMD_ACCEPT_CURRENT,
      (anchorLine: unknown) => {
        if (readOnlyRef.current || typeof anchorLine !== 'number') return;
        applyConflictResolution(editor, anchorLine, 'current');
      },
      { paletteHide: true },
    );

    const dInc = editor.registerCommand(
      CMD_ACCEPT_INCOMING,
      (anchorLine: unknown) => {
        if (readOnlyRef.current || typeof anchorLine !== 'number') return;
        applyConflictResolution(editor, anchorLine, 'incoming');
      },
      { paletteHide: true },
    );

    const dBoth = editor.registerCommand(
      CMD_ACCEPT_BOTH,
      (anchorLine: unknown) => {
        if (readOnlyRef.current || typeof anchorLine !== 'number') return;
        applyConflictResolution(editor, anchorLine, 'both');
      },
      { paletteHide: true },
    );

    const dCmp = editor.registerCommand(
      CMD_COMPARE,
      (anchorLine: unknown) => {
        if (typeof anchorLine !== 'number') return;
        const blocks = parseMergeConflicts(editor.getModel());
        const block = blocks.find((b) => b.startLine === anchorLine);
        if (!block) return;
        const name = filePath.split('/').pop() || filePath || 'Conflict';
        useTabStore.getState().addTab({
          id: `diff-conflict-${filePath}-${block.startLine}`,
          type: 'diff' as any,
          title: `${name} (${block.currentLabel} ↔ ${block.incomingLabel})`,
          icon: 'git-compare',
          filePath,
          diffData: {
            originalContent: block.currentLines.join('\n'),
            modifiedContent: block.incomingLines.join('\n'),
            readOnly: true,
            filePath,
          },
        } as any);
      },
      { paletteHide: true },
    );

    return () => {
      if (timer) clearTimeout(timer);
      subContent.dispose();
      dCurr.dispose();
      dInc.dispose();
      dBoth.dispose();
      dCmp.dispose();
      if (decorationIds.length > 0) {
        try {
          editor.deltaDecorations(decorationIds, []);
        } catch {
          /* ignore */
        }
      }
    };
  }, [editor, filePath]);
}
