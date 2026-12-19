import type { IPosition } from '../core/types';
import type { LanguageConfiguration } from '../languages/languageConfigurationTypes';
import type { TextModel } from '../model/TextModel';

export interface TagMatchPair {
  open: { lineNumber: number; column: number; length: number };
  close: { lineNumber: number; column: number; length: number };
}

const TAG_LANGUAGES = new Set([
  'html',
  'xml',
  'svg',
  'vue',
  'handlebars',
  'razor',
  'php',
  'astro',
  'svelte',
  'javascript',
  'javascriptreact',
  'typescript',
  'typescriptreact',
]);

const CASE_INSENSITIVE_LANGS = new Set(['html', 'handlebars', 'razor', 'php']);
export const HTML_VOID_LANGS = new Set(['html', 'vue', 'handlebars', 'razor', 'php', 'astro', 'svelte']);
export const JS_EXPRESSION_ATTR_LANGS = new Set([
  'vue',
  'astro',
  'svelte',
  'javascript',
  'javascriptreact',
  'typescript',
  'typescriptreact',
]);
const RAW_BODY_TAGS = new Set(['script', 'style']);

export const HTML_VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

export interface ParsedTagToken {
  kind: 'open' | 'close' | 'self';
  name: string;
  keyName: string;
  isFragment: boolean;
  /** Inclusive `<` position (1-based). */
  ltLine: number;
  ltCol: number;
  /** Inclusive tag name start/length (for fragment `<>` / `</>`, covers the whole token). */
  nameLine: number;
  nameCol: number;
  nameLen: number;
  /** Inclusive `>` position (1-based). */
  gtLine: number;
  gtCol: number;
}

function isIgnoredToken(tok: string | null): boolean {
  if (!tok) return false;
  return (
    tok === 'string' ||
    tok.startsWith('string.') ||
    tok === 'comment' ||
    tok.startsWith('comment.') ||
    tok === 'regexp'
  );
}

function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

function canStartTagBeforeLt(textBeforeLt: string): boolean {
  const trimmed = textBeforeLt.replace(/\s+$/, '');
  if (!trimmed) return true;
  const lastCh = trimmed[trimmed.length - 1]!;
  if (!isWordChar(lastCh)) return true;
  return /\b(?:return|yield|await|case|throw|default|typeof|void|delete|in|of)$/.test(trimmed);
}

function comparePos(aLine: number, aCol: number, bLine: number, bCol: number): number {
  if (aLine !== bLine) return aLine - bLine;
  return aCol - bCol;
}

function posInRange(
  line: number,
  col: number,
  sLine: number,
  sCol: number,
  eLine: number,
  eCol: number,
): boolean {
  return comparePos(line, col, sLine, sCol) >= 0 && comparePos(line, col, eLine, eCol) <= 0;
}

export function isTagMatchingLanguage(
  languageId?: string,
  config?: LanguageConfiguration,
): boolean {
  if (languageId && TAG_LANGUAGES.has(languageId.toLowerCase())) return true;
  return Boolean(config?.brackets?.some(([o, c]) => o === '<' && c === '>'));
}

export function scanTagsInWindow(
  model: TextModel,
  minLine: number,
  maxLine: number,
  langLower: string,
  getTokenTypeAt?: (lineNumber: number, column: number) => string | null,
): ParsedTagToken[] {
  const caseInsensitive = CASE_INSENSITIVE_LANGS.has(langLower);
  const useHtmlVoid = HTML_VOID_LANGS.has(langLower);
  const useJsExprAttr = JS_EXPRESSION_ATTR_LANGS.has(langLower);
  const skipRawHtmlBlocks = langLower === 'html' || langLower === 'handlebars' || langLower === 'razor' || langLower === 'vue';
  const allowFragments =
    langLower === 'javascript' ||
    langLower === 'javascriptreact' ||
    langLower === 'typescript' ||
    langLower === 'typescriptreact';

  const lines: string[] = [];
  const lineStarts: number[] = [];
  let joined = '';
  for (let ln = minLine; ln <= maxLine; ln++) {
    const content = model.getLineContent(ln);
    lines.push(content);
    lineStarts.push(joined.length);
    joined += content;
    if (ln < maxLine) joined += '\n';
  }

  const offsetToLineCol = (off: number): { lineNumber: number; column: number } => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= off) lo = mid;
      else hi = mid - 1;
    }
    return { lineNumber: minLine + lo, column: off - lineStarts[lo]! + 1 };
  };

  const tokens: ParsedTagToken[] = [];
  const len = joined.length;
  let i = 0;
  let inBlockComment = false;
  let inLineComment = false;
  let quote = '';
  let jsxBraceDepth = 0;

  while (i < len) {
    const ch = joined[i]!;
    const next = joined[i + 1] ?? '';

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      i++;
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i += 2;
      } else if (ch === quote) {
        quote = '';
        i++;
      } else {
        i++;
      }
      continue;
    }

    if (joined.startsWith('<!--', i)) {
      const endHtml = joined.indexOf('-->', i + 4);
      i = endHtml < 0 ? len : endHtml + 3;
      continue;
    }

    if (useJsExprAttr && ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (useJsExprAttr && ch === '/' && next === '/') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '{') {
      if (useJsExprAttr) jsxBraceDepth++;
      i++;
      continue;
    }
    if (ch === '}') {
      if (useJsExprAttr && jsxBraceDepth > 0) jsxBraceDepth--;
      i++;
      continue;
    }

    if (ch !== '<') {
      if (useJsExprAttr && (ch === '"' || ch === "'" || ch === '`')) {
        // Skip strings inside JS/TS/JSX expressions, not HTML plain text apostrophes like "don't"
        if (!useHtmlVoid || jsxBraceDepth > 0) {
          quote = ch;
        }
      }
      i++;
      continue;
    }

    const ltPos = offsetToLineCol(i);
    if (getTokenTypeAt && isIgnoredToken(getTokenTypeAt(ltPos.lineNumber, ltPos.column))) {
      i++;
      continue;
    }

    // Fragment open `<>` or close `</>`
    if (allowFragments && next === '>') {
      const gtPos = offsetToLineCol(i + 1);
      tokens.push({
        kind: 'open',
        name: '',
        keyName: '<>',
        isFragment: true,
        ltLine: ltPos.lineNumber,
        ltCol: ltPos.column,
        nameLine: ltPos.lineNumber,
        nameCol: ltPos.column,
        nameLen: 2,
        gtLine: gtPos.lineNumber,
        gtCol: gtPos.column,
      });
      i += 2;
      continue;
    }
    if (allowFragments && next === '/' && joined[i + 2] === '>') {
      const gtPos = offsetToLineCol(i + 2);
      tokens.push({
        kind: 'close',
        name: '',
        keyName: '<>',
        isFragment: true,
        ltLine: ltPos.lineNumber,
        ltCol: ltPos.column,
        nameLine: ltPos.lineNumber,
        nameCol: ltPos.column,
        nameLen: 3,
        gtLine: gtPos.lineNumber,
        gtCol: gtPos.column,
      });
      i += 3;
      continue;
    }

    // Skip `<!DOCTYPE`, `<![CDATA[`, `<?...`
    if (next === '!' || next === '?') {
      const endGt = joined.indexOf('>', i + 2);
      i = endGt < 0 ? len : endGt + 1;
      continue;
    }

    const isClose = next === '/';
    const nameStart = isClose ? i + 2 : i + 1;
    if (nameStart >= len || !/[A-Za-z_$]/.test(joined[nameStart]!)) {
      i++;
      continue;
    }

    if (!isClose) {
      const lineStartOff = joined.lastIndexOf('\n', i - 1) + 1;
      const beforeLt = joined.slice(lineStartOff, i);
      if (!canStartTagBeforeLt(beforeLt)) {
        i++;
        continue;
      }
    }

    let nameEnd = nameStart;
    while (nameEnd < len && /[A-Za-z0-9_.:$-]/.test(joined[nameEnd]!)) {
      nameEnd++;
    }
    const rawName = joined.slice(nameStart, nameEnd);
    const keyName = caseInsensitive ? rawName.toLowerCase() : rawName;

    // Scan until closing `>` honoring quotes and JSX `{...}` attribute expressions
    let j = nameEnd;
    let attrQuote = '';
    let attrBraceDepth = 0;
    let closedAt = -1;
    let lastNonWs = nameEnd - 1;
    while (j < len) {
      const c = joined[j]!;
      const cn = joined[j + 1] ?? '';
      if (attrQuote) {
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === attrQuote) attrQuote = '';
        j++;
        continue;
      }
      if (c === '"' || c === "'" || (useJsExprAttr && c === '`')) {
        attrQuote = c;
        lastNonWs = j;
        j++;
        continue;
      }
      if (useJsExprAttr && c === '{') {
        attrBraceDepth++;
        lastNonWs = j;
        j++;
        continue;
      }
      if (useJsExprAttr && c === '}' && attrBraceDepth > 0) {
        attrBraceDepth--;
        lastNonWs = j;
        j++;
        continue;
      }
      if (c === '<' && attrBraceDepth === 0) {
        // Likely an incomplete tag / comparison like `a < b` (unless followed cleanly)
        break;
      }
      if (c === '>' && attrBraceDepth === 0) {
        // In closing tags (`</div attr>`), only allow optional trailing whitespace before `>`
        if (isClose && joined.slice(nameEnd, j).trim().length > 0) {
          break;
        }
        // In non-JSX TypeScript generics (`fn<A, B>()`): ignore if preceded by unclosed `<`?
        // Actually requiring matching `</name>` handles generics naturally! Wait: `Map<a, b>`
        closedAt = j;
        break;
      }
      if (!/\s/.test(c)) lastNonWs = j;
      if (c === '/' && cn === '*') {
        const ec = joined.indexOf('*/', j + 2);
        if (ec < 0) break;
        j = ec + 2;
        continue;
      }
      j++;
    }

    if (closedAt < 0) {
      i++;
      continue;
    }

    const namePos = offsetToLineCol(nameStart);
    const gtPos = offsetToLineCol(closedAt);
    const slashSelfClose = !isClose && lastNonWs > nameEnd - 1 && joined[lastNonWs] === '/';
    const isVoid = !isClose && useHtmlVoid && HTML_VOID_TAGS.has(rawName.toLowerCase());
    const kind: ParsedTagToken['kind'] = isClose
      ? 'close'
      : slashSelfClose || isVoid
        ? 'self'
        : 'open';

    tokens.push({
      kind,
      name: rawName,
      keyName,
      isFragment: false,
      ltLine: ltPos.lineNumber,
      ltCol: ltPos.column,
      nameLine: namePos.lineNumber,
      nameCol: namePos.column,
      nameLen: rawName.length,
      gtLine: gtPos.lineNumber,
      gtCol: gtPos.column,
    });

    i = closedAt + 1;

    // Skip raw `<script>` / `<style>` interiors in HTML/Vue so `if (a < b)` never confuses tag stacks
    if (skipRawHtmlBlocks && kind === 'open' && RAW_BODY_TAGS.has(rawName.toLowerCase())) {
      const closeRe = new RegExp(`</${rawName}\\s*>`, 'ig');
      closeRe.lastIndex = i;
      const m = closeRe.exec(joined);
      if (m) {
        const closeLt = offsetToLineCol(m.index);
        const closeNameStart = m.index + 2;
        const closeNamePos = offsetToLineCol(closeNameStart);
        const closeGtPos = offsetToLineCol(m.index + m[0].length - 1);
        tokens.push({
          kind: 'close',
          name: joined.slice(closeNameStart, closeNameStart + rawName.length),
          keyName,
          isFragment: false,
          ltLine: closeLt.lineNumber,
          ltCol: closeLt.column,
          nameLine: closeNamePos.lineNumber,
          nameCol: closeNamePos.column,
          nameLen: rawName.length,
          gtLine: closeGtPos.lineNumber,
          gtCol: closeGtPos.column,
        });
        i = m.index + m[0].length;
      }
    }
  }

  return tokens;
}

function isCaretOnTag(pos: IPosition, tok: ParsedTagToken): boolean {
  if (tok.kind === 'self') return false;
  if (tok.isFragment) {
    // Anywhere touching `<`, `>`, or after `>` right at boundary: [ltCol .. gtCol + 1]
    return posInRange(pos.lineNumber, pos.column, tok.ltLine, tok.ltCol, tok.gtLine, tok.gtCol + 1);
  }
  if (tok.kind === 'close') {
    // Anywhere in `</tag>` (`<` through `>` + 1)
    return posInRange(pos.lineNumber, pos.column, tok.ltLine, tok.ltCol, tok.gtLine, tok.gtCol + 1);
  }
  // Opening tag: caret on `<TagName` (`lt` through `nameEnd + 1`) OR directly on its closing `>`
  const onName = posInRange(
    pos.lineNumber,
    pos.column,
    tok.ltLine,
    tok.ltCol,
    tok.nameLine,
    tok.nameCol + tok.nameLen,
  );
  if (onName) return true;
  return (
    pos.lineNumber === tok.gtLine &&
    (pos.column === tok.gtCol || pos.column === tok.gtCol + 1)
  );
}

/**
 * Finds the matching opening/closing markup or JSX/TSX/Vue tag pair when `position`
 * sits on an opening or closing tag name (or fragment `<>` / `</>`).
 */
export function findMatchingTag(
  model: TextModel,
  position: IPosition,
  getTokenTypeAt?: (lineNumber: number, column: number) => string | null,
  maxScanLines = 600,
  languageId?: string,
): TagMatchPair | null {
  const totalLines = model.getLineCount();
  const minLine = Math.max(1, position.lineNumber - maxScanLines);
  const maxLine = Math.min(totalLines, position.lineNumber + maxScanLines);
  const langLower = (languageId ?? '').toLowerCase();

  const tokens = scanTagsInWindow(model, minLine, maxLine, langLower, getTokenTypeAt);
  if (!tokens.length) return null;

  // Pick innermost / exact token containing caret
  let targetIdx = -1;
  for (let i = 0; i < tokens.length; i++) {
    if (isCaretOnTag(position, tokens[i]!)) {
      targetIdx = i;
    }
  }
  if (targetIdx < 0) return null;

  const target = tokens[targetIdx]!;
  if (target.kind === 'open') {
    let depth = 1;
    for (let i = targetIdx + 1; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (t.keyName !== target.keyName) continue;
      if (t.kind === 'open') depth++;
      else if (t.kind === 'close') {
        depth--;
        if (depth === 0) {
          return {
            open: { lineNumber: target.nameLine, column: target.nameCol, length: target.nameLen },
            close: { lineNumber: t.nameLine, column: t.nameCol, length: t.nameLen },
          };
        }
      }
    }
    return null;
  }

  if (target.kind === 'close') {
    let depth = 1;
    for (let i = targetIdx - 1; i >= 0; i--) {
      const t = tokens[i]!;
      if (t.keyName !== target.keyName) continue;
      if (t.kind === 'close') depth++;
      else if (t.kind === 'open') {
        depth--;
        if (depth === 0) {
          return {
            open: { lineNumber: t.nameLine, column: t.nameCol, length: t.nameLen },
            close: { lineNumber: target.nameLine, column: target.nameCol, length: target.nameLen },
          };
        }
      }
    }
  }

  return null;
}
