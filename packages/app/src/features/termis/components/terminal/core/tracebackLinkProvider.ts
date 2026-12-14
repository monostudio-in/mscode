// src/features/termis/components/terminal/core/tracebackLinkProvider.ts

import { useTabStore } from '@/store/tabStore';
import { useNavigationStore } from '@/store/navigationStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { maybeMinimizeFloatingTermisOnErrorClick } from '@/features/termis/store/termisStore';

export interface ParsedTracebackLink {
  /** 1-based start column on the terminal line */
  startColumn: number;
  /** 1-based end column (inclusive) on the terminal line */
  endColumn: number;
  text: string;
  filePath: string;
  line: number;
  column: number;
}

const PY_TRACEBACK_RE = /File "([^"\r\n]+)", line (\d+)/g;
const GENERIC_FILE_LINE_RE = /((?:\/|\.\.?\/)[A-Za-z0-9._\-/]+\.[A-Za-z0-9]{1,8}):(\d+)(?::(\d+))?/g;

/**
 * Finds clickable file+line references in a terminal line, including Python tracebacks
 * (`File "/path/to/app.py", line 42`) and standard `path/file.py:42:5` diagnostics.
 */
export function findTracebackLinksInLine(lineText: string): ParsedTracebackLink[] {
  if (!lineText) return [];
  const results: ParsedTracebackLink[] = [];
  const occupied: Array<[number, number]> = [];

  const overlaps = (start: number, end: number) =>
    occupied.some(([s, e]) => start <= e && end >= s);

  PY_TRACEBACK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PY_TRACEBACK_RE.exec(lineText)) !== null) {
    const rawPath = m[1] || '';
    const lineNum = Number(m[2] || '1');
    if (!rawPath || rawPath.startsWith('<') || !Number.isFinite(lineNum)) continue;
    const startColumn = m.index + 1;
    const endColumn = m.index + m[0].length;
    occupied.push([startColumn, endColumn]);
    results.push({
      startColumn,
      endColumn,
      text: m[0],
      filePath: rawPath,
      line: Math.max(1, lineNum),
      column: 1,
    });
  }

  GENERIC_FILE_LINE_RE.lastIndex = 0;
  while ((m = GENERIC_FILE_LINE_RE.exec(lineText)) !== null) {
    const rawPath = m[1] || '';
    const lineNum = Number(m[2] || '1');
    const colNum = Number(m[3] || '1');
    if (!rawPath || !Number.isFinite(lineNum)) continue;
    const startColumn = m.index + 1;
    const endColumn = m.index + m[0].length;
    if (overlaps(startColumn, endColumn)) continue;
    occupied.push([startColumn, endColumn]);
    results.push({
      startColumn,
      endColumn,
      text: m[0],
      filePath: rawPath,
      line: Math.max(1, lineNum),
      column: Math.max(1, Number.isFinite(colNum) ? colNum : 1),
    });
  }

  return results;
}

export function resolveTerminalFilePath(rawPath: string, workspacePath: string | null): string {
  const cleaned = rawPath.replace(/^file:\/\//, '').trim();
  if (!cleaned) return '';
  if (cleaned.startsWith('/')) return cleaned;
  if (workspacePath) {
    const base = workspacePath.replace(/\/+$/, '');
    return `${base}/${cleaned.replace(/^\.\//, '')}`;
  }
  return cleaned;
}

export function openTerminalFileLocation(rawPath: string, line: number, column = 1): void {
  const workspacePath = useExplorerStore.getState().workspacePath;
  const resolved = resolveTerminalFilePath(rawPath, workspacePath);
  if (!resolved) return;

  const { tabs, addTab, setActiveTab } = useTabStore.getState();
  const existing = tabs.find(
    (t) => t.type === 'code' && (t.filePath === resolved || t.id === resolved),
  );
  const targetPath = existing?.filePath || resolved;
  const title = existing?.title || targetPath.split('/').pop() || 'File';

  useNavigationStore.getState().setNavigation(targetPath, Math.max(1, line), Math.max(1, column));
  if (existing) {
    setActiveTab(existing.id);
  } else {
    addTab({
      id: targetPath,
      type: 'code',
      title,
      filePath: targetPath,
    });
  }
  maybeMinimizeFloatingTermisOnErrorClick();
}

interface XtermLink {
  range: { start: { x: number; y: number }; end: { x: number; y: number } };
  text: string;
  activate: () => void;
}

interface XtermLinkHost {
  buffer?: {
    active?: {
      getLine: (index: number) => { translateToString: (trimRight?: boolean) => string } | undefined;
    };
  };
  registerLinkProvider?: (provider: {
    provideLinks: (bufferLineNumber: number, callback: (links: XtermLink[] | undefined) => void) => void;
  }) => { dispose: () => void };
}

export function registerTracebackLinkProvider(xterm: XtermLinkHost | null | undefined): { dispose: () => void } | null {
  if (!xterm || typeof xterm.registerLinkProvider !== 'function') return null;
  return xterm.registerLinkProvider({
    provideLinks(bufferLineNumber: number, callback: (links: XtermLink[] | undefined) => void) {
      try {
        const line = xterm.buffer?.active?.getLine(bufferLineNumber - 1);
        if (!line) {
          callback(undefined);
          return;
        }
        const text = line.translateToString(true);
        const matches = findTracebackLinksInLine(text);
        if (matches.length === 0) {
          callback(undefined);
          return;
        }
        callback(
          matches.map((m) => ({
            range: {
              start: { x: m.startColumn, y: bufferLineNumber },
              end: { x: m.endColumn, y: bufferLineNumber },
            },
            text: m.text,
            activate: () => {
              openTerminalFileLocation(m.filePath, m.line, m.column);
            },
          })),
        );
      } catch {
        callback(undefined);
      }
    },
  });
}
