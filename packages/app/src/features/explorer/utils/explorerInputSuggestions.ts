// src/features/explorer/utils/explorerInputSuggestions.ts
// Memory-bounded, project-aware file & folder name suggestion engine for Explorer inputs.
import {
  decodeSafDocumentPath,
  getDisplayBaseName,
  isSafUri,
} from '@/features/workspace/workspacePathResolver';

export type ExplorerInputKind = 'newFile' | 'newFolder' | 'rename';

export interface SimpleDirEntry {
  path: string;
  isDirectory: boolean;
}

export interface ExplorerSuggestionItem {
  /** Full text value to insert into the input when accepted (includes any typed path prefix). */
  insertText: string;
  /** Short display label shown in the completion palette (leaf name). */
  label: string;
  /** Whether the suggestion represents a directory. */
  isDirectory: boolean;
  /** Compact category / origin tag shown on the right side of the palette row. */
  detail: string;
  /** Matched character indices within `label` for MonoEditor-style highlight. */
  matchIndices: number[];
  /** Ranking score (higher is better). */
  score: number;
  /** True when a file with this name already exists in the target directory. */
  exists?: boolean;
}

export interface ComputeSuggestionsParams {
  query: string;
  kind: ExplorerInputKind;
  parentPath: string;
  initialValue?: string;
  loadedDirEntries: Record<string, SimpleDirEntry[]>;
  /** Optional shallow listing of the currently typed nested directory (if not in loadedDirEntries). */
  extraDirEntries?: SimpleDirEntry[];
  maxResults?: number;
}

// ── Tiny Bounded LRU Directory Cache (keeps RAM usage minimal on huge repos) ──
const MAX_CACHED_DIRS = 20;
const MAX_ENTRIES_PER_DIR = 120;
const CACHE_TTL_MS = 25_000;

interface CachedDirListing {
  entries: SimpleDirEntry[];
  ts: number;
}

const shallowDirCache = new Map<string, CachedDirListing>();

function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
}

function getBaseName(p: string): string {
  return getDisplayBaseName(p, '');
}

export function getCachedShallowDir(dirPath: string): SimpleDirEntry[] | null {
  const key = normPath(dirPath);
  const hit = shallowDirCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > CACHE_TTL_MS) {
    shallowDirCache.delete(key);
    return null;
  }
  // Refresh LRU order
  shallowDirCache.delete(key);
  shallowDirCache.set(key, hit);
  return hit.entries;
}

export function setCachedShallowDir(dirPath: string, entries: SimpleDirEntry[]): void {
  const key = normPath(dirPath);
  const bounded = entries.slice(0, MAX_ENTRIES_PER_DIR);
  if (shallowDirCache.has(key)) {
    shallowDirCache.delete(key);
  } else if (shallowDirCache.size >= MAX_CACHED_DIRS) {
    const oldestKey = shallowDirCache.keys().next().value;
    if (oldestKey !== undefined) {
      shallowDirCache.delete(oldestKey);
    }
  }
  shallowDirCache.set(key, { entries: bounded, ts: Date.now() });
}

export function clearExplorerSuggestionCache(): void {
  shallowDirCache.clear();
}

export function getExplorerSuggestionCacheSize(): number {
  return shallowDirCache.size;
}

const COMMON_FOLDER_NAMES = [
  'components',
  'hooks',
  'utils',
  'services',
  'store',
  'types',
  'styles',
  'assets',
  'tests',
  'config',
  'lib',
  'pages',
  'api',
  'models',
  'constants',
];

const COMMON_FILE_NAMES = [
  'index.ts',
  'index.tsx',
  'index.js',
  'index.css',
  'types.ts',
  'utils.ts',
  'constants.ts',
  'README.md',
  'styles.css',
];

const COMMON_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.css',
  '.json',
  '.md',
  '.html',
  '.scss',
  '.py',
  '.env',
  '.yaml',
];

const RENAME_EXT_PAIRS: Record<string, string[]> = {
  '.js': ['.ts', '.jsx', '.mjs', '.cjs'],
  '.jsx': ['.tsx', '.js', '.ts'],
  '.ts': ['.tsx', '.js', '.d.ts', '.test.ts'],
  '.tsx': ['.ts', '.jsx', '.css', '.module.css', '.test.tsx'],
  '.css': ['.scss', '.module.css', '.less'],
  '.scss': ['.css', '.module.scss'],
  '.json': ['.jsonc', '.yaml', '.ts'],
  '.md': ['.mdx', '.txt'],
  '.html': ['.htm', '.css', '.js'],
};

/**
 * Lightweight fuzzy + prefix matcher returning matched character indices and score.
 * Returns null if `query` does not match `candidate`.
 */
export function matchNameFuzzy(
  query: string,
  candidate: string,
): { score: number; indices: number[] } | null {
  if (!query) return { score: 10, indices: [] };

  const q = query.toLowerCase();
  const c = candidate.toLowerCase();

  // Exact prefix match gets top priority
  if (c.startsWith(q)) {
    const indices: number[] = [];
    for (let i = 0; i < q.length; i++) indices.push(i);
    const exactBonus = c.length === q.length ? 30 : 0;
    const caseBonus = candidate.startsWith(query) ? 15 : 0;
    return { score: 220 + exactBonus + caseBonus - Math.min(40, candidate.length - query.length), indices };
  }

  // Contiguous substring match
  const subIdx = c.indexOf(q);
  if (subIdx >= 0) {
    const indices: number[] = [];
    for (let i = 0; i < q.length; i++) indices.push(subIdx + i);
    const wordStart =
      subIdx === 0 || /[-_./\s]/.test(candidate[subIdx - 1]!) ||
      (candidate[subIdx] !== candidate[subIdx]!.toLowerCase());
    return { score: 150 + (wordStart ? 25 : 0) - subIdx, indices };
  }

  // Subsequence fuzzy match
  const indices: number[] = [];
  let qi = 0;
  let consecutive = 0;
  let bonus = 0;
  for (let ci = 0; ci < c.length && qi < q.length; ci++) {
    if (c[ci] === q[qi]) {
      indices.push(ci);
      if (ci === 0 || /[-_./\s]/.test(candidate[ci - 1]!)) bonus += 10;
      if (indices.length > 1 && indices[indices.length - 2] === ci - 1) {
        consecutive += 1;
        bonus += 6;
      }
      qi += 1;
    }
  }
  if (qi !== q.length) return null;

  const spread = indices.length > 1 ? indices[indices.length - 1]! - indices[0]! : 0;
  return { score: 90 + bonus + consecutive * 3 - spread, indices };
}

/**
 * Computes inline ghost/shadow suffix text when `topInsertText` extends `query` as a prefix.
 * Preserves user's typed casing and returns only the remaining suffix to draw as shadow text.
 */
export function computeGhostSuffix(query: string, topInsertText: string | undefined): string {
  if (!query || !topInsertText) return '';
  if (topInsertText.length <= query.length) return '';
  if (topInsertText.toLowerCase().startsWith(query.toLowerCase())) {
    return topInsertText.slice(query.length);
  }
  return '';
}

function getEntriesForDir(
  dirPath: string,
  loadedDirEntries: Record<string, SimpleDirEntry[]>,
  extraDirEntries?: SimpleDirEntry[],
): SimpleDirEntry[] {
  const normalized = normPath(dirPath);
  const direct = loadedDirEntries[dirPath] || loadedDirEntries[normalized];
  if (direct && direct.length > 0) return direct;
  if (extraDirEntries && extraDirEntries.length > 0) return extraDirEntries;
  return getCachedShallowDir(normalized) ?? [];
}

/**
 * Computes ranked, memory-efficient suggestions for Explorer New File, New Folder, or Rename inputs.
 */
export function computeExplorerSuggestions(
  params: ComputeSuggestionsParams,
): ExplorerSuggestionItem[] {
  const {
    query,
    kind,
    parentPath,
    initialValue = '',
    loadedDirEntries,
    extraDirEntries,
    maxResults = 10,
  } = params;

  const raw = query.replace(/\\/g, '/');
  const slashIdx = kind === 'rename' ? -1 : raw.lastIndexOf('/');
  const dirPrefix = slashIdx >= 0 ? raw.slice(0, slashIdx + 1) : '';
  const leafQuery = slashIdx >= 0 ? raw.slice(slashIdx + 1) : raw;

  const baseParent = normPath(parentPath || '/');
  const cleanRelDir = dirPrefix.replace(/^\/+/, '').replace(/\/+$/, '');
  let targetDir: string;
  if (!cleanRelDir) {
    targetDir = baseParent;
  } else if (isSafUri(baseParent)) {
    const docMatch = baseParent.match(/^(content:\/\/[^?#]*\/document\/)([^?#]+)(.*)$/);
    const decodedBase = decodeSafDocumentPath(baseParent);
    if (docMatch && decodedBase) {
      targetDir = `${docMatch[1]}${encodeURIComponent(`${decodedBase}/${cleanRelDir}`)}${docMatch[3] ?? ''}`;
    } else if (/^content:\/\/[^?#]*\/tree\/[^/?#]+$/.test(baseParent) && decodedBase) {
      targetDir = `${baseParent}/document/${encodeURIComponent(`${decodedBase}/${cleanRelDir}`)}`;
    } else {
      targetDir = `${baseParent}/${cleanRelDir}`;
    }
  } else {
    targetDir = baseParent === '/' ? `/${cleanRelDir}` : `${baseParent}/${cleanRelDir}`;
  }

  const targetEntries = getEntriesForDir(targetDir, loadedDirEntries, extraDirEntries);
  const existingNamesInTarget = new Set<string>();
  const existingFileExts = new Map<string, number>();

  for (const entry of targetEntries) {
    const name = getBaseName(entry.path);
    if (!name) continue;
    existingNamesInTarget.add(name.toLowerCase());
    if (!entry.isDirectory) {
      const dot = name.lastIndexOf('.');
      if (dot > 0 && dot < name.length - 1) {
        const ext = name.slice(dot).toLowerCase();
        existingFileExts.set(ext, (existingFileExts.get(ext) ?? 0) + 1);
      }
    }
  }

  // Top sibling extensions sorted by frequency in the target folder
  const siblingExts = Array.from(existingFileExts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([ext]) => ext)
    .slice(0, 6);

  // Deduplicated candidate pool (bounded for low memory)
  interface Candidate {
    label: string;
    insertText: string;
    isDirectory: boolean;
    detail: string;
    boost: number;
  }

  const candidateMap = new Map<string, Candidate>();
  const addCandidate = (c: Candidate) => {
    const key = `${c.isDirectory ? 'd' : 'f'}:${c.insertText.toLowerCase()}`;
    const prev = candidateMap.get(key);
    if (!prev || c.boost > prev.boost) {
      candidateMap.set(key, c);
    }
  };

  const initialLower = initialValue.trim().toLowerCase();

  // 1. Existing subfolders in targetDir (great for path navigation like `components/Button.tsx`!)
  if (kind !== 'rename') {
    for (const entry of targetEntries) {
      if (!entry.isDirectory) continue;
      const name = getBaseName(entry.path);
      if (!name || name === '.git' || name === 'node_modules') continue;
      addCandidate({
        label: `${name}/`,
        insertText: `${dirPrefix}${name}/`,
        isDirectory: true,
        detail: 'folder',
        boost: kind === 'newFolder' ? 65 : 62,
      });
    }
  }

  // 2. Sibling-aware extension completion for files & rename
  if (kind === 'newFile' || kind === 'rename') {
    const trimmedLeaf = leafQuery.trim();
    const dotIdx = trimmedLeaf.lastIndexOf('.');

    // Case A: User typed stem + trailing dot (`Header.`) -> suggest sibling & common extensions
    if (trimmedLeaf.length > 1 && dotIdx === trimmedLeaf.length - 1) {
      const stem = trimmedLeaf.slice(0, -1);
      const extPool = Array.from(new Set([...siblingExts, ...COMMON_EXTENSIONS]));
      extPool.forEach((ext, i) => {
        const full = `${stem}${ext}`;
        if (kind === 'newFile' && existingNamesInTarget.has(full.toLowerCase())) return;
        if (kind === 'rename' && full.toLowerCase() === initialLower) return;
        addCandidate({
          label: full,
          insertText: `${dirPrefix}${full}`,
          isDirectory: false,
          detail: siblingExts.includes(ext) ? 'sibling ext' : 'ext',
          boost: siblingExts.includes(ext) ? 55 - i : 30 - i,
        });
      });
    }
    // Case B: User typed stem without dot (`Header`) -> infer sibling extensions
    else if (trimmedLeaf.length >= 2 && dotIdx === -1) {
      const extPool = siblingExts.length > 0 ? siblingExts.slice(0, 4) : ['.ts', '.tsx', '.js', '.css'];
      extPool.forEach((ext, i) => {
        const full = `${trimmedLeaf}${ext}`;
        if (kind === 'newFile' && existingNamesInTarget.has(full.toLowerCase())) return;
        if (kind === 'rename' && full.toLowerCase() === initialLower) return;
        addCandidate({
          label: full,
          insertText: `${dirPrefix}${full}`,
          isDirectory: false,
          detail: siblingExts.includes(ext) ? 'sibling ext' : 'template',
          boost: (siblingExts.includes(ext) ? 42 : 20) - i,
        });
      });
    }
    // Case C: Rename extension swap suggestions (e.g. `App.tsx` -> `App.ts`, `App.css`, `App.test.tsx`)
    if (kind === 'rename' && initialValue) {
      const initDot = initialValue.lastIndexOf('.');
      if (initDot > 0) {
        const stem = initialValue.slice(0, initDot);
        const curExt = initialValue.slice(initDot).toLowerCase();
        const swaps = Array.from(new Set([...(RENAME_EXT_PAIRS[curExt] ?? []), ...siblingExts]));
        swaps.forEach((ext, i) => {
          if (ext === curExt) return;
          const swapped = `${stem}${ext}`;
          if (existingNamesInTarget.has(swapped.toLowerCase())) return;
          addCandidate({
            label: swapped,
            insertText: swapped,
            isDirectory: false,
            detail: 'rename ext',
            boost: 36 - i,
          });
        });
      }
    }
  }

  // 3. Project-wide unique file & folder names already in memory (`loadedDirEntries`, bounded at 180)
  let projectScanCount = 0;
  const MAX_PROJECT_SCAN = 180;
  for (const dirEntries of Object.values(loadedDirEntries)) {
    if (projectScanCount >= MAX_PROJECT_SCAN) break;
    if (!Array.isArray(dirEntries)) continue;
    for (const entry of dirEntries) {
      if (projectScanCount >= MAX_PROJECT_SCAN) break;
      const name = getBaseName(entry.path);
      if (!name || name === '.git' || name === 'node_modules') continue;
      projectScanCount += 1;

      if (kind === 'newFolder') {
        if (!entry.isDirectory) continue;
        if (existingNamesInTarget.has(name.toLowerCase())) continue;
        addCandidate({
          label: name,
          insertText: `${dirPrefix}${name}`,
          isDirectory: true,
          detail: 'project folder',
          boost: 32,
        });
      } else {
        if (entry.isDirectory) {
          if (kind === 'rename') continue;
          if (!existingNamesInTarget.has(name.toLowerCase())) {
            addCandidate({
              label: `${name}/`,
              insertText: `${dirPrefix}${name}/`,
              isDirectory: true,
              detail: 'project folder',
              boost: 18,
            });
          }
          continue;
        }
        if (kind === 'newFile' && existingNamesInTarget.has(name.toLowerCase())) {
          // Still allow showing project files if the user explicitly searches, but slightly lower priority
          addCandidate({
            label: name,
            insertText: `${dirPrefix}${name}`,
            isDirectory: false,
            detail: 'exists here',
            boost: -15,
          });
          continue;
        }
        if (kind === 'rename' && name.toLowerCase() === initialLower) continue;
        addCandidate({
          label: name,
          insertText: `${dirPrefix}${name}`,
          isDirectory: false,
          detail: 'project file',
          boost: 26,
        });
      }
    }
  }

  // 4. Common folder / file templates (not already present in targetDir)
  if (kind === 'newFolder') {
    for (const folder of COMMON_FOLDER_NAMES) {
      if (existingNamesInTarget.has(folder.toLowerCase())) continue;
      addCandidate({
        label: folder,
        insertText: `${dirPrefix}${folder}`,
        isDirectory: true,
        detail: 'common',
        boost: 16,
      });
    }
  } else if (kind === 'newFile') {
    for (const fileName of COMMON_FILE_NAMES) {
      if (existingNamesInTarget.has(fileName.toLowerCase())) continue;
      addCandidate({
        label: fileName,
        insertText: `${dirPrefix}${fileName}`,
        isDirectory: false,
        detail: 'common',
        boost: 14,
      });
    }
  }

  // Score & filter against leafQuery
  const results: ExplorerSuggestionItem[] = [];
  for (const cand of candidateMap.values()) {
    const match = matchNameFuzzy(leafQuery, cand.label);
    if (!match) continue;
    // Do not suggest an exact identical string when user already finished typing it
    if (leafQuery && cand.insertText.toLowerCase() === raw.toLowerCase()) continue;

    results.push({
      insertText: cand.insertText,
      label: cand.label,
      isDirectory: cand.isDirectory,
      detail: cand.detail,
      matchIndices: match.indices,
      score: match.score + cand.boost,
    });
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.label.localeCompare(b.label);
  });

  return results.slice(0, maxResults);
}
