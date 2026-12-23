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
