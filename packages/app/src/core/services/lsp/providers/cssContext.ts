// Pure, dependency-free CSS/SCSS/Less location scan used to gate declaration-only completions
// (Emmet `m10` → `margin: 10px;`) so they never show at the top level, in selectors, values,
// comments, strings or at-rule preludes.

export type CssLocation = 'top' | 'selector' | 'declaration' | 'value' | 'other';

/**
 * Classify `offset` in a stylesheet with a single forward scan.
 *  - `declaration`: inside `{ … }` where a property name is expected
 *  - `value`:       after `prop:` inside a block (or inside parentheses)
 *  - `selector`/`top`: outside any block
 *  - `other`:       comment, string, at-rule prelude
 */
export function cssLocationAt(text: string, offset: number, nestedBlocksAreDeclarations = true): CssLocation {
  const end = Math.min(Math.max(0, offset), text.length);
  const stack: boolean[] = []; // true = block that holds declarations
  let i = 0;
  let stmtStart = 0;
  let paren = 0;
  let afterColon = false;
  let atRule = false;

  while (i < end) {
    const c = text[i];
    const n = text[i + 1];
    if (c === '/' && n === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close === -1 || close + 2 > end) return 'other';
      i = close + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      if (j >= end) return 'other';
      i = j + 1;
      continue;
    }
    if (c === '(') paren++;
    else if (c === ')') paren = Math.max(0, paren - 1);
    else if (paren === 0) {
      if (c === '{') {
        const head = text.slice(stmtStart, i).trim();
        // at-rule blocks like @media wrap rules, @font-face/@page hold declarations
        const holdsDecls = stack.length > 0
          ? nestedBlocksAreDeclarations
          : !head.startsWith('@') || /^@(font-face|page|property|counter-style|font-palette-values|position-try)\b/.test(head);
        stack.push(holdsDecls);
        stmtStart = i + 1;
        afterColon = false;
        atRule = false;
      } else if (c === '}') {
        stack.pop();
        stmtStart = i + 1;
        afterColon = false;
        atRule = false;
      } else if (c === ';') {
        stmtStart = i + 1;
        afterColon = false;
        atRule = false;
      } else if (c === ':' && stack.length && stack[stack.length - 1]) {
        // `a:hover {` (nested selector) vs `color: red` — decide by whether a `{` follows before `;`/`}`
        if (!afterColon) {
          const re = /[;{}]/g;
          re.lastIndex = i + 1;
          const m = re.exec(text);
          afterColon = !(m && m[0] === '{');
        }
      }
    }
    i++;
  }

  if (paren > 0) return 'value';
  const open = stack.length > 0 && stack[stack.length - 1];
  const stmt = text.slice(stmtStart, end);
  if (/^\s*@/.test(stmt) && !open) atRule = true;
  if (atRule) return 'other';
  if (!stack.length) return stmt.trim() ? 'selector' : 'top';
  if (!open) return stmt.trim() ? 'selector' : 'top';
  if (afterColon) return 'value';
  return 'declaration';
}
