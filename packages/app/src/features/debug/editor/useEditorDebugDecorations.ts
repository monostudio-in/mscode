// src/features/debug/editor/useEditorDebugDecorations.ts
import { useEffect, useState } from 'react';
import {
  MouseTargetType,
  type IModelDeltaDecoration,
  type IMonoEditor,
} from '@mono/editor';
import { debugSessionManager, normalizeDebugPath, useDebugStore } from '@/core/debug';
import type { DapExceptionInfoResponse } from '@/core/debug';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { canToggleSourceBreakpoint } from './breakpointPolicy';

export interface DebugHoverPopupState {
  expression: string;
  value: string;
  type?: string;
  x: number;
  y: number;
}

export interface EditorDebugOverlayState {
  hoverCard: DebugHoverPopupState | null;
  dismissHover: () => void;
  exceptionBanner: {
    exceptionId: string;
    description?: string;
    line: number;
  } | null;
}

function extractIdentifierAt(lineText: string, col1Based: number): string {
  const idx = Math.max(0, Math.min(lineText.length - 1, col1Based - 1));
  const isWord = (ch: string) => /[A-Za-z0-9_$.]/.test(ch);
  if (!lineText[idx] || !isWord(lineText[idx]!)) return '';
  let start = idx;
  while (start > 0 && isWord(lineText[start - 1]!)) start--;
  let end = idx;
  while (end < lineText.length - 1 && isWord(lineText[end + 1]!)) end++;
  return lineText.slice(start, end + 1).replace(/^\.+|\.+$/g, '');
}

function resolveFrameTokenEndColumn(
  lineText: string,
  startColumn: number,
  explicitEndColumn?: number,
): number {
  if (explicitEndColumn && explicitEndColumn > startColumn) {
    return explicitEndColumn;
  }
  const idx = Math.max(0, startColumn - 1);
  if (idx >= lineText.length) return startColumn + 1;
  const ch = lineText[idx]!;
  if (/[A-Za-z0-9_$]/.test(ch)) {
    let end = idx + 1;
    while (end < lineText.length && /[A-Za-z0-9_$]/.test(lineText[end]!)) end++;
    return end + 1;
  }
  return startColumn + 1;
}

/**
 * Connects a mounted MonoEditor instance to DAP breakpoints, execution frame highlight,
 * gutter click toggling, hover expression evaluation, and exception banners.
 */
export function useEditorDebugDecorations(
  editor: IMonoEditor | null,
  filePath: string,
): EditorDebugOverlayState {
  const breakpoints = useDebugStore((s) => s.breakpoints);
  const allMuted = useDebugStore((s) => s.allBreakpointsMuted);
  const activeStackItem = useDebugStore((s) => s.activeStackItem);
  const activeExceptionInfo = useDebugStore((s) => s.activeExceptionInfo);
  const activeSessionId = useDebugStore((s) => s.activeSessionId);
  const debugState = useDebugStore((s) => s.debugState);
  const inlineValuesMode = useSettingsStore((s) => s.settings['debug.inlineValues']);
  const glyphMarginSetting = useSettingsStore((s) => Boolean(s.settings['editor.glyphMargin']));
  const allowBreakpointsEverywhere = useSettingsStore(
    (s) => Boolean(s.settings['debug.allowBreakpointsEverywhere']),
  );

  const [hoverCard, setHoverCard] = useState<DebugHoverPopupState | null>(null);
  const normFile = filePath ? normalizeDebugPath(filePath) : '';

  // Sync breakpoint & execution line decorations (+ ensure glyphMargin stays visible when debugging/breakpoints exist)
  useEffect(() => {
    if (!editor || !filePath) return;

    const decos: IModelDeltaDecoration[] = [];
    const fileBps = breakpoints.filter(
      (bp) => bp.kind === 'source' && normalizeDebugPath(bp.filePath) === normFile,
    );

    for (const bp of fileBps) {
      if (bp.kind !== 'source') continue;
      const disabled = allMuted || !bp.enabled;
      const color = disabled
        ? '#848484'
        : bp.logMessage
          ? '#3794ff'
          : bp.verified === false
            ? '#848484'
            : '#e51400';

      decos.push({
        range: {
          startLineNumber: bp.line,
          startColumn: 1,
          endLineNumber: bp.line,
          endColumn: 1,
        },
        options: {
          glyphMarginColor: color,
          glyphMarginSymbol: bp.logMessage ? '◆' : undefined,
          glyphMarginClassName: disabled
            ? 'ms-debug-bp-glyph-disabled'
            : bp.logMessage
              ? 'ms-debug-bp-glyph-log'
              : 'ms-debug-bp-glyph',
          linesDecorationsColor: color,
          linesDecorationsClassName: 'ms-debug-bp-gutter',
        },
      });
    }

    const frame = activeStackItem?.frame;
    const isFrameInFile =
      Boolean(frame?.source?.path) &&
      normalizeDebugPath(frame!.source!.path!) === normFile &&
      frame!.line > 0;

    if (isFrameInFile && frame) {
      decos.push({
        range: {
          startLineNumber: frame.line,
          startColumn: 1,
          endLineNumber: frame.line,
          endColumn: 1,
        },
        options: {
          isWholeLine: true,
          className: 'ms-debug-current-line',
          monoBackgroundColor: 'rgba(255, 204, 0, 0.16)',
          glyphMarginColor: '#ffcc00',
          glyphMarginSymbol: 'debug-arrow',
          glyphMarginClassName: 'ms-debug-current-frame',
          linesDecorationsColor: '#ffcc00',
        },
      });

      const lineText = editor.getModel?.()?.getLineContent?.(frame.line) ?? '';
      if (frame.column > 1 && lineText.length > 0) {
        const endCol = resolveFrameTokenEndColumn(
          lineText,
          frame.column,
          frame.endColumn,
        );
        if (endCol > frame.column) {
          decos.push({
            range: {
              startLineNumber: frame.line,
              startColumn: frame.column,
              endLineNumber: frame.line,
              endColumn: endCol,
            },
            options: {
              className: 'ms-debug-current-token',
              monoBackgroundColor: 'rgba(255, 204, 0, 0.34)',
            },
          });
        }
      }
    }

    const shouldEnableGlyphMargin =
      glyphMarginSetting || fileBps.length > 0 || isFrameInFile || debugState !== 'inactive';
    try {
      editor.updateOptions?.({ glyphMargin: shouldEnableGlyphMargin });
    } catch {
      /* ignore if disposed */
    }

    const ids = editor.deltaDecorations([], decos);
    return () => {
      try {
        editor.deltaDecorations(ids, []);
      } catch {
        /* editor already disposed */
      }
    };
  }, [
    editor,
    filePath,
    normFile,
    breakpoints,
    allMuted,
    activeStackItem,
    inlineValuesMode,
    debugState,
    glyphMarginSetting,
  ]);

  // Gutter click to toggle breakpoint + hover evaluation while stopped
  useEffect(() => {
    if (!editor || !filePath) return;

    const subDown = editor.onMouseDown((e) => {
      if (
        (e.target.type === MouseTargetType.GUTTER_GLYPH_MARGIN ||
          e.target.type === MouseTargetType.GUTTER_LINE_NUMBERS) &&
        e.target.position?.lineNumber
      ) {
        const lineNumber = e.target.position.lineNumber;
        const hasExisting = debugSessionManager.breakpoints
          .getSourceBreakpoints(filePath)
          .some((b) => b.line === lineNumber);

        if (!hasExisting) {
          const lineText = editor.getModel?.()?.getLineContent?.(lineNumber);
          if (
            !canToggleSourceBreakpoint(
              filePath,
              lineNumber,
              lineText,
              allowBreakpointsEverywhere,
            )
          ) {
            return;
          }
        }

        debugSessionManager.breakpoints.toggleSourceBreakpoint(filePath, lineNumber);
      } else {
        setHoverCard(null);
      }
    });

    let hoverTimer: ReturnType<typeof setTimeout> | null = null;
    const subMove = editor.onMouseMove?.((e) => {
      if (hoverTimer) clearTimeout(hoverTimer);
      if (debugState !== 'stopped' || !activeSessionId || !e.target.position) {
        return;
      }
      if (e.target.type !== MouseTargetType.CONTENT_TEXT) {
        return;
      }
      const pos = e.target.position;
      const clientX = e.event.clientX;
      const clientY = e.event.clientY;
      hoverTimer = setTimeout(() => {
        const model = editor.getModel?.();
        if (!model) return;
        const lineText = model.getLineContent(pos.lineNumber) || '';
        const expr = extractIdentifierAt(lineText, pos.column);
        if (!expr) return;
        const session = debugSessionManager.getSession(activeSessionId);
        if (!session || session.state !== 'stopped') return;
        void session
          .evaluate(expr, activeStackItem?.frameId, 'hover')
          .then((res) => {
            setHoverCard({
              expression: expr,
              value: res.result,
              type: res.type,
              x: clientX,
              y: clientY,
            });
          })
          .catch(() => {});
      }, 320);
    });

    // Shift breakpoints on multi-line document edits
    let prevLineCount = editor.getModel?.()?.getLineCount?.() ?? 0;
    const subEdit = editor.onDidChangeModelContent(() => {
      const nextLineCount = editor.getModel?.()?.getLineCount?.() ?? prevLineCount;
      const delta = nextLineCount - prevLineCount;
      prevLineCount = nextLineCount;
      if (delta !== 0) {
        const cursorLine = editor.getPosition?.()?.lineNumber ?? 1;
        debugSessionManager.breakpoints.applyDocumentEdits(filePath, [
          {
            startLineNumber: cursorLine,
            endLineNumber: delta < 0 ? cursorLine - delta : cursorLine,
            newLineCount: delta > 0 ? 1 + delta : 1,
          },
        ]);
      }
    });

    return () => {
      if (hoverTimer) clearTimeout(hoverTimer);
      subDown.dispose();
      subMove?.dispose();
      subEdit.dispose();
    };
  }, [
    editor,
    filePath,
    debugState,
    activeSessionId,
    activeStackItem?.frameId,
    allowBreakpointsEverywhere,
  ]);

  const exceptionBanner: EditorDebugOverlayState['exceptionBanner'] =
    activeExceptionInfo &&
    activeStackItem?.frame?.source?.path &&
    normalizeDebugPath(activeStackItem.frame.source.path) === normFile &&
    activeStackItem.frame.line > 0
      ? {
          exceptionId: (activeExceptionInfo as DapExceptionInfoResponse).exceptionId || 'Exception',
          description: (activeExceptionInfo as DapExceptionInfoResponse).description,
          line: activeStackItem.frame.line,
        }
      : null;

  return {
    hoverCard,
    dismissHover: () => setHoverCard(null),
    exceptionBanner,
  };
}
