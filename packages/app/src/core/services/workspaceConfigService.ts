// src/core/services/workspaceConfigService.ts
// VS Code-style per-project `.mscode/` configuration manager.
// Stores committable project rules ONLY:
//   - settings.json        (workspace overrides > user global settings > schema defaults)
//   - extensions.json      (recommended / unwanted extensions)
//   - tasks.json           (Alpine proot / native tasks + Command Palette integration)
//   - launch.json          (extensible debug/run launch configs)
//   - snippets/*.code-snippets (workspace-scoped snippets)
//
// Personal session state (open tabs, cursor, scroll, undo history, recents) stays in app storage.
// Any future local-only workspace cache under `.mscode/.local/` is kept separate and gitignored.
// Folder and files are created LAZILY on first write — missing folders never throw errors.

import { fs } from '@/core/fileSystem';
import {
  EMPTY_SETTINGS_JSONC_TEMPLATE,
  parseJSONC,
  parseSettingsText,
  type SettingsParseError,
} from '@/utils/jsoncUtils';
import { snippets as snippetRegistry } from '@/core/extensionAPI/registry/snippetRegistry';

export interface WorkspaceExtensionsConfig {
  recommendations?: string[];
  unwantedRecommendations?: string[];
}

export interface WorkspaceLaunchConfig {
  version: string;
  configurations: Array<Record<string, unknown>>;
}

export interface WorkspaceTaskPresentation {
  echo?: boolean;
  reveal?: 'always' | 'silent' | 'never';
  focus?: boolean;
  panel?: 'shared' | 'dedicated' | 'new';
  showReuseMessage?: boolean;
  clear?: boolean;
}

export interface WorkspaceTaskGroup {
  kind: 'build' | 'test' | 'none';
  isDefault?: boolean;
}

export interface WorkspaceTaskOptions {
  cwd?: string;
  env?: Record<string, string>;
  shell?: {
    executable?: string;
    args?: string[];
  };
  /** MS Code extension: choose Alpine ('proot') or Android bionic ('native') runtime. */
  execType?: 'proot' | 'native';
  /** Run inside interactive terminal tab (default) or background Output/Tasks panel. */
  runner?: 'terminal' | 'background';
}

export interface WorkspaceTaskDefinition {
  label: string;
  type?: 'shell' | 'process' | 'npm';
  command?: string;
  args?: string[];
  group?: 'build' | 'test' | WorkspaceTaskGroup;
  options?: WorkspaceTaskOptions;
  presentation?: WorkspaceTaskPresentation;
  dependsOn?: string | string[];
  dependsOrder?: 'parallel' | 'sequence';
  problemMatcher?: string | string[];
  isBackground?: boolean;
  detail?: string;
  /** Internal flag for auto-detected tasks (e.g. package.json scripts). */
  source?: 'workspace' | 'npm';
}

export interface WorkspaceTasksConfig {
  version: string;
  tasks: WorkspaceTaskDefinition[];
  inputs?: Array<{
    id: string;
    type: 'promptString' | 'pickString';
    description?: string;
    default?: string;
    options?: string[];
  }>;
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '');
}

export function sanitizeConfigFolderName(raw?: unknown): string {
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (!str) return '.mscode';
  // Prevent path traversal or nested slashes
  const cleaned = str.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').split('/')[0] || '.mscode';
  if (cleaned === '.' || cleaned === '..') return '.mscode';
  return cleaned;
}

let activeWorkspaceSnippetDisposables: Array<{ dispose: () => void }> = [];

export const workspaceConfigService = {
  getConfigFolderName(settings?: Record<string, unknown>): string {
    return sanitizeConfigFolderName(settings?.['workbench.workspace.configFolder']);
  },

  getConfigDir(workspacePath: string, folderName = '.mscode'): string {
    return `${normalizePath(workspacePath)}/${sanitizeConfigFolderName(folderName)}`;
  },

  getFilePath(
    workspacePath: string,
    fileName: 'settings.json' | 'extensions.json' | 'tasks.json' | 'launch.json',
    folderName = '.mscode',
  ): string {
    return `${this.getConfigDir(workspacePath, folderName)}/${fileName}`;
  },

  isWorkspaceConfigFile(
    filePath: string | null | undefined,
    workspacePath: string | null | undefined,
    folderName = '.mscode',
  ): boolean {
    if (!filePath || !workspacePath) return false;
    const normFile = normalizePath(filePath);
    const configDir = this.getConfigDir(workspacePath, folderName);
    return normFile === configDir || normFile.startsWith(`${configDir}/`);
  },

  /**
   * Ensures `.mscode/` directory exists (called ONLY on explicit write / configure actions).
   */
  async ensureConfigDir(workspacePath: string, folderName = '.mscode'): Promise<string> {
    const dir = this.getConfigDir(workspacePath, folderName);
    try {
      await fs.mkdir(dir);
    } catch {
      // Directory likely already exists
    }
    return dir;
  },

  /**
   * Ensures `.gitignore` in the workspace ignores `.mscode/.local/` (and optionally `.mscode/`
   * if user opted into `workbench.workspace.gitignoreConfigFolder`).
   * Never duplicates entries and silently ignores FS errors.
   */
  async ensureWorkspaceGitignore(
    workspacePath: string,
    options?: {
      folderName?: string;
      ignoreLocal?: boolean;
      ignoreConfigFolder?: boolean;
    },
  ): Promise<void> {
    if (!workspacePath) return;
    const folder = sanitizeConfigFolderName(options?.folderName);
    const ignoreLocal = options?.ignoreLocal !== false;
    const ignoreAll = Boolean(options?.ignoreConfigFolder);
    if (!ignoreLocal && !ignoreAll) return;

    const entriesToEnsure: string[] = [];
    if (ignoreAll) {
      entriesToEnsure.push(`${folder}/`);
    } else if (ignoreLocal) {
      entriesToEnsure.push(`${folder}/.local/`);
    }
    if (entriesToEnsure.length === 0) return;

    const gitignorePath = `${normalizePath(workspacePath)}/.gitignore`;
    let existing = '';
    try {
      existing = await fs.readFile(gitignorePath);
    } catch {
      existing = '';
    }

    const lines = existing
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const missing = entriesToEnsure.filter(
      (entry) => !lines.includes(entry) && !lines.includes(entry.replace(/\/$/, '')),
    );
    if (missing.length === 0) return;

    const header = existing.includes('# MS Code') ? '' : '# MS Code local workspace state\n';
    const prefix =
      existing.length > 0 && !existing.endsWith('\n')
        ? `${existing}\n\n`
        : existing.length > 0
          ? `${existing}\n`
          : '';
    const nextContent = `${prefix}${header}${missing.join('\n')}\n`;

    try {
      await fs.writeFile(gitignorePath, nextContent);
    } catch {
      // Non-fatal (e.g., read-only directory)
    }
  },

  // ── settings.json ──────────────────────────────────────────────────────────

  async readWorkspaceSettingsResult(
    workspacePath: string | null | undefined,
    folderName = '.mscode',
  ): Promise<{
    status: 'missing' | 'empty' | 'ok' | 'error';
    rawText: string | null;
    overrides: Record<string, any> | null;
    errors: SettingsParseError[];
    filePath: string | null;
  }> {
    if (!workspacePath) {
      return { status: 'missing', rawText: null, overrides: {}, errors: [], filePath: null };
    }
    const path = this.getFilePath(workspacePath, 'settings.json', folderName);
    let raw: string;
    try {
      raw = await fs.readFile(path);
    } catch {
      return { status: 'missing', rawText: null, overrides: {}, errors: [], filePath: path };
    }

    const parsed = parseSettingsText(raw);
    if (!parsed.ok) {
      return { status: 'error', rawText: raw, overrides: null, errors: parsed.errors, filePath: path };
    }
    return {
      status: parsed.isEmpty ? 'empty' : 'ok',
      rawText: raw,
      overrides: parsed.value,
      errors: [],
      filePath: path,
    };
  },

  async readWorkspaceSettings(
    workspacePath: string | null | undefined,
    folderName = '.mscode',
  ): Promise<Record<string, any>> {
    const res = await this.readWorkspaceSettingsResult(workspacePath, folderName);
    return res.overrides ?? {};
  },

  async writeWorkspaceSettingsText(
    workspacePath: string,
    rawText: string,
    options?: {
      folderName?: string;
      ignoreLocal?: boolean;
      ignoreConfigFolder?: boolean;
    },
  ): Promise<string> {
    const folder = sanitizeConfigFolderName(options?.folderName);
    await this.ensureConfigDir(workspacePath, folder);
    const path = this.getFilePath(workspacePath, 'settings.json', folder);
    const textToWrite =
      typeof rawText === 'string' && rawText.length > 0 ? rawText : EMPTY_SETTINGS_JSONC_TEMPLATE;
    await fs.writeFile(path, textToWrite);
    await this.ensureWorkspaceGitignore(workspacePath, {
      folderName: folder,
      ignoreLocal: options?.ignoreLocal,
      ignoreConfigFolder: options?.ignoreConfigFolder,
    });
    return path;
  },

  async writeWorkspaceSettings(
    workspacePath: string,
    overrides: Record<string, any>,
    options?: {
      folderName?: string;
      ignoreLocal?: boolean;
      ignoreConfigFolder?: boolean;
    },
  ): Promise<string> {
    return this.writeWorkspaceSettingsText(
      workspacePath,
      `${JSON.stringify(overrides, null, 2)}\n`,
      options,
    );
  },

  // ── extensions.json ────────────────────────────────────────────────────────

  async readWorkspaceExtensions(
    workspacePath: string | null | undefined,
    folderName = '.mscode',
  ): Promise<WorkspaceExtensionsConfig> {
    if (!workspacePath) return { recommendations: [], unwantedRecommendations: [] };
    const path = this.getFilePath(workspacePath, 'extensions.json', folderName);
    try {
      const raw = await fs.readFile(path);
      if (!raw || !raw.trim()) return { recommendations: [], unwantedRecommendations: [] };
      const parsed = parseJSONC(raw) as WorkspaceExtensionsConfig;
      return {
        recommendations: Array.isArray(parsed?.recommendations)
          ? parsed.recommendations.filter((x): x is string => typeof x === 'string')
          : [],
        unwantedRecommendations: Array.isArray(parsed?.unwantedRecommendations)
          ? parsed.unwantedRecommendations.filter((x): x is string => typeof x === 'string')
          : [],
      };
    } catch {
      return { recommendations: [], unwantedRecommendations: [] };
    }
  },

  async writeWorkspaceExtensions(
    workspacePath: string,
    config: WorkspaceExtensionsConfig,
    options?: { folderName?: string; ignoreLocal?: boolean; ignoreConfigFolder?: boolean },
  ): Promise<string> {
    const folder = sanitizeConfigFolderName(options?.folderName);
    await this.ensureConfigDir(workspacePath, folder);
    const path = this.getFilePath(workspacePath, 'extensions.json', folder);
    const payload: WorkspaceExtensionsConfig = {
      recommendations: Array.from(new Set(config.recommendations ?? [])),
      ...(config.unwantedRecommendations?.length
        ? { unwantedRecommendations: Array.from(new Set(config.unwantedRecommendations)) }
        : {}),
    };
    await fs.writeFile(path, `${JSON.stringify(payload, null, 2)}\n`);
    await this.ensureWorkspaceGitignore(workspacePath, {
      folderName: folder,
      ignoreLocal: options?.ignoreLocal,
      ignoreConfigFolder: options?.ignoreConfigFolder,
    });
    return path;
  },

  // ── tasks.json ─────────────────────────────────────────────────────────────

  async readWorkspaceTasks(
    workspacePath: string | null | undefined,
    folderName = '.mscode',
  ): Promise<WorkspaceTasksConfig | null> {
    if (!workspacePath) return null;
    const path = this.getFilePath(workspacePath, 'tasks.json', folderName);
    try {
      const raw = await fs.readFile(path);
      if (!raw || !raw.trim()) return null;
      const parsed = parseJSONC(raw) as WorkspaceTasksConfig;
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tasks)) {
        return { version: '2.0.0', tasks: [] };
      }
      return {
        version: typeof parsed.version === 'string' ? parsed.version : '2.0.0',
        tasks: parsed.tasks.filter(
          (t): t is WorkspaceTaskDefinition => Boolean(t && typeof t.label === 'string'),
        ),
        inputs: Array.isArray(parsed.inputs) ? parsed.inputs : undefined,
      };
    } catch {
      return null;
    }
  },

  async writeWorkspaceTasks(
    workspacePath: string,
    config: WorkspaceTasksConfig,
    options?: { folderName?: string; ignoreLocal?: boolean; ignoreConfigFolder?: boolean },
  ): Promise<string> {
    const folder = sanitizeConfigFolderName(options?.folderName);
    await this.ensureConfigDir(workspacePath, folder);
    const path = this.getFilePath(workspacePath, 'tasks.json', folder);
    await fs.writeFile(path, `${JSON.stringify(config, null, 2)}\n`);
    await this.ensureWorkspaceGitignore(workspacePath, {
      folderName: folder,
      ignoreLocal: options?.ignoreLocal,
      ignoreConfigFolder: options?.ignoreConfigFolder,
    });
    return path;
  },

  // ── launch.json ────────────────────────────────────────────────────────────

  async readWorkspaceLaunch(
    workspacePath: string | null | undefined,
    folderName = '.mscode',
  ): Promise<WorkspaceLaunchConfig | null> {
    if (!workspacePath) return null;
    const path = this.getFilePath(workspacePath, 'launch.json', folderName);
    try {
      const raw = await fs.readFile(path);
      if (!raw || !raw.trim()) return null;
      const parsed = parseJSONC(raw) as WorkspaceLaunchConfig;
      if (!parsed || typeof parsed !== 'object') return null;
      return {
        version: typeof parsed.version === 'string' ? parsed.version : '0.2.0',
        configurations: Array.isArray(parsed.configurations) ? parsed.configurations : [],
      };
    } catch {
      return null;
    }
  },

  // ── snippets/*.code-snippets ───────────────────────────────────────────────

  disposeWorkspaceSnippets(): void {
    for (const d of activeWorkspaceSnippetDisposables) {
      try {
        d.dispose();
      } catch {
        /* ignore */
      }
    }
    activeWorkspaceSnippetDisposables = [];
  },

  async loadWorkspaceSnippets(
    workspacePath: string | null | undefined,
    folderName = '.mscode',
  ): Promise<number> {
    this.disposeWorkspaceSnippets();
    if (!workspacePath) return 0;

    const snippetsDir = `${this.getConfigDir(workspacePath, folderName)}/snippets`;
    let entries: Array<{ name: string; path: string; isDirectory: boolean }> = [];
    try {
      entries = await fs.readDir(snippetsDir);
    } catch {
      return 0; // No snippets directory — normal
    }

    let loadedCount = 0;
    for (const entry of entries) {
      if (entry.isDirectory) continue;
      if (!/\.(code-snippets|jsonc?)$/i.test(entry.name)) continue;
      try {
        const raw = await fs.readFile(entry.path);
        if (!raw || !raw.trim()) continue;
        const parsed = parseJSONC(raw) as Record<string, any>;
        if (!parsed || typeof parsed !== 'object') continue;

        // Group snippets by scope (comma-separated languages) or fallback to filename language
        const fileLang = entry.name.replace(/\.(code-snippets|jsonc?)$/i, '').toLowerCase();
        const byLang: Record<string, Record<string, any>> = {};

        for (const [name, def] of Object.entries(parsed)) {
          if (!def || typeof def !== 'object') continue;
          const scopes =
            typeof def.scope === 'string' && def.scope.trim()
              ? def.scope
                  .split(',')
                  .map((s: string) => s.trim().toLowerCase())
                  .filter(Boolean)
              : [fileLang || 'plaintext'];
          for (const lang of scopes) {
            if (!byLang[lang]) byLang[lang] = {};
            byLang[lang]![name] = def;
          }
          loadedCount++;
        }

        const sourceKey = `workspace:${entry.name}`;
        for (const [lang, defs] of Object.entries(byLang)) {
          const disposable = snippetRegistry.registerSnippets(lang, defs, sourceKey);
          activeWorkspaceSnippetDisposables.push(disposable);
        }
      } catch {
        // Skip malformed snippet file silently
      }
    }

    return loadedCount;
  },
};
