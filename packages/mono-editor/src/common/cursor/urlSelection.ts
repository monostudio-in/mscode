/**
 * Detects an `http://` or `https://` URL surrounding a 1-based column on a single line.
 * Used by `editor.selectWholeUrl` so double-clicking or long-press word-selecting
 * anywhere inside a URL selects the entire URL instead of splitting at punctuation.
 */

export interface UrlMatchRange {
  startColumn: number;
  endColumn: number;
  url: string;
}

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;

const TRAILING_PUNCT = new Set(['.', ',', ';', ':', '!', '?']);
const CLOSING_PAIRS: Readonly<Record<string, string>> = {
  ')': '(',
  ']': '[',
  '}': '{',
};

function countChar(str: string, ch: string): number {
  let n = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === ch) n++;
  }
  return n;
}

function trimTrailingPunctuation(raw: string): string {
  let s = raw;
  while (s.length > 0) {
    const last = s[s.length - 1]!;
    if (TRAILING_PUNCT.has(last)) {
      s = s.slice(0, -1);
      continue;
    }
    const opener = CLOSING_PAIRS[last];
    if (opener) {
      if (countChar(s, last) > countChar(s, opener)) {
        s = s.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return s;
}

/**
 * Returns the 1-based `[startColumn, endColumn)` range of an `http(s)://...` URL
 * on `line` if `column` (1-based) falls within it, or `null` otherwise.
 */
export function findUrlRangeAtColumn(line: string, column: number): UrlMatchRange | null {
  if (!line || !line.includes('://')) return null;
  URL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = URL_RE.exec(line)) !== null) {
    const cleaned = trimTrailingPunctuation(m[0]);
    const protoEnd = cleaned.indexOf('://') + 3;
    if (cleaned.length <= protoEnd) continue;
    const startColumn = m.index + 1;
    const endColumn = startColumn + cleaned.length;
    if (column >= startColumn && column <= endColumn) {
      return { startColumn, endColumn, url: cleaned };
    }
  }
  return null;
}
