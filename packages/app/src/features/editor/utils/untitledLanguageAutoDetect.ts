// packages/app/src/features/editor/utils/untitledLanguageAutoDetect.ts
// Live typing language detection helpers for untitled buffers and smart Save As format/extension mapping.

import type { FileFilter } from '@/store/filePickerStore';
import { analyzeClipboard } from '@/features/explorer/smartPaste';

/** Stop auto-detecting once the top match reaches this confidence (0-100). */
export const UNTITLED_AUTODETECT_LOCK_CONFIDENCE = 90;

/** Stop auto-detecting once buffer length reaches this many characters. */
export const UNTITLED_AUTODETECT_MAX_CHARS = 3000;

/** Debounce interval (ms) while typing in an untitled buffer. */
export const UNTITLED_AUTODETECT_DEBOUNCE_MS = 180;

export interface UntitledAutoDetectState {
  locked: boolean;
  lastLanguage: string | null;
  lastConfidence: number;
}

export interface UntitledAutoDetectStepResult {
  state: UntitledAutoDetectState;
  nextLanguage: string | null;
  confidence: number;
  locked: boolean;
}

export function createInitialUntitledAutoDetectState(): UntitledAutoDetectState {
  return {
    locked: false,
    lastLanguage: null,
    lastConfidence: 0,
  };
}

// Track tabs where the user manually picked a language or saved the file.
const lockedUntitledTabs = new Set<string>();

export function lockUntitledLanguageDetection(tabId: string): void {
  if (tabId) lockedUntitledTabs.add(tabId);
}

export function unlockUntitledLanguageDetection(tabId: string): void {
  if (tabId) lockedUntitledTabs.delete(tabId);
}

export function isUntitledLanguageDetectionLocked(tabId: string): boolean {
  return lockedUntitledTabs.has(tabId);
}

export function clearUntitledLanguageDetectionLock(tabId: string): void {
  if (tabId) lockedUntitledTabs.delete(tabId);
}

/**
 * Evaluate one live detection pass for an untitled buffer.
 * Keeps running while blank/typing until confidence >= 90% OR length >= MAX_CHARS.
 * Always emits the highest-matched valid language so syntax updates live (e.g. JS -> TS).
 */
export function evaluateUntitledLanguageStep(
  text: string,
  prevState: UntitledAutoDetectState,
  analyzeFn: (sample: string) => { language?: { id?: string; confidence?: number } | null } = analyzeClipboard,
): UntitledAutoDetectStepResult {
  if (prevState.locked) {
    return {
      state: prevState,
      nextLanguage: null,
      confidence: prevState.lastConfidence,
      locked: true,
    };
  }

  if (!text || text.trim().length === 0) {
    return {
      state: { locked: false, lastLanguage: null, lastConfidence: 0 },
      nextLanguage: null,
      confidence: 0,
      locked: false,
    };
  }

  const reachedMaxChars = text.length >= UNTITLED_AUTODETECT_MAX_CHARS;
  const sample = text.slice(0, UNTITLED_AUTODETECT_MAX_CHARS);

  let detected: string | null = null;
  let confidence = 0;

  try {
    const analysis = analyzeFn(sample);
    const rawId = analysis?.language?.id?.toLowerCase();
    const rawConf = Number(analysis?.language?.confidence ?? 0);
    if (rawId && rawId !== 'plaintext' && rawId !== 'text') {
      detected = rawId;
      confidence = Number.isFinite(rawConf) ? Math.max(0, Math.min(100, rawConf)) : 0;
    }
  } catch {
    // Ignore analyzer errors while typing
  }

  const reachedConfidence = Boolean(detected && confidence >= UNTITLED_AUTODETECT_LOCK_CONFIDENCE);
  const locked = reachedConfidence || reachedMaxChars;
  const nextLanguage = detected;

  return {
    state: {
      locked,
      lastLanguage: nextLanguage ?? prevState.lastLanguage,
      lastConfidence: confidence,
    },
    nextLanguage,
    confidence,
    locked,
  };
}

// ── Save As Format Filters & Smart Extension Matching ─────────────────────────

export const SAVE_AS_FILTERS: FileFilter[] = [
  { label: 'All Files', extensions: [] },
  { label: 'Text File', extensions: ['txt'] },
  { label: 'JavaScript', extensions: ['js', 'mjs', 'cjs'] },
  { label: 'JavaScript React', extensions: ['jsx'] },
  { label: 'TypeScript', extensions: ['ts', 'mts', 'cts'] },
  { label: 'TypeScript React', extensions: ['tsx'] },
  { label: 'Python', extensions: ['py', 'pyw'] },
  { label: 'Java', extensions: ['java'] },
  { label: 'Kotlin', extensions: ['kt', 'kts'] },
  { label: 'C', extensions: ['c', 'h'] },
  { label: 'C++', extensions: ['cpp', 'cc', 'cxx', 'hpp', 'hh'] },
  { label: 'C#', extensions: ['cs'] },
  { label: 'Go', extensions: ['go'] },
  { label: 'Rust', extensions: ['rs'] },
  { label: 'PHP', extensions: ['php', 'phtml'] },
  { label: 'Ruby', extensions: ['rb'] },
  { label: 'Dart', extensions: ['dart'] },
  { label: 'Swift', extensions: ['swift'] },
  { label: 'Lua', extensions: ['lua'] },
  { label: 'Scala', extensions: ['scala'] },
  { label: 'HTML', extensions: ['html', 'htm'] },
  { label: 'CSS', extensions: ['css'] },
  { label: 'SCSS', extensions: ['scss'] },
  { label: 'Less', extensions: ['less'] },
  { label: 'JSON', extensions: ['json', 'jsonc'] },
  { label: 'XML', extensions: ['xml', 'svg'] },
  { label: 'Markdown', extensions: ['md', 'markdown'] },
  { label: 'YAML', extensions: ['yaml', 'yml'] },
  { label: 'TOML', extensions: ['toml'] },
  { label: 'INI', extensions: ['ini'] },
  { label: 'SQL', extensions: ['sql'] },
  { label: 'Shell Script', extensions: ['sh', 'bash', 'zsh'] },
  { label: 'Vue', extensions: ['vue'] },
  { label: 'Svelte', extensions: ['svelte'] },
  { label: 'Astro', extensions: ['astro'] },
  { label: 'GraphQL', extensions: ['graphql', 'gql'] },
  { label: 'Prisma', extensions: ['prisma'] },
];

const LANG_ID_TO_EXT: Record<string, string> = {
  plaintext: 'txt',
  text: 'txt',
  javascript: 'js',
  javascriptreact: 'jsx',
  jsx: 'jsx',
  typescript: 'ts',
  typescriptreact: 'tsx',
  tsx: 'tsx',
  python: 'py',
  java: 'java',
  kotlin: 'kt',
  c: 'c',
  cpp: 'cpp',
  csharp: 'cs',
  go: 'go',
  rust: 'rs',
  php: 'php',
  ruby: 'rb',
  dart: 'dart',
  swift: 'swift',
  lua: 'lua',
  scala: 'scala',
  html: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  json: 'json',
  jsonc: 'jsonc',
  xml: 'xml',
  svg: 'svg',
  markdown: 'md',
  yaml: 'yaml',
  toml: 'toml',
  ini: 'ini',
  sql: 'sql',
  shellscript: 'sh',
  shell: 'sh',
  bash: 'sh',
  vue: 'vue',
  svelte: 'svelte',
  astro: 'astro',
  graphql: 'graphql',
  prisma: 'prisma',
};

/**
 * Given a language ID (e.g. "typescript", "python"), returns the default Save As
 * filename with extension and the matching filter index in `SAVE_AS_FILTERS`.
 */
export function resolveSaveAsDefaults(
  baseName: string,
  languageId?: string | null,
): { defaultName: string; defaultFilterIndex: number } {
  const cleanBase = (baseName || 'untitled').trim() || 'untitled';
  const normLang = (languageId || '').toLowerCase();
  const ext = LANG_ID_TO_EXT[normLang];

  // Plaintext / unknown -> keep "All Files" unless user picks or types an extension
  if (!ext || normLang === 'plaintext' || normLang === 'text') {
    const hasDot = /\.[^./\\\s]+$/.test(cleanBase);
    if (hasDot) {
      const idx = findMatchingFilterIndexForFileName(cleanBase, SAVE_AS_FILTERS);
      return { defaultName: cleanBase, defaultFilterIndex: idx >= 0 ? idx : 0 };
    }
    return { defaultName: cleanBase, defaultFilterIndex: 0 };
  }

  const filterIndex = SAVE_AS_FILTERS.findIndex((f) =>
    f.extensions.some((e) => e.toLowerCase() === ext),
  );

  const alreadyHasExt = /\.[^./\\\s]+$/.test(cleanBase);
  const defaultName = alreadyHasExt ? cleanBase : `${cleanBase}.${ext}`;

  return {
    defaultName,
    defaultFilterIndex: filterIndex >= 0 ? filterIndex : 0,
  };
}

/**
 * Find the filter index matching the extension typed in a Save As filename (e.g. "app.py" -> Python).
 * Returns `0` (All Files) when the filename has an unknown extension so Save won't append another one.
 * Returns `-1` when there is no extension typed yet (leave current filter untouched).
 */
export function findMatchingFilterIndexForFileName(
  fileName: string,
  filters?: FileFilter[],
): number {
  if (!filters || filters.length === 0) return -1;
  const trimmed = fileName.trim();
  const lastDot = trimmed.lastIndexOf('.');
  // No dot, or leading dot only (like ".gitignore"), or trailing dot (like "file.")
  if (lastDot <= 0 || lastDot === trimmed.length - 1) {
    return -1;
  }

  const ext = trimmed.slice(lastDot + 1).toLowerCase();
  if (!ext || /\s/.test(ext)) return -1;

  const exactIdx = filters.findIndex((f) =>
    f.extensions.some((e) => e.toLowerCase() === ext),
  );
  if (exactIdx >= 0) return exactIdx;

  // Unknown explicit extension -> switch to "All Files" (*.*) if present so we don't mangle it on Save
  const allFilesIdx = filters.findIndex((f) => f.extensions.length === 0);
  return allFilesIdx >= 0 ? allFilesIdx : -1;
}
