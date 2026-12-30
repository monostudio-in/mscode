/**
 * Pure helpers for discovering Mono Studio Extension API (`@mscode/api`) `.d.ts`
 * declarations in the active workspace without scanning unrelated hidden folders
 * (such as `.mscode/.local`) or general `node_modules` trees.
 */

export interface FsEntryLike {
  name: string;
  path: string;
  isDirectory: boolean;
}

export interface MinimalFsReader {
  readDir(dir: string): Promise<FsEntryLike[]>;
  readFile(path: string): Promise<string | unknown>;
}

export const MSCODE_API_TYPE_CANDIDATES = [
  '.mscode/types',
  'node_modules/@monostudio/msce/shared/types',
] as const;

export const MAX_MSCODE_TYPE_FILES = 100;
export const MAX_MSCODE_TYPE_DEPTH = 6;
export const MAX_MSCODE_TYPE_FILE_BYTES = 256 * 1024;

function joinPosix(base: string, rel: string): string {
  const cleanBase = base.replace(/\/+$/, '');
  const cleanRel = rel.replace(/^\/+/, '');
  return cleanBase ? `${cleanBase}/${cleanRel}` : `/${cleanRel}`;
}

/**
 * Recursively collects `.d.ts` files from a known type directory (bounded by depth,
 * count, and byte size).
 */
async function readDtsTree(
  fsReader: MinimalFsReader,
  typeRoot: string,
  maxFiles: number,
  maxDepth: number,
  maxFileBytes: number,
): Promise<Array<{ path: string; text: string }>> {
  const results: Array<{ path: string; text: string }> = [];

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > maxDepth || results.length >= maxFiles) return;
    let entries: FsEntryLike[];
    try {
      entries = await fsReader.readDir(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      if (entry.isDirectory) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        await walk(entry.path, depth + 1);
      } else if (/\.d\.ts$/i.test(entry.name)) {
        try {
          const content = await fsReader.readFile(entry.path);
          if (typeof content === 'string' && content.length <= maxFileBytes) {
            results.push({ path: entry.path, text: content });
          }
        } catch {
          /* skip unreadable declaration file */
        }
      }
    }
  };

  await walk(typeRoot, 0);
  return results;
}

/**
 * Loads `@mscode/api` ambient `.d.ts` files from the first available candidate directory:
 * 1. `<rootDir>/.mscode/types` (synced by `@monostudio/msce`)
 * 2. `<rootDir>/node_modules/@monostudio/msce/shared/types` (fallback when `.mscode/` is absent)
 *
 * Returns declarations from only the first populated candidate so conflicting versions
 * are never mixed together.
 */
export async function collectMsCodeApiTypeFiles(
  fsReader: MinimalFsReader,
  rootDir: string,
  options?: {
    maxFiles?: number;
    maxDepth?: number;
    maxFileBytes?: number;
  },
): Promise<Array<{ path: string; text: string }>> {
  if (!rootDir || rootDir === '/') return [];
  const maxFiles = options?.maxFiles ?? MAX_MSCODE_TYPE_FILES;
  const maxDepth = options?.maxDepth ?? MAX_MSCODE_TYPE_DEPTH;
  const maxFileBytes = options?.maxFileBytes ?? MAX_MSCODE_TYPE_FILE_BYTES;

  for (const candidate of MSCODE_API_TYPE_CANDIDATES) {
    const typeDir = joinPosix(rootDir, candidate);
    const files = await readDtsTree(fsReader, typeDir, maxFiles, maxDepth, maxFileBytes);
    if (files.length > 0) {
      return files;
    }
  }
  return [];
}

export interface MinimalFsReadWriter extends MinimalFsReader {
  writeFile(path: string, content: string): Promise<void>;
}

/**
 * Strips single-line/block comments and trailing commas from JSONC safely
 * without modifying string literals.
 */
export function stripJsoncCommentsAndTrailingCommas(input: string): string {
  let out = '';
  let inString = false;
  let quote = '"';
  let escaped = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;
    const next = input[i + 1];

    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) inString = false;
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  let cleaned = '';
  inString = false;
  escaped = false;
  for (let j = 0; j < out.length; j++) {
    const ch = out[j]!;
    if (inString) {
      cleaned += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) inString = false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k]!)) k++;
      if (out[k] === '}' || out[k] === ']') continue;
    }
    cleaned += ch;
  }

  return cleaned;
}

function normalizePathEntry(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

export interface AvailableMsCodeTypePaths {
  hasDotMscode: boolean;
  hasNodeModulesMsce: boolean;
}

/**
 * Computes whether an extension's `tsconfig.json` should be created or patched so
 * terminal `typescript-language-server` resolves `@mscode/api` (and `mscode`) without
 * altering healthy configs or configs using `extends`.
 */
export function computeUpdatedExtensionTsConfig(
  existingRaw: string | null,
  available: AvailableMsCodeTypePaths,
): { content: string; changed: boolean; reason: string } | null {
  const pathEntries: string[] = [];
  if (available.hasDotMscode) {
    pathEntries.push('./.mscode/types/index.d.ts');
  }
  if (available.hasNodeModulesMsce) {
    pathEntries.push('./node_modules/@monostudio/msce/shared/types/index.d.ts');
  }
  if (pathEntries.length === 0) return null;

  const includeEntry = available.hasDotMscode
    ? '.mscode/types/**/*.d.ts'
    : 'node_modules/@monostudio/msce/shared/types/**/*.d.ts';

  if (existingRaw === null) {
    const freshConfig = {
      compilerOptions: {
        target: 'ES2020',
        module: 'ESNext',
        moduleResolution: 'bundler',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        resolveJsonModule: true,
        paths: {
          '@mscode/api': pathEntries,
          mscode: pathEntries,
        },
      },
      include: ['src/**/*', includeEntry],
    };
    return {
      content: `${JSON.stringify(freshConfig, null, 2)}\n`,
      changed: true,
      reason: 'created-tsconfig',
    };
  }

  let parsed: Record<string, any>;
  try {
    const obj = JSON.parse(stripJsoncCommentsAndTrailingCommas(existingRaw));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    parsed = obj as Record<string, any>;
  } catch {
    return null;
  }

  // Never override monorepo/inherited `paths` configurations
  if (parsed.extends) {
    return { content: existingRaw, changed: false, reason: 'uses-extends' };
  }

  const compilerOptions =
    parsed.compilerOptions && typeof parsed.compilerOptions === 'object' && !Array.isArray(parsed.compilerOptions)
      ? (parsed.compilerOptions as Record<string, any>)
      : {};

  const existingPaths =
    compilerOptions.paths && typeof compilerOptions.paths === 'object' && !Array.isArray(compilerOptions.paths)
      ? (compilerOptions.paths as Record<string, unknown>)
      : {};

  const existingApiPaths = Array.isArray(existingPaths['@mscode/api'])
    ? (existingPaths['@mscode/api'] as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];

  const validNormalized = new Set(pathEntries.map(normalizePathEntry));
  const hasWorkingPath = existingApiPaths.some((p) => validNormalized.has(normalizePathEntry(p)));

  const existingIncludes = Array.isArray(parsed.include)
    ? (parsed.include as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];

  const hasWorkingInclude = existingIncludes.some((pat) => {
    const norm = normalizePathEntry(pat);
    if (available.hasDotMscode && norm.startsWith('.mscode/types')) return true;
    if (available.hasNodeModulesMsce && norm.startsWith('node_modules/@monostudio/msce/shared/types')) return true;
    return false;
  });

  if (hasWorkingPath || hasWorkingInclude) {
    return { content: existingRaw, changed: false, reason: 'already-configured' };
  }

  const mergedPaths: Record<string, unknown> = {
    ...existingPaths,
    '@mscode/api': pathEntries,
    ...(!('mscode' in existingPaths) ? { mscode: pathEntries } : {}),
  };

  const nextConfig: Record<string, unknown> = {
    ...parsed,
    compilerOptions: {
      ...compilerOptions,
      paths: mergedPaths,
    },
  };

  return {
    content: `${JSON.stringify(nextConfig, null, 2)}\n`,
    changed: true,
    reason: 'added-mscode-api-paths',
  };
}

async function fileIsReadable(fsReader: MinimalFsReader, absPath: string): Promise<boolean> {
  try {
    const content = await fsReader.readFile(absPath);
    return typeof content === 'string';
  } catch {
    return false;
  }
}

/**
 * Walks upward from a `.ts`/`.tsx` file path (bounded to `rootDir` and max 5 levels)
 * to locate the nearest MS Code extension folder containing `manifest.json(c)` and
 * available `@mscode/api` type declarations.
 */
export async function findNearestMsCodeExtensionRoot(
  fsReader: MinimalFsReader,
  filePath: string,
  rootDir?: string,
): Promise<{ extRoot: string; available: AvailableMsCodeTypePaths } | null> {
  const cleanFile = filePath.replace(/\\/g, '/');
  const cleanRoot = rootDir ? rootDir.replace(/\\/g, '/').replace(/\/+$/, '') : '';
  const lastSlash = cleanFile.lastIndexOf('/');
  if (lastSlash <= 0) return null;

  let cur = cleanFile.slice(0, lastSlash);
  for (let depth = 0; depth < 6; depth++) {
    if (!cur || cur === '/') break;
    const hasManifest =
      (await fileIsReadable(fsReader, joinPosix(cur, 'manifest.json'))) ||
      (await fileIsReadable(fsReader, joinPosix(cur, 'manifest.jsonc')));
    if (hasManifest) {
      const hasDotMscode = await fileIsReadable(fsReader, joinPosix(cur, '.mscode/types/index.d.ts'));
      const hasNodeModulesMsce = await fileIsReadable(
        fsReader,
        joinPosix(cur, 'node_modules/@monostudio/msce/shared/types/index.d.ts'),
      );
      if (hasDotMscode || hasNodeModulesMsce) {
        return {
          extRoot: cur,
          available: { hasDotMscode, hasNodeModulesMsce },
        };
      }
      return null;
    }
    if (cleanRoot && cur === cleanRoot) break;
    const parentSlash = cur.lastIndexOf('/');
    if (parentSlash <= 0) break;
    cur = cur.slice(0, parentSlash);
  }
  return null;
}

/**
 * Ensures terminal-mode `typescript-language-server` can resolve `@mscode/api` for an
 * MS Code extension folder by creating or patching `tsconfig.json` only when needed.
 */
export async function ensureExtensionTsConfigForTerminal(
  fsRW: MinimalFsReadWriter,
  filePath: string,
  rootDir?: string,
): Promise<{ extRoot: string; tsconfigPath: string; reason: string } | null> {
  if (!/\.(?:[cm]?tsx?)$/i.test(filePath)) return null;
  const found = await findNearestMsCodeExtensionRoot(fsRW, filePath, rootDir);
  if (!found) return null;

  const tsconfigPath = joinPosix(found.extRoot, 'tsconfig.json');
  let existingRaw: string | null = null;
  try {
    const raw = await fsRW.readFile(tsconfigPath);
    if (typeof raw === 'string') existingRaw = raw;
  } catch {
    existingRaw = null;
  }

  const next = computeUpdatedExtensionTsConfig(existingRaw, found.available);
  if (!next || !next.changed) return null;

  await fsRW.writeFile(tsconfigPath, next.content);
  return {
    extRoot: found.extRoot,
    tsconfigPath,
    reason: next.reason,
  };
}
