// src/features/editor/components/BreadCrumb/pathProvider.ts
import type { IBreadcrumbItem, IBreadcrumbsPathProvider } from '@monostudio/editor';
import { fs } from '@/core/fileSystem';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useTabStore } from '@/store/tabStore';
import { detectMediaMode } from '@/core/media/mediaKinds';
import { customPreviewerRegistry } from '@/core/extensionAPI/registry/previewerRegistry';
import {
  decodeSafDocumentPath,
  getDisplayBaseName,
  isSafUri,
} from '@/features/workspace/workspacePathResolver';

/**
 * Strips the internal uniqueness timestamp from untitled buffer ids
 * (e.g. `untitled-1-1797732837414` -> `untitled-1`) for human-facing breadcrumbs.
 */
export function formatBreadcrumbDisplayLabel(label: string): string {
  if (!label) return label;
  return label.replace(/^(untitled-\d+)-\d{10,}(?=$|\.)/i, '$1');
}

function normalizeDisplayPath(p: string): string {
  if (!p) return '';
  return decodeSafDocumentPath(p);
}

function parentDirOf(p: string): string {
  if (!p) return '/';
  if (isSafUri(p)) {
    const docMatch = p.match(/^(content:\/\/[^?#]*\/document\/)([^?#]+)(.*)$/);
    if (docMatch) {
      const prefix = docMatch[1]!;
      const encoded = docMatch[2]!;
      const suffix = docMatch[3] ?? '';
      let decoded = encoded;
      for (let i = 0; i < 3; i++) {
        try {
          const next = decodeURIComponent(decoded);
          if (next === decoded) break;
          decoded = next;
        } catch {
          break;
        }
      }
      const trimmed = decoded.length > 1 ? decoded.replace(/\/+$/, '') : decoded;
      const slash = trimmed.lastIndexOf('/');
      if (slash > 0) {
        return `${prefix}${encodeURIComponent(trimmed.slice(0, slash))}${suffix}`;
      }
      const treeMatch = p.match(/^(content:\/\/[^?#]*\/tree\/[^/?#]+)/);
      if (treeMatch) return treeMatch[1]!;
    }
    return p;
  }
  const norm = normalizeDisplayPath(p);
  const idx = norm.lastIndexOf('/');
  if (idx <= 0) return '/';
  return norm.slice(0, idx);
}

function buildSafAncestorUri(rawUri: string, decodedFullPath: string, decodedTargetPath: string): string {
  const docMatch = rawUri.match(/^(content:\/\/[^?#]*\/document\/)([^?#]+)(.*)$/);
  if (!docMatch) return decodedTargetPath;
  const prefix = docMatch[1]!;
  const suffix = docMatch[3] ?? '';
  if (decodedTargetPath === decodedFullPath) return rawUri;
  return `${prefix}${encodeURIComponent(decodedTargetPath)}${suffix}`;
}

/** Reads sorted directory children (folders first, then files alphabetically) as breadcrumb items. */
export async function readBreadcrumbDirectory(dirPath: string): Promise<IBreadcrumbItem[]> {
  try {
    const entries = await fs.readDir(dirPath);
    if (!Array.isArray(entries)) return [];
    const sorted = [...entries].sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
    return sorted.map((entry) => ({
      id: `path:${entry.path}`,
      kind: entry.isDirectory ? 'folder' : 'file',
      label: getDisplayBaseName(entry.name || entry.path, entry.name),
      uri: entry.path,
      path: entry.path,
      isDirectory: entry.isDirectory,
    }));
  } catch {
    return [];
  }
}

/**
 * Builds an `IBreadcrumbsPathProvider` wired to MSCode's virtual/native FS,
 * explorer workspace root, and tab manager.
 */
export function createAppBreadcrumbsPathProvider(fallbackFilePath: string): IBreadcrumbsPathProvider {
  return {
    getPath(uri: string): IBreadcrumbItem[] {
      const raw = uri && !uri.startsWith('inmemory:') ? uri : fallbackFilePath;
      if (!raw) return [];
      const rawIsSaf = isSafUri(raw);
      const fullPath = normalizeDisplayPath(raw);
      if (!fullPath) return [];

      const wsRootRaw = useExplorerStore.getState().workspacePath;
      const wsRoot = wsRootRaw ? normalizeDisplayPath(wsRootRaw) : '';

      let relPath = fullPath;
      let prefixBase = '';
      if (wsRoot && wsRoot !== '/' && (fullPath === wsRoot || fullPath.startsWith(wsRoot + '/'))) {
        relPath = fullPath.slice(wsRoot.length).replace(/^\/+/, '');
        prefixBase = wsRoot;
      } else {
        relPath = fullPath.replace(/^\/+/, '');
        prefixBase = '';
      }

      const parts = relPath.split('/').filter(Boolean);
      if (parts.length === 0) {
        return [
          {
            id: `path:${raw}`,
            kind: 'file',
            label: formatBreadcrumbDisplayLabel(getDisplayBaseName(raw, fullPath)),
            uri: raw,
            path: raw,
            isDirectory: false,
          },
        ];
      }

      const items: IBreadcrumbItem[] = [];
      let accum = prefixBase;
      for (let i = 0; i < parts.length; i++) {
        const seg = parts[i]!;
        accum = accum ? `${accum}/${seg}` : `/${seg}`;
        const isLast = i === parts.length - 1;
        const itemPath = rawIsSaf
          ? buildSafAncestorUri(raw, fullPath, accum)
          : accum;
        items.push({
          id: `path:${itemPath}`,
          kind: isLast ? 'file' : 'folder',
          label: isLast ? formatBreadcrumbDisplayLabel(seg) : seg,
          uri: itemPath,
          path: itemPath,
          isDirectory: !isLast,
        });
      }
      return items;
    },

    async getSiblings(item: IBreadcrumbItem): Promise<IBreadcrumbItem[]> {
      const target = item.path || item.uri || fallbackFilePath;
      if (!target) return [];
      const dir = parentDirOf(target);
      return readBreadcrumbDirectory(dir);
    },

    openItem(item: IBreadcrumbItem): void {
      if (item.isDirectory || item.kind === 'folder') return;
      const path = item.path || item.uri;
      if (!path) return;
      const isMedia = detectMediaMode(path) !== 'unknown';
      const hasPreviewer = Boolean(customPreviewerRegistry.getPreviewerForExtension(path));
      const hideChrome = isMedia || hasPreviewer;
      useTabStore.getState().addTab({
        id: path,
        type: 'code',
        title: item.label || getDisplayBaseName(path, path),
        filePath: path,
        ...(hideChrome ? { showStatusBar: false, showBreadcrumb: false } : {}),
      });
    },
  };
}
