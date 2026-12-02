// src/core/theme/builtinFonts.ts
// Built-in monospace developer font catalog + lazy on-demand stylesheet loader.

export interface BuiltinFontSpec {
  /** Display name & CSS font-family name */
  name: string;
  /** Short category / style hint */
  tag: string;
  /** Whether the font supports programming ligatures */
  ligatures?: boolean;
  /** Google Fonts CSS2 family query (null for system/preloaded fonts) */
  googleQuery?: string | null;
  /** Already bundled/imported in index.css */
  preloaded?: boolean;
  /** CSS font stack used for rendering */
  stack: string;
}

export const BUILTIN_FONTS: readonly BuiltinFontSpec[] = [
  {
    name: 'Fira Code',
    tag: 'Ligatures · Popular',
    ligatures: true,
    preloaded: true,
    stack: "'Fira Code', monospace",
  },
  {
    name: 'JetBrains Mono',
    tag: 'Ligatures · Tall x-height',
    ligatures: true,
    preloaded: true,
    stack: "'JetBrains Mono', monospace",
  },
  {
    name: 'Cascadia Code',
    tag: 'Ligatures · Modern',
    ligatures: true,
    preloaded: true,
    stack: "'Cascadia Code', monospace",
  },
  {
    name: 'Google Sans Code',
    tag: 'Clean · Geometric',
    ligatures: true,
    preloaded: true,
    stack: "'Google Sans Code', monospace",
  },
  {
    name: 'Source Code Pro',
    tag: 'Adobe · Crisp',
    preloaded: true,
    stack: "'Source Code Pro', monospace",
  },
  {
    name: 'Fira Mono',
    tag: 'Mozilla · Classic',
    preloaded: true,
    stack: "'Fira Mono', monospace",
  },
  {
    name: 'IBM Plex Mono',
    tag: 'IBM · Editorial',
    googleQuery: 'IBM+Plex+Mono:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400',
    stack: "'IBM Plex Mono', monospace",
  },
  {
    name: 'Roboto Mono',
    tag: 'Google · Balanced',
    googleQuery: 'Roboto+Mono:ital,wght@0,300..700;1,300..700',
    stack: "'Roboto Mono', monospace",
  },
  {
    name: 'Geist Mono',
    tag: 'Minimal · Sharp',
    googleQuery: 'Geist+Mono:wght@300..800',
    stack: "'Geist Mono', monospace",
  },
  {
    name: 'Victor Mono',
    tag: 'Ligatures · Cursive Italics',
    ligatures: true,
    googleQuery: 'Victor+Mono:ital,wght@0,300..700;1,300..700',
    stack: "'Victor Mono', monospace",
  },
  {
    name: 'Inconsolata',
    tag: 'Humanist · Compact',
    googleQuery: 'Inconsolata:wght@300..800',
    stack: "'Inconsolata', monospace",
  },
  {
    name: 'Ubuntu Mono',
    tag: 'Linux · Friendly',
    googleQuery: 'Ubuntu+Mono:ital,wght@0,400;0,700;1,400',
    stack: "'Ubuntu Mono', monospace",
  },
  {
    name: 'Ubuntu Sans Mono',
    tag: 'Linux · Modern',
    googleQuery: 'Ubuntu+Sans+Mono:ital,wght@0,400..700;1,400..700',
    stack: "'Ubuntu Sans Mono', monospace",
  },
  {
    name: 'Space Mono',
    tag: 'Geometric · Retro',
    googleQuery: 'Space+Mono:ital,wght@0,400;0,700;1,400',
    stack: "'Space Mono', monospace",
  },
  {
    name: 'Martian Mono',
    tag: 'High Legibility',
    googleQuery: 'Martian+Mono:wght@300..700',
    stack: "'Martian Mono', monospace",
  },
  {
    name: 'Azeret Mono',
    tag: 'Distinctive · Crisp',
    googleQuery: 'Azeret+Mono:ital,wght@0,300..700;1,400',
    stack: "'Azeret Mono', monospace",
  },
  {
    name: 'Red Hat Mono',
    tag: 'Enterprise · Clean',
    googleQuery: 'Red+Hat+Mono:ital,wght@0,300..700;1,400',
    stack: "'Red Hat Mono', monospace",
  },
  {
    name: 'Recursive',
    tag: 'Variable · Expressive',
    googleQuery: 'Recursive:MONO@1',
    stack: "'Recursive', monospace",
  },
  {
    name: 'Spline Sans Mono',
    tag: 'Contemporary · Tech',
    googleQuery: 'Spline+Sans+Mono:ital,wght@0,300..700;1,400',
    stack: "'Spline Sans Mono', monospace",
  },
  {
    name: 'Noto Sans Mono',
    tag: 'Unicode · Broad',
    googleQuery: 'Noto+Sans+Mono:wght@300..800',
    stack: "'Noto Sans Mono', monospace",
  },
  {
    name: 'DM Mono',
    tag: 'Low Contrast · Smooth',
    googleQuery: 'DM+Mono:ital,wght@0,300;0,400;0,500;1,400',
    stack: "'DM Mono', monospace",
  },
  {
    name: 'Chivo Mono',
    tag: 'Clean · Neutral',
    googleQuery: 'Chivo+Mono:ital,wght@0,300..700;1,400',
    stack: "'Chivo Mono', monospace",
  },
  {
    name: 'Overpass Mono',
    tag: 'Highway Gothic',
    googleQuery: 'Overpass+Mono:wght@300..700',
    stack: "'Overpass Mono', monospace",
  },
  {
    name: 'PT Mono',
    tag: 'Technical · Steady',
    googleQuery: 'PT+Mono',
    stack: "'PT Mono', monospace",
  },
  {
    name: 'Cousine',
    tag: 'Courier Metric Match',
    googleQuery: 'Cousine:ital,wght@0,400;0,700;1,400',
    stack: "'Cousine', monospace",
  },
  {
    name: 'Anonymous Pro',
    tag: 'Coder Classic',
    googleQuery: 'Anonymous+Pro:ital,wght@0,400;0,700;1,400',
    stack: "'Anonymous Pro', monospace",
  },
  {
    name: 'Share Tech Mono',
    tag: 'Sci-Fi · Narrow',
    googleQuery: 'Share+Tech+Mono',
    stack: "'Share Tech Mono', monospace",
  },
  {
    name: 'B612 Mono',
    tag: 'Cockpit · Ultra-Clear',
    googleQuery: 'B612+Mono:ital,wght@0,400;0,700;1,400',
    stack: "'B612 Mono', monospace",
  },
  {
    name: 'Syne Mono',
    tag: 'Display · Stylistic',
    googleQuery: 'Syne+Mono',
    stack: "'Syne Mono', monospace",
  },
  {
    name: 'Courier Prime',
    tag: 'Screenplay · Crisp',
    googleQuery: 'Courier+Prime:ital,wght@0,400;0,700;1,400',
    stack: "'Courier Prime', monospace",
  },
  {
    name: 'Consolas',
    tag: 'System · Windows',
    googleQuery: null,
    stack: "Consolas, 'Courier New', monospace",
  },
  {
    name: 'monospace',
    tag: 'System Default',
    googleQuery: null,
    stack: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
];

const fontMapByLower = new Map<string, BuiltinFontSpec>(
  BUILTIN_FONTS.map((f) => [f.name.toLowerCase(), f]),
);

const loadedQueries = new Set<string>();

/**
 * Ensures any built-in font(s) referenced in a CSS font-family string are loaded
 * dynamically via Google Fonts `<link>` tags (idempotent, zero overhead for unused fonts).
 */
export function ensureBuiltinFontLoaded(rawFontFamily: unknown): void {
  if (typeof document === 'undefined' || typeof rawFontFamily !== 'string' || !rawFontFamily.trim()) {
    return;
  }

  const parts = rawFontFamily
    .split(',')
    .map((p) => p.trim().replace(/^['"]|['"]$/g, '').toLowerCase())
    .filter(Boolean);

  for (const part of parts) {
    const spec = fontMapByLower.get(part);
    if (!spec || spec.preloaded || !spec.googleQuery) continue;
    if (loadedQueries.has(spec.googleQuery)) continue;

    loadedQueries.add(spec.googleQuery);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.dataset.msBuiltinFont = spec.name;
    link.href = `https://fonts.googleapis.com/css2?family=${spec.googleQuery}&display=swap`;
    document.head.appendChild(link);
  }
}

/**
 * Preloads a batch of fonts (used when the Font Family picker expands so previews render authentically).
 */
export function ensureAllBuiltinFontsLoaded(): void {
  if (typeof document === 'undefined') return;
  const pending: string[] = [];
  for (const spec of BUILTIN_FONTS) {
    if (spec.preloaded || !spec.googleQuery) continue;
    if (loadedQueries.has(spec.googleQuery)) continue;
    loadedQueries.add(spec.googleQuery);
    pending.push(`family=${spec.googleQuery}`);
  }
  if (!pending.length) return;

  // Split into chunks of 8 to keep URL lengths safe
  for (let i = 0; i < pending.length; i += 8) {
    const chunk = pending.slice(i, i + 8);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.dataset.msBuiltinFontBatch = String(i);
    link.href = `https://fonts.googleapis.com/css2?${chunk.join('&')}&display=swap`;
    document.head.appendChild(link);
  }
}
