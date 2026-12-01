import assert from 'node:assert/strict';
import { CursorAnimationController } from '../src/browser/view/cursorAnimation';
import { highlightsPass } from '../src/browser/render/passes/highlightsPass';
import type { FrameContext, OrderedSelectionSlice } from '../src/browser/render/frameContext';
import { SelectionState } from '../src/common/core/SelectionState';
import { TextModel } from '../src/common/model/TextModel';
import { InputController } from '../src/browser/input/InputController';
import { handlePointerDownOverlay } from '../src/browser/input/pointer/overlayHits';
import { MultiCursorController } from '../src/contrib/multiCursor/MultiCursorController';
import { DEFAULT_THEME } from '../src/index';

function withMockPerformanceNow(fn: (setNow: (ms: number) => void) => void): void {
  const prev = (globalThis as Record<string, unknown>).performance;
  let now = 1000;
  (globalThis as Record<string, unknown>).performance = { now: () => now };
  try {
    fn((ms: number) => {
      now = ms;
    });
  } finally {
    if (prev === undefined) delete (globalThis as Record<string, unknown>).performance;
    else (globalThis as Record<string, unknown>).performance = prev;
  }
}

// 1. Bracket match highlight merges adjacent pairs `()`, `[]`, `{}` into one box (no middle cursor seam)
{
  const runHighlightTest = (text: string, openCol: number, closeCol: number) => {
    const model = new TextModel(text, 'typescript');
    const selection = new SelectionState();
    const fillRects: Array<{ x: number; y: number; w: number; h: number }> = [];
    const strokeRects: Array<{ x: number; y: number; w: number; h: number }> = [];
    const ctx = {
      save() {},
      restore() {},
      beginPath() {},
      rect() {},
      clip() {},
      fillRect(x: number, y: number, w: number, h: number) { fillRects.push({ x, y, w, h }); },
      strokeRect(x: number, y: number, w: number, h: number) { strokeRects.push({ x, y, w, h }); },
    } as unknown as CanvasRenderingContext2D;

    const frame: FrameContext = {
      opts: {
        model,
        selection,
        scrollTop: 0,
        scrollLeft: 0,
        cssWidth: 400,
        cssHeight: 100,
        metrics: { fontSize: 14, lineHeight: 20, charWidth: 8, paddingLeft: 8, paddingTop: 4, gutterWidth: 32, fontFamily: 'monospace' },
        theme: DEFAULT_THEME,
        showLineNumbers: true,
        overscan: 0,
        bracketMatch: {
          open: { lineNumber: 1, column: openCol, length: 1 },
          close: { lineNumber: 1, column: closeCol, length: 1 },
        },
      },
      dark: true,
      glyphMarginWidth: 0,
      foldGutterWidth: 0,
      gutterNumberPad: 6,
      contentLeft: 32,
      textX0: 40,
      firstRow: 0,
      lastRow: 0,
      tokenColors: {},
      orderedSelections: [{ isEmpty: true, caretLine: 1, caretCol: 1, startLine: 1, startCol: 1, endLine: 1, endCol: 1 }] as OrderedSelectionSlice[],
      primaryRange: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 },
      hasSelection: false,
      caretLine: 1,
      caretCol: 1,
      rowTopY: (row) => row * 20,
      getVisualLine: () => ({ visualRow: 0, modelLine: 1, startCol: 1, endCol: text.length + 1, isFirstSegment: true, isLastSegment: true, wrapIndentPx: 0 }),
      colorsForLine: () => [],
      inlayHintsForLine: () => [],
      ghostInlineForLine: () => [],
      semanticTokensForLine: () => [],
      linksForLine: () => [],
      virtualElementsForLine: () => [],
      bracketsForLine: () => [],
      bracketColorOf: () => '#fff',
      measureColumnX: (_line, col) => (col - 1) * 8,
      measureText: (t) => t.length * 8,
      segX: (_c, _s, col) => 40 + (col - 1) * 8,
      segCaretX: (_c, _s, col) => 40 + (col - 1) * 8,
      xAt: (_l, col) => 40 + (col - 1) * 8,
      segVirtualX: (_c, _s, col) => 40 + (col - 1) * 8,
      tokenColorAt: () => '#fff',
      foldHits: [],
      colorHits: [],
      stickyColorHits: [],
      inlayHits: [],
      linkHits: [],
      teardrops: [],
    };
    highlightsPass.paint(ctx, frame);
    return { fillRects, strokeRects };
  };

  // Adjacent pairs merge into 1 outer box
  const adjParen = runHighlightTest('()', 1, 2);
  assert.equal(adjParen.strokeRects.length, 1, '() should paint 1 merged outline');
  assert.equal(adjParen.fillRects.length, 1, '() should paint 1 merged fill');

  const adjBracket = runHighlightTest('[]', 1, 2);
  assert.equal(adjBracket.strokeRects.length, 1, '[] should paint 1 merged outline');

  const adjBrace = runHighlightTest('{}', 1, 2);
  assert.equal(adjBrace.strokeRects.length, 1, '{} should paint 1 merged outline');

  // Separated brackets stay 2 boxes
  const sep = runHighlightTest('(a)', 1, 3);
  assert.equal(sep.strokeRects.length, 2, '(a) should paint 2 separate outlines');
}

// 2. Cursor blinking modes & pause while holding pointer / unfocused
withMockPerformanceNow((setNow) => {
  const origRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const origCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;
  (globalThis as Record<string, unknown>).requestAnimationFrame = () => 1;
  (globalThis as Record<string, unknown>).cancelAnimationFrame = () => {};
  try {
    const c = new CursorAnimationController(() => {});
    c.setFocused(true);
    c.setBlinkingMode('blink');
    const baseArgs = {
      hasSelection: false,
      hasMultipleCursors: false,
      freeHandleActive: false,
      caretLine: 1,
      caretCol: 1,
      virtualSide: undefined as any,
      modelVersion: 1,
      targetDocX: 0,
      targetDocY: 0,
      renderLeft: 0,
      renderTop: 0,
    };

    // During idle delay (< 500ms) & first half of period (500..1000ms): visible
    setNow(1200);
    assert.equal(c.preparePaint(baseArgs).opacity, 1);
    setNow(1600);
    assert.equal(c.preparePaint(baseArgs).opacity, 1);
    // Second half of period (1000..1500ms after activity -> 2100ms): off!
    setNow(2100);
    assert.equal(c.preparePaint(baseArgs).opacity, 0);

    // Holding pointer (teardrop drag / press) keeps cursor solid
    c.setPointerHeld(true);
    assert.equal(c.preparePaint(baseArgs).opacity, 1);
    c.setPointerHeld(false);

    // Smooth, phase, expand, solid modes (lastActivityAt was reset to 2100 on pointer release)
    c.setBlinkingMode('smooth');
    setNow(3100); // elapsed = 1000 -> phase 0.5 -> cos(pi) = -1 -> opacity 0
    assert.ok(c.preparePaint(baseArgs).opacity < 0.05);

    c.setBlinkingMode('phase');
    setNow(3200); // elapsed = 1100 -> phase 0.6 -> opacity 0
    assert.equal(c.preparePaint(baseArgs).opacity, 0);

    c.setBlinkingMode('expand');
    setNow(3100); // elapsed = 1000 -> phase 0.5 -> scaleY 0.2
    const exp = c.preparePaint(baseArgs);
    assert.equal(exp.opacity, 1);
    assert.ok(Math.abs(exp.scaleY - 0.2) < 1e-6);

    c.setBlinkingMode('solid');
    assert.equal(c.preparePaint(baseArgs).opacity, 1);

    c.setFocused(false);
    assert.equal(c.preparePaint(baseArgs).opacity, 0.45);
    c.dispose();
  } finally {
    if (origRaf === undefined) delete (globalThis as Record<string, unknown>).requestAnimationFrame;
    else (globalThis as Record<string, unknown>).requestAnimationFrame = origRaf;
    if (origCaf === undefined) delete (globalThis as Record<string, unknown>).cancelAnimationFrame;
    else (globalThis as Record<string, unknown>).cancelAnimationFrame = origCaf;
  }
});

// 3. multiCursorPaste ('spread' vs 'full') + multiCursorLimit + multiCursorModifier
{
  // multiCursorPaste
  const prevDoc = (globalThis as Record<string, unknown>).document;
  const listeners: Record<string, (e: any) => void> = {};
  (globalThis as Record<string, unknown>).document = {
    activeElement: null,
    createElement: (tag: string) => ({
      tagName: tag.toUpperCase(),
      value: '',
      rows: 1,
      style: {},
      setAttribute() {},
      addEventListener(ev: string, fn: (e: any) => void) {
        if (tag === 'textarea') listeners[ev] = fn;
      },
      removeEventListener() {},
      focus() {},
      blur() {},
      remove() {},
    }),
  };
  const dummyView = {
    invalidateScopes() {},
    ensureCaretVisible() {},
    schedulePaint() {},
    notifyCaretActivity() {},
  } as any;
  try {
    const model = new TextModel('a\nb', 'plaintext');
    const sel = new SelectionState();
    sel.setCaret(1, 2);
    sel.addSelection({ lineNumber: 2, column: 2 });
    const dummyHost = { appendChild() {} } as unknown as HTMLElement;
    const input2 = new InputController(dummyHost, model, sel, () => {}, { multiCursorPaste: 'full' });
    listeners['paste']?.({
      preventDefault() {},
      clipboardData: { getData: () => '1\n2' },
    });
    assert.equal(model.getValue(), 'a1\n2\nb1\n2', 'multiCursorPaste=full pastes full multi-line text at every cursor');

    model.setValue('a\nb');
    sel.setCaret(1, 2);
    sel.addSelection({ lineNumber: 2, column: 2 });
    input2.setMultiCursorPaste('spread');
    listeners['paste']?.({
      preventDefault() {},
      clipboardData: { getData: () => '1\n2' },
    });
    assert.equal(model.getValue(), 'a1\nb2', 'multiCursorPaste=spread distributes matching line count across cursors');
    input2.dispose();
  } finally {
    if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prevDoc;
  }

  // multiCursorLimit
  const m2 = new TextModel('foo\nfoo\nfoo\nfoo', 'plaintext');
  const s2 = new SelectionState();
  s2.setMaxCursors(2);
  s2.setCaret(1, 1);
  const mc = new MultiCursorController({
    getModel: () => m2,
    selection: s2,
    view: { ...dummyView, paint() {} },
    keybindings: { addMany() {}, add() {} },
    commands: { registerCommand() {} },
    wordAtPosition: (ln: number, col: number) => m2.getWordAtPosition({ lineNumber: ln, column: col }),
    syncTextarea() {},
    emitCursorEvents() {},
    getMultiCursorLimit: () => 2,
  } as any);
  mc.selectAllOccurrencesOfSelection();
  assert.equal(s2.selections.length, 2, 'multiCursorLimit caps selectAllOccurrencesOfSelection');

  // multiCursorModifier for link clicks vs multi-cursor clicks
  let openedUrl: string | undefined;
  const viewMock = {
    getStickyColorHits: () => [],
    getColorHits: () => [],
    getFoldHits: () => [],
    getLinkHits: () => [{ range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 5 }, url: 'https://example.com', x: 0, y: 0, w: 40, h: 20 }],
    hitTestSticky: () => null,
    hitTestBottomSticky: () => null,
  } as any;
  const hitRes = handlePointerDownOverlay(
    viewMock,
    10,
    10,
    { pointerType: 'mouse', ctrlKey: false, metaKey: false, altKey: true, preventDefault() {}, stopPropagation() {} } as unknown as PointerEvent,
    false,
    {
      onLinkClick: (hit) => { openedUrl = hit.url; },
      multiCursorModifier: 'ctrlCmd',
      onStickyTap: () => {},
      onBottomStickyTap: () => {},
    },
  );
  assert.equal(hitRes, true, 'when multiCursorModifier=ctrlCmd, Alt+click opens link');
  assert.equal(openedUrl, 'https://example.com');
}

console.log('cursor-features.test.mts OK');
