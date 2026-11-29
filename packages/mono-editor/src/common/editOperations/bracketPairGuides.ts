import type { TextModel } from '../model/TextModel';
import type { MonoToken, MonoTokenType } from '../languages/tokenization/tokenTypes';
import type { BracketPairGuidesMode } from '../config/editorOptions';

export interface BracketVerticalGuide {
  startLine: number;
  endLine: number;
  visualColumn: number;
  level: number;
  color: string;
  active: boolean;
}

export interface BracketHorizontalGuide {
  line: number;
  startVisualColumn: number;
  endVisualColumn: number;
  position: 'bottom' | 'middle';
  level: number;
  color: string;
  active: boolean;
}

export interface BracketGuidesResult {
  vertical: BracketVerticalGuide[];
  horizontal: BracketHorizontalGuide[];
}

interface OpenBracketFrame {
  pairIdx: number;
  line: number;
  col0: number;
  visualCol: number;
  lineIndentVisualCol: number;
  level: number;
}

const SKIP_TOKEN_TYPES: ReadonlySet<MonoTokenType> = new Set<MonoTokenType>([
  'comment',
  'string',
  'stringEscape',
  'regexp',
]);

const OPEN_TO_IDX: Readonly<Record<string, number>> = { '(': 0, '[': 1, '{': 2 };
const CLOSE_TO_IDX: Readonly<Record<string, number>> = { ')': 0, ']': 1, '}': 2 };

const SCAN_PADDING_LINES = 350;
const MAX_LINE_LEN = 4096;

function visualColAt(line: string, col0: number, tabSize: number): number {
  let vc = 0;
  const lim = Math.min(col0, line.length);
  for (let i = 0; i < lim; i++) {
    if (line[i] === '\t') {
      vc += tabSize - (vc % tabSize);
    } else {
      vc += 1;
    }
  }
  return vc;
}

function lineIndentVisual(line: string, tabSize: number): { indentVisual: number; firstNonWsCol0: number } {
  let vc = 0;
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === ' ') {
      vc += 1;
      i++;
    } else if (ch === '\t') {
      vc += tabSize - (vc % tabSize);
      i++;
    } else {
      break;
    }
  }
  return { indentVisual: vc, firstNonWsCol0: i };
}

function isInsideSpan(
  line: number,
  col1: number,
  openLine: number,
  openCol1: number,
  closeLine: number,
  closeCol1: number,
): boolean {
  if (line < openLine || line > closeLine) return false;
  if (line === openLine && col1 < openCol1) return false;
  if (line === closeLine && col1 > closeCol1 + 1) return false;
  return true;
}

/**
 * Computes colorized vertical and horizontal bracket pair guides for the visible viewport.
 * Pure common-layer algorithm (zero DOM dependencies).
 */
export function computeBracketPairGuides(params: {
  model: TextModel;
  firstVisibleLine: number;
  lastVisibleLine: number;
  caretLine: number;
  caretColumn: number;
  tabSize: number;
  palette: readonly string[];
  verticalMode: BracketPairGuidesMode;
  horizontalMode: BracketPairGuidesMode;
  getLineTokens?: (lineNumber: number) => readonly MonoToken[];
}): BracketGuidesResult {
  const {
    model,
    firstVisibleLine,
    lastVisibleLine,
    caretLine,
    caretColumn,
    tabSize,
    palette,
    verticalMode,
    horizontalMode,
    getLineTokens,
  } = params;

  const result: BracketGuidesResult = { vertical: [], horizontal: [] };
  if (!verticalMode && !horizontalMode) return result;
  if (palette.length === 0) return result;

  const lineCount = model.getLineCount();
  if (lineCount === 0) return result;

  const scanStart = Math.max(1, firstVisibleLine - SCAN_PADDING_LINES);
  const scanEnd = Math.min(lineCount, lastVisibleLine + SCAN_PADDING_LINES);

  const stack: OpenBracketFrame[] = [];
  const pairs: Array<{
    openLine: number;
    openCol0: number;
    openVisualCol: number;
    openIndentVisual: number;
    closeLine: number;
    closeCol0: number;
    closeVisualCol: number;
    closeIndentVisual: number;
    closeFirstNonWsCol0: number;
    level: number;
  }> = [];

  for (let ln = scanStart; ln <= scanEnd; ln++) {
    const line = model.getLineContent(ln);
    if (!line || line.length > MAX_LINE_LEN) continue;
    const tokens = getLineTokens ? getLineTokens(ln) : undefined;
    const tokLen = tokens ? tokens.length : 0;
    let tokIdx = 0;
    let indentInfo: { indentVisual: number; firstNonWsCol0: number } | null = null;

    for (let col0 = 0; col0 < line.length; col0++) {
      const ch = line[col0]!;
      const openIdx = OPEN_TO_IDX[ch];
      const closeIdx = openIdx === undefined ? CLOSE_TO_IDX[ch] : undefined;
      if (openIdx === undefined && closeIdx === undefined) continue;

      if (tokens && tokLen > 0) {
        const col1 = col0 + 1;
        while (tokIdx < tokLen && tokens[tokIdx]!.endColumn <= col1) {
          tokIdx++;
        }
        if (tokIdx < tokLen) {
          const tok = tokens[tokIdx]!;
          if (col1 >= tok.startColumn && col1 < tok.endColumn && SKIP_TOKEN_TYPES.has(tok.type)) {
            continue;
          }
        }
      }

      if (!indentInfo) indentInfo = lineIndentVisual(line, tabSize);

      if (openIdx !== undefined) {
        const level = stack.length;
        if (stack.length < 128) {
          stack.push({
            pairIdx: openIdx,
            line: ln,
            col0,
            visualCol: visualColAt(line, col0, tabSize),
            lineIndentVisualCol: indentInfo.indentVisual,
            level,
          });
        }
      } else if (closeIdx !== undefined) {
        let matchPos = -1;
        const floor = Math.max(0, stack.length - 4);
        for (let s = stack.length - 1; s >= floor; s--) {
          if (stack[s]!.pairIdx === closeIdx) {
            matchPos = s;
            break;
          }
        }
        if (matchPos !== -1) {
          const opener = stack[matchPos]!;
          stack.length = matchPos;
          if (ln > opener.line && ln >= firstVisibleLine && opener.line <= lastVisibleLine) {
            pairs.push({
              openLine: opener.line,
              openCol0: opener.col0,
              openVisualCol: opener.visualCol,
              openIndentVisual: opener.lineIndentVisualCol,
              closeLine: ln,
              closeCol0: col0,
              closeVisualCol: visualColAt(line, col0, tabSize),
              closeIndentVisual: indentInfo.indentVisual,
              closeFirstNonWsCol0: indentInfo.firstNonWsCol0,
              level: opener.level,
            });
          }
        }
      }
    }
  }

  if (pairs.length === 0) return result;

  // Identify the innermost pair containing the caret.
  let activePairIdx = -1;
  let bestSpanLines = Infinity;
  let bestLevel = -1;
  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i]!;
    if (isInsideSpan(caretLine, caretColumn, p.openLine, p.openCol0 + 1, p.closeLine, p.closeCol0 + 1)) {
      const span = p.closeLine - p.openLine;
      if (span < bestSpanLines || (span === bestSpanLines && p.level > bestLevel)) {
        bestSpanLines = span;
        bestLevel = p.level;
        activePairIdx = i;
      }
    }
  }

  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i]!;
    const active = i === activePairIdx;
    const color = palette[p.level % palette.length]!;
    const guideVisualCol = Math.min(p.openIndentVisual, p.closeIndentVisual);

    const includeVert = verticalMode === true || (verticalMode === 'active' && active);
    if (includeVert) {
      result.vertical.push({
        startLine: p.openLine,
        endLine: p.closeLine,
        visualColumn: guideVisualCol,
        level: p.level,
        color,
        active,
      });
    }

    const includeHoriz = horizontalMode === true || (horizontalMode === 'active' && active);
    if (includeHoriz) {
      // Horizontal connector on opening line (along bottom edge so it never strikes through code text)
      if (p.openLine >= firstVisibleLine && p.openLine <= lastVisibleLine && p.openVisualCol > guideVisualCol) {
        result.horizontal.push({
          line: p.openLine,
          startVisualColumn: guideVisualCol,
          endVisualColumn: p.openVisualCol,
          position: 'bottom',
          level: p.level,
          color,
          active,
        });
      }
      // Horizontal connector on closing line (in leading whitespace before the closing bracket)
      if (
        p.closeLine >= firstVisibleLine &&
        p.closeLine <= lastVisibleLine &&
        p.closeVisualCol > guideVisualCol &&
        p.closeCol0 <= p.closeFirstNonWsCol0
      ) {
        result.horizontal.push({
          line: p.closeLine,
          startVisualColumn: guideVisualCol,
          endVisualColumn: p.closeVisualCol,
          position: 'middle',
          level: p.level,
          color,
          active,
        });
      }
    }
  }

  return result;
}
