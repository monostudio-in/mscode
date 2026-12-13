import assert from 'node:assert/strict';
import { TextModel } from '../src/common/model/TextModel';
import { SelectionState } from '../src/common/core/SelectionState';
import { ViewController } from '../src/browser/view/ViewController';
import { TextAreaBridge } from '../src/browser/input/textAreaBridge';
import { DEFAULT_THEME } from '../src/index';

const LH = 24;
const PAD = 4;
const VIEW_H = 360;

function makeView() {
  (globalThis as any).window = { devicePixelRatio: 1 };
  (globalThis as any).requestAnimationFrame = () => 1;
  (globalThis as any).cancelAnimationFrame = () => {};
  const lines = Array.from({ length: 120 }, (_, i) => `line ${i + 1} content`).join('\n');
  const model = new TextModel(lines);
  const sel = new SelectionState();
  const metrics = {
    fontFamily: 'monospace',
    fontSize: 14,
    lineHeight: LH,
    gutterWidth: 48,
    charWidth: 8,
    paddingLeft: 8,
    paddingTop: PAD,
  };
  const renderer: any = {
    resize() {},
    paint() {},
    measureColumnX: (_l: string, col: number, m: any) => Math.max(0, col - 1) * m.charWidth,
    columnAtX: (line: string, x: number, m: any) =>
      Math.max(1, Math.min(line.length + 1, Math.round(x / m.charWidth) + 1)),
  };
  const view = new ViewController(
    model,
    sel,
    renderer,
    () => metrics as any,
    () => DEFAULT_THEME,
    () => true,
    3,
    null,
    { enabled: false },
    true,
  );
  view.setSize(400, VIEW_H);
  return { view, model, sel };
}

// 1. Default cursorRevealLines is 1
{
  const { view } = makeView();
  assert.equal(view.getCursorRevealLines(), 1, 'cursorRevealLines defaults to 1');
}

// 2. Typing on an already-visible line right above bottom edge / quick-keys inset must NOT scroll
{
  const { view, sel } = makeView();
  view.setBottomInset(48); // e.g., quick-keys / keyboard overlap
  const effectiveH = VIEW_H - 48; // 312
  // Scroll so line 61 is flush at bottom, 18px/24px visible (partially clipped), or 1 row above bottom edge
  const line61TopDoc = PAD + 60 * LH; // 1444
  const flushScroll = line61TopDoc + LH - effectiveH; // 1444 + 24 - 312 = 1156
  for (const delta of [0, -6, 24]) {
    const startScroll = flushScroll + delta;
    view.scrollTop = startScroll;
    sel.setCaret(61, 5);
    view.ensureCaretVisible(true);
    assert.equal(
      view.scrollTop,
      startScroll,
      `typing on visible line 61 (delta=${delta}) must not scroll viewport`,
    );
  }
}

// 3. Cursor moving OUT of viewport below bottom reveals with configured cursorRevealLines (default 1)
{
  const { view, sel } = makeView();
  view.setBottomInset(48);
  const effectiveH = VIEW_H - 48; // 312
  const line61TopDoc = PAD + 60 * LH; // 1444
  const startScroll = line61TopDoc + LH - effectiveH; // 1156 -> line 61 ends exactly at viewBottom
  view.scrollTop = startScroll;

  // Move to line 62 (now completely below viewBottom): reveals line 62 + 1 margin line (24px)
  sel.setCaret(62, 1);
  view.ensureCaretVisible(true);
  const line62BottomDoc = PAD + 62 * LH; // 1492
  assert.equal(
    view.scrollTop,
    line62BottomDoc + 1 * LH - effectiveH,
    'out-of-viewport line below reveals with default 1 margin line',
  );

  // Configure cursorRevealLines = 0 -> reveals flush with bottom edge
  view.setDisplayOptions({ cursorRevealLines: 0 });
  view.scrollTop = startScroll;
  sel.setCaret(62, 1);
  view.ensureCaretVisible(true);
  assert.equal(
    view.scrollTop,
    line62BottomDoc - effectiveH,
    'cursorRevealLines=0 reveals flush with bottom edge',
  );

  // Configure cursorRevealLines = 3 -> reveals with 3 margin lines
  view.setDisplayOptions({ cursorRevealLines: 3 });
  view.scrollTop = startScroll;
  sel.setCaret(62, 1);
  view.ensureCaretVisible(true);
  assert.equal(
    view.scrollTop,
    line62BottomDoc + 3 * LH - effectiveH,
    'cursorRevealLines=3 reveals with 3 margin lines',
  );
}

// 4. Cursor moving OUT of viewport above top reveals with configured cursorRevealLines
{
  const { view, sel } = makeView();
  view.scrollTop = 1000;
  sel.setCaret(10, 1); // completely above scrollTop 1000
  view.ensureCaretVisible(true);
  const line10TopDoc = PAD + 9 * LH; // 220
  assert.equal(
    view.scrollTop,
    Math.max(0, line10TopDoc - PAD - 1 * LH),
    'out-of-viewport line above reveals with default 1 margin line',
  );
}

// 5. TextAreaBridge.moveTo clamps coordinates inside host bounds
{
  const prevDoc = (globalThis as any).document;
  const created: any[] = [];
  (globalThis as any).document = {
    activeElement: null,
    createElement: () => {
      const el: any = {
        style: {},
        rows: 1,
        setAttribute() {},
        addEventListener() {},
        removeEventListener() {},
        remove() {},
      };
      created.push(el);
      return el;
    },
  };
  try {
    const host: any = { clientWidth: 320, clientHeight: 200, appendChild() {} };
    const bridge = new TextAreaBridge(host, false);
    bridge.moveTo(450, 195, 24);
    assert.equal(bridge.textarea.style.left, '318px');
    assert.equal(bridge.textarea.style.top, '176px'); // 200 - 24
    assert.equal(bridge.textarea.style.height, '24px');
    bridge.dispose();
  } finally {
    if (prevDoc === undefined) delete (globalThis as any).document;
    else (globalThis as any).document = prevDoc;
  }
}

console.log('All cursor-reveal tests passed.');
