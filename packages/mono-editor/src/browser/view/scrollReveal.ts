/**
 * Pure scroll maths for revealing a line (no DOM, no view state) — kept out of ViewController so it stays small
 * and unit-testable.
 */

/**
 * Scroll position used to decide which sticky headers apply. Device-pixel rounding of the render position may
 * round UP by a fraction of a pixel (28px → 28.19px at DPR 2.625); on a row boundary that makes the sticky probe
 * land one row lower and pins the very line the caller just scrolled into place. Flooring to the device pixel
 * guarantees the probe is never below the true scroll position.
 */
export function quantizeStickyScrollTop(scrollTop: number, dpr: number): number {
  return Math.floor(scrollTop * dpr + 1e-6) / dpr;
}

export interface CenterRevealArgs {
  scrollTop: number;
  /** Row top in scroll space (already includes the top inset and padding). */
  rowTop: number;
  lineHeight: number;
  cssHeight: number;
  topInsetPx: number;
  maxScrollTop: number;
  /** Height of the sticky stack that would be shown at a given scroll position. */
  stickyHeightAt: (scrollTop: number) => number;
}

/**
 * Find next / previous: the new scrollTop that brings the row into the comfortably visible window, or the
 * current one when it is already there.
 *
 * Window = below the Find widget inset AND the sticky stack at the target scroll, and one row above the bottom
 * edge (that row is where the bottom active-line bar sits and would hide the match). Outside → centred.
 */
export function computeCenterReveal(a: CenterRevealArgs): number {
  const bottomLimit = a.cssHeight - a.lineHeight;
  const clearTop = (scroll: number) => Math.max(a.topInsetPx, a.stickyHeightAt(scroll));

  let scroll = a.scrollTop;
  const y = a.rowTop - scroll;
  if (y >= clearTop(scroll) && y + a.lineHeight <= bottomLimit) return scroll;

  for (let i = 0; i < 3; i++) {
    const top = clearTop(scroll);
    const room = Math.max(0, bottomLimit - top - a.lineHeight);
    scroll = Math.max(0, Math.min(a.maxScrollTop, a.rowTop - top - room / 2));
    // The stack depends on where we land; stop once the clearance used equals the clearance at the target.
    if (clearTop(scroll) === top) break;
  }
  return scroll;
}

export interface CaretVerticalRevealArgs {
  scrollTop: number;
  topY: number;
  lineHeight: number;
  paddingTop: number;
  cssHeight: number;
  topInsetPx: number;
  bottomInsetPx: number;
  cursorSurroundingLines: number;
  cursorSurroundingLinesStyle: 'default' | 'all';
  cursorRevealLines: number;
  fromCommandOrEdit: boolean;
  stickyHeightAt: (scrollTop: number) => number;
}

/** Computes next vertical scrollTop: preserves scrollTop when caret row is already visible in viewport. */
export function computeCaretVerticalReveal(a: CaretVerticalRevealArgs): number {
  const bottomY = a.topY + a.lineHeight;
  const effectiveH = Math.max(a.lineHeight, a.cssHeight - a.bottomInsetPx);

  if (a.cssHeight <= 0) {
    const applyPad = a.cursorSurroundingLinesStyle === 'all' || a.fromCommandOrEdit;
    const padPx = applyPad ? a.cursorSurroundingLines * a.lineHeight : 0;
    if (a.topY < a.scrollTop + a.topInsetPx + a.paddingTop + padPx) {
      return Math.max(0, a.topY - a.topInsetPx - a.paddingTop - padPx);
    }
    if (bottomY + padPx > a.scrollTop + effectiveH) {
      return bottomY + padPx - effectiveH;
    }
    return a.scrollTop;
  }

  const maxStickyClear = Math.max(0, effectiveH - a.lineHeight);
  const stickyH = Math.min(a.stickyHeightAt(a.scrollTop), maxStickyClear);
  const viewTop = a.scrollTop + Math.max(a.topInsetPx, stickyH);
  const viewBottom = a.scrollTop + effectiveH;
  const visibleOverlap = Math.min(bottomY, viewBottom) - Math.max(a.topY, viewTop);
  const minVisiblePx = Math.min(a.lineHeight, Math.max(6, a.lineHeight * 0.5));
  if (visibleOverlap >= minVisiblePx) return a.scrollTop;

  const applySurround = a.cursorSurroundingLinesStyle === 'all' || a.fromCommandOrEdit;
  const surroundPx = applySurround ? a.cursorSurroundingLines * a.lineHeight : 0;
  const revealPx = a.fromCommandOrEdit ? Math.max(0, a.cursorRevealLines) * a.lineHeight : 0;
  const availHeight = Math.max(a.lineHeight, viewBottom - viewTop);
  const maxSafeMargin = Math.max(0, Math.floor((availHeight - a.lineHeight) / 2));
  const marginPx = Math.min(Math.max(surroundPx, revealPx), maxSafeMargin);

  if (a.topY < viewTop + a.paddingTop) {
    let nextScroll = Math.max(0, a.topY - Math.max(a.topInsetPx, stickyH) - a.paddingTop - marginPx);
    const nextClearTop = Math.max(a.topInsetPx, Math.min(a.stickyHeightAt(nextScroll), maxStickyClear));
    nextScroll = Math.max(0, a.topY - nextClearTop - a.paddingTop - marginPx);
    return nextScroll;
  }
  if (bottomY > viewBottom) {
    return bottomY + marginPx - effectiveH;
  }
  return a.scrollTop;
}
