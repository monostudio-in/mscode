// src/features/explorer/utils/explorerTargetPath.ts
// Pure helpers for validating real filesystem paths vs. virtual editor URIs
// and safely resolving Explorer create targets.

export interface ExplorerSelectedItemRef {
  path: string;
  isDirectory: boolean;
}

const VIRTUAL_URI_SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/+/;
const ALLOWED_DISK_URI_SCHEMES = new Set(['file', 'ms-storage', 'content']);

function normSlashes(raw: string): string {
  const replaced = raw.replace(/\\/g, '/');
  const schemeMatch = VIRTUAL_URI_SCHEME_RE.exec(replaced);
  let cleaned: string;
  if (schemeMatch) {
    const scheme = schemeMatch[1]!;
    const rest = replaced.slice(schemeMatch[0].length).replace(/\/+/g, '/');
    cleaned = `${scheme}://${rest}`;
  } else {
    cleaned = replaced.replace(/\/+/g, '/');
  }
  if (cleaned.length > 1 && cleaned.endsWith('/')) {
    return cleaned.slice(0, -1);
  }
  return cleaned;
}

/**
 * Returns true if the given path belongs to a virtual/internal editor tab
 * (`mscode://internal/...`, `untitled-...`, `search://...`, `webview://...`, etc.)
 * rather than an on-disk or SAF filesystem entry.
 */
export function isVirtualOrInternalPath(rawPath?: string | null): boolean {
  if (!rawPath) return true;
  const trimmed = rawPath.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('untitled') || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return true;
  }

  const schemeMatch = VIRTUAL_URI_SCHEME_RE.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase();
    return !ALLOWED_DISK_URI_SCHEMES.has(scheme);
  }

  return false;
}

function decodeSafIdForCompare(uri: string): string {
  const docIdx = uri.indexOf('/document/');
  if (docIdx !== -1) {
    const rest = uri.slice(docIdx + '/document/'.length);
    try {
      return decodeURIComponent(rest).replace(/\/+$/, '');
    } catch {
      return rest.replace(/\/+$/, '');
    }
  }
  const treeIdx = uri.indexOf('/tree/');
  if (treeIdx !== -1) {
    const rest = uri.slice(treeIdx + '/tree/'.length);
    try {
      return decodeURIComponent(rest).replace(/\/+$/, '');
    } catch {
      return rest.replace(/\/+$/, '');
    }
  }
  return uri;
}

/**
 * Checks whether `candidatePath` is a valid real filesystem path belonging to
 * `workspacePath` (or any real path if `workspacePath` is null).
 */
export function isSelectableExplorerPath(
  candidatePath?: string | null,
  workspacePath?: string | null,
): boolean {
  if (isVirtualOrInternalPath(candidatePath)) return false;
  if (!workspacePath || isVirtualOrInternalPath(workspacePath)) return true;

  const normCandidate = normSlashes(candidatePath!.trim());
  const normWs = normSlashes(workspacePath.trim());
  if (!normCandidate || !normWs) return false;
  if (normWs === '/') return normCandidate.startsWith('/');
  if (normCandidate === normWs || normCandidate.startsWith(`${normWs}/`)) return true;

  if (normCandidate.startsWith('content://') && normWs.startsWith('content://')) {
    const candAuth = normCandidate.slice('content://'.length).split('/')[0];
    const wsAuth = normWs.slice('content://'.length).split('/')[0];
    if (candAuth === wsAuth) {
      const candId = decodeSafIdForCompare(normCandidate);
      const wsId = decodeSafIdForCompare(normWs);
      return candId === wsId || candId.startsWith(`${wsId}/`);
    }
  }
  return false;
}

function parentDirOf(rawPath: string): string {
  const norm = normSlashes(rawPath);
  if (norm.startsWith('content://')) {
    const docMarker = norm.indexOf('/document/');
    if (docMarker !== -1) {
      const prefix = norm.slice(0, docMarker + '/document/'.length);
      const encodedDocId = norm.slice(docMarker + '/document/'.length);
      const syntheticSlash = encodedDocId.lastIndexOf('/');
      if (syntheticSlash > 0) {
        return prefix + encodedDocId.slice(0, syntheticSlash);
      }
      const treeMarker = norm.indexOf('/tree/');
      const treeDocId =
        treeMarker !== -1 && treeMarker < docMarker
          ? norm.slice(treeMarker + '/tree/'.length, docMarker)
          : null;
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
    return norm;
  }
  const schemeMatch = VIRTUAL_URI_SCHEME_RE.exec(norm);
  if (schemeMatch) {
    const prefix = `${schemeMatch[1]}://`;
    const rest = norm.slice(prefix.length);
    const idx = rest.lastIndexOf('/');
    return idx > 0 ? `${prefix}${rest.slice(0, idx)}` : norm;
  }
  const idx = norm.lastIndexOf('/');
  if (idx < 0) return '/';
  if (idx === 0) return '/';
  return norm.slice(0, idx);
}

/**
 * Resolves the safe parent directory path when creating a new file or folder
 * from Explorer actions. Never returns virtual URIs like `mscode://internal`.
 */
export function resolveExplorerTargetParentPath(
  selectedItem: ExplorerSelectedItemRef | null | undefined,
  workspacePath: string | null | undefined,
): string {
  const safeWorkspace =
    workspacePath && !isVirtualOrInternalPath(workspacePath)
      ? normSlashes(workspacePath)
      : '/';

  if (!selectedItem || !selectedItem.path) {
    return safeWorkspace;
  }

  if (!isSelectableExplorerPath(selectedItem.path, workspacePath)) {
    return safeWorkspace;
  }

  if (selectedItem.isDirectory) {
    return normSlashes(selectedItem.path) || safeWorkspace;
  }

  const parent = parentDirOf(selectedItem.path);
  if (isVirtualOrInternalPath(parent)) {
    return safeWorkspace;
  }
  if (workspacePath && !isSelectableExplorerPath(parent, workspacePath)) {
    return safeWorkspace;
  }
  return parent || safeWorkspace;
}
