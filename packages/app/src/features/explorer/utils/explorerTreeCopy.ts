// src/features/explorer/utils/explorerTreeCopy.ts

/** Normalize path separators and strip trailing slashes (except root '/'). */
export function normalizePath(p: string): string {
  const cleaned = p.replace(/\\/g, '/').replace(/\/+/g, '/');
  if (cleaned.length > 1 && cleaned.endsWith('/')) {
    return cleaned.slice(0, -1);
  }
  return cleaned;
}

/** Return the parent directory of a normalized path. */
export function getParentDirPath(p: string): string {
  const norm = normalizePath(p);
  const idx = norm.lastIndexOf('/');
  if (idx <= 0) return '/';
  return norm.slice(0, idx);
}

/** True when `candidate` is strictly inside `ancestor` directory. */
export function isDescendantPath(ancestor: string, candidate: string): boolean {
  const a = normalizePath(ancestor);
  const c = normalizePath(candidate);
  if (a === c) return false;
  if (a === '/') return c.startsWith('/');
  return c.startsWith(`${a}/`);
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

/** Convert an absolute path into a path relative to `workspacePath`. */
export function toRelativePath(fullPath: string, workspacePath: string | null): string {
  const normFull = normalizePath(fullPath);
  if (!workspacePath) return normFull;
  const normWs = normalizePath(workspacePath);
  if (normFull === normWs) return '';
  if (normWs === '/') return normFull.replace(/^\/+/, '');
  if (normFull.startsWith(`${normWs}/`)) {
    return normFull.slice(normWs.length + 1);
  }
  return normFull;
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
    (normWs ? normWs.split('/').filter(Boolean).pop() : null) ||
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
