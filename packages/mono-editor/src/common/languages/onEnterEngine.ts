import { IndentAction } from '../core/enums';
import type {
  AutoIndentBehavior,
  CharacterPair,
  EnterAction,
  LanguageConfiguration,
} from './languageConfigurationTypes';

export interface EvaluatedEnterResult {
  /** Text to insert at the caret position (always starts with '\n'). */
  insertText: string;
  /** Caret line delta relative to the starting line (usually 1). */
  caretLineDelta: number;
  /** 1-based column for the caret on `startLine + caretLineDelta`. */
  caretColumn: number;
  /** Resolved IndentAction. */
  indentAction: IndentAction;
}

function outdentOnce(indent: string, tabSize: number): string {
  if (!indent) return '';
  if (indent.endsWith('\t')) return indent.slice(0, -1);
  let remove = 0;
  while (remove < tabSize && remove < indent.length && indent[indent.length - 1 - remove] === ' ') {
    remove++;
  }
  return indent.slice(0, indent.length - remove);
}

function applyRemoveText(indent: string, removeText?: number): string {
  if (!removeText || removeText <= 0) return indent;
  return indent.slice(0, Math.max(0, indent.length - removeText));
}

const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

/**
 * Scan backward from end of `beforeText` to extract the trailing opening tag name.
 * Properly ignores quoted attribute values containing `>`, skips closing/self-closing/comment/declaration tags.
 * Returns `''` for React fragment `<>`, tag name for `<div ...>`, or `null` if not at an opening tag end.
 */
function trailingOpeningTagName(beforeText: string): string | null {
  const trimmed = beforeText.trimEnd();
  if (!trimmed.endsWith('>')) return null;
  if (trimmed.endsWith('/>')) return null;
  if (trimmed.endsWith('-->')) return null;
  if (trimmed.endsWith('<>')) return '';

  let quote: '' | '"' | "'" = '';
  let braceDepth = 0;
  let openIdx = -1;
  for (let i = trimmed.length - 2; i >= 0; i--) {
    const ch = trimmed[i]!;
    if (quote) {
      if (ch === quote && trimmed[i - 1] !== '\\') quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '}') {
      braceDepth++;
      continue;
    }
    if (ch === '{') {
      if (braceDepth > 0) braceDepth--;
      continue;
    }
    if (braceDepth > 0) continue;
    if (ch === '>') return null;
    if (ch === '<') {
      openIdx = i;
      break;
    }
  }
  if (openIdx < 0) return null;
  const inside = trimmed.slice(openIdx + 1, trimmed.length - 1);
  if (!inside || inside.startsWith('/') || inside.startsWith('!') || inside.startsWith('?')) {
    return null;
  }
  const nameMatch = inside.match(/^([A-Za-z_][\w:.-]*)(?:\s|$)/);
  if (!nameMatch) return null;
  const name = nameMatch[1]!;
  if (VOID_HTML_TAGS.has(name.toLowerCase())) return null;
  return name;
}

/**
 * Returns `true` when the caret sits between a matching opening and closing tag:
 * `<div>|</div>`, `<Button onClick={fn}>|</Button>`, `<motion.div>|</motion.div>`, or `<>|</>`.
 */
export function matchTagPairAroundCaret(beforeText: string, afterText: string): boolean {
  const openName = trailingOpeningTagName(beforeText);
  if (openName === null) return false;
  const aTrim = afterText.trimStart();
  if (openName === '') {
    return /^<\s*\/\s*>/.test(aTrim);
  }
  const closeMatch = aTrim.match(/^<\s*\/\s*([A-Za-z_][\w:.-]*)\s*>/);
  if (!closeMatch) return false;
  return closeMatch[1]!.toLowerCase() === openName.toLowerCase();
}

function matchBracketPairAroundCaret(
  config: LanguageConfiguration | undefined,
  beforeText: string,
  afterText: string,
): boolean {
  const bTrim = beforeText.trimEnd();
  const aTrim = afterText.trimStart();
  if (!bTrim || !aTrim) return false;
  const pairs: CharacterPair[] = config?.brackets ?? [];
  for (const [open, close] of pairs) {
    if (open && close && bTrim.endsWith(open) && aTrim.startsWith(close)) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates Monaco-style `onEnterRules` and `indentationRules` for a line split at `column`.
 */
export function evaluateOnEnter(
  config: LanguageConfiguration | undefined,
  lineText: string,
  column: number,
  previousLineText: string,
  tabSize: number,
  autoIndent: AutoIndentBehavior = 'full',
  insertSpaces = true,
): EvaluatedEnterResult {
  const beforeText = lineText.slice(0, Math.max(0, column - 1));
  const afterText = lineText.slice(Math.max(0, column - 1));
  const indentMatch = lineText.match(/^[ \t]*/);
  const currentIndent = indentMatch ? indentMatch[0]! : '';

  if (autoIndent === 'none') {
    return {
      insertText: '\n',
      caretLineDelta: 1,
      caretColumn: 1,
      indentAction: IndentAction.None,
    };
  }

  if (autoIndent === 'keep') {
    return {
      insertText: '\n' + currentIndent,
      caretLineDelta: 1,
      caretColumn: currentIndent.length + 1,
      indentAction: IndentAction.None,
    };
  }

  const unit = insertSpaces ? ' '.repeat(Math.max(1, tabSize)) : '\t';
  let matched: EnterAction | null = null;

  // 1. Check explicit onEnterRules (in registration order, like Monaco)
  if (config?.onEnterRules && (autoIndent === 'advanced' || autoIndent === 'full')) {
    for (const rule of config.onEnterRules) {
      if (!rule.beforeText.test(beforeText)) continue;
      if (rule.afterText && !rule.afterText.test(afterText)) continue;
      if (rule.previousLineText && !rule.previousLineText.test(previousLineText)) continue;
      // For tag-pair IndentOutdent rules, verify open and close tag names actually match
      // and skip void/self-closing elements (e.g. `<br></div>`, `<div></span>`, `<div /></div>`).
      if (
        rule.action.indentAction === IndentAction.IndentOutdent &&
        rule.afterText &&
        /^\s*<\//.test(afterText) &&
        !matchTagPairAroundCaret(beforeText, afterText)
      ) {
        continue;
      }
      matched = rule.action;
      break;
    }
  }

  // 2. Bracket pair around caret: {|} / [|] / (|)
  if (!matched && matchBracketPairAroundCaret(config, beforeText, afterText)) {
    matched = { indentAction: IndentAction.IndentOutdent };
  }

  // 2b. Tag pair fallback for markup/JSX configs that declare '<'->'>' in brackets or surroundingPairs
  if (
    !matched &&
    (autoIndent === 'advanced' || autoIndent === 'full') &&
    (config?.brackets?.some(([o, c]) => o === '<' && c === '>') ||
      config?.surroundingPairs?.some((p) => p.open === '<' && p.close === '>')) &&
    matchTagPairAroundCaret(beforeText, afterText)
  ) {
    matched = { indentAction: IndentAction.IndentOutdent };
  }

  // 3. Language indentationRules.increaseIndentPattern
  if (!matched && (autoIndent === 'advanced' || autoIndent === 'full')) {
    if (config?.indentationRules?.increaseIndentPattern?.test(beforeText)) {
      matched = { indentAction: IndentAction.Indent };
    }
  }

  // 4. Fallback for 'brackets' mode: opening bracket at end of beforeText
  if (!matched && config?.brackets?.length) {
    const bTrim = beforeText.trimEnd();
    for (const [open] of config.brackets) {
      if (open.length === 1 && bTrim.endsWith(open)) {
        matched = { indentAction: IndentAction.Indent };
        break;
      }
    }
  }

  const action: EnterAction = matched ?? { indentAction: IndentAction.None };
  const appendText = action.appendText ?? '';

  if (action.indentAction === IndentAction.IndentOutdent) {
    if (appendText) {
      const mid = currentIndent + appendText;
      const tailIndent = currentIndent + (appendText.startsWith(' ') ? ' ' : '');
      return {
        insertText: `\n${mid}\n${tailIndent}`,
        caretLineDelta: 1,
        caretColumn: mid.length + 1,
        indentAction: IndentAction.IndentOutdent,
      };
    }
    const inner = currentIndent + unit;
    return {
      insertText: `\n${inner}\n${currentIndent}`,
      caretLineDelta: 1,
      caretColumn: inner.length + 1,
      indentAction: IndentAction.IndentOutdent,
    };
  }

  if (action.indentAction === IndentAction.Indent) {
    const nextIndent = applyRemoveText(currentIndent + unit, action.removeText);
    const linePrefix = nextIndent + appendText;
    return {
      insertText: '\n' + linePrefix,
      caretLineDelta: 1,
      caretColumn: linePrefix.length + 1,
      indentAction: IndentAction.Indent,
    };
  }

  if (action.indentAction === IndentAction.Outdent) {
    const nextIndent = applyRemoveText(outdentOnce(currentIndent, tabSize), action.removeText);
    const linePrefix = nextIndent + appendText;
    return {
      insertText: '\n' + linePrefix,
      caretLineDelta: 1,
      caretColumn: linePrefix.length + 1,
      indentAction: IndentAction.Outdent,
    };
  }

  const nextIndent = applyRemoveText(currentIndent, action.removeText);
  const linePrefix = nextIndent + appendText;
  return {
    insertText: '\n' + linePrefix,
    caretLineDelta: 1,
    caretColumn: linePrefix.length + 1,
    indentAction: IndentAction.None,
  };
}
