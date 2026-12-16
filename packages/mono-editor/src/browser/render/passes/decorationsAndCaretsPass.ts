import { selectionSides } from '../virtualSides';
import type { FrameContext, RenderPass } from '../frameContext';

interface UnderlineStripEntry {
  canvas: HTMLCanvasElement;
  stripCssW: number;
  tileH: number;
  yOffset: number;
  dpr: number;
}

const underlineStripCache = new Map<string, UnderlineStripEntry>();
const MAX_STRIP_CACHE = 128;
const TARGET_STRIP_CSS_W = 256;

function getUnderlineStrip(
  kind: 'squiggle' | 'squiggle-sm' | 'squiggle-xs' | 'dashed' | 'dots',
  color: string,
): UnderlineStripEntry | null {
  if (typeof document === 'undefined') return null;
  const dpr = Math.min(3, Math.max(1, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1));
  const key = `${kind}|${color}|${dpr}`;
  const cached = underlineStripCache.get(key);
  if (cached) return cached;

  let tileW = 8;
  let tileH = 7;
  let yOffset = 3.5;

  if (kind === 'dashed') {
    tileW = 7;
    tileH = 4;
    yOffset = 2;
  } else if (kind === 'dots') {
    tileW = 4;
    tileH = 4;
    yOffset = 2;
  } else if (kind === 'squiggle-xs') {
    tileW = 4;
    tileH = 5;
    yOffset = 2.5;
  } else if (kind === 'squiggle-sm') {
    tileW = 6;
    tileH = 6;
    yOffset = 3;
  }

  const repeats = Math.max(1, Math.floor(TARGET_STRIP_CSS_W / tileW));
  const stripCssW = repeats * tileW;
  const off = document.createElement('canvas');
  off.width = Math.max(1, Math.round(stripCssW * dpr));
  off.height = Math.max(1, Math.round(tileH * dpr));
  const octx = off.getContext('2d');
  if (!octx) return null;

  octx.scale(dpr, dpr);
  octx.strokeStyle = color;
  octx.fillStyle = color;

  if (kind === 'dashed') {
    for (let i = 0; i < repeats; i++) {
      octx.fillRect(i * tileW, yOffset - 0.8, 4.2, 1.6);
    }
  } else if (kind === 'dots') {
    for (let i = 0; i < repeats; i++) {
      octx.fillRect(i * tileW, yOffset - 0.9, 2, 1.8);
    }
  } else {
    const cfg =
      kind === 'squiggle-xs'
        ? { amp: 1.15, half: 2, lw: 1.15 }
        : kind === 'squiggle-sm'
          ? { amp: 1.75, half: 3, lw: 1.4 }
          : { amp: 2.35, half: 4, lw: 1.65 };
    octx.lineWidth = cfg.lw;
    octx.lineJoin = 'round';
    octx.lineCap = 'round';
    octx.beginPath();
    octx.moveTo(0, yOffset + cfg.amp * 0.2);
    for (let i = 0; i < repeats; i++) {
      const base = i * tileW;
      octx.lineTo(base + cfg.half * 0.5, yOffset - cfg.amp);
      octx.lineTo(base + cfg.half * 1.5, yOffset + cfg.amp);
      octx.lineTo(base + cfg.half * 2.0, yOffset + cfg.amp * 0.2);
    }
    octx.stroke();
  }

  const entry: UnderlineStripEntry = { canvas: off, stripCssW, tileH, yOffset, dpr };
  if (underlineStripCache.size >= MAX_STRIP_CACHE) {
    const firstKey = underlineStripCache.keys().next().value;
    if (firstKey !== undefined) underlineStripCache.delete(firstKey);
  }
  underlineStripCache.set(key, entry);
  return entry;
}

function fillTiledUnderline(
  ctx: CanvasRenderingContext2D,
  kind: 'squiggle' | 'squiggle-sm' | 'squiggle-xs' | 'dashed' | 'dots',
  color: string,
  x1: number,
  x2: number,
  baseY: number,
): boolean {
  const entry = getUnderlineStrip(kind, color);
  if (!entry) return false;
  const width = x2 - x1;
  if (width <= 0) return true;
  const topY = baseY - entry.yOffset;
  const srcH = entry.canvas.height;
  const srcMaxW = entry.canvas.width;
  let offset = 0;
  while (offset < width) {
    const chunkCss = Math.min(entry.stripCssW, width - offset);
    const srcW = Math.min(srcMaxW, Math.max(1, Math.round(chunkCss * entry.dpr)));
    ctx.drawImage(
      entry.canvas,
      0,
      0,
      srcW,
      srcH,
      x1 + offset,
      topY,
      chunkCss,
      entry.tileH,
    );
    offset += entry.stripCssW;
  }
  return true;
}

/**
 * Paints diagnostic squiggles/underlines, IME composition underline, and primary/secondary carets
 * across all 6 Monaco cursor styles (`line`, `block`, `underline`, `line-thin`, `block-outline`, `underline-thin`).
 */
export const decorationsAndCaretsPass: RenderPass = {
  name: 'decorationsAndCarets',
  paint(ctx: CanvasRenderingContext2D, f: FrameContext): void {
    const {
      model,
      cssWidth,
      cssHeight,
      metrics,
      theme,
      compositionRange = null,
      cursorStyle = 'line',
      cursorWidth = 2,
      cursorOpacity = 1,
      cursorScaleY = 1,
      cursorAnimPos = null,
    } = f.opts;
    const { lineHeight, charWidth } = metrics;
    const lineWidthPx = Math.max(1, Math.min(10, Math.round(cursorWidth)));
    const scaleY = Math.max(0.15, Math.min(1, cursorScaleY));
    const diagStyle = f.opts.diagnosticUnderlineStyle ?? 'squiggle';
    const clipLeft = f.contentLeft;
    const clipRight = cssWidth;

    const paintCaret = (cx: number, y: number, caretColor: string) => {
      ctx.save();
      ctx.globalAlpha = cursorOpacity;
      ctx.fillStyle = caretColor;
      ctx.strokeStyle = caretColor;
      const blockW = Math.max(charWidth, 7);
      if (cursorStyle === 'block') {
        const fullH = lineHeight - 2;
        const h = Math.max(2, fullH * scaleY);
        ctx.globalAlpha = cursorOpacity * 0.42;
        ctx.fillRect(cx, y + 1 + (fullH - h) / 2, blockW, h);
      } else if (cursorStyle === 'block-outline') {
        const fullH = lineHeight - 3;
        const h = Math.max(2, fullH * scaleY);
        ctx.lineWidth = 1.25;
        ctx.strokeRect(cx + 0.5, y + 1.5 + (fullH - h) / 2, blockW - 1, h);
      } else if (cursorStyle === 'underline') {
        const w = Math.max(2, blockW * scaleY);
        ctx.fillRect(cx + (blockW - w) / 2, y + lineHeight - 3, w, 2.5);
      } else if (cursorStyle === 'underline-thin') {
        const w = Math.max(2, blockW * scaleY);
        ctx.fillRect(cx + (blockW - w) / 2, y + lineHeight - 2, w, 1.2);
      } else if (cursorStyle === 'line-thin') {
        const fullH = lineHeight - 4;
        const h = Math.max(2, fullH * scaleY);
        ctx.fillRect(cx, y + 2 + (fullH - h) / 2, 1, h);
      } else {
        const fullH = lineHeight - 4;
        const h = Math.max(2, fullH * scaleY);
        ctx.fillRect(cx, y + 2 + (fullH - h) / 2, lineWidthPx, h);
      }
      ctx.restore();
    };

    ctx.save();
    ctx.beginPath();
    ctx.rect(clipLeft, 0, Math.max(0, clipRight - clipLeft), cssHeight);
    ctx.clip();

    const visRange = f.opts.visibleLineRange;
    for (let row = f.firstRow; row <= f.lastRow; row++) {
      const y = f.rowTopY(row);
      if (y + lineHeight < 0 || y > cssHeight) continue;
      const seg = f.getVisualLine(row);
      if (seg.isVirtualGhost) continue;
      const line = seg.modelLine;
      if (visRange && (line < visRange.startLineNumber || line > visRange.endLineNumber)) continue;
      const content = model.getLineContent(line);

      const lineDecorations = f.decorationsForLine(line);
      if (lineDecorations.length) {
        const baseY = y + lineHeight - 3;
        for (let di = 0; di < lineDecorations.length; di++) {
          const d = lineDecorations[di]!;
          if (d.isDiagnostic && diagStyle === 'highlight') continue;
          if (!d.underline || d.underline === 'none') continue;
          let fromCol = 1;
          let toCol = content.length + 1;
          if (line === d.range.startLineNumber) fromCol = d.range.startColumn;
          if (line === d.range.endLineNumber) toCol = d.range.endColumn;
          const c1 = Math.max(seg.startCol, fromCol);
          const c2 = Math.min(seg.endCol, toCol);
          if (c2 < c1) continue;
          if (c2 === c1 && !seg.isLastSegment) continue;
          const rawX1 = f.segX(content, seg, c1, fromCol < seg.startCol ? 'before' : undefined);
          const rawX2 = c2 > c1 ? f.segX(content, seg, c2) : rawX1 + charWidth;
          const rawEnd = Math.max(rawX1 + 3, rawX2);
          if (rawEnd < clipLeft || rawX1 > clipRight) continue;
          const x1 = Math.max(clipLeft - 8, rawX1);
          const spanEnd = Math.min(clipRight + 8, rawEnd);
          const spanW = spanEnd - x1;
          if (spanW <= 0) continue;

          if (d.isDiagnostic) {
            if (diagStyle === 'solid') {
              ctx.fillStyle = d.color;
              ctx.fillRect(x1, baseY - 0.3, spanW, 1.6);
            } else if (diagStyle === 'double') {
              ctx.fillStyle = d.color;
              ctx.fillRect(x1, baseY - 2.1, spanW, 1.15);
              ctx.fillRect(x1, baseY + 0.4, spanW, 1.15);
            } else if (diagStyle === 'dashed') {
              if (!fillTiledUnderline(ctx, 'dashed', d.color, x1, spanEnd, baseY + 0.5)) {
                ctx.fillStyle = d.color;
                ctx.fillRect(x1, baseY - 0.3, spanW, 1.6);
              }
            } else {
              const kind =
                diagStyle === 'squiggle-xs'
                  ? 'squiggle-xs'
                  : diagStyle === 'squiggle-sm'
                    ? 'squiggle-sm'
                    : 'squiggle';
              if (!fillTiledUnderline(ctx, kind, d.color, x1, spanEnd, baseY)) {
                ctx.fillStyle = d.color;
                ctx.fillRect(x1, baseY - 0.5, spanW, 1.6);
              }
            }
          } else if (d.underline === 'solid') {
            ctx.fillStyle = d.color;
            ctx.fillRect(x1, baseY - 1, Math.max(2, spanW), 2);
          } else if (d.underline === 'dots') {
            if (!fillTiledUnderline(ctx, 'dots', d.color, x1, spanEnd, baseY)) {
              ctx.fillStyle = d.color;
              ctx.fillRect(x1, baseY - 0.5, spanW, 1.5);
            }
          } else {
            if (!fillTiledUnderline(ctx, 'squiggle', d.color, x1, spanEnd, baseY)) {
              ctx.fillStyle = d.color;
              ctx.fillRect(x1, baseY - 0.5, spanW, 1.6);
            }
          }
        }
      }

      if (
        compositionRange &&
        line >= compositionRange.startLineNumber &&
        line <= compositionRange.endLineNumber
      ) {
        const fromCol = line === compositionRange.startLineNumber ? compositionRange.startColumn : 1;
        const toCol =
          line === compositionRange.endLineNumber
            ? compositionRange.endColumn
            : content.length + 1;
        const c1 = Math.max(seg.startCol, fromCol);
        const c2 = Math.min(seg.endCol, toCol);
        if (c2 > c1) {
          const x1 = f.segX(content, seg, c1, fromCol < seg.startCol ? 'before' : undefined);
          const x2 = f.segX(content, seg, c2);
          const baseY = y + lineHeight - 2;
          ctx.save();
          ctx.strokeStyle = theme.foreground || '#d4d4d4';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(x1, baseY);
          ctx.lineTo(Math.max(x1 + 2, x2), baseY);
          ctx.stroke();
          ctx.restore();
        }
      }

      if (cursorOpacity > 0.01) {
        for (let si = 0; si < f.orderedSelections.length; si++) {
          if (si === 0 && cursorAnimPos && f.orderedSelections[0]!.isEmpty) continue;
          const os = f.orderedSelections[si]!;
          const showCaretForSel = si === 0 ? os.isEmpty : true;
          if (
            showCaretForSel &&
            line === os.caretLine &&
            os.caretCol >= seg.startCol &&
            (os.caretCol < seg.endCol || seg.isLastSegment)
          ) {
            const cx = f.segCaretX(content, seg, os.caretCol, si === 0 ? selectionSides(f.opts.selection.selections[0]).caret : undefined);
            paintCaret(cx, y, f.tokenColorAt(os.caretLine, os.caretCol));
          }
        }
      }
    }

    if (cursorOpacity > 0.01 && cursorAnimPos && f.orderedSelections[0]?.isEmpty) {
      const os = f.orderedSelections[0];
      paintCaret(cursorAnimPos.x, cursorAnimPos.y, f.tokenColorAt(os.caretLine, os.caretCol));
    }
    ctx.restore();
  },
};
