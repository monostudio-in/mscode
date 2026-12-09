export type SplashThemeMode = 'auto' | 'dark' | 'light';
export type ResolvedSplashTheme = 'dark' | 'light';

export interface SplashSurfaceTokens {
  theme: ResolvedSplashTheme;
  background: string;
  foreground: string;
  mutedForeground: string;
  trackBackground: string;
  accent: string;
}

const KNOWN_LIGHT_THEME_IDS = new Set([
  'mscode-light',
  'vs',
  'light',
  'github-light',
  'solarized-light',
  'quiet-light',
  'ayu-light',
  'one-light',
  'catppuccin-latte',
]);

function parseHexOrRgbLuminance(colorValue: string): number | null {
  const value = colorValue.trim();
  if (!value) return null;

  if (value.startsWith('#')) {
    let hex = value.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      hex = hex
        .slice(0, 3)
        .split('')
        .map((c) => c + c)
        .join('');
    }
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16) / 255;
      const g = parseInt(hex.slice(2, 4), 16) / 255;
      const b = parseInt(hex.slice(4, 6), 16) / 255;
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
    }
  }

  const rgbMatch = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]) / 255;
    const g = Number(rgbMatch[2]) / 255;
    const b = Number(rgbMatch[3]) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  return null;
}

function readStoredThemeHint(): string | null {
  if (typeof window === 'undefined') return null;

  try {
    const directKeys = ['workbench.theme', 'mscode.theme', 'mscode-theme', 'theme'];
    for (const key of directKeys) {
      const val = window.localStorage.getItem(key);
      if (val) return val;
    }

    const settingsRaw =
      window.localStorage.getItem('mscode_user_settings') ??
      window.localStorage.getItem('user-settings') ??
      window.localStorage.getItem('settings');
    if (settingsRaw) {
      const match = settingsRaw.match(/"workbench\.theme"\s*:\s*"([^"]+)"/);
      if (match?.[1]) return match[1];
    }
  } catch {
    return null;
  }

  return null;
}

export function classifyThemeId(themeId: string | null): ResolvedSplashTheme | null {
  if (!themeId) return null;
  const normalized = themeId.trim().toLowerCase();
  if (!normalized) return null;
  if (
    KNOWN_LIGHT_THEME_IDS.has(normalized) ||
    normalized.includes('light') ||
    normalized.includes('latte') ||
    normalized.includes('day')
  ) {
    return 'light';
  }
  if (
    normalized.includes('dark') ||
    normalized.includes('amoled') ||
    normalized.includes('night') ||
    normalized.includes('dracula') ||
    normalized.includes('monokai')
  ) {
    return 'dark';
  }
  return null;
}

export function resolveSplashTheme(
  mode: SplashThemeMode = 'auto',
  activeThemeId?: string | null,
): ResolvedSplashTheme {
  if (mode === 'dark' || mode === 'light') {
    return mode;
  }

  const explicitIdResult = classifyThemeId(activeThemeId ?? null);
  if (explicitIdResult) {
    return explicitIdResult;
  }

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    const attrTheme = root.getAttribute('data-theme');
    const attrResult = classifyThemeId(attrTheme);
    if (attrResult) {
      return attrResult;
    }

    const computed = window.getComputedStyle(root);
    const msBg = computed.getPropertyValue('--ms-bg-main') || computed.getPropertyValue('--bg');
    const luminance = parseHexOrRgbLuminance(msBg);
    if (luminance !== null) {
      return luminance > 0.5 ? 'light' : 'dark';
    }
  }

  const storedHint = classifyThemeId(readStoredThemeHint());
  if (storedHint) {
    return storedHint;
  }

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }

  return 'dark';
}

export function getSplashSurfaceTokens(theme: ResolvedSplashTheme): SplashSurfaceTokens {
  if (theme === 'light') {
    return {
      theme: 'light',
      background: '#ffffff',
      foreground: '#18181b',
      mutedForeground: '#64748b',
      trackBackground: 'rgba(15, 23, 42, 0.1)',
      accent: '#0076de',
    };
  }

  return {
    theme: 'dark',
    background: '#1e1e1e',
    foreground: '#f4f4f5',
    mutedForeground: '#9ca3af',
    trackBackground: 'rgba(255, 255, 255, 0.12)',
    accent: '#009dff',
  };
}
