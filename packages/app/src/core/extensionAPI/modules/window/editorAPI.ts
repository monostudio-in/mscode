// src/core/extensionAPI/modules/window/editorAPI.ts

import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { useEditorPartStore } from '@/features/workbench/editorPartStore';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import * as monaco from '@/core/mono';

function inferLanguageFromPath(filePath?: string): string {
  const ext = (filePath || '').split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    js: 'javascript', mjs: 'javascript', cjs: 'javascript',
    jsx: 'javascriptreact',
    ts: 'typescript', mts: 'typescript', cts: 'typescript',
    tsx: 'typescriptreact',
    json: 'json', jsonc: 'jsonc', json5: 'json5',
    html: 'html', htm: 'html',
    css: 'css', scss: 'scss', less: 'less',
    md: 'markdown', mdx: 'mdx',
    yaml: 'yaml', yml: 'yaml',
    graphql: 'graphql', gql: 'graphql',
    vue: 'vue', svelte: 'svelte',
    py: 'python', c: 'c', cpp: 'cpp', h: 'c', hpp: 'cpp',
    php: 'php', phtml: 'php', php3: 'php', php4: 'php', php5: 'php', phps: 'php',
    java: 'java', kt: 'kotlin', rs: 'rust', go: 'go', sh: 'shellscript',
    dart: 'dart', sql: 'sql', rb: 'ruby', lua: 'lua', swift: 'swift',
    toml: 'toml', xml: 'xml',
  };
  return map[ext] || 'plaintext';
}

function splitLinesPreservePos(text: string): { lines: string[]; lineStarts: number[] } {
  const lines: string[] = [];
  const lineStarts: number[] = [0];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10 /* \n */) {
      const end = i > 0 && text.charCodeAt(i - 1) === 13 ? i - 1 : i;
      lines.push(text.slice(start, end));
      start = i + 1;
      lineStarts.push(start);
    }
  }
  lines.push(text.slice(start));
  return { lines, lineStarts };
}

function toOffset(text: string, lineStarts: number[], pos: { line?: number; character?: number; lineNumber?: number; column?: number }): number {
  const lineIdx = typeof pos.line === 'number'
    ? Math.max(0, Math.min(lineStarts.length - 1, pos.line))
    : Math.max(0, Math.min(lineStarts.length - 1, (pos.lineNumber ?? 1) - 1));
  const charIdx = typeof pos.character === 'number'
    ? Math.max(0, pos.character)
    : Math.max(0, (pos.column ?? 1) - 1);
  const start = lineStarts[lineIdx] ?? 0;
  const nextLineStart = lineIdx + 1 < lineStarts.length ? lineStarts[lineIdx + 1] - 1 : text.length;
  return Math.min(text.length, start + Math.min(charIdx, Math.max(0, nextLineStart - start)));
}

function toPosition(text: string, lineStarts: number[], offset: number): { line: number; character: number } {
  const clamped = Math.max(0, Math.min(text.length, offset));
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid] <= clamped) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo, character: clamped - lineStarts[lo] };
}

function findMonoInstance(tabId: string, rawPath: string, groupId?: string): monaco.IMonoEditor | null {
  const activeStore = useActiveEditorStore.getState();
  if (groupId) {
    const byView = activeStore.getEditorForView(groupId, tabId);
    if (byView) return byView;
  }
  const fromStore = activeStore.getEditorForTab(tabId);
  if (fromStore) return fromStore;

  const editors = monaco.editor.getEditors();
  const targetFileUri = rawPath.startsWith('file://') || rawPath.startsWith('untitled:')
    ? rawPath
    : `file://${rawPath}`;
  const found = editors.find((e: any) => {
    const u = e.getModel?.()?.uri;
    if (!u) return false;
    const str = u.toString();
    const fsPath = u.fsPath || u.path || '';
    return str === targetFileUri || str === rawPath || fsPath === rawPath;
  });
  return (found as monaco.IMonoEditor) || null;
}

function readVisibleRanges(ed: monaco.IMonoEditor | null): Array<{
  start: { line: number; character: number };
  end: { line: number; character: number };
}> {
  if (!ed || typeof (ed as any).getVisibleRanges !== 'function') return [];
  try {
    const raw = (ed as any).getVisibleRanges() || [];
    return raw.map((r: any) => ({
      start: {
        line: Math.max(0, (r.startLineNumber ?? 1) - 1),
        character: Math.max(0, (r.startColumn ?? 1) - 1),
      },
      end: {
        line: Math.max(0, (r.endLineNumber ?? 1) - 1),
        character: Math.max(0, (r.endColumn ?? 1) - 1),
      },
    }));
  } catch {
    return [];
  }
}

export function getTextEditorSnapshotForView(groupId: string, tabId: string) {
  const partState = useEditorPartStore.getState();
  const group = partState.groups[groupId];
  const tab = group?.editors.find((t) => t.id === tabId);
  if (!tab || (tab.type !== 'code' && tab.type !== 'fallback_text')) return undefined;

  const viewColumn = Math.max(1, partState.getViewColumn(groupId));
  const viewStates = useEditorViewStateStore.getState().viewStates;
  const currentViewState = viewStates[tab.id] || {};
  const t = tab as any;
  const rawPath: string = t.filePath ?? t.path ?? tab.id;
  const uriString = /^(file|untitled|mscode|content):/i.test(rawPath)
    ? rawPath
    : `file://${rawPath}`;

  const getMono = () => findMonoInstance(tab.id, rawPath, groupId);
  const liveMono = getMono();

  const readText = (): string => {
    const ed = getMono();
    if (ed) return ed.getValue();
    return currentViewState.content ?? '';
  };

  const liveLangId =
    liveMono?.getLanguageId?.() ||
    t.languageId ||
    inferLanguageFromPath(rawPath || tab.title);

  const liveSelection = (() => {
    const sel = liveMono?.getSelection?.();
    if (sel) {
      const start = { line: Math.max(0, sel.startLineNumber - 1), character: Math.max(0, sel.startColumn - 1) };
      const end = { line: Math.max(0, sel.endLineNumber - 1), character: Math.max(0, sel.endColumn - 1) };
      const anchor = {
        line: Math.max(0, (sel.selectionStartLineNumber ?? sel.startLineNumber) - 1),
        character: Math.max(0, (sel.selectionStartColumn ?? sel.startColumn) - 1),
      };
      const active = {
        line: Math.max(0, (sel.positionLineNumber ?? sel.endLineNumber) - 1),
        character: Math.max(0, (sel.positionColumn ?? sel.endColumn) - 1),
      };
      const isEmpty = sel.startLineNumber === sel.endLineNumber && sel.startColumn === sel.endColumn;
      return {
        start,
        end,
        anchor,
        active,
        isEmpty,
        startLineNumber: sel.startLineNumber,
        startColumn: sel.startColumn,
        endLineNumber: sel.endLineNumber,
        endColumn: sel.endColumn,
      };
    }
    const lineNum = currentViewState.cursorLine ?? 1;
    const colNum = currentViewState.cursorColumn ?? 1;
    const pos = { line: Math.max(0, lineNum - 1), character: Math.max(0, colNum - 1) };
    return {
      start: pos,
      end: pos,
      anchor: pos,
      active: pos,
      isEmpty: true,
      startLineNumber: lineNum,
      startColumn: colNum,
      endLineNumber: lineNum,
      endColumn: colNum,
    };
  })();

  const livePos = liveMono?.getPosition?.();
  const cursorLine = livePos?.lineNumber ?? currentViewState.cursorLine ?? 1;
  const cursorColumn = livePos?.column ?? currentViewState.cursorColumn ?? 1;
  const liveModel = liveMono?.getModel?.();

  const toMonoRange = (r: any): monaco.IRange => {
    if (typeof r?.startLineNumber === 'number') {
      return new monaco.Range(r.startLineNumber, r.startColumn, r.endLineNumber, r.endColumn);
    }
    return new monaco.Range(
      (r?.start?.line ?? 0) + 1,
      (r?.start?.character ?? 0) + 1,
      (r?.end?.line ?? 0) + 1,
      (r?.end?.character ?? 0) + 1,
    );
  };

  return {
    groupId,
    viewColumn,
    get visibleRanges() {
      return readVisibleRanges(getMono());
    },
    reveal: (
      range: any,
      at: 'default' | 'inCenter' | 'inCenterIfOutsideViewport' | 'atTop' = 'default',
    ) => {
      const ed = getMono() as any;
      if (!ed || !range) return;
      const monoRange = toMonoRange(range);
      if (at === 'inCenter' && typeof ed.revealRangeInCenter === 'function') {
        ed.revealRangeInCenter(monoRange);
      } else if (at === 'inCenterIfOutsideViewport' && typeof ed.revealRangeInCenterIfOutsideViewport === 'function') {
        ed.revealRangeInCenterIfOutsideViewport(monoRange);
      } else if (at === 'atTop' && typeof ed.revealRangeAtTop === 'function') {
        ed.revealRangeAtTop(monoRange);
      } else if (typeof ed.revealRange === 'function') {
        ed.revealRange(monoRange);
      } else if (typeof ed.revealLineInCenter === 'function') {
        ed.revealLineInCenter(monoRange.startLineNumber);
      }
    },
    document: {
      uri: uriString,
      fsPath: rawPath,
      languageId: liveLangId,
      fileName: rawPath,
      version: liveModel?.getVersionId?.() ?? 1,
      isDirty: Boolean(currentViewState.isDirty),
      eol: liveModel?.getEOL?.() === '\r\n' ? 2 : 1,
      get lineCount() {
        const ed = getMono();
        const model = ed?.getModel?.();
        if (model?.getLineCount) return model.getLineCount();
        return splitLinesPreservePos(readText()).lines.length;
      },
      lineAt: (lineOrPos: number | { line: number }) => {
        const line = typeof lineOrPos === 'number' ? lineOrPos : (lineOrPos?.line ?? 0);
        const fullText = readText();
        const { lines } = splitLinesPreservePos(fullText);
        const clamped = Math.max(0, Math.min(lines.length - 1, line));
        const text = lines[clamped] ?? '';
        return {
          lineNumber: clamped,
          text,
          range: {
            start: { line: clamped, character: 0 },
            end: { line: clamped, character: text.length },
          },
          firstNonWhitespaceCharacterIndex: Math.max(0, text.search(/\S|$/)),
          isEmptyOrWhitespace: text.trim().length === 0,
        };
      },
      offsetAt: (pos: { line?: number; character?: number; lineNumber?: number; column?: number }) => {
        const fullText = readText();
        const { lineStarts } = splitLinesPreservePos(fullText);
        return toOffset(fullText, lineStarts, pos);
      },
      positionAt: (offset: number) => {
        const fullText = readText();
        const { lineStarts } = splitLinesPreservePos(fullText);
        return toPosition(fullText, lineStarts, offset);
      },
      getText: (range?: any) => {
        const fullText = readText();
        if (!range) return fullText;
        const { lineStarts } = splitLinesPreservePos(fullText);
        const startOff = range.start
          ? toOffset(fullText, lineStarts, range.start)
          : toOffset(fullText, lineStarts, {
              lineNumber: range.startLineNumber,
              column: range.startColumn,
            });
        const endOff = range.end
          ? toOffset(fullText, lineStarts, range.end)
          : toOffset(fullText, lineStarts, {
              lineNumber: range.endLineNumber,
              column: range.endColumn,
            });
        return fullText.slice(Math.min(startOff, endOff), Math.max(startOff, endOff));
      },
    },
    selection: liveSelection,
    selections: [liveSelection],
    cursor: {
      line: cursorLine,
      column: cursorColumn,
    },
    options: {
      tabSize: liveMono?.getOption?.('tabSize') ?? currentViewState.tabSize ?? 2,
      insertSpaces: liveMono?.getOption?.('insertSpaces') ?? currentViewState.insertSpaces ?? true,
    },

    /**
     * Safely edits the editor inside a single undo stop.
     * Supports both 1-based MS Code `(line, col, text)` and 0-based VS Code `(Range|Position, text)` signatures.
     */
    edit: (callback: (editBuilder: any) => void) => {
      const editorInstance = getMono();
      if (!editorInstance) {
        console.warn('[EditorAPI] Cannot edit: Mono instance not found or focused.');
        return Promise.resolve(false);
      }

      const edits: monaco.editor.IIdentifiedSingleEditOperation[] = [];

      const editBuilder = {
        insert: (lineOrPos: number | { line: number; character: number }, colOrText: number | string, maybeText?: string) => {
          if (typeof lineOrPos !== 'number') {
            const lineNum = (lineOrPos?.line ?? 0) + 1;
            const colNum = (lineOrPos?.character ?? 0) + 1;
            edits.push({
              range: new monaco.Range(lineNum, colNum, lineNum, colNum),
              text: String(colOrText ?? ''),
              forceMoveMarkers: true,
            });
          } else {
            const colNum = typeof colOrText === 'number' ? colOrText : 1;
            edits.push({
              range: new monaco.Range(lineOrPos, colNum, lineOrPos, colNum),
              text: String(maybeText ?? ''),
              forceMoveMarkers: true,
            });
          }
        },
        replace: (
          startLineOrRange: number | any,
          startColOrText: number | string,
          endLine?: number,
          endCol?: number,
          text?: string,
        ) => {
          if (typeof startLineOrRange === 'object' && startLineOrRange !== null) {
            edits.push({
              range: toMonoRange(startLineOrRange),
              text: String(startColOrText ?? ''),
            });
          } else {
            edits.push({
              range: new monaco.Range(
                startLineOrRange,
                Number(startColOrText ?? 1),
                endLine ?? startLineOrRange,
                endCol ?? Number(startColOrText ?? 1),
              ),
              text: String(text ?? ''),
            });
          }
        },
        delete: (range: any) => {
          edits.push({
            range: toMonoRange(range),
            text: '',
          });
        },
      };

      callback(editBuilder);

      if (edits.length > 0) {
        editorInstance.pushUndoStop?.();
        const ok = editorInstance.executeEdits('mscode-extension-api', edits);
        editorInstance.pushUndoStop?.();
        return Promise.resolve(ok);
      }
      return Promise.resolve(false);
    },

    /** Raw underlying Mono Editor instance. */
    get _rawMonacoEditor() {
      return getMono();
    },
  };
}

export function getActiveTextEditorSnapshot() {
  const partState = useEditorPartStore.getState();
  const activeGroup = partState.groups[partState.activeGroupId];
  if (!activeGroup || !activeGroup.activeEditorId) return undefined;
  return getTextEditorSnapshotForView(activeGroup.id, activeGroup.activeEditorId);
}

export function getVisibleTextEditorSnapshots() {
  const partState = useEditorPartStore.getState();
  const ordered = partState.getOrderedGroups();
  const result: Array<NonNullable<ReturnType<typeof getTextEditorSnapshotForView>>> = [];

  for (const group of ordered) {
    if (!group.activeEditorId) continue;
    const snap = getTextEditorSnapshotForView(group.id, group.activeEditorId);
    if (snap) result.push(snap);
  }
  return result;
}

export const createEditorAPI = () => ({
  /**
   * Retrieves the currently active editor instance and its document details.
   * Accessed directly via `mscode.window.activeTextEditor`
   */
  get activeTextEditor() {
    return getActiveTextEditorSnapshot();
  },

  /**
   * All currently visible text editors across split editor groups, ordered by viewColumn.
   */
  get visibleTextEditors() {
    return getVisibleTextEditorSnapshots();
  },

  /**
   * Event fired when the active text editor changes.
   */
  onDidChangeActiveTextEditor: (handler: (editor: ReturnType<typeof getActiveTextEditorSnapshot>) => void) => {
    return { dispose: msEvents.on('onDidChangeActiveTextEditor', handler) };
  },

  /**
   * Event fired when the set of visible text editors changes (e.g. split/join/tab switch).
   */
  onDidChangeVisibleTextEditors: (handler: (editors: ReturnType<typeof getVisibleTextEditorSnapshots>) => void) => {
    return { dispose: msEvents.on('onDidChangeVisibleTextEditors', handler) };
  },

  /**
   * Event fired when an editor moves to a different viewColumn/group.
   */
  onDidChangeTextEditorViewColumn: (
    handler: (event: { textEditor: ReturnType<typeof getTextEditorSnapshotForView>; viewColumn: number }) => void,
  ) => {
    return { dispose: msEvents.on('onDidChangeTextEditorViewColumn', handler) };
  },

  /**
   * Event fired when a visible text editor's visible line ranges change on scroll/resize.
   */
  onDidChangeTextEditorVisibleRanges: (
    handler: (event: {
      textEditor: ReturnType<typeof getTextEditorSnapshotForView>;
      visibleRanges: Array<{ start: { line: number; character: number }; end: { line: number; character: number } }>;
    }) => void,
  ) => {
    return { dispose: msEvents.on('onDidChangeTextEditorVisibleRanges', handler) };
  },
});