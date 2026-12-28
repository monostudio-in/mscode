// packages/app/src/features/explorer/services/explorerSyncHelpers.ts
// Pure, framework-free helpers for Explorer auto-refresh signatures, directory diffing,
// ignore matching, and deep workspace name-index search + virtual ancestor computation.
// Intentionally free of `@/` imports so root `bun test` can import directly.

export interface DirEntryLike {
  name: string;
  path: string;
  isDirectory: boolean;
  size?: number;
  mtime?: number;
  modified?: number;
}

export interface DirDiffResult<T extends DirEntryLike = DirEntryLike> {
  changed: boolean;
  added: T[];
  removed: T[];
  modified: T[];
  removedDirPaths: string[];
}

export interface NameIndexEntry {
  path: string;
  parentPath?: string;
  nameLower: string;
  pathLower: string;
  isDirectory: boolean;
}

export interface NameIndexMatchResult {
  matchedPaths: Set<string>;
  /** All ancestor folder paths (normalized) required to reveal matched items virtually. */
  ancestorDirs: Set<string>;
  matchCount: number;
  truncated: boolean;
}

export const DEFAULT_EXPLORER_IGNORE_DIRS: readonly string[] = [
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
];

export const DEFAULT_EXPLORER_COPY_TREE_IGNORE: readonly string[] = [
  ...DEFAULT_EXPLORER_IGNORE_DIRS,
  '.DS_Store',
];

export const LARGE_DIR_FAST_SIGNATURE_THRESHOLD = 5000;

/**
 * Returns true for dot-prefixed hidden file/folder names (excluding `.` and `..`).
 */
export function isHiddenEntryName(name: string): boolean {
  const clean = (name || '').trim();
  return clean.startsWith('.') && clean !== '.' && clean !== '..';
}

/**
 * Filters dot-prefixed hidden entries when `showHidden` is false.
 */
export function filterHiddenEntries<T extends { name: string }>(
  entries: readonly T[],
  showHidden: boolean,
): T[] {
  if (showHidden) return entries as T[];
  return entries.filter((entry) => !isHiddenEntryName(entry.name));
}

/**
 * Normalizes the Copy Tree ignore list setting.
 * Respects an explicit empty array `[]` (ignore nothing); only falls back to defaults
 * when the setting value is not an array.
 */
export function normalizeTreeIgnorePatterns(customList: unknown): string[] {
  if (Array.isArray(customList)) {
    return customList
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [...DEFAULT_EXPLORER_COPY_TREE_IGNORE];
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const withWildcards = escaped
    .replace(/\*\*/g, '__MS_GLOBSTAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/__MS_GLOBSTAR__/g, '.*');
  return new RegExp(`^${withWildcards}$`, 'i');
}

/**
 * Checks whether a file/folder entry matches any user-configured ignore pattern.
 * Supports exact names (`node_modules`, `.git`), trailing-slash folder names (`dist/`),
 * basename globs (`*.log`, `temp-*`), and relative-path globs (`src/generated/**`).
 */
export function matchesTreeIgnorePattern(
  name: string,
  relPath: string,
  patterns: readonly string[],
): boolean {
  if (patterns.length === 0) return false;
  const cleanName = (name || '').trim();
  const cleanRel = (relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const lowerName = cleanName.toLowerCase();
  const lowerRel = cleanRel.toLowerCase();

  for (const raw of patterns) {
    const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!cleaned) continue;
    const lowerPat = cleaned.toLowerCase();
    const hasSlash = cleaned.includes('/');
    const hasWildcard = cleaned.includes('*') || cleaned.includes('?');

    if (hasSlash) {
      if (hasWildcard) {
        if (lowerRel && globToRegExp(cleaned).test(cleanRel)) return true;
      } else if (lowerRel === lowerPat || lowerRel.startsWith(`${lowerPat}/`)) {
        return true;
      }
      continue;
    }

    if (hasWildcard) {
      if (cleanName && globToRegExp(cleaned).test(cleanName)) return true;
    } else if (lowerName === lowerPat) {
      return true;
    }
  }

  return false;
}

export function normalizeExplorerPath(p: string): string {
  const normalized = (p || '').replace(/\\/g, '/').replace(/\/+$/, '');
  return normalized || '/';
}

function splitSafDocumentUri(norm: string): {
  prefix: string;
  treeDocId: string | null;
  encodedDocId: string;
} | null {
  if (!norm.startsWith('content://')) return null;
  const docMarker = norm.indexOf('/document/');
  if (docMarker === -1) return null;
  const prefix = norm.slice(0, docMarker + '/document/'.length);
  const encodedDocId = norm.slice(docMarker + '/document/'.length);
  const treeMarker = norm.indexOf('/tree/');
  const treeDocId =
    treeMarker !== -1 && treeMarker < docMarker
      ? norm.slice(treeMarker + '/tree/'.length, docMarker)
      : null;
  return { prefix, treeDocId, encodedDocId };
}

export function getExplorerParentDir(p: string): string {
  const norm = normalizeExplorerPath(p);
  if (norm === '/') return '/';

  // Android SAF URIs encode nested path separators as %2F inside `/document/<docId>`.
  const saf = splitSafDocumentUri(norm);
  if (saf) {
    const { prefix, treeDocId, encodedDocId } = saf;
    const lowerDocId = encodedDocId.toLowerCase();
    if (treeDocId && lowerDocId === treeDocId.toLowerCase()) {
      return norm;
    }
    const lastSep = lowerDocId.lastIndexOf('%2f');
    if (lastSep > 0) {
      const candidate = encodedDocId.slice(0, lastSep);
      if (treeDocId && candidate.length < treeDocId.length) {
        return prefix + treeDocId;
      }
      return prefix + candidate;
    }
    const colonIdx = lowerDocId.lastIndexOf('%3a');
    if (colonIdx !== -1 && encodedDocId.length > colonIdx + 3) {
      const candidate = encodedDocId.slice(0, colonIdx + 3);
      if (treeDocId && candidate.length < treeDocId.length) {
        return prefix + treeDocId;
      }
      return prefix + candidate;
    }
    return norm;
  }

  if (norm.startsWith('content://')) {
    return norm;
  }

  const idx = norm.lastIndexOf('/');
  if (idx <= 0) return '/';
  return norm.slice(0, idx);
}

export function getExplorerBaseName(p: string): string {
  const norm = normalizeExplorerPath(p);
  if (norm === '/') return '';

  const saf = splitSafDocumentUri(norm);
  if (saf) {
    const { encodedDocId } = saf;
    const lowerDocId = encodedDocId.toLowerCase();
    const lastSep = lowerDocId.lastIndexOf('%2f');
    const rawName =
      lastSep >= 0
        ? encodedDocId.slice(lastSep + 3)
        : (() => {
            const colonIdx = lowerDocId.lastIndexOf('%3a');
            return colonIdx >= 0 ? encodedDocId.slice(colonIdx + 3) : encodedDocId;
          })();
    try {
      return decodeURIComponent(rawName);
    } catch {
      return rawName;
    }
  }

  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

export function buildIgnoreDirSet(customList?: unknown): Set<string> {
  const source = Array.isArray(customList) && customList.length > 0
    ? customList.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : DEFAULT_EXPLORER_IGNORE_DIRS;
  return new Set(source.map((s) => s.trim().toLowerCase()));
}

export function shouldIgnoreDirName(name: string, ignoreSet: ReadonlySet<string>): boolean {
  const clean = (name || '').trim().toLowerCase();
  if (!clean) return false;
  return ignoreSet.has(clean);
}

function entryMtime(entry: DirEntryLike): number {
  if (typeof entry.mtime === 'number' && Number.isFinite(entry.mtime)) return entry.mtime;
  if (typeof entry.modified === 'number' && Number.isFinite(entry.modified)) return entry.modified;
  return 0;
}

function entrySize(entry: DirEntryLike): number {
  return typeof entry.size === 'number' && Number.isFinite(entry.size) ? entry.size : 0;
}

/** 32-bit FNV-1a hash — fast, allocation-free, deterministic across platforms. */
export function fnv1a32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Computes a cheap order-independent signature for a directory listing:
 * - For normal dirs (<= 5000 entries): mixes count + sum of per-entry hashes (`name|isDir|size|mtime`)
 *   plus XOR for collision resistance.
 * - For huge dirs (> 5000 entries): fast `count + max(mtime)` signature to stay O(n) lightweight.
 */
export function computeDirSignature(entries: readonly DirEntryLike[]): string {
  const count = entries.length;
  if (count === 0) return '0:0:0';

  if (count > LARGE_DIR_FAST_SIGNATURE_THRESHOLD) {
    let maxMtime = 0;
    for (let i = 0; i < count; i++) {
      const m = entryMtime(entries[i]!);
      if (m > maxMtime) maxMtime = m;
    }
    return `fast:${count}:${maxMtime}`;
  }

  let sum = 0;
  let xor = 0;
  for (let i = 0; i < count; i++) {
    const e = entries[i]!;
    const h = fnv1a32(`${e.name}|${e.isDirectory ? 1 : 0}|${entrySize(e)}|${entryMtime(e)}`);
    sum = (sum + h) >>> 0;
    xor = (xor ^ h) >>> 0;
  }
  return `${count}:${sum.toString(36)}:${xor.toString(36)}`;
}

/**
 * Diffs previous and next listings of the same directory by entry name.
 * Detects additions, removals, file↔directory type swaps, and size/mtime modifications.
 */
export function diffDirEntries<T extends DirEntryLike>(
  prev: readonly T[] | undefined,
  next: readonly T[],
): DirDiffResult<T> {
  if (!prev) {
    return {
      changed: true,
      added: [...next],
      removed: [],
      modified: [],
      removedDirPaths: [],
    };
  }

  const prevMap = new Map<string, T>();
  for (let i = 0; i < prev.length; i++) {
    const item = prev[i]!;
    prevMap.set(item.name, item);
  }

  const seenNames = new Set<string>();
  const added: T[] = [];
  const modified: T[] = [];

  for (let i = 0; i < next.length; i++) {
    const curr = next[i]!;
    seenNames.add(curr.name);
    const old = prevMap.get(curr.name);
    if (!old) {
      added.push(curr);
      continue;
    }
    if (
      old.isDirectory !== curr.isDirectory ||
      entrySize(old) !== entrySize(curr) ||
      entryMtime(old) !== entryMtime(curr) ||
      normalizeExplorerPath(old.path) !== normalizeExplorerPath(curr.path)
    ) {
      modified.push(curr);
    }
  }

  const removed: T[] = [];
  const removedDirPaths: string[] = [];
  for (let i = 0; i < prev.length; i++) {
    const old = prev[i]!;
    if (!seenNames.has(old.name)) {
      removed.push(old);
      if (old.isDirectory) {
        removedDirPaths.push(normalizeExplorerPath(old.path));
      }
    } else {
      const matchingNext = next.find((n) => n.name === old.name);
      if (old.isDirectory && matchingNext && !matchingNext.isDirectory) {
        removedDirPaths.push(normalizeExplorerPath(old.path));
      }
    }
  }

  const changed = added.length > 0 || removed.length > 0 || modified.length > 0;
  return { changed, added, removed, modified, removedDirPaths };
}

/**
 * Matches a normalized query against an array of indexed entries for a single workspace root.
 * Checks basename first, then full path. Collects all ancestor directories up to `rootPath`
 * so the tree can virtually expand matching branches without mutating `expandedFolders`.
 */
export function matchNameIndex(
  entries: readonly NameIndexEntry[],
  rawQuery: string,
  rootPath: string,
  limit = 1000,
  parentByPath?: ReadonlyMap<string, string>,
): NameIndexMatchResult {
  const q = (rawQuery || '').trim().toLowerCase();
  const matchedPaths = new Set<string>();
  const ancestorDirs = new Set<string>();
  if (!q) {
    return { matchedPaths, ancestorDirs, matchCount: 0, truncated: false };
  }

  const normRoot = normalizeExplorerPath(rootPath);
  const normRootLower = normRoot.toLowerCase();
  const nameMatches: NameIndexEntry[] = [];
  const pathOnlyMatches: NameIndexEntry[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.nameLower.includes(q)) {
      nameMatches.push(entry);
    } else if (entry.pathLower.includes(q)) {
      pathOnlyMatches.push(entry);
    }
  }

  const combined = nameMatches.length > 0 ? nameMatches.concat(pathOnlyMatches) : pathOnlyMatches;
  const totalCount = combined.length;
  const truncated = totalCount > limit;
  const sliceLen = truncated ? limit : totalCount;

  // Build fallback parent lookup map from entries when caller did not provide one.
  let lookup = parentByPath;
  if (!lookup) {
    const built = new Map<string, string>();
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!;
      if (entry.parentPath) {
        built.set(normalizeExplorerPath(entry.path), normalizeExplorerPath(entry.parentPath));
      }
    }
    if (built.size > 0) {
      lookup = built;
    }
  }

  const resolveParent = (p: string): string => {
    const mapped = lookup?.get(p);
    if (mapped && mapped !== p) return mapped;
    return getExplorerParentDir(p);
  };

  for (let i = 0; i < sliceLen; i++) {
    const entry = combined[i]!;
    const normPath = normalizeExplorerPath(entry.path);
    matchedPaths.add(normPath);

    let parent = entry.parentPath
      ? normalizeExplorerPath(entry.parentPath)
      : resolveParent(normPath);
    let guard = 0;
    while (
      parent &&
      parent !== normRoot &&
      parent.toLowerCase() !== normRootLower &&
      parent !== '/' &&
      guard < 64
    ) {
      ancestorDirs.add(parent);
      const nextParent = resolveParent(parent);
      if (nextParent === parent) break;
      parent = nextParent;
      guard++;
    }
    if (parent === normRoot || parent.toLowerCase() === normRootLower) {
      ancestorDirs.add(normRoot);
    }
  }

  return {
    matchedPaths,
    ancestorDirs,
    matchCount: totalCount,
    truncated,
  };
}

/**
 * Computes relative ancestor chain for any single path up to rootPath (inclusive).
 */
export function collectAncestorsUpToRoot(targetPath: string, rootPath: string): string[] {
  const normTarget = normalizeExplorerPath(targetPath);
  const normRoot = normalizeExplorerPath(rootPath);
  const out: string[] = [];
  let cur = getExplorerParentDir(normTarget);
  let guard = 0;
  while (cur && guard < 64) {
    out.push(cur);
    if (cur === normRoot || cur === '/') break;
    const next = getExplorerParentDir(cur);
    if (next === cur) break;
    cur = next;
    guard++;
  }
  return out;
}
