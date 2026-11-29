export interface EditStackModelEdit {
  startOffset: number;
  endOffset: number;
  text: string;
}

export interface EditStackModelLike {
  applyEdit(edit: EditStackModelEdit, recordUndo?: boolean): void;
}

type Sel = { aLine: number; aCol: number; bLine: number; bCol: number };

/**
 * What produced an edit — decides whether it may be glued onto the previous
 * undo step (Monaco: EditOperationType).
 *
 *  - `typing`      inserting text at the caret (also typing over a selection, as the FIRST edit of a burst)
 *  - `deleteLeft`  Backspace, one char at a time
 *  - `deleteRight` Delete, one char at a time
 *  - `other`       everything else (paste, cut, Enter, Tab, completion, replace, API edits…) → always its own step
 */
export type UndoKind = 'typing' | 'deleteLeft' | 'deleteRight' | 'other';

type Step = {
  /** Edit that undoes the change (restore previous text) */
  inverse: EditStackModelEdit;
  /** Edit that redoes the change */
  forward: EditStackModelEdit;
};

export type StackEntry = Step & {
  /** Selection before the change (for undo) */
  beforeSel?: Sel;
  /** Selection after the change (for redo) */
  afterSel?: Sel;
  kind: UndoKind;
  /** clock() of the last edit merged into this entry */
  time: number;
  /** Closed: later edits must start a new entry */
  sealed: boolean;
  /**
   * Transaction with several edits (Replace All, executeEdits…): undo applies the
   * inverses in reverse order, redo the forwards in order. `inverse`/`forward`
   * above are the first step (only used as a selection fallback).
   */
  steps?: Step[];
  /** Caret-only step (e.g. typing over an auto-closed `}`): undo/redo restore the selection, no text edit. */
  cursorOnly?: boolean;
};

type CharClass = 'newline' | 'space' | 'word' | 'punct';

const isWs = (ch: string): boolean => ch === ' ' || ch === '\t';
const isNewline = (ch: string): boolean => ch === '\n' || ch === '\r';
const WORD_RE = /[\p{L}\p{M}\p{N}_$\u200D]/u;

function charClass(ch: string): CharClass {
  if (isNewline(ch)) return 'newline';
  if (isWs(ch)) return 'space';
  if (WORD_RE.test(ch)) return 'word';
  return 'punct';
}

function codePointLen(text: string, idx: number): number {
  const cp = text.codePointAt(idx);
  return cp !== undefined && cp > 0xffff ? 2 : 1;
}

/**
 * Splits a multi-character typing/IME burst into atomic character-class runs:
 *  - every `\r\n` / `\n` / `\r` is its own isolated step
 *  - contiguous spaces/tabs form a `'space'` run
 *  - contiguous word characters (including Unicode marks/Indic matras) form a `'word'` run
 *  - contiguous punctuation characters form a `'punct'` run
 */
function splitTypedRuns(text: string): string[] {
  const runs: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '\r' && text[i + 1] === '\n') {
      runs.push('\r\n');
      i += 2;
      continue;
    }
    if (isNewline(ch)) {
      runs.push(ch);
      i += 1;
      continue;
    }
    const step0 = codePointLen(text, i);
    const cls = charClass(text.slice(i, i + step0));
    let j = i + step0;
    while (j < text.length && !isNewline(text[j]!)) {
      const step = codePointLen(text, j);
      if (charClass(text.slice(j, j + step)) !== cls) break;
      j += step;
    }
    runs.push(text.slice(i, j));
    i = j;
  }
  return runs;
}

/**
 * Modern code-editor undo/redo stack over TextModel.applyEdit, with word/space/newline boundaries.
 *
 * Consecutive edits are merged into ONE undo step while ALL of these hold:
 *  - same kind (typing / Backspace / Delete) and not `other`
 *  - directly adjacent to the previous edit and the caret has not moved since
 *    (previous `afterSel` == this edit's `beforeSel`)
 *  - no longer than `groupIdleMs` since the previous edit (0 = no time limit)
 *  - never across newlines (`\n` is always an isolated undo step)
 *  - same character class (`word`, `space`, `punct`), so fast typing `"abc cde efg"` after 4 Enters
 *    undoes cleanly: `"efg"` → `" "` → `"cde"` → `" "` → `"abc"` → `"\n"` → `"\n"` → `"\n"` → `"\n"`
 *  - the previous entry has not been sealed (undo/redo, `pushStackElement()`, completion, paste, Enter)
 */
export class EditStack {
  private undoStack: StackEntry[] = [];
  private redoStack: StackEntry[] = [];
  private maxSize: number;
  /** When true, applyEdit from undo/redo must not push again */
  private applying = false;

  /** Pause (ms) that ends a typing burst. 0 = never split on time. */
  groupIdleMs = 1500;
  /** Injectable clock (tests) */
  clock: () => number = () => Date.now();

  private groupDepth = 0;
  private pending: { step: Step; beforeSel?: Sel; afterSel?: Sel }[] = [];

  constructor(maxSize = 500) {
    this.maxSize = maxSize;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Number of undo steps (tests / UI) */
  get undoDepth(): number {
    return this.undoStack.length;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.pending = [];
    this.groupDepth = 0;
  }

  /** Close the current step: the next edit starts a new one (Monaco `pushStackElement`). */
  seal(): void {
    const top = this.undoStack[this.undoStack.length - 1];
    if (top) top.sealed = true;
  }

  /** Everything recorded until the matching `endGroup()` becomes ONE undo step. Nestable. */
  beginGroup(): void {
    this.groupDepth++;
  }

  endGroup(): void {
    if (this.groupDepth === 0) return;
    if (--this.groupDepth > 0) return;
    const list = this.pending;
    this.pending = [];
    if (!list.length) return;
    const first = list[0]!;
    const last = list[list.length - 1]!;
    this.commit({
      inverse: first.step.inverse,
      forward: first.step.forward,
      beforeSel: first.beforeSel,
      afterSel: last.afterSel,
      kind: 'other',
      time: this.clock(),
      sealed: true,
      steps: list.length > 1 ? list.map((p) => p.step) : undefined,
    });
  }

  /**
   * Record a caret-only step (no text change) so Undo first walks the caret back instead of
   * discarding the earlier edit — e.g. `{` → `{|}` then typing `}` over the auto-closed brace.
   */
  pushCursorStep(beforeSel: Sel, afterSel: Sel): void {
    if (this.applying || this.groupDepth > 0) return;
    const noop = { startOffset: 0, endOffset: 0, text: '' };
    this.commit({
      inverse: noop,
      forward: noop,
      beforeSel,
      afterSel,
      kind: 'other',
      time: this.clock(),
      sealed: true,
      cursorOnly: true,
    });
  }

  /**
   * Record a user edit. `replaced` is the text that was at [start,end) before.
   */
  push(
    startOffset: number,
    endOffset: number,
    replaced: string,
    inserted: string,
    beforeSel?: Sel,
    afterSel?: Sel,
    kind: UndoKind = 'other',
  ): void {
    if (this.applying) return;
    if (startOffset === endOffset && inserted === '') return;

    // For live typing / mobile IME commits that batch newlines or word+space transitions
    // (e.g. Gboard sending "abc " or "\nabc"), split into clean character-class runs so
    // undo always steps cleanly over words, spaces, and individual newlines.
    if (this.groupDepth === 0 && kind === 'typing' && replaced === '' && inserted.length > 1) {
      const runs = splitTypedRuns(inserted);
      if (runs.length > 1) {
        let curOff = startOffset;
        for (let i = 0; i < runs.length; i++) {
          const piece = runs[i]!;
          const pieceKind: UndoKind = piece.includes('\n') || piece.includes('\r') ? 'other' : 'typing';
          this.pushSingle(
            curOff,
            curOff,
            '',
            piece,
            i === 0 ? beforeSel : undefined,
            i === runs.length - 1 ? afterSel : undefined,
            pieceKind,
          );
          curOff += piece.length;
        }
        return;
      }
    }

    const effectiveKind: UndoKind =
      kind === 'typing' && (inserted.includes('\n') || inserted.includes('\r')) ? 'other' : kind;
    this.pushSingle(startOffset, endOffset, replaced, inserted, beforeSel, afterSel, effectiveKind);
  }

  private pushSingle(
    startOffset: number,
    endOffset: number,
    replaced: string,
    inserted: string,
    beforeSel?: Sel,
    afterSel?: Sel,
    kind: UndoKind = 'other',
  ): void {
    const step: Step = {
      inverse: {
        startOffset,
        endOffset: startOffset + inserted.length,
        text: replaced,
      },
      forward: {
        startOffset,
        endOffset: startOffset + replaced.length,
        text: inserted,
      },
    };
    if (this.groupDepth > 0) {
      this.pending.push({ step, beforeSel, afterSel });
      return;
    }
    const now = this.clock();
    const top = this.undoStack[this.undoStack.length - 1];
    if (top && kind !== 'other' && this.tryMerge(top, kind, step, replaced, inserted, beforeSel, afterSel, now)) {
      this.redoStack = [];
      return;
    }
    const hasNewline =
      inserted.includes('\n') || inserted.includes('\r') || replaced.includes('\n') || replaced.includes('\r');
    this.commit({
      ...step,
      beforeSel,
      afterSel,
      kind,
      time: now,
      sealed: kind === 'other' || hasNewline,
    });
  }

  undo(model: EditStackModelLike): StackEntry | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.applying = true;
    try {
      if (entry.cursorOnly) {
        // selection only — handled by the caller via beforeSel
      } else if (entry.steps) {
        for (let i = entry.steps.length - 1; i >= 0; i--) {
          model.applyEdit(entry.steps[i]!.inverse, false);
        }
      } else {
        model.applyEdit(entry.inverse, false);
      }
      this.redoStack.push(entry);
    } finally {
      this.applying = false;
    }
    // typing after an undo must not glue itself onto the entry we landed on
    this.seal();
    return entry;
  }

  redo(model: EditStackModelLike): StackEntry | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.applying = true;
    try {
      if (entry.cursorOnly) {
        // selection only — handled by the caller via afterSel
      } else if (entry.steps) {
        for (const s of entry.steps) model.applyEdit(s.forward, false);
      } else {
        model.applyEdit(entry.forward, false);
      }
      entry.sealed = true;
      this.undoStack.push(entry);
    } finally {
      this.applying = false;
    }
    return entry;
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private commit(entry: StackEntry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.maxSize) this.undoStack.shift();
    this.redoStack = [];
  }

  private tryMerge(
    top: StackEntry,
    kind: UndoKind,
    step: Step,
    replaced: string,
    inserted: string,
    beforeSel: Sel | undefined,
    afterSel: Sel | undefined,
    now: number,
  ): boolean {
    if (top.kind !== kind || top.sealed || top.steps) return false;
    if (this.groupIdleMs > 0 && now - top.time > this.groupIdleMs) return false;
    // caret moved (tap, arrows, teardrop, API) between the two edits → new step
    if (top.afterSel && beforeSel && !sameSel(top.afterSel, beforeSel)) return false;

    const s = top.forward.startOffset; // where the top entry starts (stable for typing / deleteRight)
    const prevInserted = top.forward.text;
    const prevReplaced = top.inverse.text;
    const start = step.forward.startOffset;
    const end = step.forward.endOffset;

    if (kind === 'typing') {
      if (replaced !== '' || start !== end) return false; // typing over a selection starts a burst, never joins one
      if (start !== s + prevInserted.length) return false; // not adjacent
      if (!prevInserted.length || !inserted.length) return false;
      if (
        prevInserted.includes('\n') ||
        prevInserted.includes('\r') ||
        inserted.includes('\n') ||
        inserted.includes('\r')
      ) {
        return false;
      }
      // Modern editor boundaries: break on any class transition (word <-> space <-> punct)
      const prevClass = charClass(prevInserted[prevInserted.length - 1]!);
      const nextClass = charClass(inserted[0]!);
      if (prevClass !== nextClass) return false;
      const text = prevInserted + inserted;
      top.forward = { startOffset: s, endOffset: s + prevReplaced.length, text };
      top.inverse = { startOffset: s, endOffset: s + text.length, text: prevReplaced };
    } else if (kind === 'deleteLeft') {
      if (inserted !== '' || end !== s) return false; // not the char right before the previous deletion
      if (
        replaced.includes('\n') ||
        replaced.includes('\r') ||
        prevReplaced.includes('\n') ||
        prevReplaced.includes('\r')
      ) {
        return false;
      }
      // Break Backspace undo across whitespace / non-whitespace transitions
      if (replaced.length > 0 && prevReplaced.length > 0) {
        if (isWs(replaced[replaced.length - 1]!) !== isWs(prevReplaced[0]!)) return false;
      }
      const text = replaced + prevReplaced;
      top.forward = { startOffset: start, endOffset: start + text.length, text: '' };
      top.inverse = { startOffset: start, endOffset: start, text };
    } else {
      // deleteRight
      if (inserted !== '' || start !== s) return false;
      if (
        replaced.includes('\n') ||
        replaced.includes('\r') ||
        prevReplaced.includes('\n') ||
        prevReplaced.includes('\r')
      ) {
        return false;
      }
      if (replaced.length > 0 && prevReplaced.length > 0) {
        if (isWs(prevReplaced[prevReplaced.length - 1]!) !== isWs(replaced[0]!)) return false;
      }
      const text = prevReplaced + replaced;
      top.forward = { startOffset: s, endOffset: s + text.length, text: '' };
      top.inverse = { startOffset: s, endOffset: s, text };
    }
    top.afterSel = afterSel;
    top.time = now;
    return true;
  }
}

function sameSel(a: Sel, b: Sel): boolean {
  return a.aLine === b.aLine && a.aCol === b.aCol && a.bLine === b.bLine && a.bCol === b.bCol;
}
