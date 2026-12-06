// src/core/theme/editorCssVars.ts
//
// Mirrors live `editor.fontFamily` / size / weight, `workbench.fontWeight`,
// and `workbench.productIconWeight` onto document CSS variables so UI chrome
// and editor share clean, independently controllable typography weights.
//
// CSS variables (on :root):
//   --ms-editor-font-family
//   --ms-editor-font-size
//   --ms-editor-font-weight
//   --ms-app-font-weight
//   --ms-product-icon-weight

import { ensureBuiltinFontLoaded } from './builtinFonts';
import { applyTouchEffectSetting } from './touchEffects';

/** Canonical CSS custom-property names for editor & app typography */
export const EDITOR_CSS_VARS = {
  fontFamily: '--ms-editor-font-family',
  fontSize: '--ms-editor-font-size',
  fontWeight: '--ms-editor-font-weight',
  appFontWeight: '--ms-app-font-weight',
  productIconWeight: '--ms-product-icon-weight',
} as const;

/** Fallback stack when setting is empty (matches monacoOptions defaults) */
export const DEFAULT_EDITOR_FONT_FAMILY =
  "'Fira Code', 'Cascadia Code', Consolas, 'Courier New', monospace, 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji'";

const DEFAULT_FONT_SIZE = '13px';
const DEFAULT_FONT_WEIGHT = '500';
const DEFAULT_APP_FONT_WEIGHT = '500';
const DEFAULT_PRODUCT_ICON_WEIGHT = 'normal';

/**
 * Turn a user `editor.fontFamily` value into a safe CSS `font-family` list.
 * - Already-quoted or multi-family strings are left mostly intact
 * - Bare names like `Fira Code` become `'Fira Code', monospace`
 */
export function toCssFontFamily(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return DEFAULT_EDITOR_FONT_FAMILY;
  const s = raw.trim();
  // User already provided a stack (commas) or quoted name
  if (s.includes(',') || s.includes("'") || s.includes('"')) return s;
  // Single unquoted family with spaces → quote + monospace fallback
  if (/\s/.test(s)) return `'${s.replace(/'/g, '')}', monospace`;
  return `${s}, monospace`;
}

export function toCssFontSize(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) return `${raw}px`;
  if (typeof raw === 'string' && raw.trim()) {
    const t = raw.trim();
    if (/^\d+(\.\d+)?px$/.test(t)) return t;
    if (/^\d+(\.\d+)?$/.test(t)) return `${t}px`;
    return t;
  }
  return DEFAULT_FONT_SIZE;
}

export function toCssFontWeight(raw: unknown, fallback = DEFAULT_FONT_WEIGHT): string {
  if (raw === undefined || raw === null || raw === '') return fallback;
  return String(raw);
}

function clampNum(raw: unknown, fallback: number, min: number, max: number): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/**
 * Write editor, workbench typography, and global context menu settings onto `:root` (documentElement).
 * Safe to call often — updates editor vars, `--ms-app-font-weight`, `--ms-product-icon-weight`,
 * and `--ms-menu-*` tokens.
 */
export function applyEditorCssVars(settings: Record<string, unknown> | null | undefined): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const s = settings || {};

  // Ensure any selected built-in editor/terminal font stylesheet is loaded on demand
  ensureBuiltinFontLoaded(s['editor.fontFamily']);
  ensureBuiltinFontLoaded(s['terminal.integrated.fontFamily']);

  root.style.setProperty(
    EDITOR_CSS_VARS.fontFamily,
    toCssFontFamily(s['editor.fontFamily']),
  );
  root.style.setProperty(
    EDITOR_CSS_VARS.fontSize,
    toCssFontSize(s['editor.fontSize']),
  );
  root.style.setProperty(
    EDITOR_CSS_VARS.fontWeight,
    toCssFontWeight(s['editor.fontWeight'], DEFAULT_FONT_WEIGHT),
  );
  root.style.setProperty(
    EDITOR_CSS_VARS.appFontWeight,
    toCssFontWeight(s['workbench.fontWeight'], DEFAULT_APP_FONT_WEIGHT),
  );
  root.style.setProperty(
    EDITOR_CSS_VARS.productIconWeight,
    toCssFontWeight(s['workbench.productIconWeight'], DEFAULT_PRODUCT_ICON_WEIGHT),
  );

  // Global Context Menu (Mono Studio UI chrome — NOT Mono Editor canvas menu)
  const menuFontSize = clampNum(s['workbench.contextMenu.fontSize'], 13, 10, 22);
  const menuItemHeight = clampNum(s['workbench.contextMenu.itemHeight'], 40, 20, 56);
  const menuItemPadY = clampNum(s['workbench.contextMenu.itemPaddingY'], 4, 0, 20);
  const menuItemPadX = clampNum(s['workbench.contextMenu.itemPaddingX'], 12, 4, 32);
  const menuContainerPad = clampNum(s['workbench.contextMenu.containerPadding'], 4, 0, 20);
  const menuMinWidth = clampNum(s['workbench.contextMenu.minWidth'], 220, 140, 420);
  const menuMaxWidth = clampNum(s['workbench.contextMenu.maxWidth'], 340, Math.max(menuMinWidth, 180), 560);
  const menuRadius = clampNum(s['workbench.contextMenu.borderRadius'], 6, 0, 20);
  const menuAnim = String(s['workbench.contextMenu.animation'] ?? 'scale');
  const menuEnterMs = menuAnim === 'none' ? 0 : clampNum(s['workbench.contextMenu.animationDuration'], 180, 60, 500);
  const menuExitMs = menuAnim === 'none' ? 0 : Math.round(menuEnterMs * 0.65);

  root.style.setProperty('--ms-menu-font-size', `${menuFontSize}px`);
  root.style.setProperty('--ms-menu-item-height', `${menuItemHeight}px`);
  root.style.setProperty('--ms-menu-item-padding-y', `${menuItemPadY}px`);
  root.style.setProperty('--ms-menu-item-padding-x', `${menuItemPadX}px`);
  root.style.setProperty('--ms-menu-padding-y', `${menuContainerPad}px`);
  root.style.setProperty('--ms-menu-padding-x', `${Math.min(12, Math.floor(menuContainerPad / 2))}px`);
  root.style.setProperty('--ms-menu-min-width', `${menuMinWidth}px`);
  root.style.setProperty('--ms-menu-max-width', `${menuMaxWidth}px`);
  root.style.setProperty('--ms-menu-border-radius', `${menuRadius}px`);
  root.style.setProperty('--ms-menu-enter-ms', String(menuEnterMs));
  root.style.setProperty('--ms-menu-exit-ms', String(menuExitMs));

  // Centralized Android touch feedback variant for all workbench lists
  applyTouchEffectSetting(s['workbench.list.touchEffect']);
}

/**
 * Subscribe to settings store and keep CSS vars in sync.
 * Call once at app bootstrap (after settings store exists).
 */
export function bindEditorCssVarsToSettings(
  getSettings: () => Record<string, unknown>,
  subscribe: (listener: () => void) => () => void,
): () => void {
  const sync = () => applyEditorCssVars(getSettings());
  sync();
  return subscribe(sync);
}
