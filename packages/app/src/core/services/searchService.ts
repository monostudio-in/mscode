// src/core/services/searchService.ts

import { Capacitor } from '@capacitor/core';
import { AndroidSearchEngine } from '@/platforms/android/SearchEngine';
import { WebSearchEngine } from '@/platforms/web/SearchEngine';
import type { SearchFileResult } from '@/features/search/store/searchStore';

export const DEFAULT_SEARCH_IGNORE_DIRS = [
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  '.cache',
  'dist',
  'build',
  'coverage',
  '.turbo',
  '.vite',
  '__pycache__',
  '.gradle',
  '.idea',
  'out',
] as const;

export const DEFAULT_BINARY_EXTENSIONS = [
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svgz', '.bmp', '.avif',
  '.pdf', '.zip', '.tar', '.gz', '.bz2', '.xz', '.7z', '.rar',
  '.jar', '.apk', '.aab', '.so', '.dylib', '.dll', '.exe', '.bin', '.wasm', '.a', '.o', '.obj',
  '.mp3', '.mp4', '.wav', '.ogg', '.webm', '.mov', '.flac',
  '.ttf', '.otf', '.woff', '.woff2', '.eot',
  '.db', '.sqlite', '.sqlite3', '.pyc', '.class', '.lockb', '.dmg', '.iso',
] as const;

export const DEFAULT_SEARCH_MAX_RESULTS = 500;
export const DEFAULT_SEARCH_MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Structural settings options passed to control structural text queries
 * across targeted file hierarchies.
 */
export interface SearchOptions {
  /** Root directory target path constraint containing scope boundary fields */
  basePath: string;
  /** Primary string or pattern literal to search against code blocks */
  query: string;
  /** Evaluates query string inputs as a valid regular expression when enabled */
  isRegex: boolean;
  /** Skips structural lowercase fold assumptions when strict sorting matches are necessary */
  matchCase: boolean;
  /** Enforces isolated keyword matching boundaries to isolate token names from adjacent structures */
  wholeWord: boolean;
  /** Directory names (or '.*') to prune during recursive traversal */
  ignoreDirs?: string[];
  /** File extension suffixes (e.g. '.png', '.wasm') to skip */
  ignoreExtensions?: string[];
  /** Optional glob/name patterns restricting searched files */
  includes?: string[];
  /** Optional glob/path patterns excluding searched files */
  excludes?: string[];
  /** Maximum total match cap before truncating results (default 500) */
  maxResults?: number;
  /** Optional cancellation signal triggered on superseded searches */
  signal?: AbortSignal;
}

export interface SearchResponse {
  results: SearchFileResult[];
  truncated?: boolean;
  totalMatches?: number;
}

/**
 * Structural interface outlining contract behaviors for underlying file search implementations.
 */
export interface ISearchEngine {
  /**
   * Traverses targeted directory scopes to discover matched text patterns inside workspace assets.
   */
  search(options: SearchOptions): Promise<SearchResponse>;
}

const KNOWN_DOT_DIRS = new Set([
  '.git', '.next', '.nuxt', '.cache', '.turbo', '.vite', '.gradle', '.idea', '.vscode', '.mscode', '.svn', '.hg',
]);

export interface ResolvedSearchFilters {
  ignoreDirs: string[];
  ignoreExtensions: string[];
  includes: string[];
  excludes: string[];
}

function normalizeIncludeList(rawIncludes: string[]): string[] {
  return rawIncludes.map((s) => s.trim()).filter(Boolean);
}

function isIncludedOverride(candidate: string, includes: string[]): boolean {
  if (!includes.length) return false;
  const clean = candidate.replace(/^\*+\//, '').replace(/\/\*+$/, '').toLowerCase();
  if (!clean) return false;
  return includes.some((inc) => {
    const lowerInc = inc.toLowerCase();
    return lowerInc.includes(clean) || clean.includes(lowerInc);
  });
}

/**
 * Converts UI/settings exclude patterns (e.g. `['.git', 'node_modules', '*.min.js', '.*']`)
 * into native `ignoreDirs`, `ignoreExtensions`, and glob `excludes` lists while letting explicit
 * `includes` override matching defaults.
 */
export function splitSearchExcludePatterns(
  defaultExcludes: string[],
  customExcludes: string[] = [],
  rawIncludes: string[] = [],
): ResolvedSearchFilters {
  const includes = normalizeIncludeList(rawIncludes);
  const customList = customExcludes.map((s) => s.trim()).filter(Boolean);
  const combinedRaw = [...defaultExcludes, ...customList];

  const dirSet = new Set<string>();
  const extSet = new Set<string>(DEFAULT_BINARY_EXTENSIONS);
  const globSet = new Set<string>();

  for (const defDir of DEFAULT_SEARCH_IGNORE_DIRS) {
    if (!isIncludedOverride(defDir, includes)) {
      dirSet.add(defDir);
    }
  }

  for (const rawEntry of combinedRaw) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    if (isIncludedOverride(entry, includes)) continue;

    if (entry === '.*') {
      dirSet.add('.*');
      globSet.add(entry);
      continue;
    }

    // Pure extension wildcard like *.png or *.min.js
    if (entry.startsWith('*.') && !entry.includes('/') && !entry.includes('\\')) {
      const ext = entry.slice(1).toLowerCase(); // ".png" or ".min.js"
      extSet.add(ext);
      globSet.add(entry);
      continue;
    }

    // Plain dot-extension like .map or .log (excluding known dot-dirs like .git / .next)
    if (
      entry.startsWith('.') &&
      !entry.includes('/') &&
      !entry.includes('\\') &&
      !entry.includes('*') &&
      !KNOWN_DOT_DIRS.has(entry.toLowerCase())
    ) {
      extSet.add(entry.toLowerCase());
      globSet.add(`*${entry}`);
      continue;
    }

    // Folder or glob containing folder name
    const stripped = entry
      .replace(/^(\*\*\/)+/, '')
      .replace(/(\/\*\*)+$/, '')
      .replace(/\/+$/, '');

    if (stripped && !stripped.includes('/') && !stripped.includes('\\') && !stripped.includes('*')) {
      dirSet.add(stripped);
      globSet.add(entry);
      continue;
    }

    globSet.add(entry);
  }

  return {
    ignoreDirs: Array.from(dirSet),
    ignoreExtensions: Array.from(extSet),
    includes,
    excludes: Array.from(globSet),
  };
}

function globPatternToRegExp(pattern: string): RegExp | null {
  const clean = pattern.trim().replace(/\\/g, '/');
  if (!clean) return null;

  let regex = '';
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i]!;
    if (ch === '*') {
      if (clean[i + 1] === '*') {
        if (clean[i + 2] === '/') {
          regex += '(?:.*/)?';
          i += 3;
          continue;
        }
        regex += '.*';
        i += 2;
        continue;
      }
      regex += '[^/]*';
    } else if (ch === '?') {
      regex += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      regex += `\\${ch}`;
    } else {
      regex += ch;
    }
    i += 1;
  }

  try {
    return new RegExp(`^${regex}$`, 'i');
  } catch {
    return null;
  }
}

export function matchesSearchGlob(relPath: string, fileName: string, pattern: string): boolean {
  const clean = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean) return false;
  const normalizedRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const re = globPatternToRegExp(clean);
  if (!re) return false;
  if (!clean.includes('/')) {
    if (re.test(fileName)) return true;
    const segments = normalizedRel.split('/');
    if (segments.some((seg) => re.test(seg))) return true;
  }
  return re.test(normalizedRel) || re.test(fileName);
}

// ─── PLATFORM RESOLUTION ENGINE FACTORY ───

const getSearchEngine = (): ISearchEngine => {
  if (Capacitor.isNativePlatform()) {
    return new AndroidSearchEngine();
  }
  return new WebSearchEngine();
};

export const searchEngine = getSearchEngine();
