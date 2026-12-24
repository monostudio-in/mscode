// packages/app/src/features/workspace/workspacePathResolver.ts
// Pure, unit-testable multi-root workspace path normalization, identity,
// longest-prefix resolution, overlap detection, and legacy migration helpers.

export type WorkspaceKind = 'empty' | 'folder' | 'workspace';

export interface WorkspaceFolderCapabilities {
  shell: boolean;
  git: boolean;
  lsp: boolean;
  watch: boolean;
}

export interface WorkspaceFolder {
  /** Stable ID derived from normalized URI (NOT index). */
  id: string;
  /** Canonical URI or absolute path (SAF content:// tree URI preserved for foreign app data). */
  uri: string;
  /** Real POSIX filesystem path if resolvable; null for sandboxed SAF URIs. */
  path: string | null;
  /** Display name shown in Explorer, tabs, and Quick Open (user rename allowed). */
  name: string;
  /** Position in the workspace root list (0-based). */
  index: number;
  /** Backing storage kind. */
  kind: 'fs' | 'saf';
  /** Optional accent color dot shown in multi-root Explorer headers. */
  color?: string;
  /** Feature capability flags for this root. */
  capabilities: WorkspaceFolderCapabilities;
  /** True when the folder could not be accessed/found during restore. */
  unavailable?: boolean;
}

export interface WorkspaceFolderInput {
  uri: string;
  name?: string;
  color?: string;
  unavailable?: boolean;
}

export interface ResolvedWorkspaceFolder {
  folder: WorkspaceFolder;
  relativePath: string;
}

export type OverlapKind =
  | 'none'
  | 'duplicate'
  | 'parent-of-existing'
  | 'child-of-existing';

export interface OverlapResult {
  kind: OverlapKind;
  conflicts: WorkspaceFolder[];
}

export interface PersistedWorkspaceFolder {
  uri: string;
  name?: string;
  color?: string;
}

export interface PersistedLastWorkspace {
  folders?: PersistedWorkspaceFolder[];
  activeFolderId?: string | null;
  // Legacy single-root fields kept for one release for backward compatibility
  name?: string | null;
  path?: string | null;
  expandedFolders?: string[];
  scrollTop?: number;
  scrollLeft?: number;
  scrollSavedAt?: number;
}

export const WORKSPACE_FOLDER_COLORS = [
  '#4c8dff',
  '#3fb950',
  '#d29922',
  '#a371f7',
  '#f778ba',
  '#39c5cf',
  '#f07152',
  '#8b949e',
] as const;

const FULL_CAPABILITIES: WorkspaceFolderCapabilities = {
  shell: true,
  git: true,
  lsp: true,
  watch: true,
};

const SAF_LIMITED_CAPABILITIES: WorkspaceFolderCapabilities = {
  shell: false,
  git: false,
  lsp: false,
  watch: false,
};

const MAX_RESOLVE_CACHE = 512;
const resolveCache = new Map<string, ResolvedWorkspaceFolder | null>();
let lastCacheFoldersKey = '';

function isForeignAppDataPath(rawPath: string): boolean {
  return (
    (rawPath.startsWith('/data/data/') || rawPath.startsWith('/data/user/')) &&
    !rawPath.includes('/com.editor.mscode/')
  );
}

/** True when `input` is an Android Storage Access Framework `content://` URI. */
export function isSafUri(input: string | null | undefined): boolean {
  return typeof input === 'string' && input.trim().startsWith('content://');
}

/**
 * True when native Git CLI can safely execute directly against `input`.
 * Returns false for empty strings, SAF `content://` URIs (e.g. Termux), and
 * foreign app-private POSIX paths that MS Code cannot access directly.
 */
export function isGitSupportedPath(input: string | null | undefined): boolean {
  if (!input) return false;
  const trimmed = input.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('content://')) return false;
  if (isForeignAppDataPath(trimmed)) return false;
  return true;
}

/** Decode percent-encoded URI segments up to `maxPasses` times without throwing. */
function decodeUriRepeatedly(raw: string, maxPasses = 3): string {
  let out = raw;
  for (let i = 0; i < maxPasses; i++) {
    try {
      const next = decodeURIComponent(out);
      if (next === out) break;
      out = next;
    } catch {
      break;
    }
  }
  return out;
}

/**
 * Decode any path or SAF URI (`content://.../tree/...` or `.../document/...`,
 * including Termux `%2Fdata%2Fdata%2Fcom.termux...` URIs and bare percent-encoded
 * strings) into a clean human-readable POSIX path for UI display, naming, and breadcrumbs.
 *
 * NOTE: Do NOT use this for filesystem I/O on foreign app storage — keep using
 * `resolveSafToPathIfAccessible()` (which preserves `content://` for Termux).
 */
export function decodeSafDocumentPath(input: string | null | undefined): string {
  if (!input) return '';
  let out = input.trim();
  if (!out) return '';

  if (/^file:\/\//i.test(out)) {
    out = decodeUriRepeatedly(out.replace(/^file:\/\//i, ''));
  }

  if (/^content:\/+/i.test(out)) {
    const safNormalized = out.replace(/^content:\/+/i, 'content://');
    const docMatch = safNormalized.match(/\/document\/([^?#]+)/);
    const treeMatch = safNormalized.match(/\/tree\/([^/?#]+)/);
    const encoded = docMatch?.[1] ?? treeMatch?.[1] ?? '';
    if (encoded) {
      const decoded = decodeUriRepeatedly(encoded);
      if (decoded.startsWith('primary:')) {
        const rel = decoded.slice('primary:'.length).replace(/^\/+/, '');
        out = rel ? `/storage/emulated/0/${rel}` : '/storage/emulated/0';
      } else if (decoded.startsWith('raw:')) {
        out = decoded.slice(4);
      } else if (/^[A-Fa-f0-9-]+:/.test(decoded)) {
        const idx = decoded.indexOf(':');
        const vol = decoded.slice(0, idx);
        const rel = decoded.slice(idx + 1).replace(/^\/+/, '');
        out = rel ? `/storage/${vol}/${rel}` : `/storage/${vol}`;
      } else if (decoded.startsWith('/')) {
        out = decoded;
      } else if (decoded.includes(':')) {
        const idx = decoded.indexOf(':');
        const rel = decoded.slice(idx + 1).replace(/^\/+/, '');
        out = rel ? `/${rel}` : decoded;
      } else {
        out = decoded;
      }
    }
  } else if (/%2[fF]|%252[fF]|%3[aA]|%20/.test(out)) {
    out = decodeUriRepeatedly(out);
  }

  const normalized = out.replace(/\\/g, '/').replace(/\/+/g, '/');
  if (normalized.length > 1) {
    return normalized.replace(/\/+$/, '');
  }
  return normalized;
}

const TERMUX_FILES_PREFIX_RE = /^\/data\/(?:data|user\/\d+)\/com\.termux\/files\/(.+)$/;
const ENCODED_PATH_HINT_RE = /%2[fF]|%252[fF]|%3[aA]|%20/;

/**
 * Format any filesystem path or SAF URI into a clean human-readable path for
 * UI display, tooltips, and Copy Path.
 * - Termux SAF URIs (`content://com.termux.documents/.../files/home/Code/a.js`)
 *   and bare percent-encoded Termux paths become `home/Code/a.js`.
 * - Accessible SAF URIs (`primary:Code/a.js`) become `/storage/emulated/0/Code/a.js`.
 * - Regular POSIX paths are returned unchanged so CLI/terminal usage stays intact.
 */
export function formatFriendlyPath(input: string | null | undefined): string {
  if (!input) return '';
  const trimmed = input.trim();
  if (!trimmed) return '';
  const isSaf = /^content:\/+/i.test(trimmed);
  const isEncoded = ENCODED_PATH_HINT_RE.test(trimmed);
  if (isSaf || isEncoded) {
    const decoded = decodeSafDocumentPath(trimmed);
    const termuxMatch = TERMUX_FILES_PREFIX_RE.exec(decoded);
    if (termuxMatch) {
      return termuxMatch[1]!;
    }
    return decoded;
  }
  return trimmed;
}

/**
 * Resolve a path (including SAF `content://`, collapsed `content:/`, or bare
 * percent-encoded URIs) relative to `workspacePath` (also SAF-decoded). Falls
 * back to `formatFriendlyPath(fullPath)` when outside the open workspace.
 */
export function resolveRelativePath(
  fullPath: string | null | undefined,
  workspacePath: string | null | undefined,
): string {
  if (!fullPath) return '';
  const rawFull = fullPath.trim();
  if (!rawFull) return '';
  const isFullSaf = /^content:\/+/i.test(rawFull);
  const isFullEncoded = ENCODED_PATH_HINT_RE.test(rawFull);
  const isWsSaf = Boolean(workspacePath && /^content:\/+/i.test(workspacePath.trim()));
  const isWsEncoded = Boolean(workspacePath && ENCODED_PATH_HINT_RE.test(workspacePath.trim()));
  const needsDecode = isFullSaf || isFullEncoded || isWsSaf || isWsEncoded;

  const decodedFull = needsDecode
    ? decodeSafDocumentPath(rawFull)
    : rawFull.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/(.)\/+$/, '$1');

  if (!workspacePath || !workspacePath.trim()) {
    return isFullSaf || isFullEncoded ? formatFriendlyPath(rawFull) : decodedFull;
  }

  const decodedWs = needsDecode
    ? decodeSafDocumentPath(workspacePath)
    : workspacePath.trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/(.)\/+$/, '$1');

  if (!decodedWs) {
    return isFullSaf || isFullEncoded ? formatFriendlyPath(rawFull) : decodedFull;
  }
  if (decodedFull === decodedWs) return '';
  if (decodedWs === '/') return decodedFull.replace(/^\/+/, '');
  if (decodedFull.startsWith(`${decodedWs}/`)) {
    return decodedFull.slice(decodedWs.length + 1);
  }
  return isFullSaf || isFullEncoded ? formatFriendlyPath(rawFull) : decodedFull;
}

/**
 * Extract a clean display file/folder base name from any POSIX path, `file://` URI,
 * SAF `content://` URI (including Termux `%2Fdata%2Fdata%2Fcom.termux...`), or encoded segment.
 */
export function getDisplayBaseName(input: string | null | undefined, fallback = ''): string {
  const decoded = decodeSafDocumentPath(input);
  if (!decoded) return fallback;
  const segs = decoded.split('/').filter(Boolean);
  return segs.length > 0 ? segs[segs.length - 1]! : fallback;
}

/**
 * Decode SAF `content://.../tree/...` or `.../document/...` URIs to a real path
 * when accessible (e.g. `primary:Code` -> `/storage/emulated/0/Code`).
 * Foreign app-private storage (e.g. Termux) remains a `content://` URI.
 */
export function resolveSafToPathIfAccessible(uri: string): string | null {
  if (!uri.startsWith('content://')) return uri;
  try {
    const match = uri.match(/\/(?:tree|document)\/([^?#]+)/);
    if (!match) return null;
    const docId = decodeUriRepeatedly(match[1]!, 2);
    if (docId.startsWith('primary:')) {
      const rel = docId.slice('primary:'.length).replace(/^\/+/, '');
      return rel ? `/storage/emulated/0/${rel}` : '/storage/emulated/0';
    }
    if (docId.startsWith('raw:')) {
      const rawPath = docId.slice(4);
      return isForeignAppDataPath(rawPath) ? null : rawPath;
    }
    if (docId.startsWith('/')) {
      return isForeignAppDataPath(docId) ? null : docId;
    }
    if (/^[A-Fa-f0-9-]+:/.test(docId)) {
      const idx = docId.indexOf(':');
      const vol = docId.slice(0, idx);
      const rel = docId.slice(idx + 1).replace(/^\/+/, '');
      return rel ? `/storage/${vol}/${rel}` : `/storage/${vol}`;
    }
  } catch {
    /* ignore malformed URI */
  }
  return null;
}

/**
 * Normalize a workspace folder URI or file path for comparison:
 * - Strips `file://` scheme
 * - Resolves `/sdcard` <-> `/storage/emulated/0` to canonical `/storage/emulated/0`
 * - Resolves accessible SAF `content://` URIs to POSIX paths
 * - Normalizes backslashes and removes trailing slashes (except root `/`)
 */
export function normalizeWorkspaceUri(input: string): string {
  if (!input) return '';
  let raw = input.trim();
  if (/^file:\/\//i.test(raw)) {
    raw = decodeUriRepeatedly(raw.replace(/^file:\/\//i, ''), 2);
  }

  if (raw.startsWith('content://')) {
    const resolved = resolveSafToPathIfAccessible(raw);
    if (resolved) {
      raw = resolved;
    } else {
      return raw.replace(/\/+$/, '');
    }
  }

  let normalized = raw.replace(/\\/g, '/').replace(/\/+/g, '/');
  if (normalized === '/sdcard' || normalized.startsWith('/sdcard/')) {
    normalized = `/storage/emulated/0${normalized.slice('/sdcard'.length)}`;
  }
  if (normalized.length > 1) {
    normalized = normalized.replace(/\/+$/, '');
  }
  return normalized;
}

/**
 * Return a comparison key that treats `/sdcard/...` and `/storage/emulated/0/...`
 * identically and keeps SAF doc URIs stable.
 */
function toComparisonKey(input: string): string {
  return normalizeWorkspaceUri(input);
}

/** Extract a human-readable default display name from a path or SAF URI. */
export function deriveFolderName(uri: string): string {
  const normalized = normalizeWorkspaceUri(uri);
  if (normalized.startsWith('content://')) {
    return getDisplayBaseName(normalized, 'SAF Folder');
  }
  return getDisplayBaseName(normalized, 'PROJECT');
}

/**
 * Determine folder storage kind and default capability flags.
 */
export function detectFolderKindAndCapabilities(uri: string): {
  kind: 'fs' | 'saf';
  path: string | null;
  capabilities: WorkspaceFolderCapabilities;
} {
  const normalized = normalizeWorkspaceUri(uri);
  if (normalized.startsWith('content://')) {
    return {
      kind: 'saf',
      path: null,
      capabilities: { ...SAF_LIMITED_CAPABILITIES },
    };
  }
  return {
    kind: 'fs',
    path: normalized || null,
    capabilities: { ...FULL_CAPABILITIES },
  };
}

/** Synchronous deterministic FNV-1a 64-bit-ish hex ID for folder identity. */
export function computeFolderId(uri: string): string {
  const key = toComparisonKey(uri);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `wf_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

/**
 * Build a complete `WorkspaceFolder` object from minimal input.
 */
export function buildWorkspaceFolder(
  input: WorkspaceFolderInput,
  index: number,
  colorFallback?: string,
): WorkspaceFolder {
  const normalizedUri = normalizeWorkspaceUri(input.uri);
  const { kind, path, capabilities } = detectFolderKindAndCapabilities(normalizedUri);
  return {
    id: computeFolderId(normalizedUri),
    uri: normalizedUri,
    path,
    name: input.name?.trim() || deriveFolderName(normalizedUri),
    index,
    kind,
    color: input.color ?? colorFallback,
    capabilities,
    ...(input.unavailable ? { unavailable: true } : {}),
  };
}

/** Deduplicate and re-index a list of folder inputs while preserving first occurrence order. */
export function normalizeFolderList(inputs: WorkspaceFolderInput[]): WorkspaceFolder[] {
  const seen = new Set<string>();
  const result: WorkspaceFolder[] = [];
  for (const input of inputs) {
    if (!input?.uri || !input.uri.trim()) continue;
    const norm = normalizeWorkspaceUri(input.uri);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    const defaultColor = WORKSPACE_FOLDER_COLORS[result.length % WORKSPACE_FOLDER_COLORS.length];
    result.push(buildWorkspaceFolder({ ...input, uri: norm }, result.length, defaultColor));
  }
  return result;
}

/**
 * Synchronous workspace identity string.
 * Order-independent for multi-root workspaces.
 */
export function computeWorkspaceIdSync(folders: ReadonlyArray<{ uri: string }>): string {
  if (!folders || folders.length === 0) return 'empty';
  if (folders.length === 1) {
    return toComparisonKey(folders[0]!.uri);
  }
  const sorted = [...new Set(folders.map((f) => toComparisonKey(f.uri)))].sort();
  return `multi:${sorted.join('\n')}`;
}

async function sha1Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-1', bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Compute storage directory hash key:
 * - 0 folders -> `'default_workspace'`
 * - 1 folder  -> `SHA-1(single path)` (IDENTICAL to legacy `getWorkspaceHash(path)`)
 * - 2+ folders -> `SHA-1(sorted(normalized URIs).join('\n'))` (order-independent)
 */
export async function computeWorkspaceStorageKey(
  folders: ReadonlyArray<{ uri: string }>,
): Promise<string> {
  if (!folders || folders.length === 0) return 'default_workspace';
  if (folders.length === 1) {
    const raw = folders[0]!.uri;
    if (!raw || raw === '/') return 'default_workspace';
    return sha1Hex(raw);
  }
  const sorted = [...new Set(folders.map((f) => toComparisonKey(f.uri)))].sort();
  return sha1Hex(sorted.join('\n'));
}

function isInsideRoot(candidateKey: string, rootKey: string): boolean {
  if (!candidateKey || !rootKey) return false;
  if (candidateKey === rootKey) return true;
  if (rootKey === '/') return candidateKey.startsWith('/');
  // For SAF content:// URIs, compare exact match or `/`-delimited / `%2F`-delimited child
  if (rootKey.startsWith('content://') && candidateKey.startsWith('content://')) {
    return (
      candidateKey.startsWith(`${rootKey}/`) ||
      candidateKey.startsWith(`${rootKey}%2F`) ||
      candidateKey.startsWith(`${rootKey}%2f`)
    );
  }
  return candidateKey.startsWith(`${rootKey}/`);
}

function extractRelativePath(candidateKey: string, rootKey: string): string {
  if (candidateKey === rootKey) return '';
  if (rootKey === '/') return candidateKey.replace(/^\/+/, '');
  if (candidateKey.startsWith(`${rootKey}/`)) {
    return candidateKey.slice(rootKey.length + 1);
  }
  if (candidateKey.startsWith(`${rootKey}%2F`) || candidateKey.startsWith(`${rootKey}%2f`)) {
    const tail = candidateKey.slice(rootKey.length + 3);
    try {
      return decodeURIComponent(tail);
    } catch {
      return tail;
    }
  }
  return candidateKey;
}

/**
 * Longest-prefix owning folder lookup.
 * Caches recent lookups keyed by input string + current folder list signature.
 */
export function resolveFolderForPath(
  folders: ReadonlyArray<WorkspaceFolder>,
  pathOrUri: string | null | undefined,
): ResolvedWorkspaceFolder | null {
  if (!pathOrUri || !folders || folders.length === 0) return null;

  const foldersSig = folders.map((f) => `${f.id}:${f.uri}`).join('|');
  if (foldersSig !== lastCacheFoldersKey) {
    resolveCache.clear();
    lastCacheFoldersKey = foldersSig;
  }

  const cacheHit = resolveCache.get(pathOrUri);
  if (cacheHit !== undefined) return cacheHit;

  const targetKey = toComparisonKey(pathOrUri);
  let best: WorkspaceFolder | null = null;
  let bestLen = -1;

  for (const folder of folders) {
    const rootKey = toComparisonKey(folder.uri);
    if (!rootKey) continue;
    if (isInsideRoot(targetKey, rootKey) && rootKey.length > bestLen) {
      best = folder;
      bestLen = rootKey.length;
    }
  }

  const result: ResolvedWorkspaceFolder | null = best
    ? {
        folder: best,
        relativePath: extractRelativePath(targetKey, toComparisonKey(best.uri)),
      }
    : null;

  if (resolveCache.size >= MAX_RESOLVE_CACHE) {
    const firstKey = resolveCache.keys().next().value;
    if (firstKey !== undefined) resolveCache.delete(firstKey);
  }
  resolveCache.set(pathOrUri, result);
  return result;
}

/** Clear resolver cache (useful in tests). */
export function clearWorkspaceResolverCache(): void {
  resolveCache.clear();
  lastCacheFoldersKey = '';
}

/**
 * Check whether adding `candidateUri` duplicates or nests with existing roots.
 */
export function detectFolderOverlap(
  existingFolders: ReadonlyArray<WorkspaceFolder>,
  candidateUri: string,
): OverlapResult {
  const candidateKey = toComparisonKey(candidateUri);
  if (!candidateKey) return { kind: 'none', conflicts: [] };

  const duplicates: WorkspaceFolder[] = [];
  const childrenInsideCandidate: WorkspaceFolder[] = [];
  const parentsOfCandidate: WorkspaceFolder[] = [];

  for (const folder of existingFolders) {
    const existingKey = toComparisonKey(folder.uri);
    if (!existingKey) continue;
    if (candidateKey === existingKey) {
      duplicates.push(folder);
    } else if (isInsideRoot(existingKey, candidateKey)) {
      childrenInsideCandidate.push(folder);
    } else if (isInsideRoot(candidateKey, existingKey)) {
      parentsOfCandidate.push(folder);
    }
  }

  if (duplicates.length > 0) {
    return { kind: 'duplicate', conflicts: duplicates };
  }
  if (childrenInsideCandidate.length > 0) {
    return { kind: 'parent-of-existing', conflicts: childrenInsideCandidate };
  }
  if (parentsOfCandidate.length > 0) {
    return { kind: 'child-of-existing', conflicts: parentsOfCandidate };
  }
  return { kind: 'none', conflicts: [] };
}

/**
 * Warn when a user selects an extremely broad root (e.g. `/`, `/sdcard`, `/storage/emulated/0`).
 */
export function isBroadRootPath(uri: string): boolean {
  const key = toComparisonKey(uri);
  if (!key) return false;
  if (key === '/' || key === '/storage' || key === '/storage/emulated/0') return true;
  if (/^\/storage\/[A-Fa-f0-9-]+$/.test(key)) return true;
  return false;
}

/**
 * Build a concise parent path hint for disambiguating duplicate folder names
 * or displaying root subtitles in multi-root Explorer headers.
 */
export function getFolderSubtitle(folder: WorkspaceFolder, allFolders: ReadonlyArray<WorkspaceFolder>): string {
  const sameName = allFolders.filter(
    (f) => f.id !== folder.id && f.name.toLowerCase() === folder.name.toLowerCase(),
  );
  if (folder.kind === 'saf') {
    return sameName.length > 0 ? formatFriendlyPath(folder.uri) : 'SAF';
  }
  const clean = folder.path || folder.uri;
  const segs = clean.split('/').filter(Boolean);
  if (segs.length <= 1) return '';
  const parentSegs = segs.slice(0, -1);
  if (sameName.length > 0) {
    return parentSegs.slice(-3).join('/');
  }
  return parentSegs.length > 3 ? `${parentSegs.slice(0, 3).join('/')}/..` : parentSegs.join('/');
}

/**
 * Migrate legacy `lastWorkspace: { name, path }` or new `{ folders: [...] }`
 * into normalized `WorkspaceFolderInput[]` + `activeFolderId`.
 */
export function migrateLegacyLastWorkspace(
  raw: PersistedLastWorkspace | null | undefined,
): { folders: WorkspaceFolderInput[]; activeFolderId: string | null } {
  if (!raw || typeof raw !== 'object') {
    return { folders: [], activeFolderId: null };
  }
  if (Array.isArray(raw.folders) && raw.folders.length > 0) {
    const valid = raw.folders
      .filter((f): f is PersistedWorkspaceFolder => Boolean(f && typeof f.uri === 'string' && f.uri.trim()))
      .map((f) => ({
        uri: normalizeWorkspaceUri(f.uri),
        name: typeof f.name === 'string' ? f.name : undefined,
        color: typeof f.color === 'string' ? f.color : undefined,
      }));
    return {
      folders: valid,
      activeFolderId: typeof raw.activeFolderId === 'string' ? raw.activeFolderId : null,
    };
  }
  if (typeof raw.path === 'string' && raw.path.trim()) {
    const uri = normalizeWorkspaceUri(raw.path);
    return {
      folders: [{ uri, name: typeof raw.name === 'string' ? raw.name : undefined }],
      activeFolderId: computeFolderId(uri),
    };
  }
  return { folders: [], activeFolderId: null };
}

/** Serialize workspace folders cleanly (preserving legacy `name`/`path` for one release). */
export function serializeLastWorkspace(
  folders: ReadonlyArray<WorkspaceFolder>,
  activeFolderId: string | null,
  extras?: Partial<PersistedLastWorkspace>,
): PersistedLastWorkspace | null {
  if (folders.length === 0) return null;
  const active = folders.find((f) => f.id === activeFolderId) ?? folders[0]!;
  return {
    ...extras,
    folders: folders.map((f) => ({
      uri: f.uri,
      name: f.name,
      ...(f.color ? { color: f.color } : {}),
    })),
    activeFolderId: active.id,
    name: active.name,
    path: active.uri,
  };
}
