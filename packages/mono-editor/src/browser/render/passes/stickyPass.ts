import { buildCanvasFont, withEmojiFontFallback } from '../../../common/config/editorOptions';
import { rgbaToCss } from '../../../common/color/colorFormat';
import {
  collectInlineVirtualElements,
  INLAY_OUTER_MARGIN,
  virtualAdvanceBeforeColumn,
  virtualElementStartX,
} from '../../../common/virtualText';
import {
  getColorSwatchMetrics,
  type FrameContext,
  type RenderPass,
} from '../frameContext';
import { paintInlayChip } from './inlayBubblePass';
import { coalesceStyledSpans, resolveLineSpans } from './textPass';

/**
 * Paints a sticky line using the same inline virtual layout as the real line:
 * both inline color swatches and inlay hints are laid out and painted at identical X
 * coordinates (excluding inline ghost text), while color swatches are recorded in
 * `stickyColorHits` so tapping a sticky swatch opens the color picker.
 */
function paintStickyLineContent(
  ctx: CanvasRenderingContext2D,
  frame: FrameContext,
  line: number,
  content: string,
  textX0: number,
  y: number,
  textY: number,
  lineHeight: number,
): { swatchAdvanceAt: (col: number) => number } {
  const { opts, tokenColors, measureColumnX, measureText } = frame;
  const { theme, getLineTokens, cssWidth, metrics } = opts;
  const swatch = getColorSwatchMetrics(metrics.fontSize);
  const lineColors = frame.colorsForLine(line);
  const rawInlays = frame.inlayHintsForLine(line);
  const lineInlays = rawInlays.some((h) => (h.liftProgress ?? 0) > 0)
    ? rawInlays.map((h) =>
        (h.liftProgress ?? 0) > 0
          ? {
              ...h,
              totalAdvancePx: h.marginLeftPx + h.chipWidthPx + (h.paddingRight ? INLAY_OUTER_MARGIN : 2),
              liftProgress: 0,
            }
          : h,
      )
    : rawInlays;

  const inlineEls =
    lineColors.length || lineInlays.length
      ? collectInlineVirtualElements({
          colors: lineColors,
          inlayHints: lineInlays,
          swatchAdvancePx: swatch.advance,
          measureText,
        })
      : [];
  const swatchAdvanceAt = (col: number): number =>
    inlineEls.length ? virtualAdvanceBeforeColumn(inlineEls, col, false) : 0;

  const splitCols: number[] = [];
  for (const cm of lineColors) splitCols.push(cm.startColumn);
  for (const h of lineInlays) splitCols.push(h.column);
  if (splitCols.length > 1) splitCols.sort((a, b) => a - b);

  const baseFont = buildCanvasFont(metrics.fontSize, metrics.fontFamily, metrics.fontWeight);
  const drawSlice = (from: number, to: number, color: string, italic?: boolean, bold?: boolean) => {
    if (to <= from) return;
    const customFont = italic || bold;
    if (customFont) {
      ctx.font = buildCanvasFont(metrics.fontSize, metrics.fontFamily, metrics.fontWeight, italic, bold);
    }
    const emitRun = (a: number, b: number) => {
      const slice = content.slice(a - 1, b - 1);
      if (!slice) return;
      ctx.fillStyle = color;
      ctx.fillText(slice, textX0 + measureColumnX(content, a) + swatchAdvanceAt(a), textY);
    };
    if (!splitCols.length) {
      emitRun(from, to);
    } else {
      let cur = from;
      for (const sc of splitCols) {
        if (sc > cur && sc < to) {
          emitRun(cur, sc);
          cur = sc;
        }
      }
      if (cur < to) emitRun(cur, to);
    }
    if (customFont) ctx.font = baseFont;
  };

  const tokens = getLineTokens?.(line) ?? [];
  const semantics = frame.semanticTokensForLine(line);
  const spans = coalesceStyledSpans(
    resolveLineSpans(content.length, tokens, semantics, tokenColors, theme.foreground),
  );
  for (const sp of spans) {
    drawSlice(sp.start, sp.end, sp.color, sp.italic, sp.bold);
  }

  // Paint inline color swatches in sticky header (aligned identically with real line)
  if (lineColors.length) {
    const swatchSize = swatch.size;
    const swatchY = Math.round(y + (lineHeight - swatchSize) / 2);
    for (const cm of lineColors) {
      const baseRealX = measureColumnX(content, cm.startColumn);
      const sx = Math.round(textX0 + virtualElementStartX(baseRealX, inlineEls, cm.startColumn, 0) + 1);
      if (sx + swatchSize < frame.contentLeft || sx > cssWidth) continue;

      if (cm.rgba.a < 0.999) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(sx, swatchY, swatchSize, swatchSize);
        ctx.fillStyle = '#b0b0b0';
        const half = Math.floor(swatchSize / 2);
        ctx.fillRect(sx, swatchY, half, half);
        ctx.fillRect(sx + half, swatchY + half, swatchSize - half, swatchSize - half);
      }

      ctx.fillStyle = rgbaToCss(cm.rgba);
      ctx.fillRect(sx, swatchY, swatchSize, swatchSize);
      ctx.strokeStyle = frame.dark ? 'rgba(255, 255, 255, 0.42)' : 'rgba(15, 23, 42, 0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 0.5, swatchY + 0.5, swatchSize - 1, swatchSize - 1);

      frame.stickyColorHits.push({
        match: cm,
        x: sx - 2,
        y,
        w: swatch.advance + 2,
        h: lineHeight,
      });
    }
  }

  // Paint inline inlay hint chips in sticky header (aligned identically with real line)
  if (lineInlays.length) {
    const resolvedFontFamily = withEmojiFontFallback(metrics.fontFamily);
    const hintFontSize = Math.max(10, Math.round(metrics.fontSize * 0.86));
    const hintFont = `${hintFontSize}px ${resolvedFontFamily}`;
    const chipH = Math.max(14, lineHeight - 4);
    const chipY = Math.round(y + (lineHeight - chipH) / 2);
    const hintTextY = Math.round(y + (lineHeight - hintFontSize) / 2);
    const inlayFg = theme.inlayHintForeground ?? (frame.dark ? '#969696' : '#64748b');
    const inlayBg =
      theme.inlayHintBackground ?? (frame.dark ? 'rgba(128,128,128,0.15)' : 'rgba(100,116,139,0.10)');
    ctx.font = hintFont;

    const sameColCount = new Map<number, number>();
    for (const hint of lineInlays) {
      const idx = sameColCount.get(hint.column) ?? 0;
      sameColCount.set(hint.column, idx + 1);
      const baseRealX = measureColumnX(content, hint.column);
      const startX = Math.round(
        textX0 + virtualElementStartX(baseRealX, inlineEls, hint.column, 1, idx) + hint.marginLeftPx,
      );
      if (startX + hint.chipWidthPx < frame.contentLeft || startX > cssWidth) continue;
      paintInlayChip(ctx, startX, chipY, hint.chipWidthPx, chipH, hint.text, hintTextY, inlayBg, inlayFg);
    }
    ctx.font = baseFont;
  }

  return { swatchAdvanceAt };
}

export const stickyPass: RenderPass = {
  name: 'sticky',
  paint(ctx: CanvasRenderingContext2D, frame: FrameContext): void {
    const {
      opts,
      contentLeft,
      foldGutterWidth,
      gutterNumberPad,
      measureColumnX,
      tokenColorAt,
    } = frame;
    const {
      model,
      scrollLeft,
      cssWidth,
      cssHeight,
      metrics,
      theme,
      showLineNumbers,
      stickyLines = [],
      bottomSticky = null,
    } = opts;
    const { lineHeight, fontSize, gutterWidth, paddingLeft } = metrics;

    // Top sticky scroll overlay — always pinned to the real top of the editor (y = 0).
    // The Find widget is a DOM overlay and simply floats above it (VS Code behaviour).
    if (stickyLines.length) {
      const stackBottom = Math.max(
        ...stickyLines.map((s) => s.y + lineHeight),
        stickyLines.length * lineHeight,
      );
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, cssWidth, Math.max(0, stackBottom + 4));
      ctx.clip();

      for (let i = stickyLines.length - 1; i >= 0; i--) {
        const s = stickyLines[i]!;
        const line = s.lineNumber;
        const y = s.y;
        if (y + lineHeight < -2 || y > cssHeight) continue;
        const content = model.getLineContent(line);
        const textY = y + (lineHeight - fontSize) / 2;
        const alpha = s.visibility ?? 1;

        ctx.save();
        let topClip = y;
        if (i > 0) {
          const prevBottom = stickyLines[i - 1]!.y + lineHeight;
          topClip = Math.max(y, prevBottom);
        }
        if (topClip >= y + lineHeight) {
          ctx.restore();
          continue;
        }
        ctx.beginPath();
        ctx.rect(0, topClip, cssWidth, y + lineHeight - topClip);
        ctx.clip();

        ctx.globalAlpha = 1;
        ctx.fillStyle = theme.background;
        ctx.fillRect(0, y, cssWidth, lineHeight);

        ctx.save();
        ctx.beginPath();
        ctx.rect(contentLeft, y, Math.max(0, cssWidth - contentLeft), lineHeight);
        ctx.clip();

        const textX0s = contentLeft + paddingLeft - scrollLeft;
        ctx.globalAlpha = alpha;
        const { swatchAdvanceAt } = paintStickyLineContent(
          ctx, frame, line, content, textX0s, y, textY, lineHeight,
        );

        if (s.caretColumn != null && s.kind === 'active') {
          const cx = textX0s + measureColumnX(content, s.caretColumn) + swatchAdvanceAt(s.caretColumn);
          ctx.fillStyle = tokenColorAt(line, s.caretColumn);
          ctx.fillRect(cx, y + 2, 2, lineHeight - 4);
        }
        ctx.globalAlpha = 1;
        ctx.restore();

        if (showLineNumbers) {
          ctx.fillStyle = theme.gutterBackground;
          ctx.fillRect(0, y, gutterWidth, lineHeight);
          ctx.globalAlpha = alpha;
          ctx.fillStyle = theme.gutterForeground;
          ctx.textAlign = 'right';
          ctx.fillText(String(line), gutterWidth - foldGutterWidth - gutterNumberPad, textY);
          ctx.textAlign = 'left';
          ctx.globalAlpha = 1;
          ctx.strokeStyle = theme.gutterForeground;
          ctx.globalAlpha = 0.25;
          ctx.beginPath();
          ctx.moveTo(gutterWidth - 0.5, y);
          ctx.lineTo(gutterWidth - 0.5, y + lineHeight);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        ctx.restore();
      }

      const edgeY = Math.max(...stickyLines.map((s) => s.y + lineHeight));
      if (edgeY > 0) {
        const alphas = [0.55, 0.3, 0.14, 0.05];
        for (let i = 0; i < alphas.length; i++) {
          ctx.fillStyle = `rgba(0,0,0,${alphas[i]})`;
          ctx.fillRect(0, edgeY + i, cssWidth, 1);
        }
      }
      ctx.restore();
    }

    // Bottom active-line sticky
    if (bottomSticky && bottomSticky.lineNumber >= 1) {
      const bl = bottomSticky.lineNumber;
      const y = cssHeight - lineHeight;
      const content = model.getLineContent(bl);
      const textY = y + (lineHeight - fontSize) / 2;

      ctx.save();
      ctx.fillStyle = theme.background;
      ctx.fillRect(0, y, cssWidth, lineHeight);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(0, y, cssWidth, 1);

      if (showLineNumbers) {
        ctx.fillStyle = theme.gutterBackground;
        ctx.fillRect(0, y, gutterWidth, lineHeight);
        ctx.fillStyle = theme.gutterForeground;
        ctx.textAlign = 'right';
        ctx.fillText(String(bl), gutterWidth - foldGutterWidth - gutterNumberPad, textY);
        ctx.textAlign = 'left';
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(contentLeft, y, Math.max(0, cssWidth - contentLeft), lineHeight);
      ctx.clip();

      const textX0b = contentLeft + paddingLeft - scrollLeft;
      const { swatchAdvanceAt } = paintStickyLineContent(
        ctx, frame, bl, content, textX0b, y, textY, lineHeight,
      );

      const bCol = bottomSticky.caretColumn ?? 1;
      const cx = textX0b + measureColumnX(content, bCol) + swatchAdvanceAt(bCol);
      ctx.fillStyle = tokenColorAt(bl, bCol);
      ctx.fillRect(cx, y + 2, 2, lineHeight - 4);
      ctx.restore();
      ctx.restore();
    }
  },
};
