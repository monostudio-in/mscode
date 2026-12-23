// src/ui/components/ColorPicker/ColorPicker.tsx
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './ColorPicker.css';
import { getZoomedClientRect, getZoomedViewportSize } from '@/core/display/dpiScale';

export type ColorFormat = 'hex' | 'rgb' | 'hsl';

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface HsvColor {
  h: number;
  s: number;
  v: number;
  a: number;
}

export interface ColorPickerProps {
  /** Current color string (Hex, RGB/RGBA, or HSL/HSLA). */
  value: string;
  /** Called live whenever the color or format changes. */
  onChange: (value: string, rgba?: RgbaColor, format?: ColorFormat) => void;
  /** Render the palette directly inline instead of a swatch trigger + popover. */
  inline?: boolean;
  /** Show the vertical alpha/opacity slider (default: true). */
  showAlpha?: boolean;
  /** Allow clicking the header bar to cycle Hex / RGB / HSL formats (default: true). */
  allowFormatSwitch?: boolean;
  /** Fallback color used when `value` is empty or unparseable. */
  fallbackColor?: string;
  /** Optional accessible label for the swatch button. */
  ariaLabel?: string;
  /** Disable interactions. */
  disabled?: boolean;
  /** Optional callback when popover closes. */
  onClose?: () => void;
}

const FORMAT_CYCLE: readonly ColorFormat[] = ['hex', 'rgb', 'hsl'];
const SV_W = 192;
const SV_H = 152;
const BAR_W = 16;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function toHexByte(n: number): string {
  return clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
}

export function rgbaToHsv(c: RgbaColor): HsvColor {
  const r = clamp(c.r, 0, 255) / 255;
  const g = clamp(c.g, 0, 255) / 255;
  const b = clamp(c.b, 0, 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max, a: clamp(c.a, 0, 1) };
}

export function hsvToRgba(h: number, s: number, v: number, a = 1): RgbaColor {
  const hh = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = v - c;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hh < 60) [r1, g1, b1] = [c, x, 0];
  else if (hh < 120) [r1, g1, b1] = [x, c, 0];
  else if (hh < 180) [r1, g1, b1] = [0, c, x];
  else if (hh < 240) [r1, g1, b1] = [0, x, c];
  else if (hh < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
    a: clamp(a, 0, 1),
  };
}

function hslToRgba(h: number, sPct: number, lPct: number, a = 1): RgbaColor {
  const s = clamp(sPct, 0, 100) / 100;
  const l = clamp(lPct, 0, 100) / 100;
  const hh = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hh < 60) [r1, g1, b1] = [c, x, 0];
  else if (hh < 120) [r1, g1, b1] = [x, c, 0];
  else if (hh < 180) [r1, g1, b1] = [0, c, x];
  else if (hh < 240) [r1, g1, b1] = [0, x, c];
  else if (hh < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
    a: clamp(a, 0, 1),
  };
}

function rgbaToHsl(c: RgbaColor): { h: number; s: number; l: number } {
  const r = clamp(c.r, 0, 255) / 255;
  const g = clamp(c.g, 0, 255) / 255;
  const b = clamp(c.b, 0, 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function parseColorString(raw: string): { rgba: RgbaColor; format: ColorFormat } | null {
  const s = (raw || '').trim();
  if (!s) return null;

  const hex = s.match(/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return { rgba: { r, g, b, a }, format: 'hex' };
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { rgba: { r, g, b, a }, format: 'hex' };
  }

  const rgb = s.match(
    /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/i,
  );
  if (rgb) {
    const r = clamp(Number(rgb[1]), 0, 255);
    const g = clamp(Number(rgb[2]), 0, 255);
    const b = clamp(Number(rgb[3]), 0, 255);
    let a = 1;
    if (rgb[4] !== undefined) {
      a = rgb[4].endsWith('%') ? clamp(parseFloat(rgb[4]) / 100, 0, 1) : clamp(parseFloat(rgb[4]), 0, 1);
    }
    return { rgba: { r, g, b, a }, format: 'rgb' };
  }

  const hsl = s.match(
    /^hsla?\(\s*([0-9.]+)(?:deg)?\s*[,\s]\s*([0-9.]+)%\s*[,\s]\s*([0-9.]+)%(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/i,
  );
  if (hsl) {
    let a = 1;
    if (hsl[4] !== undefined) {
      a = hsl[4].endsWith('%') ? clamp(parseFloat(hsl[4]) / 100, 0, 1) : clamp(parseFloat(hsl[4]), 0, 1);
    }
    return {
      rgba: hslToRgba(parseFloat(hsl[1]), parseFloat(hsl[2]), parseFloat(hsl[3]), a),
      format: 'hsl',
    };
  }

  return null;
}

export function formatColor(c: RgbaColor, format: ColorFormat, includeAlpha = true): string {
  const alpha = includeAlpha ? clamp(Number(c.a.toFixed(2)), 0, 1) : 1;
  const hasAlpha = alpha < 0.995;

  if (format === 'rgb') {
    return hasAlpha
      ? `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`
      : `rgb(${c.r}, ${c.g}, ${c.b})`;
  }
  if (format === 'hsl') {
    const { h, s, l } = rgbaToHsl(c);
    return hasAlpha ? `hsla(${h}, ${s}%, ${l}%, ${alpha})` : `hsl(${h}, ${s}%, ${l}%)`;
  }
  const base = `#${toHexByte(c.r)}${toHexByte(c.g)}${toHexByte(c.b)}`;
  return hasAlpha ? `${base}${toHexByte(Math.round(alpha * 255))}` : base;
}

function rgbaToCss(c: RgbaColor): string {
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${clamp(c.a, 0, 1)})`;
}

function contrastTextColor(c: RgbaColor): string {
  const bg = 128;
  const r = c.r * c.a + bg * (1 - c.a);
  const g = c.g * c.a + bg * (1 - c.a);
  const b = c.b * c.a + bg * (1 - c.a);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.58 ? '#111111' : '#ffffff';
}

interface PalettePanelProps {
  hsv: HsvColor;
  format: ColorFormat;
  showAlpha: boolean;
  allowFormatSwitch: boolean;
  onUpdateHsv: (next: HsvColor) => void;
  onCycleFormat: () => void;
}

const ColorPaletteSurface: React.FC<PalettePanelProps> = ({
  hsv,
  format,
  showAlpha,
  allowFormatSwitch,
  onUpdateHsv,
  onCycleFormat,
}) => {
  const svCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const alphaCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hueCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const rgba = hsvToRgba(hsv.h, hsv.s, hsv.v, showAlpha ? hsv.a : 1);
  const formatted = formatColor(rgba, format, showAlpha);

  // Draw static rainbow hue strip once
  useEffect(() => {
    const canvas = hueCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, '#ff0000');
    grad.addColorStop(1 / 6, '#ffff00');
    grad.addColorStop(2 / 6, '#00ff00');
    grad.addColorStop(3 / 6, '#00ffff');
    grad.addColorStop(4 / 6, '#0000ff');
    grad.addColorStop(5 / 6, '#ff00ff');
    grad.addColorStop(1, '#ff0000');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }, []);

  // Redraw 2D Saturation/Value & Alpha canvases when hue / color updates
  useEffect(() => {
    const svCanvas = svCanvasRef.current;
    if (svCanvas) {
      const ctx = svCanvas.getContext('2d');
      if (ctx) {
        const pureHue = hsvToRgba(hsv.h, 1, 1, 1);
        ctx.fillStyle = rgbaToCss(pureHue);
        ctx.fillRect(0, 0, SV_W, SV_H);

        const whiteGrad = ctx.createLinearGradient(0, 0, SV_W, 0);
        whiteGrad.addColorStop(0, '#ffffff');
        whiteGrad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = whiteGrad;
        ctx.fillRect(0, 0, SV_W, SV_H);

        const blackGrad = ctx.createLinearGradient(0, 0, 0, SV_H);
        blackGrad.addColorStop(0, 'rgba(0,0,0,0)');
        blackGrad.addColorStop(1, '#000000');
        ctx.fillStyle = blackGrad;
        ctx.fillRect(0, 0, SV_W, SV_H);
      }
    }

    const alphaCanvas = alphaCanvasRef.current;
    if (alphaCanvas && showAlpha) {
      const ctx = alphaCanvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, BAR_W, SV_H);
        const aGrad = ctx.createLinearGradient(0, 0, 0, SV_H);
        aGrad.addColorStop(0, `rgba(${rgba.r},${rgba.g},${rgba.b},1)`);
        aGrad.addColorStop(1, `rgba(${rgba.r},${rgba.g},${rgba.b},0)`);
        ctx.fillStyle = aGrad;
        ctx.fillRect(0, 0, BAR_W, SV_H);
      }
    }
  }, [hsv.h, rgba.r, rgba.g, rgba.b, showAlpha]);

  const startDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    apply: (nx: number, ny: number) => void,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const update = (clientX: number, clientY: number) => {
      const r = target.getBoundingClientRect();
      const nx = clamp((clientX - r.left) / Math.max(1, r.width), 0, 1);
      const ny = clamp((clientY - r.top) / Math.max(1, r.height), 0, 1);
      apply(nx, ny);
    };
    update(e.clientX, e.clientY);

    const onMove = (ev: PointerEvent) => {
      ev.preventDefault();
      update(ev.clientX, ev.clientY);
    };
    const onUp = (ev: PointerEvent) => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      try {
        target.releasePointerCapture(ev.pointerId);
      } catch {
        /* ignore */
      }
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  return (
    <div
      className="ms-color-picker-panel"
      role="dialog"
      aria-label="Color Picker"
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="ms-color-picker-header-wrap">
        <button
          type="button"
          className="ms-color-picker-header-btn"
          style={{
            background: rgbaToCss(rgba),
            color: contrastTextColor(rgba),
            cursor: allowFormatSwitch ? 'pointer' : 'default',
          }}
          title={allowFormatSwitch ? 'Click to switch color format (Hex / RGB / HSL)' : formatted}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (allowFormatSwitch) onCycleFormat();
          }}
        >
          {formatted}
        </button>
      </div>

      <div className="ms-color-picker-body">
        <div
          className="ms-color-picker-sv"
          style={{ width: SV_W, height: SV_H }}
          onPointerDown={(e) =>
            startDrag(e, (nx, ny) => onUpdateHsv({ ...hsv, s: nx, v: 1 - ny }))
          }
        >
          <canvas ref={svCanvasRef} width={SV_W} height={SV_H} />
          <div
            className="ms-color-picker-sv-knob"
            style={{
              left: `${Math.round(hsv.s * SV_W)}px`,
              top: `${Math.round((1 - hsv.v) * SV_H)}px`,
            }}
          />
        </div>

        {showAlpha && (
          <div
            className="ms-color-picker-bar ms-color-picker-alpha"
            style={{ width: BAR_W, height: SV_H }}
            onPointerDown={(e) =>
              startDrag(e, (_nx, ny) =>
                onUpdateHsv({ ...hsv, a: Number((1 - ny).toFixed(2)) }),
              )
            }
          >
            <canvas ref={alphaCanvasRef} width={BAR_W} height={SV_H} />
            <div
              className="ms-color-picker-bar-knob"
              style={{ top: `${Math.round((1 - hsv.a) * SV_H)}px` }}
            />
          </div>
        )}

        <div
          className="ms-color-picker-bar ms-color-picker-hue"
          style={{ width: BAR_W, height: SV_H }}
          onPointerDown={(e) =>
            startDrag(e, (_nx, ny) =>
              onUpdateHsv({ ...hsv, h: Math.min(359.9, ny * 360) }),
            )
          }
        >
          <canvas ref={hueCanvasRef} width={BAR_W} height={SV_H} />
          <div
            className="ms-color-picker-bar-knob"
            style={{ top: `${Math.round((hsv.h / 360) * SV_H)}px` }}
          />
        </div>
      </div>
    </div>
  );
};

/**
 * Shared MS Code Color Palette matching Mono Editor's ColorPickerWidget.
 * Used across Settings and exposed to extensions via `mscode.ui.components.ColorPicker`.
 */
export const ColorPicker: React.FC<ColorPickerProps> = ({
  value,
  onChange,
  inline = false,
  showAlpha = true,
  allowFormatSwitch = true,
  fallbackColor = '#007acc',
  ariaLabel = 'Choose color',
  disabled = false,
  onClose,
}) => {
  const initialParsed = parseColorString(value) ?? parseColorString(fallbackColor) ?? {
    rgba: { r: 0, g: 122, b: 204, a: 1 },
    format: 'hex' as ColorFormat,
  };

  const [hsv, setHsv] = useState<HsvColor>(() => rgbaToHsv(initialParsed.rgba));
  const [format, setFormat] = useState<ColorFormat>(initialParsed.format);
  const [isOpen, setIsOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{ left: number; top: number }>({ left: 8, top: 8 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const lastEmittedRef = useRef<string>(value);

  // Sync external value edits (e.g. typing in adjacent InputBox)
  useEffect(() => {
    if (value === lastEmittedRef.current) return;
    const parsed = parseColorString(value);
    if (parsed) {
      setHsv(rgbaToHsv(parsed.rgba));
      setFormat(parsed.format);
    }
  }, [value]);

  const emitColor = useCallback(
    (nextHsv: HsvColor, nextFormat: ColorFormat) => {
      const rgba = hsvToRgba(nextHsv.h, nextHsv.s, nextHsv.v, showAlpha ? nextHsv.a : 1);
      const formatted = formatColor(rgba, nextFormat, showAlpha);
      lastEmittedRef.current = formatted;
      onChange(formatted, rgba, nextFormat);
    },
    [onChange, showAlpha],
  );

  const handleUpdateHsv = useCallback(
    (nextHsv: HsvColor) => {
      setHsv(nextHsv);
      emitColor(nextHsv, format);
    },
    [emitColor, format],
  );

  const handleCycleFormat = useCallback(() => {
    const idx = FORMAT_CYCLE.indexOf(format);
    const nextFormat = FORMAT_CYCLE[(idx + 1) % FORMAT_CYCLE.length]!;
    setFormat(nextFormat);
    emitColor(hsv, nextFormat);
  }, [emitColor, format, hsv]);

  const closePopover = useCallback(() => {
    setIsOpen(false);
    onClose?.();
  }, [onClose]);

  useLayoutEffect(() => {
    if (!isOpen || inline || !triggerRef.current) return;
    const rect = getZoomedClientRect(triggerRef.current);
    const viewport = getZoomedViewportSize();
    const popW = showAlpha ? 260 : 236;
    const popH = 204;
    const vw = viewport.width || 640;
    const vh = viewport.height || 480;

    let left = clamp(rect.left, 8, Math.max(8, vw - popW - 8));
    let top = rect.bottom + 6;
    if (top + popH > vh - 8 && rect.top - popH - 6 >= 8) {
      top = rect.top - popH - 6;
    } else if (top + popH > vh - 8) {
      top = Math.max(8, vh - popH - 8);
    }
    setPopoverPos({ left: Math.round(left), top: Math.round(top) });
  }, [isOpen, inline, showAlpha]);

  useEffect(() => {
    if (!isOpen || inline) return;
    const onPointerDown = (e: Event) => {
      const target = e.target as Node | null;
      if (target && (popoverRef.current?.contains(target) || triggerRef.current?.contains(target))) {
        return;
      }
      closePopover();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePopover();
      }
    };
    const timer = setTimeout(() => {
      document.addEventListener('pointerdown', onPointerDown, true);
      document.addEventListener('keydown', onKeyDown, true);
    }, 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isOpen, inline, closePopover]);

  if (inline) {
    return (
      <ColorPaletteSurface
        hsv={hsv}
        format={format}
        showAlpha={showAlpha}
        allowFormatSwitch={allowFormatSwitch}
        onUpdateHsv={handleUpdateHsv}
        onCycleFormat={handleCycleFormat}
      />
    );
  }

  const previewRgba = hsvToRgba(hsv.h, hsv.s, hsv.v, showAlpha ? hsv.a : 1);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="ms-color-picker-swatch-btn"
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        disabled={disabled}
        title={formatColor(previewRgba, format, showAlpha)}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!disabled) setIsOpen((v) => !v);
        }}
      >
        <span
          className="ms-color-picker-swatch-fill"
          style={{ backgroundColor: rgbaToCss(previewRgba) }}
        />
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            className="ms-color-picker-popover"
            style={{ left: popoverPos.left, top: popoverPos.top }}
          >
            <ColorPaletteSurface
              hsv={hsv}
              format={format}
              showAlpha={showAlpha}
              allowFormatSwitch={allowFormatSwitch}
              onUpdateHsv={handleUpdateHsv}
              onCycleFormat={handleCycleFormat}
            />
          </div>,
          document.body,
        )}
    </>
  );
};
