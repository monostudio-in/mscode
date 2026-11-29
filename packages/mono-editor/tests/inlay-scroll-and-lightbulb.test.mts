import assert from 'node:assert/strict';
import { TextModel } from '../src/common/model/TextModel';
import { computeLineVirtualWidthPx, computeMaxContentWidthPx } from '../src/browser/view/viewLayout';
import { CodeActionLightbulbWidget } from '../src/contrib/codeAction/CodeActionLightbulbWidget';

const metrics = {
  fontFamily: 'monospace',
  fontSize: 14,
  lineHeight: 20,
  charWidth: 8,
  gutterWidth: 48,
  paddingLeft: 10,
  paddingTop: 6,
};

const fakeRenderer = {
  measureColumnX(text: string, col: number): number {
    return Math.max(0, Math.min(text.length, col - 1)) * metrics.charWidth;
  },
  measureTextWidth(text: string): number {
    return text.length * metrics.charWidth;
  },
} as any;

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

test('computeMaxContentWidthPx includes inlay hint width on longest line', () => {
  const model = new TextModel('const result = computeValue(alpha, beta, gamma);');
  const base = computeMaxContentWidthPx('off', 300, 48, metrics, model, fakeRenderer, null);
  const withHints = computeMaxContentWidthPx('off', 300, 48, metrics, model, fakeRenderer, null, {
    getLineVirtualWidthPx: (ln) =>
      computeLineVirtualWidthPx(ln, metrics, fakeRenderer, {
        getLineInlayHints: (n) =>
          n === 1
            ? [
                { lineNumber: 1, column: 29, text: 'first:', parts: [{ label: 'first:' }], paddingLeft: false, paddingRight: true, marginLeftPx: 2, chipWidthPx: 50, totalAdvancePx: 60 },
                { lineNumber: 1, column: 36, text: 'second:', parts: [{ label: 'second:' }], paddingLeft: false, paddingRight: true, marginLeftPx: 2, chipWidthPx: 60, totalAdvancePx: 70 },
              ]
            : [],
        getLineColors: null,
        getLineGhostInline: null,
      }),
  });
  assert.equal(withHints.widthPx - base.widthPx, 130);
});

test('computeMaxContentWidthPx finds a shorter line made widest by inlay hints', () => {
  const longPlain = 'x'.repeat(50); // 400px
  const shortWithHints = 'y'.repeat(40); // 320px + 200px hints = 520px
  const model = new TextModel(`${longPlain}\n${shortWithHints}`);
  const base = computeMaxContentWidthPx('off', 300, 48, metrics, model, fakeRenderer, null);
  const withHints = computeMaxContentWidthPx('off', 300, 48, metrics, model, fakeRenderer, null, {
    getLineVirtualWidthPx: (ln) => (ln === 2 ? 200 : 0),
  });
  assert.equal(withHints.widthPx - base.widthPx, 120);
});

test('CodeActionLightbulbWidget scales bulb size monotonically with editor fontSize', () => {
  const widget = new CodeActionLightbulbWidget({} as HTMLElement);
  widget.setFontOptions({ fontSize: 12 });
  const s12 = widget.getBulbSize();
  widget.setFontOptions({ fontSize: 14 });
  const s14 = widget.getBulbSize();
  widget.setFontOptions({ fontSize: 24 });
  const s24 = widget.getBulbSize();
  widget.setFontOptions({ fontSize: 32 });
  const s32 = widget.getBulbSize();

  assert.ok(s12 < s14 && s14 < s24 && s24 < s32, `expected monotonic growth, got ${s12}, ${s14}, ${s24}, ${s32}`);
  assert.ok(s24 >= 30, `expected >= 30px at 24px font, got ${s24}`);
  assert.ok(s32 >= 40, `expected >= 40px at 32px font, got ${s32}`);
});

console.log(`\nAll ${passed} inlay-scroll & lightbulb tests passed.`);
