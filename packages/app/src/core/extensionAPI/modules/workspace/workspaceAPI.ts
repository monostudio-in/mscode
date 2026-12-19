import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useWorkspaceFoldersStore } from '@/features/workspace/workspaceFoldersStore';
import { resolveFolderForPath } from '@/features/workspace/workspacePathResolver';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { fs } from '@/core/fileSystem';
import {
  isWorkspaceTrusted,
  requestWorkspaceTrust,
} from '@/core/services/workspaceTrustService';

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__GLOBSTAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/__GLOBSTAR__/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

function toExtensionFolder(folder: { uri: string; name: string; index: number }) {
  const uri = folder.uri.startsWith('file://') || folder.uri.startsWith('content://')
    ? folder.uri
    : `file://${folder.uri}`;
  return { uri, name: folder.name, index: folder.index };
}

export const createWorkspaceAPI = (extId = 'extension') => ({
  /**
   * @deprecated Prefer `workspaceFolders` and `getWorkspaceFolder(uri)`.
   * Returns the active (or first) workspace root path.
   */
  get workspacePath(): string | undefined {
    const active = useWorkspaceFoldersStore.getState().getActiveFolder();
    return active?.uri || useExplorerStore.getState().workspacePath || undefined;
  },

  /**
   * The name of the current workspace (folder name for single-root, joined label for multi-root).
   */
  get name(): string | undefined {
    const { folders } = useWorkspaceFoldersStore.getState();
    if (folders.length > 1) return folders.map((f) => f.name).join(' + ');
    if (folders.length === 1) return folders[0]!.name;
    return useExplorerStore.getState().workspaceName || undefined;
  },

  /**
   * Saved workspace file path when open from a `.mscode-workspace` file.
   */
  get workspaceFile(): string | undefined {
    return useWorkspaceFoldersStore.getState().workspaceFile || undefined;
  },

  /**
   * Active workspace folder list (VS Code compatible, multi-root aware).
   */
  get workspaceFolders(): Array<{ uri: string; name: string; index: number }> | undefined {
    const { folders } = useWorkspaceFoldersStore.getState();
    if (folders.length > 0) {
      return folders.map((f) => toExtensionFolder(f));
    }
    const ws = useExplorerStore.getState().workspacePath;
    if (!ws) return undefined;
    const wsName = useExplorerStore.getState().workspaceName || ws.split('/').pop() || 'workspace';
    return [toExtensionFolder({ uri: ws, name: wsName, index: 0 })];
  },

  /**
   * Return the workspace folder owning `pathOrUri` (longest-prefix match).
   */
  getWorkspaceFolder: (pathOrUri: string | { fsPath?: string; path?: string }) => {
    const raw =
      typeof pathOrUri === 'string'
        ? pathOrUri
        : pathOrUri?.fsPath || pathOrUri?.path || String(pathOrUri);
    const resolved = resolveFolderForPath(useWorkspaceFoldersStore.getState().folders, raw);
    return resolved ? toExtensionFolder(resolved.folder) : undefined;
  },

  /**
   * Update workspace folders using VS Code's splice semantics.
   */
  updateWorkspaceFolders: (
    start: number,
    deleteCount: number | null | undefined,
    ...foldersToAdd: Array<{ uri: string; name?: string }>
  ): boolean => {
    const store = useWorkspaceFoldersStore.getState();
    const cur = [...store.folders];
    const safeStart = Math.max(0, Math.min(cur.length, start));
    const safeDel = Math.max(0, deleteCount ?? 0);
    cur.splice(
      safeStart,
      safeDel,
      ...foldersToAdd.map((f) => ({
        uri: f.uri,
        name: f.name,
        id: '',
        path: null,
        index: 0,
        kind: 'fs' as const,
        capabilities: { shell: true, git: true, lsp: true, watch: true },
      })),
    );
    store.replaceAll(cur.map((f) => ({ uri: f.uri, name: f.name, color: f.color })));
    return true;
  },

  /**
   * Whether the current workspace has been trusted to execute workspace code/CLIs.
   * For multi-root workspaces, all roots must be trusted.
   */
  get isTrusted(): boolean {
    const { folders } = useWorkspaceFoldersStore.getState();
    if (folders.length === 0) return isWorkspaceTrusted();
    return folders.every((f) => isWorkspaceTrusted(f.uri));
  },

  /**
   * Prompts the user to trust the active (or specified) workspace for executing local scripts/CLI tools.
   */
  requestWorkspaceTrust: (options?: { reason?: string; workspacePath?: string | null }) =>
    requestWorkspaceTrust({
      ...options,
      extensionName: extId,
    }),

  /**
   * Converts a path or URI to a path relative to its owning workspace root.
   */
  asRelativePath: (pathOrUri: string | { fsPath?: string; path?: string }, includeWorkspaceFolder?: boolean): string => {
    const raw =
      typeof pathOrUri === 'string'
        ? pathOrUri
        : pathOrUri?.fsPath || pathOrUri?.path || String(pathOrUri);
    const cleaned = raw.replace(/^file:\/\//i, '');
    const { folders } = useWorkspaceFoldersStore.getState();
    const shouldIncludeFolder = includeWorkspaceFolder ?? folders.length > 1;
    const resolved = resolveFolderForPath(folders, cleaned);
    if (resolved) {
      if (!resolved.relativePath) return shouldIncludeFolder ? resolved.folder.name : '';
      return shouldIncludeFolder
        ? `${resolved.folder.name}/${resolved.relativePath}`
        : resolved.relativePath;
    }
    const ws = useExplorerStore.getState().workspacePath;
    if (!ws) return cleaned;
    const normalizedWs = ws.endsWith('/') ? ws.slice(0, -1) : ws;
    if (cleaned === normalizedWs) return '';
    if (cleaned.startsWith(`${normalizedWs}/`)) {
      const rel = cleaned.slice(normalizedWs.length + 1);
      if (includeWorkspaceFolder) {
        const wsName = useExplorerStore.getState().workspaceName || normalizedWs.split('/').pop() || '';
        return wsName ? `${wsName}/${rel}` : rel;
      }
      return rel;
    }
    return cleaned;
  },

  /**
   * Find files across all workspace folders matching a glob pattern.
   */
  findFiles: async (include: string, exclude?: string, maxResults = 500): Promise<string[]> => {
    const { folders } = useWorkspaceFoldersStore.getState();
    const roots =
      folders.length > 0
        ? folders.map((f) => f.uri)
        : useExplorerStore.getState().workspacePath
          ? [useExplorerStore.getState().workspacePath!]
          : [];
    if (roots.length === 0) return [];
    const includeRe = globToRegExp(include.replace(/^\//, ''));
    const excludeRe = exclude ? globToRegExp(exclude.replace(/^\//, '')) : null;
    const matched: string[] = [];

    const visit = async (dir: string, prefix: string): Promise<void> => {
      if (matched.length >= maxResults) return;
      let entries;
      try {
        entries = await fs.readDir(dir);
      } catch {
        return;
      }
      for (const entry of entries) {
        if (matched.length >= maxResults) return;
        const rel = entry.path.startsWith(prefix) ? entry.path.slice(prefix.length) : entry.name;
        if (excludeRe && excludeRe.test(rel)) continue;
        if (entry.isDirectory) {
          if (entry.name === '.git' || entry.name === 'node_modules') {
            if (!include.includes(entry.name)) continue;
          }
          await visit(entry.path, prefix);
        } else if (includeRe.test(rel) || includeRe.test(entry.name)) {
          matched.push(entry.path);
        }
      }
    };

    for (const root of roots) {
      if (matched.length >= maxResults) break;
      const prefix = root.endsWith('/') ? root : `${root}/`;
      await visit(root, prefix);
    }
    return matched;
  },

  /**
   * Open a new workspace folder.
   */
  openWorkspace: (name: string, path: string) => {
    useExplorerStore.getState().setWorkspace(name, path);
  },

  // ────────────────────────────────────────────────────────
  // EVENT LISTENERS
  // ────────────────────────────────────────────────────────

  /**
   * Fired when the active workspace folder changes.
   */
  onDidChangeWorkspace: (handler: (workspace: { name: string | null, path: string | null }) => void) => {
    return { dispose: msEvents.on('onDidChangeWorkspace', handler) };
  },

  /**
   * Fired when folders are added to or removed from a multi-root workspace.
   */
  onDidChangeWorkspaceFolders: (
    handler: (e: {
      added: Array<{ uri: string; name: string; index: number }>;
      removed: Array<{ uri: string; name: string; index: number }>;
    }) => void,
  ) => {
    return {
      dispose: msEvents.on('onDidChangeWorkspaceFolders', (ev: any) => {
        handler({
          added: (ev?.added ?? []).map(toExtensionFolder),
          removed: (ev?.removed ?? []).map(toExtensionFolder),
        });
      }),
    };
  },

  /**
   * Fired when Workspace Trust is granted for a workspace.
   */
  onDidGrantWorkspaceTrust: (handler: (e: { workspacePath: string }) => void) => {
    return { dispose: msEvents.on('onDidGrantWorkspaceTrust', handler) };
  },

  /**
   * Fired when a text document is successfully saved to disk.
   */
  onDidSaveTextDocument: (handler: (document: { filePath: string }) => void) => {
    return { dispose: msEvents.on('onDidSaveTextDocument', handler) };
  }
});