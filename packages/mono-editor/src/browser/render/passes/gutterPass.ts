import { buildCanvasFont, type MonoLineNumbers } from '../../../common/config/editorOptions';
import type { FrameContext, PaintDecorationSpec, RenderPass } from '../frameContext';

function formatLineNumber(
  mode: MonoLineNumbers,
  line: number,
  caretLine: number,
): string | null {
  if (mode === 'off') return null;
  if (typeof mode === 'function') return mode(line);
  if (mode === 'relative') {
    return line === caretLine ? String(line) : String(Math.abs(line - caretLine));
  }
  if (mode === 'interval') {
    if (line === caretLine || line === 1 || line % 10 === 0) return String(line);
    return '';
  }
  return String(line);
}

export const gutterPass: RenderPass = {
  name: 'gutter',
  paint(ctx: CanvasRenderingContext2D, frame: FrameContext): void {
    const {
      opts,
      firstRow,
      lastRow,
      glyphMarginWidth,
      foldGutterWidth,
      gutterNumberPad,
      orderedSelections,
      caretLine,
      rowTopY,
      getVisualLine,
      foldHits,
    } = frame;
    const {
      cssHeight,
      metrics,
      theme,
      showLineNumbers,
      lineNumbersMode = showLineNumbers ? 'on' : 'off',
      glyphMargin = false,
      renderLineHighlight = 'line',
      lineHighlightStyle = 'background',
      decorations = [],
      folding,
      showFoldingControls = 'mouseover',
      gutterHovered = false,
    } = opts;
    if (!showLineNumbers && !glyphMargin) return;

    const { lineHeight, fontSize, gutterWidth } = metrics;
    ctx.fillStyle = theme.gutterBackground;
    ctx.fillRect(0, 0, gutterWidth, cssHeight);
    const numRightX = gutterWidth - foldGutterWidth - gutterNumberPad;
    const highlightGutter = renderLineHighlight === 'gutter' || renderLineHighlight === 'all';

    // Pre-index glyph margin, gutter diff bar, and custom line number decorations for visible lines
    let glyphByLine: Map<number, PaintDecorationSpec[]> | null = null;
    let diffByLine: Map<number, PaintDecorationSpec> | null = null;
    let lineNumByLine: Map<number, PaintDecorationSpec> | null = null;
    if (decorations.length) {
      const visFirst = frame.firstModelLine;
      const visLast = frame.lastModelLine;
      for (let i = 0; i < decorations.length; i++) {
        const d = decorations[i]!;
        if (d.range.endLineNumber < visFirst || d.range.startLineNumber > visLast) continue;
        if (glyphMargin && (d.glyphMarginColor || d.glyphMarginSymbol || d.glyphMarginClassName)) {
          if (!glyphByLine) glyphByLine = new Map();
          if (d.range.startLineNumber >= visFirst && d.range.startLineNumber <= visLast) {
            let list = glyphByLine.get(d.range.startLineNumber);
            if (!list) {
              list = [];
              glyphByLine.set(d.range.startLineNumber, list);
            }
            list.push(d);
          }
        }
        if (d.linesDecorationsKind || d.linesDecorationsColor || d.linesDecorationsClassName) {
          if (!diffByLine) diffByLine = new Map();
          const startLn = Math.max(visFirst, d.range.startLineNumber);
          const endLn = Math.min(visLast, d.range.endLineNumber);
          for (let ln = startLn; ln <= endLn; ln++) {
            diffByLine.set(ln, d);
          }
        }
        if (d.lineNumberColor || d.lineNumberBold) {
          if (!lineNumByLine) lineNumByLine = new Map();
          const startLn = Math.max(visFirst, d.range.startLineNumber);
          const endLn = Math.min(visLast, d.range.endLineNumber);
          for (let ln = startLn; ln <= endLn; ln++) {
            lineNumByLine.set(ln, d);
          }
        }
      }
    }

    const deleteTriangles: Array<{ y: number; edge: 'top' | 'bottom'; color: string }> = [];

    const visRange = opts.visibleLineRange;
    for (let row = firstRow; row <= lastRow; row++) {
      const y = rowTopY(row);
      if (y + lineHeight < 0 || y > cssHeight) continue;
      const seg = getVisualLine(row);
      if (seg.isVirtualGhost) continue;

      const line = seg.modelLine;
      if (visRange && (line < visRange.startLineNumber || line > visRange.endLineNumber)) continue;
      const diffDeco = diffByLine?.get(line);

      if (seg.isFirstSegment) {
        const isActiveLine = orderedSelections.some((os) => os.caretLine === line);

        if (highlightGutter && isActiveLine) {
          if (lineHighlightStyle === 'border') {
            ctx.strokeStyle =
              theme.lineHighlightBorder ??
              (frame.dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.14)');
            ctx.lineWidth = 1;
            const topY = Math.floor(y) + 0.5;
            const botY = Math.floor(y + lineHeight) - 0.5;
            ctx.beginPath();
            ctx.moveTo(0, topY);
            ctx.lineTo(gutterWidth, topY);
            ctx.moveTo(0, botY);
            ctx.lineTo(gutterWidth, botY);
            ctx.stroke();
          } else {
            ctx.fillStyle = theme.lineHighlight;
            ctx.fillRect(0, y, gutterWidth, lineHeight);
          }
        }

        // Glyph margin column (breakpoints, execution arrow, bookmarks, custom icons)
        if (glyphMargin && glyphByLine) {
          const glyphs = glyphByLine.get(line);
          if (glyphs && glyphs.length > 0) {
            const gcx = Math.round(glyphMarginWidth / 2);
            const gcy = Math.round(y + lineHeight / 2);
            const orderedGlyphs =
              glyphs.length > 1
                ? [
                    ...glyphs.filter((g) => g.glyphMarginSymbol !== 'debug-arrow'),
                    ...glyphs.filter((g) => g.glyphMarginSymbol === 'debug-arrow'),
                  ]
                : glyphs;

            for (let gi = 0; gi < orderedGlyphs.length; gi++) {
              const gd = orderedGlyphs[gi]!;
              const color = gd.glyphMarginColor ?? '#e51400';
              if (gd.glyphMarginSymbol === 'debug-arrow') {
                const s = Math.min(6, Math.max(4.5, lineHeight * 0.28));
                ctx.save();
                ctx.fillStyle = color;
                ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(gcx - s * 0.65, gcy - s * 0.85);
                ctx.lineTo(gcx + s * 0.9, gcy);
                ctx.lineTo(gcx - s * 0.65, gcy + s * 0.85);
                ctx.closePath();
                ctx.fill();
                ctx.stroke();
                ctx.restore();
              } else if (gd.glyphMarginSymbol) {
                ctx.fillStyle = color;
                ctx.textAlign = 'center';
                ctx.fillText(gd.glyphMarginSymbol, gcx, y + (lineHeight - fontSize) / 2);
              } else {
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(gcx, gcy, Math.min(5, Math.max(3.5, lineHeight * 0.24)), 0, Math.PI * 2);
                ctx.fill();
              }
            }
          }
        }

        if (showLineNumbers) {
          const label = formatLineNumber(lineNumbersMode, line, caretLine);
          if (label) {
            const lnDeco = lineNumByLine?.get(line);
            if (lnDeco?.lineNumberBold) {
              ctx.font = buildCanvasFont(fontSize, metrics.fontFamily, metrics.fontWeight, false, true);
            }
            ctx.fillStyle = lnDeco?.lineNumberColor ?? (isActiveLine ? theme.foreground : theme.gutterForeground);
            ctx.globalAlpha = lnDeco?.lineNumberColor || isActiveLine ? 0.94 : 1;
            ctx.textAlign = 'right';
            ctx.fillText(label, numRightX, y + (lineHeight - fontSize) / 2);
            ctx.globalAlpha = 1;
            if (lnDeco?.lineNumberBold) {
              ctx.font = buildCanvasFont(fontSize, metrics.fontFamily, metrics.fontWeight);
            }
          }
        }

        if (showLineNumbers && folding?.enabled && folding.isFoldable(line) && showFoldingControls !== 'never') {
          const collapsed = folding.isCollapsed(line);
          const visible = showFoldingControls === 'always' || collapsed || gutterHovered;
          if (visible) {
            const cx = gutterWidth - foldGutterWidth / 2 - 2;
            const cy = y + lineHeight / 2;
            ctx.save();
            ctx.strokeStyle = collapsed ? theme.foreground : theme.gutterForeground;
            ctx.globalAlpha = collapsed ? 0.95 : 0.72;
            ctx.lineWidth = 1.4;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            if (collapsed) {
              ctx.moveTo(cx - 2, cy - 3.5);
              ctx.lineTo(cx + 2, cy);
              ctx.lineTo(cx - 2, cy + 3.5);
            } else {
              ctx.moveTo(cx - 3.5, cy - 2);
              ctx.lineTo(cx, cy + 2);
              ctx.lineTo(cx + 3.5, cy - 2);
            }
            ctx.stroke();
            ctx.restore();
          }

          const foldHitW = Math.max(18, foldGutterWidth + 2);
          foldHits.push({
            lineNumber: line,
            x: gutterWidth - foldHitW - (diffDeco ? 2 : 0),
            y,
            w: diffDeco ? Math.max(10, foldHitW - 4.5) : foldHitW + 2,
            h: lineHeight,
            kind: 'chevron',
          });
        }
      }

      if (diffDeco) {
        const barColor =
          diffDeco.linesDecorationsColor ??
          (diffDeco.linesDecorationsKind === 'added'
            ? '#2ea043'
            : diffDeco.linesDecorationsKind === 'deleted'
              ? '#f14c4c'
              : '#1b81a8');
        if (diffDeco.linesDecorationsKind === 'deleted') {
          if (seg.isLastSegment) {
            const edge = /top/i.test(diffDeco.linesDecorationsClassName ?? '') ? 'top' : 'bottom';
            deleteTriangles.push({ y, edge, color: barColor });
          }
        } else {
          ctx.fillStyle = barColor;
          ctx.fillRect(gutterWidth - 3.5, y, 3, lineHeight);
        }
      }
    }

    for (const tri of deleteTriangles) {
      const seamY = tri.edge === 'top' ? Math.max(4, tri.y + 1) : Math.min(cssHeight - 4, tri.y + lineHeight);
      ctx.fillStyle = tri.color;
      ctx.beginPath();
      ctx.moveTo(gutterWidth - 5.5, seamY - 4);
      ctx.lineTo(gutterWidth - 0.5, seamY);
      ctx.lineTo(gutterWidth - 5.5, seamY + 4);
      ctx.closePath();
      ctx.fill();
    }

    ctx.textAlign = 'left';
    ctx.strokeStyle = theme.gutterForeground;
    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.moveTo(gutterWidth - 0.5, 0);
    ctx.lineTo(gutterWidth - 0.5, cssHeight);
    ctx.stroke();
    ctx.globalAlpha = 1;
  },
};
