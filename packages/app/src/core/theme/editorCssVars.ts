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

export type ContextMenuStylePreset = 'android-material' | 'mono-compact' | 'mono-tablet';

export interface ContextMenuPresetMetrics {
  style: ContextMenuStylePreset;
  fontSize: number;
  iconSize: number;
  iconGap: number;
  itemHeight: number;
  itemPaddingY: number;
  itemPaddingX: number;
  containerPadding: number;
  itemGap: number;
  minWidth: number;
  maxWidth: number;
  borderRadius: number;
  itemRadius: number;
}

const MENU_STYLE_PRESETS: Record<ContextMenuStylePreset, Omit<ContextMenuPresetMetrics, 'style'>> = {
  'mono-compact': {
    fontSize: 13,
    iconSize: 15,
    iconGap: 6,
    itemHeight: 40,
    itemPaddingY: 4,
    itemPaddingX: 12,
    containerPadding: 4,
    itemGap: 0,
    minWidth: 220,
    maxWidth: 340,
    borderRadius: 6,
    itemRadius: 3,
  },
  'android-material': {
    fontSize: 14,
    iconSize: 20,
    iconGap: 14,
    itemHeight: 48,
    itemPaddingY: 8,
    itemPaddingX: 16,
    containerPadding: 8,
    itemGap: 2,
    minWidth: 232,
    maxWidth: 340,
    borderRadius: 16,
    itemRadius: 12,
  },
  'mono-tablet': {
    fontSize: 14,
    iconSize: 17,
    iconGap: 10,
    itemHeight: 44,
    itemPaddingY: 6,
    itemPaddingX: 14,
    containerPadding: 6,
    itemGap: 2,
    minWidth: 256,
    maxWidth: 380,
    borderRadius: 10,
    itemRadius: 7,
  },
};

export function normalizeContextMenuStyle(raw: unknown): ContextMenuStylePreset {
  if (raw === 'android-material' || raw === 'mono-tablet' || raw === 'mono-compact') {
    return raw;
  }
  return 'mono-compact';
}

export function resolveContextMenuMetrics(
  settings: Record<string, unknown> | null | undefined,
  overriddenKeys?: ReadonlySet<string>,
): ContextMenuPresetMetrics {
  const s = settings || {};
  const style = normalizeContextMenuStyle(s['workbench.contextMenu.style']);
  const preset = MENU_STYLE_PRESETS[style];
  const pick = (key: string, presetVal: number, min: number, max: number) => {
    const useSetting = !overriddenKeys || overriddenKeys.has(key) || style === 'mono-compact';
    return clampNum(useSetting ? s[key] : presetVal, presetVal, min, max);
  };

  const fontSize = pick('workbench.contextMenu.fontSize', preset.fontSize, 10, 22);
  const itemHeight = pick('workbench.contextMenu.itemHeight', preset.itemHeight, 20, 56);
  const itemPaddingY = pick('workbench.contextMenu.itemPaddingY', preset.itemPaddingY, 0, 20);
  const itemPaddingX = pick('workbench.contextMenu.itemPaddingX', preset.itemPaddingX, 4, 32);
  const containerPadding = pick('workbench.contextMenu.containerPadding', preset.containerPadding, 0, 20);
  const minWidth = pick('workbench.contextMenu.minWidth', preset.minWidth, 140, 420);
  const maxWidth = clampNum(
    !overriddenKeys || overriddenKeys.has('workbench.contextMenu.maxWidth') || style === 'mono-compact'
      ? s['workbench.contextMenu.maxWidth']
      : preset.maxWidth,
    preset.maxWidth,
    Math.max(minWidth, 180),
    560,
  );
  const borderRadius = pick('workbench.contextMenu.borderRadius', preset.borderRadius, 0, 20);
  const iconSize =
    !overriddenKeys || overriddenKeys.has('workbench.contextMenu.fontSize') || style === 'mono-compact'
      ? Math.max(12, Math.min(22, Math.round(fontSize * (style === 'android-material' ? 1.35 : 1.08))))
      : preset.iconSize;
  const itemRadius =
    !overriddenKeys || overriddenKeys.has('workbench.contextMenu.borderRadius') || style === 'mono-compact'
      ? Math.max(0, borderRadius - (style === 'android-material' ? 4 : 3))
      : preset.itemRadius;

  return {
    style,
    fontSize,
    iconSize,
    iconGap: preset.iconGap,
    itemHeight,
    itemPaddingY,
    itemPaddingX,
    containerPadding,
    itemGap: preset.itemGap,
    minWidth,
    maxWidth,
    borderRadius,
    itemRadius,
  };
}

/**
 * Write editor, workbench typography, and global context menu settings onto `:root` (documentElement).
 * Safe to call often — updates editor vars, `--ms-app-font-weight`, `--ms-product-icon-weight`,
 * and `--ms-menu-*` tokens.
 */
export function applyEditorCssVars(
  settings: Record<string, unknown> | null | undefined,
  overriddenKeys?: ReadonlySet<string>,
): void {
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
  const menu = resolveContextMenuMetrics(s, overriddenKeys);
  const menuAnim = String(s['workbench.contextMenu.animation'] ?? 'spring');
  const menuEnterMs = menuAnim === 'none' ? 0 : clampNum(s['workbench.contextMenu.animationDuration'], 180, 60, 500);
  const menuExitMs = menuAnim === 'none' ? 0 : Math.round(menuEnterMs * 0.65);

  root.setAttribute('data-menu-style', menu.style);
  root.style.setProperty('--ms-menu-font-size', `${menu.fontSize}px`);
  root.style.setProperty('--ms-menu-icon-size', `${menu.iconSize}px`);
  root.style.setProperty('--ms-menu-icon-gap', `${menu.iconGap}px`);
  root.style.setProperty('--ms-menu-item-height', `${menu.itemHeight}px`);
  root.style.setProperty('--ms-menu-item-padding-y', `${menu.itemPaddingY}px`);
  root.style.setProperty('--ms-menu-item-padding-x', `${menu.itemPaddingX}px`);
  root.style.setProperty('--ms-menu-padding-y', `${menu.containerPadding}px`);
  root.style.setProperty('--ms-menu-padding-x', `${Math.min(12, Math.floor(menu.containerPadding / 2))}px`);
  root.style.setProperty('--ms-menu-item-gap', `${menu.itemGap}px`);
  root.style.setProperty('--ms-menu-min-width', `${menu.minWidth}px`);
  root.style.setProperty('--ms-menu-max-width', `${menu.maxWidth}px`);
  root.style.setProperty('--ms-menu-border-radius', `${menu.borderRadius}px`);
  root.style.setProperty('--ms-menu-item-radius', `${menu.itemRadius}px`);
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
