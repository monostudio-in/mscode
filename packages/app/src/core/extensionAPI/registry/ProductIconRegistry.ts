// src/core/extensionAPI/registry/ProductIconRegistry.ts
// Product (App) Icon Theme Registry supporting:
//   1. Built-in & extension TTF/WOFF/WOFF2 product icon fonts (VS Code productIconThemes spec)
//   2. Extension SVG / PNG / WebP / ICO image packs (NO TTF font required!)
//      - Supports string iconPath, { light, dark } iconPath, shorthand string defs,
//        inline SVG strings, monochrome CSS mask tinting (inherits UI colors),
//        and full-color SVG/PNG rendering (`colored: true` or `monochrome: false`).
//   3. Safe fallback to Codicons so no icon ever breaks

import { fs } from '@/core/fileSystem';

export interface ProductIconFontSource {
  path: string;
  format?: string;
}

export interface ProductIconFontDefinition {
  id: string;
  src: ProductIconFontSource[];
  weight?: string;
  style?: string;
  size?: string;
}

export type ThemeAwareAssetPath = string | { light?: string; dark?: string };

export interface ProductIconDefinitionEntry {
  /** Unicode character or escaped hex code (e.g. "\\e001" or "\ue001") */
  fontCharacter?: string;
  /** Optional font ID referencing `fonts[]` (defaults to the first font in the theme) */
  fontId?: string;
  /** Optional color override */
  fontColor?: string;
  /** Alias for fontColor (also applies to monochrome SVG tinting) */
  color?: string;
  /** Optional relative/absolute font size (e.g. "110%") */
  fontSize?: string;
  /** Optional image asset path (SVG/PNG/WebP/ICO, resolved relative to basePath). Supports { light, dark }. */
  iconPath?: ThemeAwareAssetPath;
  /** Optional inline SVG markup */
  svg?: string;
  /**
   * When true (default for SVG product icons unless `colored: true`),
   * SVG icons are tinted via CSS `mask-image` to inherit UI foreground/accent colors
   * identically to TTF font icons. Set `false` or `colored: true` to preserve multi-color SVGs.
   */
  monochrome?: boolean;
  /** Shorthand inverse of `monochrome`: render SVG/image with its original colors. */
  colored?: boolean;
}

/** Extension authors may supply either a full definition object or a shorthand asset path / inline SVG string. */
export type ProductIconDefinitionInput = ProductIconDefinitionEntry | string;

export interface ProductIconThemeMap {
  /** Optional font declarations (@font-face) for TTF/WOFF/WOFF2 themes. Omit for pure SVG/PNG icon themes. */
  fonts?: ProductIconFontDefinition[];
  /** Mapping of semantic icon IDs (e.g. 'files', 'search', 'settings', 'git-branch') to glyph/image/SVG defs */
  iconDefinitions: Record<string, ProductIconDefinitionInput>;
  /** Optional light-theme icon overrides (merged when a light color theme is active) */
  light?: Record<string, ProductIconDefinitionInput>;
  /** Optional dark-theme icon overrides (merged when a dark color theme is active) */
  dark?: Record<string, ProductIconDefinitionInput>;
  /**
   * Default monochrome behavior for SVG icons in this theme (default: true).
   * Set to `false` if this extension ships full-color multi-tone SVG icons.
   */
  monochrome?: boolean;
  /** Base path used to resolve extension relative font/image paths */
  basePath?: string;
}

export type ResolvedProductIcon =
  | {
      type: 'font';
      fontFamily: string;
      character: string;
      color?: string;
      fontSize?: string;
      fontWeight?: string;
      fontStyle?: string;
    }
  | {
      type: 'image';
      value: string;
      monochrome?: boolean;
      color?: string;
    }
  | {
      type: 'svg';
      value: string;
      monochrome?: boolean;
      color?: string;
    }
  | {
      type: 'codicon';
      name: string;
    };

const STYLE_TAG_ID = 'ms-product-icon-fonts';
const fontDataUriCache = new Map<string, string>();

// Normalize common MSCode semantic names to canonical VS Code product icon IDs as fallback lookups
const SEMANTIC_ALIASES: Record<string, string[]> = {
  settings: ['settings-gear', 'gear'],
  'settings-gear': ['settings', 'gear'],
  more: ['ellipsis'],
  ellipsis: ['more'],
  'more-vertical': ['kebab-vertical', 'more'],
  'kebab-vertical': ['more-vertical'],
  undo: ['discard'],
  add: ['plus'],
  plus: ['add'],
  'folder-active': ['folder-opened'],
  'root-folder-opened': ['folder-opened', 'folder'],
  'folder-android': ['device-mobile', 'folder'],
  'folder-linux': ['terminal-linux', 'terminal', 'folder'],
  'source-control': ['git-branch'],
  'debug-alt': ['debug'],
};

function decodeFontCharacter(raw: string): string {
  if (!raw) return '';
  if (raw.startsWith('\\')) {
    const hex = raw.slice(1).replace(/^u/i, '');
    const cp = parseInt(hex, 16);
    if (!Number.isNaN(cp)) return String.fromCodePoint(cp);
  }
  return raw;
}

function guessFontFormat(path: string, explicit?: string): { format: string; mime: string } {
  const lower = (explicit || path.split('.').pop() || '').toLowerCase();
  if (lower === 'woff2') return { format: 'woff2', mime: 'font/woff2' };
  if (lower === 'woff') return { format: 'woff', mime: 'font/woff' };
  if (lower === 'otf' || lower === 'opentype') return { format: 'opentype', mime: 'font/otf' };
  return { format: 'truetype', mime: 'font/ttf' };
}

function resolveAssetPath(rawPath: string, basePath?: string): string {
  if (
    rawPath.startsWith('/') ||
    rawPath.startsWith('http://') ||
    rawPath.startsWith('https://') ||
    rawPath.startsWith('data:') ||
    rawPath.startsWith('ms-storage://') ||
    rawPath.startsWith('file://')
  ) {
    return rawPath;
  }

  const combined = basePath
    ? `${basePath.replace(/\/+$/, '')}/${rawPath.replace(/^\.\//, '')}`
    : `/${rawPath.replace(/^\.\//, '')}`;

  const schemeMatch = combined.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)(.*)$/);
  const prefix = schemeMatch ? schemeMatch[1] : combined.startsWith('/') ? '/' : '';
  const body = schemeMatch ? schemeMatch[2] : combined.replace(/^\/+/, '');

  const stack: string[] = [];
  for (const part of body.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(part);
    }
  }
  return `${prefix}${stack.join('/')}`;
}

function isLightUiTheme(): boolean {
  if (typeof document === 'undefined') return false;
  const docEl = document.documentElement;
  const bodyEl = document.body;
  const attr = (
    (typeof docEl?.getAttribute === 'function' ? docEl.getAttribute('data-theme') : '') ||
    (typeof bodyEl?.getAttribute === 'function' ? bodyEl.getAttribute('data-theme') : '') ||
    ''
  ).toLowerCase();
  if (attr.includes('light') || attr.includes('latte')) return true;
  if (attr.includes('dark') || attr.includes('amoled')) return false;
  return Boolean(docEl?.classList && typeof docEl.classList.contains === 'function' && docEl.classList.contains('ms-theme-light'));
}

function isSvgAssetPath(path: string): boolean {
  const clean = path.split('?')[0].split('#')[0].toLowerCase();
  return clean.endsWith('.svg') || path.startsWith('data:image/svg+xml');
}

function normalizeDefinition(input: ProductIconDefinitionInput | undefined): ProductIconDefinitionEntry | undefined {
  if (!input) return undefined;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.startsWith('<svg')) {
      return { svg: trimmed };
    }
    return { iconPath: trimmed };
  }
  return input;
}

function pickThemeAssetPath(asset: ThemeAwareAssetPath, light: boolean): string {
  if (typeof asset === 'string') return asset;
  return (light ? asset.light || asset.dark : asset.dark || asset.light) || '';
}

class ProductIconRegistry {
  private theme: ProductIconThemeMap = { iconDefinitions: {} };
  private fontMap = new Map<string, ProductIconFontDefinition>();
  private defaultFontId: string | null = null;
  private listeners = new Set<() => void>();
  private version = 0;

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getVersion(): number {
    return this.version;
  }

  private notify(): void {
    this.version++;
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        /* ignore */
      }
    });
  }

  loadProductIconTheme(newTheme: ProductIconThemeMap | null): void {
    this.theme = newTheme
      ? {
          ...newTheme,
          iconDefinitions: { ...(newTheme.iconDefinitions || {}) },
          light: newTheme.light ? { ...newTheme.light } : undefined,
          dark: newTheme.dark ? { ...newTheme.dark } : undefined,
        }
      : { iconDefinitions: {} };
    this.fontMap.clear();
    this.defaultFontId = null;

    const fonts = Array.isArray(this.theme.fonts) ? this.theme.fonts : [];
    for (const f of fonts) {
      if (!f?.id) continue;
      this.fontMap.set(f.id, f);
      if (!this.defaultFontId) this.defaultFontId = f.id;
    }

    void this.injectFontFaces(fonts, this.theme.basePath);
    this.notify();
  }

  private async injectFontFaces(fonts: ProductIconFontDefinition[], basePath?: string): Promise<void> {
    if (typeof document === 'undefined') return;
    let styleEl = document.getElementById(STYLE_TAG_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_TAG_ID;
      document.head.appendChild(styleEl);
    }

    if (!fonts.length) {
      styleEl.textContent = '';
      return;
    }

    const rules: string[] = [];
    for (const font of fonts) {
      const srcParts: string[] = [];
      for (const s of font.src ?? []) {
        const resolved = resolveAssetPath(s.path, basePath);
        const { format, mime } = guessFontFormat(s.path, s.format);

        if (resolved.startsWith('ms-storage://')) {
          let dataUri = fontDataUriCache.get(resolved);
          if (!dataUri) {
            try {
              const raw = await fs.readFile(resolved);
              dataUri = raw.startsWith('data:') ? raw : `data:${mime};base64,${raw}`;
              fontDataUriCache.set(resolved, dataUri);
            } catch (err) {
              console.warn(`[ProductIconRegistry] Failed to load extension font: ${resolved}`, err);
              continue;
            }
          }
          srcParts.push(`url("${dataUri}") format("${format}")`);
        } else {
          srcParts.push(`url("${resolved}") format("${format}")`);
        }
      }

      if (srcParts.length > 0) {
        rules.push(
          `@font-face { font-family: "${font.id}"; src: ${srcParts.join(', ')}; font-weight: ${font.weight || 'normal'}; font-style: ${font.style || 'normal'}; font-display: block; }`,
        );
      }
    }

    styleEl.textContent = rules.join('\n');
    this.notify();
  }

  private lookupDefinition(name: string, light: boolean): ProductIconDefinitionEntry | undefined {
    const modeOverrides = light ? this.theme.light : this.theme.dark;
    const baseDefs = this.theme.iconDefinitions || {};

    const findIn = (map?: Record<string, ProductIconDefinitionInput>): ProductIconDefinitionEntry | undefined => {
      if (!map) return undefined;
      if (map[name]) return normalizeDefinition(map[name]);
      const aliases = SEMANTIC_ALIASES[name];
      if (aliases) {
        for (const alt of aliases) {
          if (map[alt]) return normalizeDefinition(map[alt]);
        }
      }
      return undefined;
    };

    return findIn(modeOverrides) || findIn(baseDefs);
  }

  getIcon(name: string): ResolvedProductIcon {
    const light = isLightUiTheme();
    const def = this.lookupDefinition(name, light);

    if (def) {
      const explicitColor = def.color || def.fontColor;

      if (def.fontCharacter) {
        const fontId = def.fontId || this.defaultFontId;
        const fontMeta = fontId ? this.fontMap.get(fontId) : undefined;
        if (fontId) {
          return {
            type: 'font',
            fontFamily: `"${fontId}"`,
            character: decodeFontCharacter(def.fontCharacter),
            color: explicitColor,
            fontSize: def.fontSize || fontMeta?.size,
            fontWeight: fontMeta?.weight,
            fontStyle: fontMeta?.style,
          };
        }
      }

      if (def.iconPath) {
        const chosen = pickThemeAssetPath(def.iconPath, light);
        if (chosen) {
          const resolvedPath = resolveAssetPath(chosen, this.theme.basePath);
          const isSvg = isSvgAssetPath(resolvedPath);
          const themeDefaultMono = this.theme.monochrome ?? true;
          const monochrome =
            def.colored === true
              ? false
              : def.monochrome !== undefined
                ? def.monochrome
                : isSvg && themeDefaultMono;
          return {
            type: 'image',
            value: resolvedPath,
            monochrome,
            color: explicitColor,
          };
        }
      }

      if (def.svg) {
        const themeDefaultMono = this.theme.monochrome ?? true;
        const monochrome =
          def.colored === true
            ? false
            : def.monochrome !== undefined
              ? def.monochrome
              : themeDefaultMono;
        return {
          type: 'svg',
          value: def.svg,
          monochrome,
          color: explicitColor,
        };
      }
    }

    // Safe universal codicon fallback
    const codiconFallback =
      name === 'settings'
        ? 'settings-gear'
        : name === 'more'
          ? 'ellipsis'
          : name === 'more-vertical'
            ? 'kebab-vertical'
            : name === 'undo'
              ? 'discard'
              : name;

    return { type: 'codicon', name: codiconFallback };
  }
}

export const productIconRegistry = new ProductIconRegistry();
