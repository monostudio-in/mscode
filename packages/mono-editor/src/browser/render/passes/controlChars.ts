import type { VisualLine } from '../../../common/viewModel/ViewLineProjection';
import type { FrameContext } from '../frameContext';

const ASCII_CONTROL_NAMES: readonly string[] = [
  'NUL', 'SOH', 'STX', 'ETX', 'EOT', 'ENQ', 'ACK', 'BEL',
  'BS',  'HT',  'LF',  'VT',  'FF',  'CR',  'SO',  'SI',
  'DLE', 'DC1', 'DC2', 'DC3', 'DC4', 'NAK', 'SYN', 'ETB',
  'CAN', 'EM',  'SUB', 'ESC', 'FS',  'GS',  'RS',  'US',
];

const UNICODE_CONTROL_LABELS: Readonly<Record<number, string>> = {
  0x007f: 'DEL',
  0x200b: 'ZWSP',
  0x200c: 'ZWNJ',
  0x200d: 'ZWJ',
  0x200e: 'LRM',
  0x200f: 'RLM',
  0x202a: 'LRE',
  0x202b: 'RLE',
  0x202c: 'PDF',
  0x202d: 'LRO',
  0x202e: 'RLO',
  0x2060: 'WJ',
  0x2066: 'LRI',
  0x2067: 'RLI',
  0x2068: 'FSI',
  0x2069: 'PDI',
  0xfeff: 'BOM',
};

/** Returns a short visual symbol/label if `code` is a renderable control character, else `null`. */
export function getControlCharacterLabel(code: number): string | null {
  if (code < 0x20) {
    if (code === 0x09 || code === 0x0a || code === 0x0d) return null;
    return ASCII_CONTROL_NAMES[code] ?? `x${code.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  if (code === 0x7f) return 'DEL';
  if (code >= 0x80 && code <= 0x9f) {
    return `x${code.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return UNICODE_CONTROL_LABELS[code] ?? null;
}

/**
 * Paints visible control-character markers over any ASCII/Unicode control characters
 * present in the visible segment when `editor.renderControlCharacters` is enabled.
 */
export function paintControlCharacters(
  ctx: CanvasRenderingContext2D,
  f: FrameContext,
  content: string,
  seg: VisualLine,
  y: number,
  lineHeight: number,
): void {
  const startIdx = Math.max(0, seg.startCol - 1);
  const endIdx = Math.min(content.length, seg.endCol - 1);
  let hasAny = false;
  for (let i = startIdx; i < endIdx; i++) {
    const code = content.charCodeAt(i);
    if (code < 0x20 || code >= 0x7f) {
      if (getControlCharacterLabel(code) !== null) {
        hasAny = true;
        break;
      }
    }
  }
  if (!hasAny) return;

  const { metrics, cssWidth, theme } = f.opts;
  const { charWidth, fontSize, fontFamily, gutterWidth } = metrics;
  const badgeFontSize = Math.max(8, Math.round(fontSize * 0.62));
  const bg = f.dark ? 'rgba(248, 113, 113, 0.22)' : 'rgba(220, 38, 38, 0.14)';
  const border = f.dark ? 'rgba(248, 113, 113, 0.55)' : 'rgba(220, 38, 38, 0.45)';
  const fg = f.dark ? '#fca5a5' : '#b91c1c';

  ctx.save();
  ctx.font = `600 ${badgeFontSize}px ${fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  for (let i = startIdx; i < endIdx; i++) {
    const code = content.charCodeAt(i);
    if (code >= 0x20 && code < 0x7f) continue;
    const label = getControlCharacterLabel(code);
    if (!label) continue;

    const x = f.segX(content, seg, i + 1);
    if (x > cssWidth || x + charWidth * 3 < gutterWidth) continue;

    const padX = 2;
    const boxW = Math.max(charWidth, Math.ceil(ctx.measureText(label).width) + padX * 2);
    const boxH = Math.max(10, Math.min(lineHeight - 4, badgeFontSize + 4));
    const boxY = Math.round(y + (lineHeight - boxH) / 2);

    ctx.fillStyle = bg;
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.fillRect(Math.round(x), boxY, boxW, boxH);
    ctx.strokeRect(Math.round(x) + 0.5, boxY + 0.5, boxW - 1, boxH - 1);
    ctx.fillStyle = fg || theme.foreground;
    ctx.fillText(label, Math.round(x) + boxW / 2, boxY + boxH / 2 + 0.5);
  }

  ctx.restore();
}
