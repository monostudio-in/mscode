// Core & lazy toolsets giving Mono AI full control over Mono Studio subsystems.
// Keep tool descriptions concise (1 line) to minimize base token overhead.

import type { ToolDefinition, TodoItem } from '../types';
import { defaultTavilyPool, safeWebFetch } from '../web/tavilyPool';

function resolvePath(rawPath: string, workspaceRoot: string): string {
  const clean = (rawPath || '').trim();
  if (!clean) return workspaceRoot || '/';
  if (clean.startsWith('/') || clean.startsWith('content://') || clean.startsWith('file://')) {
    return clean;
  }
  const base = (workspaceRoot || '/').replace(/\/+$/, '');
  return `${base}/${clean.replace(/^\.\//, '')}`;
}

export const LAZY_TOOLSET_DESCRIPTIONS: Record<string, string> = {
  editor: 'Open/reveal files, inspect active editor text/selection, tabs.',
  git: 'Inspect git status, diff, log, branches, stage, commit.',
  terminal: 'Open terminal panel and send/run commands.',
  commands: 'Search and invoke any registered Mono Studio command.',
  settings: 'Read or update Mono Studio settings.',
  extensions: 'List installed extensions and check status.',
  web: 'Search the web (Tavily key pool) and fetch readable web pages.',
};

export interface ToolRegistryCallbacks {
  onPlanUpdate?: (title: string, steps: TodoItem[]) => void;
  onTodosUpdate?: (steps: TodoItem[]) => void;
  getTavilyKeys?: () => string[];
}

export function createMonoAiTools(callbacks: ToolRegistryCallbacks = {}): ToolDefinition[] {
  const tools: ToolDefinition[] = [
    // ── CORE (always on) ─────────────────────────────────────────────────────
    {
      name: 'read_file',
      toolset: 'core',
      description: 'Read a workspace file, optionally sliced by startLine/endLine.',
      readOnly: true,
      risk: 'safe',
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Absolute or workspace-relative file path.' },
          startLine: { type: 'number', description: '1-based starting line.' },
          endLine: { type: 'number', description: '1-based ending line.' },
        },
        required: ['path'],
      },
      handler: async (args, ctx) => {
        const target = resolvePath(args.path, ctx.workspaceRoot);
        const content = await ctx.api.fs.readFile(target);
        if (args.startLine || args.endLine) {
          const lines = String(content).split('\n');
          const s = Math.max(1, Number(args.startLine || 1));
          const e = Math.min(lines.length, Number(args.endLine || lines.length));
          const slice = lines.slice(s - 1, e).map((l, idx) => `${s + idx}: ${l}`).join('\n');
          return { ok: true, content: slice, meta: { path: target, totalLines: lines.length } };
        }
        return { ok: true, content: String(content), meta: { path: target } };
      },
    },
    {
      name: 'list_dir',
      toolset: 'core',
      description: 'List files and subdirectories in a directory.',
      readOnly: true,
      risk: 'safe',
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory path (defaults to workspace root).' },
        },
      },
      handler: async (args, ctx) => {
        const target = resolvePath(args.path || '', ctx.workspaceRoot);
        const entries = await ctx.api.fs.readDir(target);
        const list = (Array.isArray(entries) ? entries : [])
          .map((e: any) => `${e.isDirectory ? 'dir ' : 'file'} ${e.name}`)
          .join('\n');
        return { ok: true, content: list || '(empty directory)', meta: { path: target } };
      },
    },
    {
      name: 'search',
      toolset: 'core',
      description: 'Search text or regex across workspace files.',
      readOnly: true,
      risk: 'safe',
      schema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search text or regex pattern.' },
          isRegex: { type: 'boolean', description: 'Interpret query as regex.' },
          includes: { type: 'array', description: 'Optional glob include filters.' },
        },
        required: ['query'],
      },
      handler: async (args, ctx) => {
        const res = await ctx.api.search.search({
          query: args.query,
          useRegex: Boolean(args.isRegex),
          includes: Array.isArray(args.includes) ? args.includes : undefined,
        });
        if (!Array.isArray(res) || res.length === 0) {
          return { ok: true, content: 'No matches found.' };
        }
        const formatted = res.slice(0, 60).map((m: any) => {
          const line = m.lineNumber ?? m.line ?? '';
          const preview = m.preview ?? m.text ?? m.match ?? '';
          return `${m.path || m.file}:${line}: ${String(preview).trim()}`;
        });
        return { ok: true, content: formatted.join('\n') };
      },
    },
    {
      name: 'apply_patch',
      toolset: 'core',
      description: 'Replace an exact text snippet inside an existing file.',
      readOnly: false,
      risk: 'write',
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path.' },
          search: { type: 'string', description: 'Exact existing snippet to replace.' },
          replace: { type: 'string', description: 'Replacement text.' },
        },
        required: ['path', 'search', 'replace'],
      },
      handler: async (args, ctx) => {
        const target = resolvePath(args.path, ctx.workspaceRoot);
        if (ctx.recordCheckpoint) await ctx.recordCheckpoint(target);
        const current = String(await ctx.api.fs.readFile(target));
        const idx = current.indexOf(args.search);
        if (idx === -1) {
          return { ok: false, content: `Search snippet not found in ${target}. Read the file first and retry with exact text.` };
        }
        const next = current.slice(0, idx) + args.replace + current.slice(idx + args.search.length);
        await ctx.api.fs.writeFile(target, next);
        return { ok: true, content: `Patched ${target}`, meta: { path: target, before: current, after: next } };
      },
    },
    {
      name: 'edit_lines',
      toolset: 'core',
      description: 'Replace an inclusive 1-based line range in a file.',
      readOnly: false,
      risk: 'write',
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path.' },
          startLine: { type: 'number', description: '1-based start line.' },
          endLine: { type: 'number', description: '1-based end line.' },
          content: { type: 'string', description: 'Replacement lines.' },
        },
        required: ['path', 'startLine', 'endLine', 'content'],
      },
      handler: async (args, ctx) => {
        const target = resolvePath(args.path, ctx.workspaceRoot);
        if (ctx.recordCheckpoint) await ctx.recordCheckpoint(target);
        const current = String(await ctx.api.fs.readFile(target));
        const lines = current.split('\n');
        const s = Math.max(1, Number(args.startLine));
        const e = Math.min(lines.length, Math.max(s, Number(args.endLine)));
        const replacement = String(args.content).split('\n');
        lines.splice(s - 1, e - s + 1, ...replacement);
        const next = lines.join('\n');
        await ctx.api.fs.writeFile(target, next);
        return { ok: true, content: `Updated lines ${s}-${e} in ${target}`, meta: { path: target, before: current, after: next } };
      },
    },
    {
      name: 'write_file',
      toolset: 'core',
      description: 'Create or overwrite a file with full contents.',
      readOnly: false,
      risk: 'write',
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Target file path.' },
          content: { type: 'string', description: 'Complete file content.' },
        },
        required: ['path', 'content'],
      },
      handler: async (args, ctx) => {
        const target = resolvePath(args.path, ctx.workspaceRoot);
        if (ctx.recordCheckpoint) await ctx.recordCheckpoint(target);
        let before = '';
        try { before = String(await ctx.api.fs.readFile(target)); } catch { before = ''; }
        await ctx.api.fs.writeFile(target, String(args.content));
        return { ok: true, content: `Wrote ${target} (${String(args.content).length} bytes)`, meta: { path: target, before, after: String(args.content) } };
      },
    },
    {
      name: 'run_command',
      toolset: 'core',
      description: 'Execute a shell command in the workspace terminal backend.',
      readOnly: false,
      risk: 'exec',
      schema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to run.' },
          cwd: { type: 'string', description: 'Optional working directory.' },
        },
        required: ['command'],
      },
      handler: async (args, ctx) => {
        const cmd = String(args.command || '').trim();
        if (!cmd) return { ok: false, content: 'Empty command.' };
        const start = Date.now();
        try {
          const out = await ctx.api.terminalSwitch?.run?.(cmd, { cwd: args.cwd || ctx.workspaceRoot });
          const text = typeof out === 'string' ? out : out?.output || out?.stdout || JSON.stringify(out ?? '');
          const exitCode = typeof out === 'object' && typeof out?.exitCode === 'number' ? out.exitCode : 0;
          return {
            ok: exitCode === 0,
            content: text || '(no output)',
            meta: { kind: 'terminal', command: cmd, exitCode, durationMs: Date.now() - start },
          };
        } catch (err: any) {
          return {
            ok: false,
            content: err?.message || String(err),
            meta: { kind: 'terminal', command: cmd, exitCode: 1, durationMs: Date.now() - start },
          };
        }
      },
    },
    {
      name: 'diagnostics',
      toolset: 'core',
      description: 'Read current editor diagnostics (errors and warnings).',
      readOnly: true,
      risk: 'safe',
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Optional file path filter.' },
        },
      },
      handler: async (args, ctx) => {
        const list = ctx.api.languages?.getDiagnostics?.(args.path) ?? [];
        if (!Array.isArray(list) || list.length === 0) {
          return { ok: true, content: 'No diagnostics reported.' };
        }
        return {
          ok: true,
          content: list.slice(0, 50).map((d: any) => `${d.severity || 'warn'} ${d.file || ''}:${d.line || 0} ${d.message || ''}`).join('\n'),
        };
      },
    },
    {
      name: 'ask_user',
      toolset: 'core',
      description: 'Ask the user a clarifying question with optional quick choices.',
      readOnly: true,
      risk: 'safe',
      schema: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'Short question for the user.' },
          options: { type: 'array', description: 'Optional quick-pick answer choices.' },
        },
        required: ['question'],
      },
      handler: async (args, ctx) => {
        if (!ctx.askUser) return { ok: true, content: 'No interactive user prompt available.' };
        const answer = await ctx.askUser({
          id: `q_${Date.now().toString(36)}`,
          question: String(args.question),
          options: Array.isArray(args.options) ? args.options.map(String) : undefined,
        });
        return { ok: true, content: answer };
      },
    },
    {
      name: 'plan',
      toolset: 'core',
      description: 'Create or update the structured task plan/todo list shown to the user.',
      readOnly: true,
      risk: 'safe',
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Plan title.' },
          steps: { type: 'array', description: 'Array of {text, status} items.' },
        },
        required: ['steps'],
      },
      handler: async (args) => {
        const steps: TodoItem[] = (Array.isArray(args.steps) ? args.steps : []).map((s: any, idx: number) => ({
          id: s?.id || `step_${idx + 1}`,
          text: typeof s === 'string' ? s : String(s?.text || ''),
          status: s?.status === 'done' || s?.status === 'in_progress' ? s.status : 'pending',
        }));
        if (args.title) callbacks.onPlanUpdate?.(String(args.title), steps);
        else callbacks.onTodosUpdate?.(steps);
        return { ok: true, content: `Plan updated (${steps.length} steps).`, meta: { kind: 'plan', title: args.title, steps } };
      },
    },
    {
      name: 'tool_search',
      toolset: 'core',
      description: 'Discover and enable lazy toolsets (editor, git, terminal, commands, settings, extensions, web).',
      readOnly: true,
      risk: 'safe',
      schema: {
        type: 'object',
        properties: {
          enable: { type: 'string', description: 'Toolset id to activate immediately.' },
          query: { type: 'string', description: 'Optional keyword to search available toolsets.' },
        },
      },
      handler: async (args, ctx) => {
        if (args.enable && LAZY_TOOLSET_DESCRIPTIONS[args.enable]) {
          ctx.enableToolset?.(args.enable);
          return { ok: true, content: `Enabled toolset '${args.enable}': ${LAZY_TOOLSET_DESCRIPTIONS[args.enable]}` };
        }
        const q = String(args.query || '').toLowerCase();
        const matches = Object.entries(LAZY_TOOLSET_DESCRIPTIONS)
          .filter(([k, v]) => !q || k.includes(q) || v.toLowerCase().includes(q))
          .map(([k, v]) => `${k} (${ctx.enabledToolsets.includes(k) ? 'enabled' : 'available'}): ${v}`);
        return { ok: true, content: matches.join('\n') || 'No matching toolsets.' };
      },
    },

    // ── LAZY: EDITOR ─────────────────────────────────────────────────────────
    {
      name: 'editor_open_file',
      toolset: 'editor',
      description: 'Open a file in the Mono Studio editor.',
      readOnly: true,
      risk: 'safe',
      schema: {
        type: 'object',
        properties: { path: { type: 'string', description: 'File path to open.' } },
        required: ['path'],
      },
      handler: async (args, ctx) => {
        const target = resolvePath(args.path, ctx.workspaceRoot);
        await ctx.api.commands.executeCommand('vscode.open', target).catch(() =>
          ctx.api.window?.showTextDocument?.(target),
        );
        return { ok: true, content: `Opened ${target}` };
      },
    },
    {
      name: 'editor_active_context',
      toolset: 'editor',
      description: 'Get the currently open editor file path and selected text.',
      readOnly: true,
      risk: 'safe',
      schema: { type: 'object', properties: {} },
      handler: async (_args, ctx) => {
        const ed = ctx.api.window?.activeTextEditor;
        if (!ed) return { ok: true, content: 'No active editor.' };
        const filePath = ed.document?.uri || ed.document?.fileName || '';
        const selection = ed.selection ? ed.document?.getText?.(ed.selection) : '';
        return { ok: true, content: JSON.stringify({ filePath, selection: selection || '' }) };
      },
    },

    // ── LAZY: GIT ────────────────────────────────────────────────────────────
    {
      name: 'git_status',
      toolset: 'git',
      description: 'Inspect git repository status in the active workspace.',
      readOnly: true,
      risk: 'safe',
      schema: { type: 'object', properties: {} },
      handler: async (_args, ctx) => {
        const status = await ctx.api.git?.status?.(ctx.workspaceRoot);
        return { ok: true, content: JSON.stringify(status ?? { note: 'No git status available' }, null, 2) };
      },
    },
    {
      name: 'git_diff',
      toolset: 'git',
      description: 'Read current git diff for workspace changes.',
      readOnly: true,
      risk: 'safe',
      schema: { type: 'object', properties: { staged: { type: 'boolean' } } },
      handler: async (args, ctx) => {
        const diff = await ctx.api.git?.diff?.(ctx.workspaceRoot, { staged: Boolean(args.staged) });
        return { ok: true, content: typeof diff === 'string' ? diff : JSON.stringify(diff ?? '') };
      },
    },

    // ── LAZY: COMMANDS ───────────────────────────────────────────────────────
    {
      name: 'list_commands',
      toolset: 'commands',
      description: 'Search all registered Mono Studio commands by keyword.',
      readOnly: true,
      risk: 'safe',
      schema: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Optional filter text.' } },
      },
      handler: async (args, ctx) => {
        const list = ctx.api.commands?.getCommands?.(args.query) ?? [];
        const lines = list.slice(0, 40).map((c: any) => `${c.id} — ${c.title || ''}${c.description ? ` (${c.description})` : ''}`);
        return { ok: true, content: lines.join('\n') || 'No matching commands.' };
      },
    },
    {
      name: 'run_command_by_id',
      toolset: 'commands',
      description: 'Execute a registered Mono Studio command by its command ID.',
      readOnly: false,
      risk: 'exec',
      schema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Command ID to execute.' },
          args: { type: 'array', description: 'Optional arguments.' },
        },
        required: ['id'],
      },
      handler: async (args, ctx) => {
        const result = await ctx.api.commands.executeCommand(args.id, ...(Array.isArray(args.args) ? args.args : []));
        return { ok: true, content: result === undefined ? `Executed ${args.id}` : JSON.stringify(result) };
      },
    },

    // ── LAZY: SETTINGS ───────────────────────────────────────────────────────
    {
      name: 'get_setting',
      toolset: 'settings',
      description: 'Read a Mono Studio setting value by key.',
      readOnly: true,
      risk: 'safe',
      schema: {
        type: 'object',
        properties: { key: { type: 'string', description: 'Full setting key.' } },
        required: ['key'],
      },
      handler: async (args, ctx) => {
        const val = ctx.api.workspace?.getConfiguration?.()?.get?.(args.key);
        return { ok: true, content: JSON.stringify({ key: args.key, value: val }) };
      },
    },
    {
      name: 'set_setting',
      toolset: 'settings',
      description: 'Update a Mono Studio setting value.',
      readOnly: false,
      risk: 'write',
      schema: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Full setting key.' },
          value: { description: 'New setting value.' },
        },
        required: ['key', 'value'],
      },
      handler: async (args, ctx) => {
        await ctx.api.workspace?.getConfiguration?.()?.update?.(args.key, args.value);
        return { ok: true, content: `Updated ${args.key}` };
      },
    },

    // ── LAZY: EXTENSIONS ─────────────────────────────────────────────────────
    {
      name: 'list_extensions',
      toolset: 'extensions',
      description: 'List installed Mono Studio extensions and active status.',
      readOnly: true,
      risk: 'safe',
      schema: { type: 'object', properties: {} },
      handler: async (_args, ctx) => {
        const exts = ctx.api.extensions?.all?.() ?? [];
        return {
          ok: true,
          content: exts.map((e: any) => `${e.id} v${e.version} (${e.isActive ? 'active' : 'lazy'})`).join('\n') || 'None',
        };
      },
    },

    // ── LAZY: WEB (Tavily key pool + fetch) ──────────────────────────────────
    {
      name: 'web_search',
      toolset: 'web',
      description: 'Search the live web using the configured Tavily key pool.',
      readOnly: true,
      risk: 'safe',
      schema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query.' },
          depth: { type: 'string', enum: ['basic', 'advanced'], description: 'Search depth.' },
          maxResults: { type: 'number', description: 'Result count (1-10).' },
        },
        required: ['query'],
      },
      handler: async (args, ctx) => {
        if (ctx.settings['mono-ai.web.enabled'] === false) {
          return { ok: false, content: 'Web search is disabled in settings (mono-ai.web.enabled).' };
        }
        if (callbacks.getTavilyKeys) {
          defaultTavilyPool.setKeys(callbacks.getTavilyKeys());
        }
        const res = await defaultTavilyPool.search(String(args.query), {
          depth: args.depth || ctx.settings['mono-ai.web.tavily.depth'] || 'basic',
          maxResults: Number(args.maxResults || ctx.settings['mono-ai.web.maxResults'] || 5),
          cacheTtlMin: Number(ctx.settings['mono-ai.web.cacheTtlMin'] ?? 60),
          proxyUrl: ctx.settings['mono-ai.web.tavily.proxyUrl'],
          usePool: ctx.settings['mono-ai.web.tavily.usePool'] !== false,
          signal: ctx.signal,
        });
        if (!res.ok) return { ok: false, content: res.error || 'Web search failed.' };
        const formatted = res.results.map((r, i) => `${i + 1}. ${r.title} (${r.domain})\n   ${r.url}\n   ${r.snippet}`).join('\n');
        return {
          ok: true,
          content: formatted || 'No web results.',
          meta: { kind: 'web', query: res.query, results: res.results, source: res.source },
        };
      },
    },
    {
      name: 'web_fetch',
      toolset: 'web',
      description: 'Fetch a web page as clean readable text or raw output.',
      readOnly: true,
      risk: 'safe',
      schema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'HTTP/HTTPS URL to fetch.' },
          mode: { type: 'string', enum: ['text', 'markdown', 'raw'], description: 'Extraction mode.' },
        },
        required: ['url'],
      },
      handler: async (args, ctx) => {
        if (ctx.settings['mono-ai.web.enabled'] === false) {
          return { ok: false, content: 'Web fetch is disabled in settings (mono-ai.web.enabled).' };
        }
        const res = await safeWebFetch(String(args.url), {
          mode: args.mode || 'text',
          maxBytes: Number(ctx.settings['mono-ai.web.fetch.maxBytes'] || 1_048_576),
          allowDomains: Array.isArray(ctx.settings['mono-ai.web.domains.allow']) ? ctx.settings['mono-ai.web.domains.allow'] : [],
          denyDomains: Array.isArray(ctx.settings['mono-ai.web.domains.deny']) ? ctx.settings['mono-ai.web.domains.deny'] : [],
          signal: ctx.signal,
        });
        return { ok: res.ok, content: res.content, meta: { kind: 'web_fetch', url: res.url, status: res.status } };
      },
    },
  ];

  return tools;
}

export function selectActiveTools(
  allTools: ToolDefinition[],
  mode: 'ask' | 'plan' | 'agent',
  enabledToolsets: string[],
  lazyTools = true,
): ToolDefinition[] {
  return allTools.filter((t) => {
    if (mode === 'ask' && !t.readOnly) return false;
    if (mode === 'plan' && !t.readOnly && t.name !== 'plan') return false;
    if (t.toolset === 'core') return true;
    if (!lazyTools) return true;
    return enabledToolsets.includes(t.toolset);
  });
}
