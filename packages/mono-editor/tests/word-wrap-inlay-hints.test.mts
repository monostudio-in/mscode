import assert from 'node:assert/strict';
import { TextModel } from '../src/common/model/TextModel';
import { DEFAULT_THEME } from '../src/common/config/themeTypes';
import { SelectionState } from '../src/common/core/SelectionState';
import { MouseTargetType } from '../src/common/core/enums';
import { ViewLineProjection } from '../src/common/viewModel/ViewLineProjection';
import { virtualAdvanceBeforeColumn, type InlineVirtualElement } from '../src/common/virtualText';
import { buildFrameContext } from '../src/browser/render/frameContext';
import { stickyPass } from '../src/browser/render/passes/stickyPass';
import { computeScreenPosOf, computeTargetAtLocalPoint, hitTestPosition } from '../src/browser/view/hitTest';
import { computeScrollHeight } from '../src/browser/view/viewLayout';

const metrics = {
  fontFamily: 'monospace',
  fontSize: 14,
  lineHeight: 20,
  charWidth: 10,
  gutterWidth: 48,
  paddingLeft: 10,
  paddingTop: 6,
};

const fakeRenderer = {
  measureColumnX(text: string, col: number): number {
    return Math.max(0, Math.min(text.length, col - 1)) * metrics.charWidth;
  },
  columnAtX(text: string, x: number, _m: unknown, round = true): number {
    const raw = x / metrics.charWidth;
    const off = round ? Math.round(raw) : Math.floor(raw);
    return Math.max(1, Math.min(text.length + 1, off + 1));
  },
  measureTextWidth(text: string): number {
    return text.length * metrics.charWidth;
  },
} as any;

function segmentWidthPx(
  text: string,
  startCol: number,
  endCol: number,
  isLast: boolean,
  vels: readonly InlineVirtualElement[],
): number {
  const realW = fakeRenderer.measureColumnX(text, endCol) - fakeRenderer.measureColumnX(text, startCol);
  const originAdv = startCol === 1 ? 0 : virtualAdvanceBeforeColumn(vels, startCol, 'before');
  const endAdv = virtualAdvanceBeforeColumn(vels, endCol, isLast ? true : 'before');
  return realW + (endAdv - originAdv);
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

test('Word wrap wraps lines widened by mid-line type inlay hints and updates visual line height', () => {
  // Raw line = 24 chars -> 240px (< 300px wrapWidthPx), so raw text alone would NOT wrap.
  const line = 'const result = getData()';
  const model = new TextModel(line);
  const proj = new ViewLineProjection();
  const hints: InlineVirtualElement[] = [
    { column: 13, order: 1, widthPx: 180, kind: 'inlay' }, // ": Record<string, any>" right after "const result"
  ];

  // Initially before hints arrive (virtualVersion = 0): fits in 1 visual row
  proj.sync({
    model,
    modelVersion: model.getVersionId(),
    foldVersion: 0,
    hasFolds: false,
    isLineHidden: () => false,
    wordWrap: 'on',
    wrappingIndent: 'same',
    wrapWidthPx: 300,
    tabSize: 2,
    charWidth: metrics.charWidth,
    measureColumnX: (t, c) => fakeRenderer.measureColumnX(t, c),
    virtualVersion: 0,
    getLineVirtualElements: () => [],
  });
  assert.equal(proj.getVisualLineCount(), 1);
  const hBefore = computeScrollHeight(proj.getVisualLineCount(), metrics, 0, null, false, 400);

  // After async inlay hints arrive (virtualVersion = 1, modelVersion unchanged!): wraps onto multiple rows
  proj.sync({
    model,
    modelVersion: model.getVersionId(),
    foldVersion: 0,
    hasFolds: false,
    isLineHidden: () => false,
    wordWrap: 'on',
    wrappingIndent: 'same',
    wrapWidthPx: 300,
    tabSize: 2,
    charWidth: metrics.charWidth,
    measureColumnX: (t, c) => fakeRenderer.measureColumnX(t, c),
    virtualVersion: 1,
    getLineVirtualElements: (ln) => (ln === 1 ? hints : []),
  });

  assert.ok(proj.getVisualLineCount() >= 2, `expected wrapped rows >= 2, got ${proj.getVisualLineCount()}`);
  const hAfter = computeScrollHeight(proj.getVisualLineCount(), metrics, 0, null, false, 400);
  assert.ok(hAfter > hBefore, `expected line height/scrollHeight to grow (${hAfter} > ${hBefore})`);

  const segs = proj.getVisualLinesForModelLine(1);
  for (const s of segs) {
    const segW = s.wrapIndentPx + segmentWidthPx(line, s.startCol, s.endCol, s.isLastSegment, hints);
    assert.ok(segW <= 300, `segment [${s.startCol}, ${s.endCol}) overflowed wrapWidthPx=300: ${segW}px`);
  }
});

test('Word wrap wraps before end of line when a trailing type inlay hint at len+1 overflows viewport', () => {
  // Raw line = 22 chars = 220px <= 260px wrapWidthPx, trailing hint at col 23 adds 90px -> total 310px > 260px.
  const line = 'const value = computeX';
  const model = new TextModel(line);
  const proj = new ViewLineProjection();
  const hints: InlineVirtualElement[] = [
    { column: line.length + 1, order: 1, widthPx: 90, kind: 'inlay' },
  ];

  proj.sync({
    model,
    modelVersion: model.getVersionId(),
    foldVersion: 0,
    hasFolds: false,
    isLineHidden: () => false,
    wordWrap: 'on',
    wrappingIndent: 'none',
    wrapWidthPx: 260,
    tabSize: 2,
    charWidth: metrics.charWidth,
    measureColumnX: (t, c) => fakeRenderer.measureColumnX(t, c),
    virtualVersion: 1,
    getLineVirtualElements: (ln) => (ln === 1 ? hints : []),
  });

  const segs = proj.getVisualLinesForModelLine(1);
  assert.equal(segs.length, 2, 'trailing hint overflow must wrap line onto 2 visual rows');
  for (const s of segs) {
    const segW = s.wrapIndentPx + segmentWidthPx(line, s.startCol, s.endCol, s.isLastSegment, hints);
    assert.ok(segW <= 260, `segment [${s.startCol}, ${s.endCol}) width ${segW}px exceeded 260px`);
  }
});

test('Continuation segment starting at an inlay hint aligns rendering, selection, and hit-testing', () => {
  const line = 'abcdefghij1234567890'; // 20 chars -> 200px, break forced at col 11 when hint at col 11 is 120px
  const model = new TextModel(line);
  const proj = new ViewLineProjection();
  const resolvedHints = [
    {
      lineNumber: 1,
      column: 11,
      text: ': LongType',
      parts: [{ label: ': LongType' }],
      paddingLeft: false,
      paddingRight: true,
      marginLeftPx: 2,
      chipWidthPx: 116,
      totalAdvancePx: 120,
    },
  ];
  const vels: InlineVirtualElement[] = [{ column: 11, order: 1, widthPx: 120, kind: 'inlay' }];

  proj.sync({
    model,
    modelVersion: model.getVersionId(),
    foldVersion: 0,
    hasFolds: false,
    isLineHidden: () => false,
    wordWrap: 'on',
    wrappingIndent: 'none',
    wrapWidthPx: 220, // 10 chars (100px) fits on row 1; adding col 11 hint (120px) + char 11 (10px) = 230px > 220px
    tabSize: 2,
    charWidth: metrics.charWidth,
    measureColumnX: (t, c) => fakeRenderer.measureColumnX(t, c),
    virtualVersion: 1,
    getLineVirtualElements: () => vels,
  });

  const segs = proj.getVisualLinesForModelLine(1);
  assert.ok(segs.length >= 2);
  const seg0 = segs[0]!;
  const seg1 = segs[1]!;
  assert.equal(seg0.endCol, 11);
  assert.equal(seg1.startCol, 11);

  const selection = new SelectionState();
  selection.setCaret(1, 11);
  const frame = buildFrameContext(
    {
      model,
      selection,
      scrollTop: 0,
      scrollLeft: 0,
      cssWidth: 320,
      cssHeight: 200,
      metrics,
      theme: DEFAULT_THEME,
      showLineNumbers: true,
      overscan: 2,
      projection: proj,
      getLineInlayHints: () => resolvedHints,
    },
    (lnText, col) => fakeRenderer.measureColumnX(lnText, col),
    (txt) => fakeRenderer.measureTextWidth(txt),
  );

  // Chip on seg1 starts cleanly at textX0 (contentLeft + paddingLeft = 58), NOT shifted left into gutter!
  const chipStart = frame.segVirtualX(line, seg1, 11, 1);
  assert.equal(chipStart, frame.textX0);

  // Text at seg1.startCol starts right AFTER the 120px inlay hint
  const realAfterHint = frame.segX(line, seg1, 11);
  assert.equal(realAfterHint, frame.textX0 + 120);

  // Highlight ending at seg0.endCol on non-last segment stops right after char 10 (does NOT overshoot by 120px)
  const seg0End = frame.segX(line, seg0, seg0.endCol);
  assert.equal(seg0End, frame.textX0 + 100);

  // Selection spanning seg0 -> seg1 highlights from the left edge of seg1 across the inlay hint
  const seg1SpanStart = frame.segX(line, seg1, 11, 'before');
  assert.equal(seg1SpanStart, frame.textX0);

  const hitCtx = {
    model,
    renderer: fakeRenderer,
    projection: proj,
    metrics,
    contentLeft: metrics.gutterWidth,
    scrollTop: 0,
    scrollLeft: 0,
    topInsetPx: 0,
    viewZone: null,
    getLineColors: null,
    getLineInlayHints: () => resolvedHints,
    getLineGhostInline: null,
  };

  // Pointer click inside the inlay chip on row 1 hits col 11 cleanly
  const row1Y = metrics.paddingTop + metrics.lineHeight + 5;
  const hitOnChip = hitTestPosition(hitCtx, frame.textX0 + 30, row1Y, true);
  assert.deepEqual(hitOnChip, { lineNumber: 1, column: 11 });

  // Pointer click past the 120px chip on row 1 hits the character after the chip (col >= 12)
  const hitAfterChip = hitTestPosition(hitCtx, frame.textX0 + 120 + 20, row1Y, true);
  assert.equal(hitAfterChip.lineNumber, 1);
  assert.equal(hitAfterChip.column, 13);

  // computeScreenPosOf matches frame.segCaretX for both 'before' and 'after' virtualSide on seg1
  const scrBefore = computeScreenPosOf(hitCtx, 1, 11, 'before');
  assert.equal(scrBefore.x, frame.segCaretX(line, seg1, 11, 'before'));
  assert.equal(scrBefore.y, metrics.paddingTop + metrics.lineHeight);
  const scrAfter = computeScreenPosOf(hitCtx, 1, 11, 'after');
  assert.equal(scrAfter.x, frame.segCaretX(line, seg1, 11, 'after'));

  // Clicking empty area past end of row 0 classifies as CONTENT_EMPTY (not CONTENT_TEXT via unwrapped line length)
  const emptyTarget = computeTargetAtLocalPoint(hitCtx, frame.textX0 + 160, metrics.paddingTop + 5, 320, 200);
  assert.equal(emptyTarget.type, MouseTargetType.CONTENT_EMPTY);
});

test('stickyPass renders inline inlay hints on sticky headers and shifts subsequent text cleanly', () => {
  const header = 'function calc(a, b) {';
  const model = new TextModel(`${header}\n  return a + b;\n}`);
  const selection = new SelectionState();
  selection.setCaret(2, 3);
  const inlayHints = [
    {
      lineNumber: 1,
      column: 16, // right after "a," (1-based col before " b")
      text: 'x:',
      parts: [{ label: 'x:' }],
      paddingLeft: false,
      paddingRight: true,
      marginLeftPx: 2,
      chipWidthPx: 28,
      totalAdvancePx: 34,
    },
    {
      lineNumber: 1,
      column: header.length + 1,
      text: ': number',
      parts: [{ label: ': number' }],
      paddingLeft: true,
      paddingRight: false,
      marginLeftPx: 4,
      chipWidthPx: 68,
      totalAdvancePx: 74,
    },
  ];
  const frame = buildFrameContext(
    {
      model,
      selection,
      scrollTop: 0,
      scrollLeft: 0,
      cssWidth: 600,
      cssHeight: 200,
      metrics,
      theme: DEFAULT_THEME,
      showLineNumbers: true,
      overscan: 2,
      stickyLines: [{ lineNumber: 1, depth: 0, y: 0, visibility: 1, kind: 'scope' }],
      getLineInlayHints: (ln) => (ln === 1 ? inlayHints : []),
    },
    (lnText, col) => fakeRenderer.measureColumnX(lnText, col),
    (txt) => fakeRenderer.measureTextWidth(txt),
  );

  const drawn: Array<{ text: string; x: number; y: number }> = [];
  const fakeCtx = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    textAlign: 'left',
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
    fillRect() {},
    strokeRect() {},
    roundRect() {},
    fill() {},
    stroke() {},
    moveTo() {},
    lineTo() {},
    fillText(text: string, x: number, y: number) {
      drawn.push({ text, x, y });
    },
  } as unknown as CanvasRenderingContext2D;

  stickyPass.paint(fakeCtx, frame);

  const hint1 = drawn.find((d) => d.text === 'x:');
  const hint2 = drawn.find((d) => d.text === ': number');
  const afterRun = drawn.find((d) => d.text.includes(' b) {'));
  assert.ok(hint1, 'sticky header must render mid-line inlay hint');
  assert.ok(hint2, 'sticky header must render trailing inlay hint');
  assert.ok(afterRun, 'sticky header must render text after inlay hint');
  assert.ok(
    afterRun!.x >= hint1!.x + 28,
    `text after inlay hint (${afterRun!.x}) must sit past the chip (${hint1!.x + 28})`,
  );
  assert.ok(
    hint2!.x >= afterRun!.x + afterRun!.text.length * metrics.charWidth,
    `trailing inlay hint (${hint2!.x}) must sit after trailing code text`,
  );
});

console.log(`\nAll ${passed} word-wrap + inlay hints tests passed.`);
