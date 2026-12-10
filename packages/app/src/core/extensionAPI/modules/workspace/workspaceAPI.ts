import { useExplorerStore } from '@/features/explorer/store/exploreStore';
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

export const createWorkspaceAPI = (extId = 'extension') => ({
  /**
   * The absolute path of the currently open workspace (e.g., '/sdcard/Projects/MyApp').
   */
  get workspacePath(): string | undefined {
    return useExplorerStore.getState().workspacePath || undefined;
  },

  /**
   * The name of the current workspace.
   */
  get name(): string | undefined {
    return useExplorerStore.getState().workspaceName || undefined;
  },

  /**
   * Active workspace folder list (VS Code compatible).
   */
  get workspaceFolders(): Array<{ uri: string; name: string; index: number }> | undefined {
    const ws = useExplorerStore.getState().workspacePath;
    if (!ws) return undefined;
    const wsName = useExplorerStore.getState().workspaceName || ws.split('/').pop() || 'workspace';
    return [{ uri: ws.startsWith('file://') ? ws : `file://${ws}`, name: wsName, index: 0 }];
  },

  /**
   * Whether the current workspace has been trusted to execute workspace code/CLIs.
   */
  get isTrusted(): boolean {
    return isWorkspaceTrusted();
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
   * Converts a path or URI to a path relative to the active workspace root.
   */
  asRelativePath: (pathOrUri: string | { fsPath?: string; path?: string }, includeWorkspaceFolder = false): string => {
    const raw =
      typeof pathOrUri === 'string'
        ? pathOrUri
        : pathOrUri?.fsPath || pathOrUri?.path || String(pathOrUri);
    const cleaned = raw.replace(/^file:\/\//i, '');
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
   * Find files in the current workspace matching a glob pattern.
   */
  findFiles: async (include: string, exclude?: string, maxResults = 500): Promise<string[]> => {
    const ws = useExplorerStore.getState().workspacePath;
    if (!ws) return [];
    const includeRe = globToRegExp(include.replace(/^\//, ''));
    const excludeRe = exclude ? globToRegExp(exclude.replace(/^\//, '')) : null;
    const prefix = ws.endsWith('/') ? ws : `${ws}/`;
    const matched: string[] = [];

    const visit = async (dir: string): Promise<void> => {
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
          await visit(entry.path);
        } else if (includeRe.test(rel) || includeRe.test(entry.name)) {
          matched.push(entry.path);
        }
      }
    };

    await visit(ws);
    return matched;
  },

  /**
   * Open a new workspace folder .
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