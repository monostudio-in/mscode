/** Smooth caret: monotonic glide, retarget mid-glide without restarting, snaps on far jumps/off.
 *   cd packages/mono-editor && npx tsx tests/cursor-smooth-follow.test.mts */
import assert from 'node:assert/strict';
import { CursorAnimationController } from '../src/browser/view/cursorAnimation';

let t = 1000;
(globalThis as any).performance = { now: () => t };
const c = new CursorAnimationController(() => {});
c.setSmoothCaretMode('on'); c.setFocused(true);
const args = (x: number, v: number, col = 1) => ({
  hasSelection: false, hasMultipleCursors: false, freeHandleActive: false, caretLine: 1, caretCol: col,
  virtualSide: undefined as any, modelVersion: v, targetDocX: x, targetDocY: 0, renderLeft: 0, renderTop: 0,
});
c.resetTracking(1); c.notifyActivity('explicit');
c.preparePaint(args(0, 1)); // establish position
let xs: number[] = [];
c.notifyActivity('explicit');
t += 16; let r = c.preparePaint(args(100, 2, 2)); xs.push(r.animPos!.x);
for (let i = 0; i < 4; i++) { t += 16; r = c.preparePaint(args(100, 2, 2)); xs.push(r.animPos?.x ?? 100); }
assert.ok(xs.every((x, i) => i === 0 || x >= xs[i - 1]!), 'monotonic: ' + xs);
assert.ok(xs[0]! > 0 && xs[0]! < 100, 'moves partially in first frame: ' + xs[0]);
// retarget mid-glide: continues from current position (no jump back to the start)
const before = xs[xs.length - 1]!;
t += 16; c.notifyActivity('explicit'); r = c.preparePaint(args(110, 3, 3));
assert.ok(r.animPos!.x >= before, 'retarget keeps going forward');
// same doc position after an edit pass must not snap an ongoing glide
t += 16; c.notifyActivity('edit'); r = c.preparePaint(args(110, 4, 3));
assert.ok(r.animPos && r.animPos.x < 110, 'glide survives a no-move version bump');
// converges
for (let i = 0; i < 40; i++) { t += 16; r = c.preparePaint(args(110, 4, 3)); }
assert.equal(r.animPos, null, 'finished');
// far jump snaps
t += 16; c.notifyActivity('explicit'); r = c.preparePaint(args(5000, 5, 4));
assert.equal(r.animPos, null, 'far jump is immediate');
// off => never animates
c.setSmoothCaretMode('off'); t += 16; r = c.preparePaint(args(10, 6, 5));
assert.equal(r.animPos, null);
console.log('cursor-smooth-follow.test.mts OK');
