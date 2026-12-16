// src/features/search/searchEditorUtils.ts
import type { SearchMatch } from './store/searchStore';

export interface SearchHunkMatchRange {
  /** 1-based line relative to the hunk text */
  hunkLine: number;
  /** 1-based start column in file */
  startColumn: number;
  /** 1-based end column in file */
  endColumn: number;
  /** Original 1-based file line number */
  fileLine: number;
}

export interface SearchMatchHunk {
  id: string;
  /** 1-based inclusive start line in the underlying file */
  startLine: number;
  /** 1-based inclusive end line in the underlying file */
  endLine: number;
  /** Sliced text of lines [startLine..endLine] */
  text: string;
  /** Matches occurring inside this hunk */
  matches: SearchHunkMatchRange[];
}

export interface PersistedSearchEditorState {
  query: string;
  replace: string;
  include: string;
  exclude: string;
  matchCase: boolean;
  wholeWord: boolean;
  useRegex: boolean;
  enableContext: boolean;
  contextLines: number;
}

export const DEFAULT_SEARCH_EDITOR_STATE: PersistedSearchEditorState = {
  query: '',
  replace: '',
  include: '',
  exclude: '',
  matchCase: false,
  wholeWord: false,
  useRegex: false,
  enableContext: true,
  contextLines: 2,
};

/**
 * Merges file search matches + optional context line windows into contiguous code hunks
 * matching VS Code Search Editor behavior.
 */
export function buildSearchMatchHunks(
  fileContent: string,
  matches: SearchMatch[],
  options: { enableContext: boolean; contextLines: number },
): SearchMatchHunk[] {
  if (!matches.length) return [];
  const lines = fileContent.split(/\r?\n/);
  const totalLines = Math.max(1, lines.length);
  const padding = options.enableContext ? Math.max(0, Math.min(20, Math.floor(options.contextLines))) : 0;

  const sorted = [...matches].sort((a, b) => a.line - b.line || a.column - b.column);
  const merged: Array<{
    startLine: number;
    endLine: number;
    items: SearchMatch[];
  }> = [];

  for (const m of sorted) {
    const startLine = Math.max(1, Math.min(totalLines, m.line - padding));
    const endLine = Math.max(1, Math.min(totalLines, m.line + padding));
    const last = merged[merged.length - 1];
    // Merge overlapping or directly adjacent hunks
    if (last && startLine <= last.endLine + 1) {
      last.endLine = Math.max(last.endLine, endLine);
      last.items.push(m);
    } else {
      merged.push({ startLine, endLine, items: [m] });
    }
  }

  return merged.map((group, idx) => {
    const slice = lines.slice(group.startLine - 1, group.endLine);
    return {
      id: `hunk-${group.startLine}-${group.endLine}-${idx}`,
      startLine: group.startLine,
      endLine: group.endLine,
      text: slice.join('\n'),
      matches: group.items.map((m) => ({
        hunkLine: Math.max(1, m.line - group.startLine + 1),
        startColumn: Math.max(1, m.column),
        endColumn: Math.max(1, m.column + Math.max(1, m.matchLength)),
        fileLine: m.line,
      })),
    };
  });
}

/**
 * Splices edited lines of a hunk back into the full file content while preserving line endings.
 */
export function applyHunkEditToFileContent(
  fullContent: string,
  startLine: number,
  previousEndLine: number,
  nextHunkText: string,
): { nextFullContent: string; nextEndLine: number } {
  const eol = fullContent.includes('\r\n') ? '\r\n' : '\n';
  const lines = fullContent.split(/\r?\n/);
  const startIdx = Math.max(0, startLine - 1);
  const deleteCount = Math.max(0, previousEndLine - startLine + 1);
  const replacementLines = nextHunkText.split(/\r?\n/);

  lines.splice(startIdx, deleteCount, ...replacementLines);
  const nextEndLine = startLine + replacementLines.length - 1;
  return {
    nextFullContent: lines.join(eol),
    nextEndLine,
  };
}
