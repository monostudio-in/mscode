// src/core/debug/ConfigurationManager.ts
// Launch JSONC parser, .mscode/launch.json + .vscode/launch.json merger,
// VS Code variable substitution engine, and DebugConfigurationProvider registry.

export interface DebugConfiguration {
  type: string;
  name: string;
  request: 'launch' | 'attach' | string;
  preLaunchTask?: string;
  postDebugTask?: string;
  linux?: Record<string, unknown>;
  osx?: Record<string, unknown>;
  windows?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface DebugCompoundConfiguration {
  name: string;
  configurations: Array<string | { name: string; folder?: string }>;
  stopAll?: boolean;
}

export interface LaunchInputDefinition {
  id: string;
  type: 'promptString' | 'pickString' | 'command';
  description?: string;
  default?: string;
  options?: Array<string | { label: string; value: string }>;
  command?: string;
  args?: unknown;
}

export interface LaunchFileData {
  version?: string;
  configurations?: DebugConfiguration[];
  compounds?: DebugCompoundConfiguration[];
  inputs?: LaunchInputDefinition[];
}

export type LaunchFileSourceMode = 'both' | 'mscode' | 'vscode';

export interface ContributedDebugger {
  extensionId: string;
  type: string;
  label?: string;
  languages?: string[];
  program?: string;
  runtime?: string;
  initialConfigurations?: DebugConfiguration[];
  configurationSnippets?: Array<{
    label: string;
    description?: string;
    body: Record<string, unknown>;
  }>;
  configurationAttributes?: Record<string, Record<string, unknown>>;
}

export interface DebugConfigurationProvider {
  provideDebugConfigurations?(
    folder: string | undefined,
  ): DebugConfiguration[] | null | undefined | Promise<DebugConfiguration[] | null | undefined>;
  resolveDebugConfiguration?(
    folder: string | undefined,
    debugConfiguration: DebugConfiguration,
  ): DebugConfiguration | null | undefined | Promise<DebugConfiguration | null | undefined>;
  resolveDebugConfigurationWithSubstitutedVariables?(
    folder: string | undefined,
    debugConfiguration: DebugConfiguration,
  ): DebugConfiguration | null | undefined | Promise<DebugConfiguration | null | undefined>;
}

export interface VariableSubstitutionContext {
  workspaceFolder?: string;
  activeFile?: string;
  lineNumber?: number;
  selectedText?: string;
  env?: Record<string, string | undefined>;
  getSetting?: (key: string) => unknown;
  executeCommand?: (commandId: string, args?: unknown) => Promise<unknown> | unknown;
  promptInput?: (inputDef: LaunchInputDefinition) => Promise<string | undefined> | string | undefined;
  inputs?: LaunchInputDefinition[];
  platform?: 'linux' | 'osx' | 'windows';
}

/**
 * Strips `//` comments, `/* ... *\/` comments, and trailing commas without corrupting string literals.
 */
export function stripJsonCommentsAndTrailingCommas(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    const next = input[i + 1];

    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n') i++;
      if (i < input.length) out += '\n';
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i++;
      i++;
      continue;
    }

    out += ch;
  }

  let cleaned = '';
  inString = false;
  escaped = false;
  for (let i = 0; i < out.length; i++) {
    const ch = out[i]!;
    if (inString) {
      cleaned += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j]!)) j++;
      if (out[j] === '}' || out[j] === ']') continue;
    }
    cleaned += ch;
  }

  return cleaned;
}

export function parseLaunchJsonc(raw: string): LaunchFileData {
  const cleaned = stripJsonCommentsAndTrailingCommas(raw);
  const parsed = JSON.parse(cleaned);
  return parsed && typeof parsed === 'object' ? (parsed as LaunchFileData) : {};
}

function basename(p: string): string {
  const clean = p.replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function dirname(p: string): string {
  const clean = p.replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx > 0 ? clean.slice(0, idx) : idx === 0 ? '/' : '';
}

function extname(p: string): string {
  const base = basename(p);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot) : '';
}

function relativePath(fromDir: string, toFile: string): string {
  const root = fromDir.replace(/\/+$/, '');
  if (root && toFile.startsWith(`${root}/`)) {
    return toFile.slice(root.length + 1);
  }
  return toFile;
}

export class ConfigurationManager {
  private providers = new Map<string, Set<DebugConfigurationProvider>>();
  private debuggers = new Map<string, ContributedDebugger>();
  private breakpointLanguages = new Set<string>();
  private listeners = new Set<() => void>();

  onDidChangeContributedDebuggers(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }

  registerContributedDebugger(entry: ContributedDebugger): void {
    this.debuggers.set(entry.type, entry);
    for (const lang of entry.languages ?? []) {
      this.breakpointLanguages.add(lang.toLowerCase());
    }
    this.notify();
  }

  registerBreakpointLanguage(language: string): void {
    if (language) {
      this.breakpointLanguages.add(language.toLowerCase());
      this.notify();
    }
  }

  clearContributedByExtension(extensionId: string): void {
    let changed = false;
    for (const [type, dbg] of Array.from(this.debuggers.entries())) {
      if (dbg.extensionId === extensionId) {
        this.debuggers.delete(type);
        changed = true;
      }
    }
    if (changed) this.notify();
  }

  clearAllContributed(): void {
    if (this.debuggers.size === 0 && this.breakpointLanguages.size === 0) return;
    this.debuggers.clear();
    this.breakpointLanguages.clear();
    this.notify();
  }

  getContributedDebuggers(): ContributedDebugger[] {
    return Array.from(this.debuggers.values());
  }

  getContributedDebugger(type: string): ContributedDebugger | undefined {
    return this.debuggers.get(type);
  }

  getDebuggerForLanguage(languageId: string): ContributedDebugger | undefined {
    const low = languageId.toLowerCase();
    for (const dbg of this.debuggers.values()) {
      if (dbg.languages?.some((l) => l.toLowerCase() === low)) {
        return dbg;
      }
    }
    return undefined;
  }

  isLanguageDebuggable(languageId: string, allowEverywhere: boolean): boolean {
    if (allowEverywhere) return true;
    const low = languageId.toLowerCase();
    return this.breakpointLanguages.has(low) || Boolean(this.getDebuggerForLanguage(low));
  }

  registerConfigurationProvider(debugType: string, provider: DebugConfigurationProvider): () => void {
    let set = this.providers.get(debugType);
    if (!set) {
      set = new Set();
      this.providers.set(debugType, set);
    }
    set.add(provider);
    this.notify();
    return () => {
      set!.delete(provider);
      this.notify();
    };
  }

  hasAnyProviderOrDebugger(): boolean {
    if (this.debuggers.size > 0) return true;
    for (const set of this.providers.values()) {
      if (set.size > 0) return true;
    }
    return false;
  }

  async provideInitialConfigurations(
    debugType: string,
    workspaceFolder?: string,
  ): Promise<DebugConfiguration[]> {
    const results: DebugConfiguration[] = [];
    const dbg = this.debuggers.get(debugType);
    if (dbg?.initialConfigurations) {
      results.push(...dbg.initialConfigurations);
    }
    const providers = this.providers.get(debugType);
    if (providers) {
      for (const p of providers) {
        if (p.provideDebugConfigurations) {
          const supplied = await p.provideDebugConfigurations(workspaceFolder);
          if (Array.isArray(supplied)) results.push(...supplied);
        }
      }
    }
    return results;
  }

  async resolveConfiguration(
    workspaceFolder: string | undefined,
    config: DebugConfiguration,
  ): Promise<DebugConfiguration | null> {
    let current: DebugConfiguration | null | undefined = { ...config };
    const sets = [this.providers.get(config.type), this.providers.get('*')].filter(Boolean);
    for (const set of sets) {
      for (const p of set!) {
        if (!current) return null;
        if (p.resolveDebugConfiguration) {
          current = await p.resolveDebugConfiguration(workspaceFolder, current);
        }
      }
    }
    return current ?? null;
  }

  async resolveConfigurationWithSubstitutedVariables(
    workspaceFolder: string | undefined,
    config: DebugConfiguration,
  ): Promise<DebugConfiguration | null> {
    let current: DebugConfiguration | null | undefined = { ...config };
    const sets = [this.providers.get(config.type), this.providers.get('*')].filter(Boolean);
    for (const set of sets) {
      for (const p of set!) {
        if (!current) return null;
        if (p.resolveDebugConfigurationWithSubstitutedVariables) {
          current = await p.resolveDebugConfigurationWithSubstitutedVariables(workspaceFolder, current);
        }
      }
    }
    return current ?? null;
  }

  async loadWorkspaceLaunchFiles(
    workspaceFolder: string | undefined,
    readFile: (path: string) => Promise<string | null>,
    mode: LaunchFileSourceMode = 'both',
  ): Promise<{
    configurations: DebugConfiguration[];
    compounds: DebugCompoundConfiguration[];
    inputs: LaunchInputDefinition[];
  }> {
    if (!workspaceFolder) {
      return { configurations: [], compounds: [], inputs: [] };
    }
    const root = workspaceFolder.replace(/\/+$/, '');
    const mscodePath = `${root}/.mscode/launch.json`;
    const vscodePath = `${root}/.vscode/launch.json`;

    const loadOne = async (p: string): Promise<LaunchFileData | null> => {
      const raw = await readFile(p).catch(() => null);
      if (!raw) return null;
      try {
        return parseLaunchJsonc(raw);
      } catch {
        return null;
      }
    };

    const mscodeData = mode === 'both' || mode === 'mscode' ? await loadOne(mscodePath) : null;
    const vscodeData = mode === 'both' || mode === 'vscode' ? await loadOne(vscodePath) : null;

    // Merge: .mscode overrides .vscode by name, preserving .mscode order first
    const configMap = new Map<string, DebugConfiguration>();
    for (const c of mscodeData?.configurations ?? []) {
      if (c?.name && c?.type) configMap.set(c.name, c);
    }
    for (const c of vscodeData?.configurations ?? []) {
      if (c?.name && c?.type && !configMap.has(c.name)) configMap.set(c.name, c);
    }

    const compoundMap = new Map<string, DebugCompoundConfiguration>();
    for (const c of mscodeData?.compounds ?? []) {
      if (c?.name) compoundMap.set(c.name, c);
    }
    for (const c of vscodeData?.compounds ?? []) {
      if (c?.name && !compoundMap.has(c.name)) compoundMap.set(c.name, c);
    }

    const inputMap = new Map<string, LaunchInputDefinition>();
    for (const inp of mscodeData?.inputs ?? []) {
      if (inp?.id) inputMap.set(inp.id, inp);
    }
    for (const inp of vscodeData?.inputs ?? []) {
      if (inp?.id && !inputMap.has(inp.id)) inputMap.set(inp.id, inp);
    }

    return {
      configurations: Array.from(configMap.values()),
      compounds: Array.from(compoundMap.values()),
      inputs: Array.from(inputMap.values()),
    };
  }

  /**
   * Applies platform overrides (`linux`, `osx`, `windows`) and expands VS Code `${...}` variables.
   */
  async substituteVariables(
    config: DebugConfiguration,
    ctx: VariableSubstitutionContext,
  ): Promise<DebugConfiguration> {
    const platform = ctx.platform ?? 'linux';
    const platformOverride = config[platform];
    const merged: Record<string, unknown> = {
      ...config,
      ...(platformOverride && typeof platformOverride === 'object' ? platformOverride : {}),
    };
    delete merged.linux;
    delete merged.osx;
    delete merged.windows;

    const ws = (ctx.workspaceFolder ?? '').replace(/\/+$/, '');
    const activeFile = ctx.activeFile ?? '';
    const relFile = ws && activeFile ? relativePath(ws, activeFile) : activeFile;
    const base = activeFile ? basename(activeFile) : '';
    const ext = activeFile ? extname(activeFile) : '';
    const baseNoExt = ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base;

    const inputCache = new Map<string, string>();
    const inputMap = new Map((ctx.inputs ?? []).map((i) => [i.id, i]));

    const resolveToken = async (token: string): Promise<string> => {
      switch (token) {
        case 'workspaceFolder':
        case 'fileWorkspaceFolder':
          return ws;
        case 'workspaceFolderBasename':
          return ws ? basename(ws) : '';
        case 'file':
          return activeFile;
        case 'relativeFile':
          return relFile;
        case 'relativeFileDirname':
          return dirname(relFile);
        case 'fileBasename':
          return base;
        case 'fileBasenameNoExtension':
          return baseNoExt;
        case 'fileDirname':
          return dirname(activeFile);
        case 'fileExtname':
          return ext;
        case 'lineNumber':
          return String(ctx.lineNumber ?? 1);
        case 'selectedText':
          return ctx.selectedText ?? '';
        case 'pathSeparator':
          return '/';
        default:
          break;
      }

      if (token.startsWith('env:')) {
        const key = token.slice(4);
        const envVal = ctx.env?.[key];
        return envVal !== undefined ? String(envVal) : '';
      }

      if (token.startsWith('config:')) {
        const key = token.slice(7);
        const val = ctx.getSetting?.(key);
        return val !== undefined && val !== null ? String(val) : '';
      }

      if (token.startsWith('command:')) {
        const cmdId = token.slice(8);
        const val = await ctx.executeCommand?.(cmdId);
        return val !== undefined && val !== null ? String(val) : '';
      }

      if (token.startsWith('input:')) {
        const id = token.slice(6);
        if (inputCache.has(id)) return inputCache.get(id)!;
        const def = inputMap.get(id);
        let resolved = def?.default ?? '';
        if (def) {
          if (def.type === 'command' && def.command) {
            const cmdRes = await ctx.executeCommand?.(def.command, def.args);
            if (cmdRes !== undefined && cmdRes !== null) resolved = String(cmdRes);
          } else if (ctx.promptInput) {
            const userRes = await ctx.promptInput(def);
            if (userRes !== undefined) resolved = userRes;
          }
        }
        inputCache.set(id, resolved);
        return resolved;
      }

      return `\${${token}}`;
    };

    const substituteValue = async (val: unknown): Promise<unknown> => {
      if (typeof val === 'string') {
        const regex = /\$\{([^}]+)\}/g;
        let out = '';
        let lastIdx = 0;
        for (const match of val.matchAll(regex)) {
          const idx = match.index ?? 0;
          out += val.slice(lastIdx, idx);
          out += await resolveToken(match[1]!);
          lastIdx = idx + match[0]!.length;
        }
        out += val.slice(lastIdx);
        return out;
      }
      if (Array.isArray(val)) {
        return Promise.all(val.map(substituteValue));
      }
      if (val && typeof val === 'object') {
        const obj: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(val)) {
          obj[k] = await substituteValue(v);
        }
        return obj;
      }
      return val;
    };

    return (await substituteValue(merged)) as DebugConfiguration;
  }

  buildStarterLaunchJson(configurations: DebugConfiguration[]): string {
    const payload: LaunchFileData = {
      version: '0.2.0',
      configurations:
        configurations.length > 0
          ? configurations
          : [
              {
                type: 'node',
                request: 'launch',
                name: 'Launch Program',
                program: '${file}',
              },
            ],
    };
    return `${JSON.stringify(payload, null, 2)}\n`;
  }
}
