import assert from 'node:assert/strict';
import { CursorAnimationController } from '../src/browser/view/cursorAnimation';
import { HandleVisibility } from '../src/browser/view/viewParts/HandleVisibility';
import {
  parseMarkdownBlocks,
  parseMarkdownInlines,
  parseMarkdownLiveLines,
  getMarkdownTaskToggleEdit,
  getMarkdownEnterContinuation,
} from '../src/preview/markdownParser';

const paintArgs = {
  caretLine: 1,
  caretCol: 1,
  targetDocX: 0,
  targetDocY: 0,
  renderLeft: 0,
  renderTop: 0,
  hasSelection: false,
  hasMultipleCursors: false,
  freeHandleActive: false,
  modelVersion: 1,
};

// 1. Cursor visibility vs teardrop blur isolation
const cursorKeepOnBlur = new CursorAnimationController(() => {});
cursorKeepOnBlur.setFocused(false);
assert.equal(
  cursorKeepOnBlur.preparePaint(paintArgs).opacity,
  0.45,
  'cursor stays visible when hideOnBlur is false',
);

const cursorHideOnBlur = new CursorAnimationController(() => {});
cursorHideOnBlur.setHideOnBlur(true);
cursorHideOnBlur.setFocused(false);
assert.equal(
  cursorHideOnBlur.preparePaint(paintArgs).opacity,
  0,
  'cursor hides when hideOnBlur is true',
);

// 2. Teardrop HandleVisibility hides on blur when configured
let hiddenEvents = 0;
const handles = new HandleVisibility(
  (state) => {
    if (state === 'hidden') hiddenEvents++;
  },
  { hideOnBlur: true, idleFadeMs: 'never', idleHideMs: 'never' },
);
handles.onFocus();
assert.equal(handles.getState(), 'visible');
assert.equal(handles.getAlpha(), 1);
handles.onBlur();
assert.equal(handles.getState(), 'hidden', 'teardrops hide immediately on blur when hideOnBlur is true');
assert.equal(handles.getAlpha(), 0);
assert.ok(hiddenEvents >= 1);
handles.dispose();

// 3. Expanded Markdown features: callouts, footnotes, highlight, sup/sub, kbd, details, math, setext headings
const md = [
  'Main Heading',
  '============',
  '',
  '> [!WARNING]',
  '> Careful with ==highlighted== text, H~2~O, x^2^, <kbd>Ctrl+Z</kbd>, and [ref][r1][^fn1].',
  '',
  '<details open>',
  '<summary>Click me</summary>',
  '',
  '- [ ] Unchecked item',
  '',
  '</details>',
  '',
  '$$',
  'a^2 + b^2 = c^2',
  '$$',
  '',
  '[r1]: https://example.com',
  '[^fn1]: Footnote explanation',
].join('\n');

const blocks = parseMarkdownBlocks(md);
assert.equal(blocks[0]?.type, 'heading');
assert.equal((blocks[0] as any).level, 1);

const callout = blocks.find((b) => b.type === 'callout') as any;
assert.ok(callout, 'callout block parsed');
assert.equal(callout.calloutType, 'warning');

const details = blocks.find((b) => b.type === 'details') as any;
assert.ok(details, '<details> block parsed');
assert.equal(details.open, true);

const mathBlock = blocks.find((b) => b.type === 'mathBlock') as any;
assert.ok(mathBlock, 'display math block parsed');
assert.ok(mathBlock.expression.includes('a^2 + b^2 = c^2'));

const footnotes = blocks.find((b) => b.type === 'footnotes') as any;
assert.ok(footnotes, 'footnotes block parsed');
assert.equal(footnotes.items[0]?.id, 'fn1');

const inlines = parseMarkdownInlines('==hi== ^sup^ ~sub~ <kbd>Esc</kbd> [^1]');
assert.ok(inlines.some((i) => i.type === 'highlight'));
assert.ok(inlines.some((i) => i.type === 'superscript'));
assert.ok(inlines.some((i) => i.type === 'subscript'));
assert.ok(inlines.some((i) => i.type === 'kbd'));
assert.ok(inlines.some((i) => i.type === 'footnoteRef'));

// Live lines & Enter continuation / task toggle helpers
const liveLines = parseMarkdownLiveLines('> [!TIP]\n> Pro tip');
assert.ok(liveLines.some((item) => item.kind === 'line' && item.lineKind === 'callout-header'));

const toggled = getMarkdownTaskToggleEdit('- [ ] Write tests');
assert.deepEqual(toggled, { startColumn: 4, endColumn: 5, nextText: 'x' });

const cont = getMarkdownEnterContinuation('  - [x] Done');
assert.equal(cont?.prefix, '  - [ ] ');
assert.equal(cont?.exitEmptyList, false);

console.log('live-markdown-and-blur: ok');
