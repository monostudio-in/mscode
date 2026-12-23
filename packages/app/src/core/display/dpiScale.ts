// src/core/display/dpiScale.ts

export const DPI_SCALE_MIN = 60;
export const DPI_SCALE_MAX = 150;
export const DPI_SCALE_DEFAULT = 100;
export const DPI_SCALE_STEP = 5;

export function clampDpiScale(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return DPI_SCALE_DEFAULT;
  return Math.max(DPI_SCALE_MIN, Math.min(DPI_SCALE_MAX, Math.round(num)));
}

export function getDpiScaleFactor(value: unknown): number {
  return clampDpiScale(value) / 100;
}

export function applyDpiScaleToDocument(rawValue: unknown): number {
  const dpi = clampDpiScale(rawValue);
  if (typeof document === 'undefined') return dpi;
  const root = document.documentElement;
  const body = document.body;
  const rootStyle = root.style as CSSStyleDeclaration & { zoom?: string };
  const bodyStyle = body.style as CSSStyleDeclaration & { zoom?: string };

  // Keep zoom off <html> so viewport height/width clipping never leaves a blank band
  rootStyle.zoom = '';

  if (dpi === DPI_SCALE_DEFAULT) {
    root.style.removeProperty('--ms-dpi-scale');
    root.removeAttribute('data-dpi-scaled');
    body.removeAttribute('data-dpi-scaled');
    bodyStyle.zoom = '';
  } else {
    const factor = dpi / 100;
    root.style.setProperty('--ms-dpi-scale', String(factor));
    root.setAttribute('data-dpi-scaled', 'true');
    body.setAttribute('data-dpi-scaled', 'true');
    bodyStyle.zoom = String(factor);
  }
  return dpi;
}

export function readConfiguredDpiFactor(): number {
  if (typeof document === 'undefined') return 1;
  const raw = document.documentElement.style.getPropertyValue('--ms-dpi-scale').trim();
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export function readEffectiveElementScale(el?: HTMLElement | null): number {
  if (typeof document === 'undefined') return 1;
  if (el && el.offsetWidth > 0) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0) {
      const ratio = rect.width / el.offsetWidth;
      if (Number.isFinite(ratio) && ratio > 0.2 && ratio < 4) return ratio;
    }
  }
  return readConfiguredDpiFactor();
}

export interface ScaledRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  x: number;
  y: number;
}

export function getZoomedViewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1024, height: 768 };
  const factor = readConfiguredDpiFactor();
  return {
    width: (window.innerWidth || 0) / factor,
    height: (window.innerHeight || 0) / factor,
  };
}

export function clientPointToBodyCss(
  clientX: number,
  clientY: number,
  factor = readConfiguredDpiFactor(),
): { x: number; y: number } {
  const safe = Number.isFinite(factor) && factor > 0 ? factor : 1;
  return {
    x: clientX / safe,
    y: clientY / safe,
  };
}

export function visualRectToBodyCss(
  rect: { left: number; top: number; right?: number; bottom?: number; width: number; height: number },
  factor = readConfiguredDpiFactor(),
): ScaledRect {
  const safe = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const left = rect.left / safe;
  const top = rect.top / safe;
  const width = rect.width / safe;
  const height = rect.height / safe;
  const right = (rect.right ?? rect.left + rect.width) / safe;
  const bottom = (rect.bottom ?? rect.top + rect.height) / safe;
  return { left, top, right, bottom, width, height, x: left, y: top };
}

export function getZoomedClientRect(el: HTMLElement): ScaledRect {
  const rect = el.getBoundingClientRect();
  return visualRectToBodyCss(rect, readEffectiveElementScale(el));
}

export function getZoomedVisualViewport(): {
  offsetLeft: number;
  offsetTop: number;
  width: number;
  height: number;
} | null {
  if (typeof window === 'undefined' || !window.visualViewport) return null;
  const vv = window.visualViewport;
  const factor = readConfiguredDpiFactor();
  return {
    offsetLeft: vv.offsetLeft / factor,
    offsetTop: vv.offsetTop / factor,
    width: vv.width / factor,
    height: vv.height / factor,
  };
}

