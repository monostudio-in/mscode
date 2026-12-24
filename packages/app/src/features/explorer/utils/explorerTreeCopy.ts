// src/features/explorer/utils/explorerTreeCopy.ts
import {
  getDisplayBaseName,
  resolveRelativePath,
} from '@/features/workspace/workspacePathResolver';

const URI_SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/+/;

/** Normalize path separators and strip trailing slashes (except root '/'), preserving URI schemes like `content://`. */
export function normalizePath(p: string): string {
  const raw = p.replace(/\\/g, '/');
  const schemeMatch = URI_SCHEME_RE.exec(raw);
  let cleaned: string;
  if (schemeMatch) {
    const scheme = schemeMatch[1]!;
    const rest = raw.slice(schemeMatch[0].length).replace(/\/+/g, '/');
    cleaned = `${scheme}://${rest}`;
  } else {
    cleaned = raw.replace(/\/+/g, '/');
  }
  if (cleaned.length > 1 && cleaned.endsWith('/')) {
    return cleaned.slice(0, -1);
  }
  return cleaned;
}

function decodeSafDocId(uri: string): string | null {
  if (!uri.startsWith('content://')) return null;
  const docIdx = uri.indexOf('/document/');
  const raw =
    docIdx !== -1
      ? uri.slice(docIdx + '/document/'.length)
      : uri.includes('/tree/')
        ? uri.slice(uri.indexOf('/tree/') + '/tree/'.length)
        : null;
  if (raw === null) return null;
  try {
    return decodeURIComponent(raw).replace(/\/+$/, '');
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

/** Return the parent directory of a normalized path (including SAF `content://` URIs). */
export function getParentDirPath(p: string): string {
  const norm = normalizePath(p);
  if (norm.startsWith('content://')) {
    const docMarker = norm.indexOf('/document/');
    if (docMarker !== -1) {
      const prefix = norm.slice(0, docMarker + '/document/'.length);
      const encodedDocId = norm.slice(docMarker + '/document/'.length);
      const syntheticSlash = encodedDocId.lastIndexOf('/');
      if (syntheticSlash > 0) {
        return prefix + encodedDocId.slice(0, syntheticSlash);
      }
      const lower = encodedDocId.toLowerCase();
      const lastSep = lower.lastIndexOf('%2f');
      if (lastSep > 0) {
        return prefix + encodedDocId.slice(0, lastSep);
      }
      const colonIdx = lower.lastIndexOf('%3a');
      if (colonIdx !== -1 && encodedDocId.length > colonIdx + 3) {
        return prefix + encodedDocId.slice(0, colonIdx + 3);
      }
    }
    return norm;
  }
  const idx = norm.lastIndexOf('/');
  if (idx <= 0) return '/';
  return norm.slice(0, idx);
}

/** True when `candidate` is strictly inside `ancestor` directory (including SAF URIs). */
export function isDescendantPath(ancestor: string, candidate: string): boolean {
  const a = normalizePath(ancestor);
  const c = normalizePath(candidate);
  if (a === c) return false;
  if (a === '/') return c.startsWith('/');
  if (c.startsWith(`${a}/`)) return true;
  if (a.startsWith('content://') && c.startsWith('content://')) {
    const aAuth = a.slice('content://'.length).split('/')[0];
    const cAuth = c.slice('content://'.length).split('/')[0];
    if (aAuth === cAuth) {
      const aId = decodeSafDocId(a);
      const cId = decodeSafDocId(c);
      if (aId && cId) {
        return cId !== aId && cId.startsWith(`${aId}/`);
      }
    }
  }
  return false;
}

/**
 * Remove any path whose ancestor folder is already included in `paths`.
 * Useful for batch move/copy/delete so folders aren't processed twice with their children.
 */
export function pruneRedundantDescendants(paths: string[]): string[] {
  const unique = Array.from(new Set(paths.map(normalizePath))).sort((a, b) => a.length - b.length);
  const kept: string[] = [];
  for (const p of unique) {
    if (!kept.some((anc) => isDescendantPath(anc, p))) {
      kept.push(p);
    }
  }
  return kept;
}

/** Convert an absolute path or SAF URI into a path relative to `workspacePath`. */
export function toRelativePath(fullPath: string, workspacePath: string | null): string {
  return resolveRelativePath(fullPath, workspacePath);
}

/**
 * Format one or more selected paths as relative paths, one per line.
 */
export function formatRelativePaths(
  selectedPaths: string[],
  workspacePath: string | null,
): string {
  const uniqueRel = Array.from(
    new Set(
      selectedPaths
        .map((p) => toRelativePath(p, workspacePath))
        .filter((rel) => rel.length > 0),
    ),
  ).sort((a, b) => a.localeCompare(b));

  return uniqueRel.join('\n');
}

interface PrunedTreeNode {
  name: string;
  isDir: boolean;
  children: Map<string, PrunedTreeNode>;
}

/**
 * Build a pruned ASCII directory tree that ALWAYS includes:
 * - the workspace root folder,
 * - every ancestor/parent folder leading to each selected item, and
 * - each selected file or folder itself.
 *
 * Unselected siblings and unrelated folders are strictly excluded.
 */
export function buildSelectedTree(
  selectedPaths: string[],
  workspacePath: string | null,
  workspaceName: string | null,
  dirLookup?: Readonly<Record<string, boolean>> | ReadonlySet<string>,
): string {
  const normWs = workspacePath ? normalizePath(workspacePath) : null;
  const rootLabel =
    (workspaceName && workspaceName.trim()) ||
    (normWs ? getDisplayBaseName(normWs, 'PROJECT') : null) ||
    'PROJECT';

  const isPathDir = (fullPath: string): boolean => {
    const norm = normalizePath(fullPath);
    if (!dirLookup) return false;
    if (dirLookup instanceof Set) return dirLookup.has(norm);
    return Boolean((dirLookup as Readonly<Record<string, boolean>>)[norm]);
  };

  const root: PrunedTreeNode = {
    name: rootLabel,
    isDir: true,
    children: new Map(),
  };

  const uniquePaths = Array.from(new Set(selectedPaths.map(normalizePath)));

  for (const fullPath of uniquePaths) {
    const rel = toRelativePath(fullPath, normWs);
    if (!rel) continue;

    const segments = rel.split('/').filter(Boolean);
    let cursor = root;
    let accumPath = normWs && normWs !== '/' ? normWs : '';

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]!;
      accumPath = accumPath ? `${accumPath}/${seg}` : `/${seg}`;
      const isLast = i === segments.length - 1;
      const segIsDir = !isLast || isPathDir(accumPath);

      let child = cursor.children.get(seg);
      if (!child) {
        child = {
          name: seg,
          isDir: segIsDir,
          children: new Map(),
        };
        cursor.children.set(seg, child);
      } else if (segIsDir) {
        child.isDir = true;
      }

      cursor = child;
    }
  }

  const lines: string[] = [`${root.name}/`];

  const renderChildren = (node: PrunedTreeNode, prefix: string) => {
    const sorted = Array.from(node.children.values()).sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    sorted.forEach((child, index) => {
      const isLast = index === sorted.length - 1;
      const connector = isLast ? '└── ' : '├── ';
      const suffix = child.isDir ? '/' : '';
      lines.push(`${prefix}${connector}${child.name}${suffix}`);

      if (child.children.size > 0) {
        const nextPrefix = prefix + (isLast ? '    ' : '│   ');
        renderChildren(child, nextPrefix);
      }
    });
  };

  renderChildren(root, '');
  return lines.join('\n');
}

export interface TreeDirEntry {
  path: string;
  isDirectory: boolean;
}

/**
 * Recursively expand any directory in `selectedPaths` to collect all nested folders and files
 * (with cycle protection and a generous entry cap so mobile WebViews never hang).
 */
export async function collectRecursiveTreePaths(
  selectedPaths: string[],
  dirLookup: Record<string, boolean>,
  readDir: (dirPath: string) => Promise<TreeDirEntry[]>,
  opts?: { maxEntries?: number; isDirectoryFallback?: (targetPath: string) => Promise<boolean> },
): Promise<{ paths: string[]; dirLookup: Record<string, boolean>; truncated: boolean }> {
  const maxEntries = opts?.maxEntries ?? 2000;
  const nextDirLookup: Record<string, boolean> = { ...dirLookup };
  const collected = new Set<string>();
  const visitedDirs = new Set<string>();
  const queue: string[] = [];
  let truncated = false;

  for (const raw of selectedPaths) {
    const norm = normalizePath(raw);
    if (!norm) continue;
    collected.add(norm);

    let isDir = nextDirLookup[norm];
    if (isDir === undefined && opts?.isDirectoryFallback) {
      try {
        isDir = await opts.isDirectoryFallback(norm);
        nextDirLookup[norm] = isDir;
      } catch {
        isDir = false;
      }
    }
    if (isDir && !visitedDirs.has(norm)) {
      visitedDirs.add(norm);
      queue.push(norm);
    }
  }

  while (queue.length > 0 && !truncated) {
    const currentDir = queue.shift()!;
    let entries: TreeDirEntry[];
    try {
      entries = await readDir(currentDir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const childPath = normalizePath(entry.path);
      if (!childPath) continue;
      if (collected.size >= maxEntries) {
        truncated = true;
        break;
      }
      collected.add(childPath);
      if (entry.isDirectory) {
        nextDirLookup[childPath] = true;
        if (!visitedDirs.has(childPath)) {
          visitedDirs.add(childPath);
          queue.push(childPath);
        }
      } else {
        nextDirLookup[childPath] = false;
      }
    }
  }

  return {
    paths: Array.from(collected),
    dirLookup: nextDirLookup,
    truncated,
  };
}

/** Robust clipboard writer with textarea fallback for mobile WebViews. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
