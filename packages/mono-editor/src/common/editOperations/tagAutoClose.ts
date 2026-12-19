import type { SelectionState } from '../core/SelectionState';
import type { TextModel } from '../model/TextModel';
import { HTML_VOID_LANGS, HTML_VOID_TAGS, JS_EXPRESSION_ATTR_LANGS } from './tagMatch';

const AUTO_CLOSE_TAG_LANGUAGES = new Set([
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
  'jsx',
  'typescript',
  'typescriptreact',
  'tsx',
]);

const GENERIC_TS_JS_LANGS = new Set(['javascript', 'typescript']);
const TS_UTILITY_NAMES = new Set([
  'Array',
  'Promise',
  'Record',
  'Partial',
  'Required',
  'Readonly',
  'Pick',
  'Omit',
  'Exclude',
  'Extract',
  'NonNullable',
  'Parameters',
  'ReturnType',
  'InstanceType',
  'ConstructorParameters',
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'ReadonlyArray',
  'ReadonlyMap',
  'ReadonlySet',
  'Iterable',
  'Iterator',
  'AsyncIterable',
  'AsyncIterator',
  'Generator',
  'AsyncGenerator',
  'Ref',
  'ComputedRef',
  'ShallowRef',
  'WritableComputedRef',
]);

export interface TagAutoClosePolicy {
  autoClosingTags?: boolean;
  getTokenTypeAt?: (lineNumber: number, column: number) => string | null;
  getLanguageIdAtPosition?: (lineNumber: number, column: number) => string;
}

function isStringOrCommentToken(tok: string | null): boolean {
  if (!tok) return false;
  return (
    tok === 'string' ||
    tok.startsWith('string.') ||
    tok === 'comment' ||
    tok.startsWith('comment.') ||
    tok === 'regexp'
  );
}

function canStartTagBeforeLt(textBeforeLt: string): boolean {
  const trimmed = textBeforeLt.replace(/\s+$/, '');
  if (!trimmed) return true;
  const lastCh = trimmed[trimmed.length - 1]!;
  if (!/[A-Za-z0-9_$]/.test(lastCh)) return true;
  return /\b(?:return|yield|await|case|throw|default|typeof|void|delete|in|of)$/.test(trimmed);
}

function findUnclosedOpenTagName(
  model: TextModel,
  lineNumber: number,
  column: number,
  langLower: string,
): string | null {
  const minLine = Math.max(1, lineNumber - 25);
  let textBefore = '';
  for (let ln = minLine; ln < lineNumber; ln++) {
    textBefore += model.getLineContent(ln) + '\n';
  }
  const curLine = model.getLineContent(lineNumber);
  textBefore += curLine.slice(0, Math.max(0, column - 1));

  if (!textBefore) return null;
  // Arrow function `=>`, self-closing `/>`, or comparison trailing space after operator
  const lastNonWs = textBefore.replace(/\s+$/, '');
  if (!lastNonWs || lastNonWs.endsWith('=') || lastNonWs.endsWith('/')) {
    return null;
  }

  const useHtmlVoid = HTML_VOID_LANGS.has(langLower);
  const useJsExprAttr = JS_EXPRESSION_ATTR_LANGS.has(langLower);
  const isStrictGenericLang = GENERIC_TS_JS_LANGS.has(langLower);

  // Scan backwards for the matching `<` outside quotes, JSX braces, and comments
  let i = textBefore.length - 1;
  let quote = '';
  let braceDepth = 0;
  let ltIndex = -1;

  while (i >= 0) {
    const ch = textBefore[i]!;
    const prev = i > 0 ? textBefore[i - 1]! : '';

    if (quote) {
      if (ch === quote && prev !== '\\') quote = '';
      i--;
      continue;
    }
    if (ch === '"' || ch === "'" || (useJsExprAttr && ch === '`')) {
      quote = ch;
      i--;
      continue;
    }
    if (useJsExprAttr && ch === '}') {
      braceDepth++;
      i--;
      continue;
    }
    if (useJsExprAttr && ch === '{') {
      if (braceDepth > 0) {
        braceDepth--;
        i--;
        continue;
      }
      // Reached enclosing JSX expression `{` before any `<`
      return null;
    }
    if (braceDepth === 0) {
      if (ch === '>') return null;
      if (ch === ';') return null;
      if (ch === '<') {
        ltIndex = i;
        break;
      }
    }
    i--;
  }

  if (ltIndex < 0) return null;

  const afterLt = textBefore.slice(ltIndex + 1);
  // Reject closing tags `</...`, doctype `<!...`, PI `<?...`, or fragments `<>`
  if (!afterLt || /^[\/!?]/.test(afterLt)) return null;

  const nameMatch = /^([A-Za-z_$][A-Za-z0-9_.:$-]*)/.exec(afterLt);
  if (!nameMatch) return null;
  const tagName = nameMatch[1]!;

  // Ensure `<` can legally start an opening tag in this context
  const lineStartIdx = textBefore.lastIndexOf('\n', ltIndex - 1) + 1;
  const beforeLtOnLine = textBefore.slice(lineStartIdx, ltIndex);
  if (!canStartTagBeforeLt(beforeLtOnLine)) return null;

  const attrPart = afterLt.slice(tagName.length);
  // Verify attrs are well-formed (must either be empty or start with whitespace)
  if (attrPart.length > 0 && !/^\s/.test(attrPart)) {
    // Reject `Foo<string>` / `a<b` / TS generics with no whitespace
    if (attrPart.startsWith('<')) return null;
    // Allow `<Comp<T>`? If there is a generic inside a tag, ignore auto-close when not JSX
    return null;
  }

  // Skip HTML void elements (`br`, `img`, `input`, `meta`, etc.)
  if (useHtmlVoid && HTML_VOID_TAGS.has(tagName.toLowerCase())) {
    return null;
  }

  // Avoid false positives in plain `.ts` / `.js` files (e.g. `foo<Bar>` or `const x: Array<number>`)
  if (isStrictGenericLang) {
    if (TS_UTILITY_NAMES.has(tagName)) return null;
    const trimmedAttr = attrPart.trim();
    if (/^[A-Za-z_$][\w.,\s|&[\]?<>]*$/.test(trimmedAttr) && !trimmedAttr.includes('=')) {
      return null;
    }
    if (/:\s*$/.test(beforeLtOnLine)) return null;
  }

  // If the rest of `curLine` right after caret already starts with `</tagName>` or `>`, don't duplicate
  const afterCaret = curLine.slice(Math.max(0, column - 1));
  if (afterCaret.startsWith(`</${tagName}>`) || afterCaret.startsWith(`></${tagName}>`)) {
    return null;
  }

  return tagName;
}

/**
 * Computes the matching tag name to auto-close if the user types `>` at the current caret.
 * Returns `null` when auto-closing tags is disabled or does not apply here.
 */
export function resolveAutoCloseTagName(
  model: TextModel,
  selection: SelectionState,
  policy: TagAutoClosePolicy,
): string | null {
  if (policy.autoClosingTags === false) return null;
  if (!selection.isEmpty || selection.hasMultipleCursors) return null;

  const { lineNumber, column } = selection.active;
  const rootLang = (model.getLanguageId?.() ?? '').toLowerCase();
  const posLang = (policy.getLanguageIdAtPosition?.(lineNumber, column) || rootLang).toLowerCase();
  const effectiveLang = AUTO_CLOSE_TAG_LANGUAGES.has(posLang)
    ? posLang
    : AUTO_CLOSE_TAG_LANGUAGES.has(rootLang)
      ? rootLang
      : '';
  if (!effectiveLang) return null;

  if (policy.getTokenTypeAt) {
    const tokBefore = column > 1 ? policy.getTokenTypeAt(lineNumber, column - 1) : null;
    const tokAt = policy.getTokenTypeAt(lineNumber, column);
    if (isStringOrCommentToken(tokBefore) || isStringOrCommentToken(tokAt)) {
      return null;
    }
  }

  return findUnclosedOpenTagName(model, lineNumber, column, effectiveLang);
}

/**
 * Handles typing `>` on an opening markup tag: inserts `></TagName>` and leaves the
 * caret between `>` and `</TagName>`. Returns `true` when handled.
 */
export function tryAutoCloseTag(
  model: TextModel,
  selection: SelectionState,
  policy: TagAutoClosePolicy,
): boolean {
  const tagName = resolveAutoCloseTagName(model, selection, policy);
  if (!tagName) return false;

  const { lineNumber, column } = selection.active;
  const offset = model.getOffsetAt(lineNumber, column);
  const caretCol = column + 1;
  const insertText = `></${tagName}>`;

  model.replaceRange(
    offset,
    offset,
    insertText,
    { aLine: lineNumber, aCol: caretCol, bLine: lineNumber, bCol: caretCol },
    'other',
  );
  selection.setCaret(lineNumber, caretCol);
  return true;
}
