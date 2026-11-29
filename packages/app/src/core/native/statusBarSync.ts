// src/core/native/statusBarSync.ts
//
// Android system status bar ↔ IDE theme.
//
// Colors (from computed CSS on :root / body):
//   --ms-statusbar-bg    → fallback --ms-bg-side
//   --ms-statusbar-text  → fallback --ms-text-main
//
// Native path: MsStatusBar Capacitor plugin → MainActivity.setStatusBarFromHex

import { Capacitor, registerPlugin } from '@capacitor/core';

interface MsStatusBarPlugin {
  setStatusBar(options: { color: string; lightIcons: boolean }): Promise<void>;
  setBackgroundColor?(options: { color: string }): Promise<void>;
  setStyle?(options: { style: 'DARK' | 'LIGHT' }): Promise<void>;
}

const MsStatusBar = registerPlugin<MsStatusBarPlugin>('MsStatusBar');

const FALLBACK_BG = '#252526';
const FALLBACK_FG = '#cccccc';

function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

function toHexColor(raw: string, fallback: string): string {
  const s = (raw || '').trim();
  if (!s) return fallback;

  if (s.startsWith('#')) {
    if (s.length === 4) {
      const r = s[1], g = s[2], b = s[3];
      return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    if (s.length >= 7) return s.slice(0, 7).toLowerCase();
  }

  const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) {
    const h = (n: string) =>
      Math.max(0, Math.min(255, parseInt(n, 10)))
        .toString(16)
        .padStart(2, '0');
    return `#${h(m[1])}${h(m[2])}${h(m[3])}`;
  }

  return fallback;
}

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return 0.2;
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** Prefer :root, then body (themeService / MainLayout may set either). */
function readCssVar(name: string): string {
  if (typeof document === 'undefined') return '';
  const fromRoot = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (fromRoot) return fromRoot;
  if (document.body) {
    return getComputedStyle(document.body).getPropertyValue(name).trim();
  }
  return '';
}

/** Resolve nested `var(--foo, fallback)` strings so theme.css aliases evaluate to real colors. */
function resolveCssVarValue(raw: string, depth = 0): string {
  const s = (raw || '').trim();
  if (!s || depth > 6) return s;
  const match = s.match(/^var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)$/);
  if (!match) return s;
  const referenced = readCssVar(match[1]!);
  if (referenced) return resolveCssVarValue(referenced, depth + 1);
  if (match[2]) return resolveCssVarValue(match[2], depth + 1);
  return '';
}

export function resolveStatusBarThemeColors(): {
  bg: string;
  text: string;
  darkChrome: boolean;
} {
  const bgRaw =
    resolveCssVarValue(readCssVar('--ms-statusbar-bg')) ||
    resolveCssVarValue(readCssVar('--ms-bg-side')) ||
    FALLBACK_BG;
  const textRaw =
    resolveCssVarValue(readCssVar('--ms-statusbar-text')) ||
    resolveCssVarValue(readCssVar('--ms-text-main')) ||
    FALLBACK_FG;

  const bg = toHexColor(bgRaw, FALLBACK_BG);
  const text = toHexColor(textRaw, FALLBACK_FG);
  // Light text / dark bg → white system icons (lightIcons=false)
  const darkChrome = luminance(text) > 0.45 || luminance(bg) < 0.55;

  return { bg, text, darkChrome };
}

export async function syncNativeStatusBar(
  backgroundHex: string = FALLBACK_BG,
  darkChrome: boolean = true,
): Promise<void> {
  if (!isNativeAndroid()) {
    return;
  }

  const color = toHexColor(backgroundHex, FALLBACK_BG);
  const lightIcons = !darkChrome;

  // 1) Our native plugin → MainActivity
  try {
    await MsStatusBar.setStatusBar({ color, lightIcons });
    return;
  } catch (e) {
    console.warn('[statusBarSync] MsStatusBar.setStatusBar failed', e);
  }

  // 2) Fallback only if MsStatusBar is unavailable
  try {
    const mod = await import('@capacitor/status-bar').catch(() => null);
    if (mod?.StatusBar) {
      try {
        await mod.StatusBar.setOverlaysWebView({ overlay: false });
      } catch { /* older plugin */ }
      await mod.StatusBar.setBackgroundColor({ color });
      await mod.StatusBar.setStyle({
        style: darkChrome ? mod.Style.Dark : mod.Style.Light,
      });
    }
  } catch {
    /* ignore missing optional @capacitor/status-bar plugin */
  }
}

export function syncStatusBarFromCss(): void {
  if (typeof document === 'undefined') return;
  const { bg, darkChrome } = resolveStatusBarThemeColors();
  void syncNativeStatusBar(bg, darkChrome);
}

let _timer: ReturnType<typeof setTimeout> | null = null;
export function scheduleStatusBarSync(delayMs = 50): void {
  if (_timer) clearTimeout(_timer);
  _timer = setTimeout(() => {
    _timer = null;
    syncStatusBarFromCss();
  }, delayMs);
}

export function initNativeStatusBar(): void {
  syncStatusBarFromCss();
  scheduleStatusBarSync(100);
  scheduleStatusBarSync(400);
}

/**
 * Watch theme switches on <html> AND <body>, plus ms-theme-changed events.
 */
export function watchThemeStatusBar(): () => void {
  if (typeof document === 'undefined') return () => {};

  const observe = (el: Element | null) => {
    if (!el) return null;
    const mo = new MutationObserver(() => syncStatusBarFromCss());
    mo.observe(el, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    });
    return mo;
  };

  const moRoot = observe(document.documentElement);
  const moBody = observe(document.body);

  const onThemeEvent = () => syncStatusBarFromCss();
  document.addEventListener('ms-theme-changed', onThemeEvent);
  window.addEventListener('ms-theme-changed', onThemeEvent);

  const onVis = () => {
    if (document.visibilityState === 'visible') scheduleStatusBarSync(80);
  };
  document.addEventListener('visibilitychange', onVis);

  syncStatusBarFromCss();

  return () => {
    moRoot?.disconnect();
    moBody?.disconnect();
    document.removeEventListener('ms-theme-changed', onThemeEvent);
    window.removeEventListener('ms-theme-changed', onThemeEvent);
    document.removeEventListener('visibilitychange', onVis);
    if (_timer) clearTimeout(_timer);
  };
}

/** Call when workbench.theme / themeService.applyTheme completes. */
export function notifyThemeChanged(): void {
  syncStatusBarFromCss();
  try {
    document.dispatchEvent(new CustomEvent('ms-theme-changed'));
  } catch {
    /* ignore */
  }
  scheduleStatusBarSync(60);
}
