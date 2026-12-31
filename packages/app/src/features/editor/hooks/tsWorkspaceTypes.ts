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

export interface ComputeTsConfigOptions {
  /**
   * Force adding explicit `compilerOptions.paths` entries for `@mscode/api` / `mscode`
   * even when `include` already covers a type folder (used when terminal `tsserver`
   * still reported TS2307 for `@mscode/api`).
   */
  forcePaths?: boolean;
}

/**
 * Returns true when an LSP diagnostic represents TypeScript error 2307
 * ("Cannot find module '@mscode/api'" or "'mscode'").
 */
export function isMissingMsCodeApiDiagnostic(diag: unknown): boolean {
  if (!diag || typeof diag !== 'object') return false;
  const d = diag as { code?: unknown; message?: unknown };
  const rawCode =
    typeof d.code === 'object' && d.code !== null
      ? (d.code as { value?: unknown }).value
      : d.code;
  const codeStr = rawCode !== undefined && rawCode !== null ? String(rawCode).trim() : '';
  if (codeStr !== '2307') return false;
  const msg = typeof d.message === 'string' ? d.message : '';
  return /Cannot find module\s+['"](?:@mscode\/api|mscode)['"]/i.test(msg);
}

function normalizeRelativeBaseUrl(baseUrl: unknown): string {
  if (typeof baseUrl !== 'string') return '';
  const cleaned = baseUrl.replace(/\\/g, '/').trim().replace(/^\.\//, '').replace(/\/+$/, '');
  if (!cleaned || cleaned === '.') return '';
  if (cleaned.startsWith('/') || /^[a-zA-Z]:\//.test(cleaned)) return '';
  return cleaned;
}

function rebaseFromBaseUrl(rootRelPath: string, baseUrl: string): string {
  const cleanTarget = rootRelPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!baseUrl) return `./${cleanTarget}`;
  const baseParts = baseUrl.split('/').filter((seg) => seg && seg !== '.');
  if (baseParts.some((seg) => seg === '..')) return `./${cleanTarget}`;
  const up = '../'.repeat(baseParts.length);
  return `${up}${cleanTarget}`;
}

/**
 * Computes whether an extension's `tsconfig.json` should be created or patched so
 * terminal `typescript-language-server` resolves `@mscode/api` (and `mscode`) without
 * altering healthy configs or configs using `extends`.
 */
export function computeUpdatedExtensionTsConfig(
  existingRaw: string | null,
  available: AvailableMsCodeTypePaths,
  options?: ComputeTsConfigOptions,
): { content: string; changed: boolean; reason: string } | null {
  const rootRelEntries: string[] = [];
  if (available.hasDotMscode) {
    rootRelEntries.push('.mscode/types/index.d.ts');
  }
  if (available.hasNodeModulesMsce) {
    rootRelEntries.push('node_modules/@monostudio/msce/shared/types/index.d.ts');
  }
  if (rootRelEntries.length === 0) return null;
  const pathEntries = rootRelEntries.map((p) => `./${p}`);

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

  const baseUrl = normalizeRelativeBaseUrl(compilerOptions.baseUrl);
  const resolvedPathEntries = rootRelEntries.map((p) => rebaseFromBaseUrl(p, baseUrl));

  const existingPaths =
    compilerOptions.paths && typeof compilerOptions.paths === 'object' && !Array.isArray(compilerOptions.paths)
      ? (compilerOptions.paths as Record<string, unknown>)
      : {};

  const existingApiPaths = Array.isArray(existingPaths['@mscode/api'])
    ? (existingPaths['@mscode/api'] as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];

  const validNormalized = new Set(resolvedPathEntries.map(normalizePathEntry));
  const hasWorkingPath = existingApiPaths.some((p) => validNormalized.has(normalizePathEntry(p)));

  const existingIncludes = Array.isArray(parsed.include)
    ? (parsed.include as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];

  const hasExplicitFiles = Array.isArray(parsed.files);
  const hasWorkingInclude =
    !hasExplicitFiles &&
    existingIncludes.some((pat) => {
      const norm = normalizePathEntry(pat);
      if (available.hasDotMscode && norm.startsWith('.mscode/types')) return true;
      if (available.hasNodeModulesMsce && norm.startsWith('node_modules/@monostudio/msce/shared/types')) return true;
      return false;
    });

  if (hasWorkingPath || (!options?.forcePaths && hasWorkingInclude)) {
    return { content: existingRaw, changed: false, reason: 'already-configured' };
  }

  const mergedPaths: Record<string, unknown> = {
    ...existingPaths,
    '@mscode/api': resolvedPathEntries,
    ...(!('mscode' in existingPaths) ? { mscode: resolvedPathEntries } : {}),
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

function canonicalBoundaryPath(p: string): string {
  return p
    .replace(/\\/g, '/')
    .replace(/^\/storage\/emulated\/0(?=\/|$)/i, '/sdcard')
    .replace(/\/+$/, '');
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
 * Walks upward from a `.ts`/`.tsx` file path (bounded to `rootDir` and max 6 levels)
 * to locate the nearest MS Code extension folder containing `manifest.json(c)` (or
 * installed `@monostudio/msce` types) and available `@mscode/api` type declarations.
 */
export async function findNearestMsCodeExtensionRoot(
  fsReader: MinimalFsReader,
  filePath: string,
  rootDir?: string,
): Promise<{ extRoot: string; available: AvailableMsCodeTypePaths } | null> {
  const cleanFile = filePath.replace(/\\/g, '/');
  const cleanRoot = rootDir ? canonicalBoundaryPath(rootDir) : '';
  const lastSlash = cleanFile.lastIndexOf('/');
  if (lastSlash <= 0) return null;

  let cur = cleanFile.slice(0, lastSlash);
  for (let depth = 0; depth < 6; depth++) {
    if (!cur || cur === '/') break;
    const hasManifest =
      (await fileIsReadable(fsReader, joinPosix(cur, 'manifest.json'))) ||
      (await fileIsReadable(fsReader, joinPosix(cur, 'manifest.jsonc')));
    const hasNodeModulesMsce = await fileIsReadable(
      fsReader,
      joinPosix(cur, 'node_modules/@monostudio/msce/shared/types/index.d.ts'),
    );
    if (hasManifest || hasNodeModulesMsce) {
      const hasDotMscode = await fileIsReadable(fsReader, joinPosix(cur, '.mscode/types/index.d.ts'));
      if (hasDotMscode || hasNodeModulesMsce) {
        return {
          extRoot: cur,
          available: { hasDotMscode, hasNodeModulesMsce },
        };
      }
      return null;
    }
    if (cleanRoot && canonicalBoundaryPath(cur) === cleanRoot) break;
    const parentSlash = cur.lastIndexOf('/');
    if (parentSlash <= 0) break;
    cur = cur.slice(0, parentSlash);
  }
  return null;
}

export interface InspectExtensionTsConfigResult {
  status:
    | 'created-tsconfig'
    | 'added-mscode-api-paths'
    | 'already-configured'
    | 'uses-extends'
    | 'parse-failed'
    | 'missing-types'
    | 'not-ts';
  extRoot?: string;
  tsconfigPath?: string;
  available?: AvailableMsCodeTypePaths;
}

/**
 * Inspects and (when needed) creates or patches an extension's `tsconfig.json` for
 * terminal-mode `typescript-language-server`, returning full status details for recovery
 * and diagnostics logging.
 */
export async function inspectAndEnsureExtensionTsConfigForTerminal(
  fsRW: MinimalFsReadWriter,
  filePath: string,
  rootDir?: string,
  options?: ComputeTsConfigOptions,
): Promise<InspectExtensionTsConfigResult> {
  if (!/\.(?:[cm]?tsx?)$/i.test(filePath)) return { status: 'not-ts' };
  const found = await findNearestMsCodeExtensionRoot(fsRW, filePath, rootDir);
  if (!found) return { status: 'missing-types' };

  const tsconfigPath = joinPosix(found.extRoot, 'tsconfig.json');
  let existingRaw: string | null = null;
  try {
    const raw = await fsRW.readFile(tsconfigPath);
    if (typeof raw === 'string') existingRaw = raw;
  } catch {
    existingRaw = null;
  }

  const next = computeUpdatedExtensionTsConfig(existingRaw, found.available, options);
  if (!next) {
    return {
      status: 'parse-failed',
      extRoot: found.extRoot,
      tsconfigPath,
      available: found.available,
    };
  }

  if (!next.changed) {
    return {
      status: next.reason === 'uses-extends' ? 'uses-extends' : 'already-configured',
      extRoot: found.extRoot,
      tsconfigPath,
      available: found.available,
    };
  }

  await fsRW.writeFile(tsconfigPath, next.content);
  return {
    status: next.reason === 'created-tsconfig' ? 'created-tsconfig' : 'added-mscode-api-paths',
    extRoot: found.extRoot,
    tsconfigPath,
    available: found.available,
  };
}

/**
 * Ensures terminal-mode `typescript-language-server` can resolve `@mscode/api` for an
 * MS Code extension folder by creating or patching `tsconfig.json` only when needed.
 */
export async function ensureExtensionTsConfigForTerminal(
  fsRW: MinimalFsReadWriter,
  filePath: string,
  rootDir?: string,
  options?: ComputeTsConfigOptions,
): Promise<{ extRoot: string; tsconfigPath: string; reason: string } | null> {
  const res = await inspectAndEnsureExtensionTsConfigForTerminal(fsRW, filePath, rootDir, options);
  if (
    (res.status === 'created-tsconfig' || res.status === 'added-mscode-api-paths') &&
    res.extRoot &&
    res.tsconfigPath
  ) {
    return {
      extRoot: res.extRoot,
      tsconfigPath: res.tsconfigPath,
      reason: res.status,
    };
  }
  return null;
}

export interface MsCodeApiDebugSnapshot {
  tsconfig: string | null;
  hasDotMscodeGlobals: boolean;
  hasDotMscodeCommands: boolean;
  dotMscodeIndexBytes: number;
  dotMscodeIndexHead: string;
  nmMsceIndexBytes: number;
  nmMsceHasGlobals: boolean;
  dotMscodeDirCount: number;
}

async function readTextSafe(fsReader: MinimalFsReader, absPath: string): Promise<string | null> {
  try {
    const raw = await fsReader.readFile(absPath);
    return typeof raw === 'string' ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Gathers a compact, single-line diagnostic snapshot when terminal `tsserver` still
 * reports TS2307 for `@mscode/api` after restart. Never throws.
 */
export async function collectMsCodeApiDebugSnapshot(
  fsReader: MinimalFsReader,
  extRoot: string,
  tsconfigPath?: string,
): Promise<MsCodeApiDebugSnapshot> {
  const cfgPath = tsconfigPath || joinPosix(extRoot, 'tsconfig.json');
  const [rawCfg, dotIndex, nmIndex, dotGlobals, dotCommands, nmGlobals] = await Promise.all([
    readTextSafe(fsReader, cfgPath),
    readTextSafe(fsReader, joinPosix(extRoot, '.mscode/types/index.d.ts')),
    readTextSafe(fsReader, joinPosix(extRoot, 'node_modules/@monostudio/msce/shared/types/index.d.ts')),
    readTextSafe(fsReader, joinPosix(extRoot, '.mscode/types/core/globals.d.ts')),
    readTextSafe(fsReader, joinPosix(extRoot, '.mscode/types/modules/commands/commands.d.ts')),
    readTextSafe(fsReader, joinPosix(extRoot, 'node_modules/@monostudio/msce/shared/types/core/globals.d.ts')),
  ]);

  let dotMscodeDirCount = -1;
  try {
    const entries = await fsReader.readDir(joinPosix(extRoot, '.mscode/types'));
    dotMscodeDirCount = Array.isArray(entries) ? entries.length : -1;
  } catch {
    dotMscodeDirCount = -1;
  }

  let compactCfg: string | null = null;
  if (rawCfg !== null) {
    try {
      const parsed = JSON.parse(stripJsoncCommentsAndTrailingCommas(rawCfg));
      compactCfg = JSON.stringify(parsed).slice(0, 600);
    } catch {
      compactCfg = rawCfg.replace(/\s+/g, ' ').trim().slice(0, 400);
    }
  }

  return {
    tsconfig: compactCfg,
    hasDotMscodeGlobals: dotGlobals !== null && dotGlobals.length > 0,
    hasDotMscodeCommands: dotCommands !== null && dotCommands.length > 0,
    dotMscodeIndexBytes: dotIndex ? dotIndex.length : -1,
    dotMscodeIndexHead: dotIndex ? dotIndex.replace(/\s+/g, ' ').trim().slice(0, 120) : '',
    nmMsceIndexBytes: nmIndex ? nmIndex.length : -1,
    nmMsceHasGlobals: nmGlobals !== null && nmGlobals.length > 0,
    dotMscodeDirCount,
  };
}
