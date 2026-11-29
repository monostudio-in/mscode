/**
 * `{` → `{|}` (auto-close), then `}` types over the closing brace (caret moves, no text change).
 * Undo must walk the caret back between the braces FIRST; only the next undo removes `{}`.
 *   cd packages/mono-editor && npx tsx tests/overtype-undo-caret.test.mts
 */
import assert from 'node:assert/strict';
import { TextModel } from '../src/common/model/TextModel';
import { SelectionState } from '../src/common/core/SelectionState';
import {
  tryOvertypeOrAutoCloseChar,
  type TypingPolicy,
} from '../src/common/editOperations/typeOperations';
import { registerDefaultLanguageConfigurations } from '../src/common/languages/index';

registerDefaultLanguageConfigurations();
const POLICY: TypingPolicy = { autoClosingBrackets: 'languageDefined', autoClosingQuotes: 'languageDefined', autoSurround: 'languageDefined' };

function mk() {
  const m = new TextModel('', 'javascript');
  const s = new SelectionState();
  m.setSelectionCapture(() => ({ aLine: s.anchor.lineNumber, aCol: s.anchor.column, bLine: s.active.lineNumber, bCol: s.active.column }));
  return { m, s };
}
/** Same sequence InputController runs for a single typed char with an empty selection. */
function typeChar(m: TextModel, s: SelectionState, ch: string) {
  const pre = s.active;
  const res = tryOvertypeOrAutoCloseChar(m, s, ch, POLICY);
  if (res === 'overtype') {
    const post = s.active;
    m.pushCursorStep(
      { aLine: pre.lineNumber, aCol: pre.column, bLine: pre.lineNumber, bCol: pre.column },
      { aLine: post.lineNumber, aCol: post.column, bLine: post.lineNumber, bCol: post.column },
    );
  }
  return res;
}
/** Same as the Undo/Redo keybinding: model step + selection restore from the entry. */
function applySel(s: SelectionState, e: { beforeSel?: any; afterSel?: any }, mode: 'undo' | 'redo') {
  const sel = mode === 'undo' ? e.beforeSel : e.afterSel;
  if (!sel) return;
  s.anchor = { lineNumber: sel.aLine, column: sel.aCol };
  s.active = { lineNumber: sel.bLine, column: sel.bCol };
}

const { m, s } = mk();
s.setCaret(1, 1);
assert.equal(typeChar(m, s, '{'), 'autoclose');
assert.equal(m.getValue(), '{}');
assert.deepEqual({ ...s.active }, { lineNumber: 1, column: 2 });
assert.equal(typeChar(m, s, '}'), 'overtype');
assert.equal(m.getValue(), '{}');
assert.deepEqual({ ...s.active }, { lineNumber: 1, column: 3 });

let e = m.undoEntry()!; applySel(s, e, 'undo');
assert.equal(m.getValue(), '{}', 'first undo keeps {}');
assert.deepEqual({ ...s.active }, { lineNumber: 1, column: 2 }, 'caret back between the braces');

e = m.undoEntry()!; applySel(s, e, 'undo');
assert.equal(m.getValue(), '', 'second undo removes {}');

e = m.redoEntry()!; applySel(s, e, 'redo');
assert.equal(m.getValue(), '{}');
e = m.redoEntry()!; applySel(s, e, 'redo');
assert.deepEqual({ ...s.active }, { lineNumber: 1, column: 3 }, 'redo moves the caret past } again');
assert.equal(m.getValue(), '{}');

// typing after a caret-only undo starts a fresh step and does not corrupt the stack
const t = mk(); t.s.setCaret(1, 1); typeChar(t.m, t.s, '('); typeChar(t.m, t.s, ')');
e = t.m.undoEntry()!; applySel(t.s, e, 'undo');
replaceHelper();
function replaceHelper() {
  t.m.replaceRange(t.m.getOffsetAt(1, 2), t.m.getOffsetAt(1, 2), 'x', undefined, 'typing');
  assert.equal(t.m.getValue(), '(x)');
}
console.log('overtype-undo-caret.test.mts OK');
