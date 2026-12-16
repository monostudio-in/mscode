import type { FrameContext, RenderPass } from '../frameContext';
import { paintBracketPairGuides } from './bracketGuidesPass';

/**
 * Paints editor background, gutter backdrop, active-line highlights, fold highlights,
 * vertical rulers, indentation guides, and bracket pair guides.
 */
export const backgroundPass: RenderPass = {
  name: 'background',
  paint(ctx: CanvasRenderingContext2D, f: FrameContext): void {
    const {
      cssWidth,
      cssHeight,
      metrics,
      theme,
      showLineNumbers,
      glyphMargin,
      indentGuides,
      rulers,
      folding,
      foldingHighlight = true,
      renderLineHighlight = 'line',
      lineHighlightStyle = 'background',
    } = f.opts;
    const { lineHeight, gutterWidth, charWidth } = metrics;

    ctx.fillStyle = theme.background;
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    if (showLineNumbers || glyphMargin) {
      ctx.fillStyle = theme.gutterBackground;
      ctx.fillRect(0, 0, gutterWidth, cssHeight);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(f.contentLeft, 0, Math.max(0, cssWidth - f.contentLeft), cssHeight);
    ctx.clip();

    const highlightLine = renderLineHighlight === 'line' || renderLineHighlight === 'all';
    const lineHighlightBorder =
      theme.lineHighlightBorder ??
      (f.dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.14)');
    const foldTint =
      theme.foldBackground ?? (f.dark ? 'rgba(56, 139, 253, 0.11)' : 'rgba(59, 130, 246, 0.09)');

    const visRange = f.opts.visibleLineRange;
    for (let row = f.firstRow; row <= f.lastRow; row++) {
      const y = f.rowTopY(row);
      if (y + lineHeight < 0 || y > cssHeight) continue;
      const seg = f.getVisualLine(row);
      const line = seg.modelLine;
      if (visRange && (line < visRange.startLineNumber || line > visRange.endLineNumber)) continue;

      if (folding?.enabled && foldingHighlight && folding.isCollapsed(line)) {
        ctx.fillStyle = foldTint;
        ctx.fillRect(f.contentLeft, y, cssWidth - f.contentLeft, lineHeight);
      }

      if (highlightLine && f.orderedSelections.some((os) => os.caretLine === line)) {
        if (lineHighlightStyle === 'border') {
          ctx.strokeStyle = lineHighlightBorder;
          ctx.lineWidth = 1;
          const topY = Math.floor(y) + 0.5;
          const botY = Math.floor(y + lineHeight) - 0.5;
          ctx.beginPath();
          ctx.moveTo(f.contentLeft, topY);
          ctx.lineTo(cssWidth, topY);
          ctx.moveTo(f.contentLeft, botY);
          ctx.lineTo(cssWidth, botY);
          ctx.stroke();
        } else {
          ctx.fillStyle = theme.lineHighlight;
          ctx.fillRect(f.contentLeft, y, cssWidth - f.contentLeft, lineHeight);
        }
      }

      if (indentGuides && indentGuides.show && seg.isFirstSegment) {
        const levelCount = indentGuides.info.levels.get(line) ?? 0;
        const unitPx = Math.max(1, indentGuides.tabSize) * charWidth;
        for (let lvl = 1; lvl <= levelCount; lvl++) {
          const gx = Math.floor(f.textX0 + (lvl - 1) * unitPx) + 0.5;
          if (gx < f.contentLeft || gx > cssWidth) continue;
          const isActive =
            indentGuides.highlightActive &&
            lvl === indentGuides.info.activeLevel &&
            line >= indentGuides.info.activeStartLine &&
            line <= indentGuides.info.activeEndLine;
          ctx.strokeStyle = isActive
            ? (f.dark ? 'rgba(203, 213, 225, 0.42)' : 'rgba(51, 65, 85, 0.40)')
            : (f.dark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.11)');
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(gx, y);
          ctx.lineTo(gx, y + lineHeight);
          ctx.stroke();
        }
      }
    }

    // Colorized bracket pair vertical & horizontal guides
    paintBracketPairGuides(ctx, f);

    // Vertical column rulers (e.g. [80, 120])
    if (rulers && rulers.length) {
      ctx.strokeStyle = f.dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.12)';
      ctx.lineWidth = 1;
      for (const col of rulers) {
        if (col <= 0) continue;
        const rx = Math.floor(f.textX0 + col * charWidth) + 0.5;
        if (rx < f.contentLeft || rx > cssWidth) continue;
        ctx.beginPath();
        ctx.moveTo(rx, 0);
        ctx.lineTo(rx, cssHeight);
        ctx.stroke();
      }
    }

    ctx.restore();
  },
};
