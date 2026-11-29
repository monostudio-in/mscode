import { DEFAULT_RAINBOW_BRACKET_COLORS } from '../../../common/brackets/bracketColorizerTypes';
import { computeBracketPairGuides } from '../../../common/editOperations/bracketPairGuides';
import type { FrameContext } from '../frameContext';

/**
 * Paints colorized vertical and horizontal bracket pair guides when
 * `guides.bracketPairs` or `guides.bracketPairsHorizontal` is enabled.
 */
export function paintBracketPairGuides(ctx: CanvasRenderingContext2D, f: FrameContext): void {
  const bg = f.opts.bracketPairGuides;
  if (!bg || (!bg.vertical && !bg.horizontal)) return;

  const { model, cssWidth, cssHeight, metrics, theme, getLineTokens } = f.opts;
  const { lineHeight, charWidth } = metrics;
  const tabSize = f.opts.indentGuides?.tabSize ?? model.getOptions().tabSize;

  // Determine visible model line bounds
  let firstLine = Infinity;
  let lastLine = 0;
  const lineToFirstRow = new Map<number, number>();
  const lineToLastRow = new Map<number, number>();
  for (let row = f.firstRow; row <= f.lastRow; row++) {
    const seg = f.getVisualLine(row);
    if (seg.isVirtualGhost) continue;
    const ln = seg.modelLine;
    if (ln < firstLine) firstLine = ln;
    if (ln > lastLine) lastLine = ln;
    if (!lineToFirstRow.has(ln)) lineToFirstRow.set(ln, row);
    lineToLastRow.set(ln, row);
  }
  if (firstLine > lastLine) return;

  const palette =
    theme.rainbowBrackets && theme.rainbowBrackets.length > 0
      ? theme.rainbowBrackets
      : DEFAULT_RAINBOW_BRACKET_COLORS;

  const guides = computeBracketPairGuides({
    model,
    firstVisibleLine: firstLine,
    lastVisibleLine: lastLine,
    caretLine: f.caretLine,
    caretColumn: f.caretCol,
    tabSize,
    palette,
    verticalMode: bg.vertical,
    horizontalMode: bg.horizontal,
    getLineTokens,
  });

  if (guides.vertical.length === 0 && guides.horizontal.length === 0) return;

  ctx.save();
  for (const v of guides.vertical) {
    const gx = Math.floor(f.textX0 + v.visualColumn * charWidth) + 0.5;
    if (gx < f.contentLeft || gx > cssWidth) continue;

    // Compute vertical Y span across visible rows (openLine bottom -> closeLine middle/top)
    let y1 = 0;
    const openLastRow = lineToLastRow.get(v.startLine);
    if (openLastRow !== undefined) {
      y1 = f.rowTopY(openLastRow) + lineHeight;
    } else if (v.startLine >= firstLine) {
      continue;
    }

    let y2 = cssHeight;
    const closeFirstRow = lineToFirstRow.get(v.endLine);
    if (closeFirstRow !== undefined) {
      y2 = f.rowTopY(closeFirstRow) + Math.floor(lineHeight / 2);
    } else if (v.endLine <= lastLine) {
      continue;
    }

    y1 = Math.max(0, y1);
    y2 = Math.min(cssHeight, y2);
    if (y2 <= y1) continue;

    ctx.strokeStyle = v.color;
    ctx.globalAlpha = v.active ? 0.72 : 0.28;
    ctx.lineWidth = v.active ? 1.25 : 1;
    ctx.beginPath();
    ctx.moveTo(gx, y1);
    ctx.lineTo(gx, y2);
    ctx.stroke();
  }

  for (const h of guides.horizontal) {
    const row = h.position === 'bottom' ? lineToLastRow.get(h.line) : lineToFirstRow.get(h.line);
    if (row === undefined) continue;
    const yBase = f.rowTopY(row);
    const hy =
      h.position === 'bottom'
        ? Math.floor(yBase + lineHeight) - 0.5
        : Math.floor(yBase + lineHeight / 2) + 0.5;
    if (hy < 0 || hy > cssHeight) continue;

    const x1 = Math.max(f.contentLeft, Math.floor(f.textX0 + h.startVisualColumn * charWidth) + 0.5);
    const x2 = Math.min(cssWidth, Math.floor(f.textX0 + h.endVisualColumn * charWidth) + 0.5);
    if (x2 <= x1) continue;

    ctx.strokeStyle = h.color;
    ctx.globalAlpha = h.active ? 0.72 : 0.28;
    ctx.lineWidth = h.active ? 1.25 : 1;
    ctx.beginPath();
    ctx.moveTo(x1, hy);
    ctx.lineTo(x2, hy);
    ctx.stroke();
  }

  ctx.restore();
}
