// src/core/services/projectAnalyticsService.ts
// Extensible per-project IndexedDB Analytics Engine & Query API.
//
// Design guarantees:
// 1. Master switch OFF by default (`analytics.enabled` = false). Zero collection when disabled.
// 2. Independent per-signal switches (`codingActivity`, `projectMetrics`, `diagnostics`, `git`, `terminal`).
// 3. Strict per-project isolation keyed by normalized workspace root (`projectKey`).
// 4. Privacy-first sanitization:
//    - Terminal records command binary/subcommand & counts ONLY by default (raw text opt-in).
//    - Git records hash, timestamp, file count, insertions, deletions ONLY by default (message/email opt-in).
// 5. Storage usage introspection (total + per-signal bytes & counts) + granular cleanup
//    (last N days, current project, or entire analytics store).

import { ANALYTICS_STORES, openAnalyticsDb, type AnalyticsStoreName } from '@/core/services/analyticsDb';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { fs } from '@/core/fileSystem';

export type AnalyticsSignal =
  | 'codingActivity'
  | 'projectMetrics'
  | 'diagnostics'
  | 'git'
  | 'terminal';

export interface DailyActivityRecord {
  id: string; // `${projectKey}::${dateKey}`
  projectKey: string;
  dateKey: string; // YYYY-MM-DD
  timestamp: number; // start of day UTC or last updated ms
  activeMs: number;
  editCount: number;
  saveCount: number;
  linesDelta: number;
  languages: Record<string, { edits: number; saves: number; activeMs: number }>;
  hourlyActivity: Record<string, number>; // hour "00".."23" -> edit/activity count
}

export interface CodingSessionRecord {
  id?: number;
  projectKey: string;
  timestamp: number;
  durationMs: number;
  language: string;
  edits: number;
  saves: number;
}

export interface LanguageBreakdownEntry {
  language: string;
  files: number;
  lines: number;
  bytes: number;
}

export interface ProjectSnapshotRecord {
  id?: number;
  projectKey: string;
  timestamp: number;
  totalFiles: number;
  totalDirs: number;
  totalLines: number;
  totalBytes: number;
  languages: LanguageBreakdownEntry[];
}

export interface DiagnosticsSnapshotRecord {
  id?: number;
  projectKey: string;
  timestamp: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  filesWithErrors: number;
  bySource: Record<string, { errors: number; warnings: number }>;
}

export interface GitCommitAnalyticsRecord {
  id?: number;
  projectKey: string;
  timestamp: number;
  hash: string;
  branch?: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
  isAmend?: boolean;
  // Strictly opt-in via `analytics.git.includeCommitDetails`
  message?: string;
  authorEmail?: string;
}

export interface TerminalCommandAnalyticsRecord {
  id?: number;
  projectKey: string;
  timestamp: number;
  commandName: string; // e.g. 'npm', 'git', 'python', 'cargo'
  subCommand?: string; // safe subcommand like 'install', 'run', 'status'
  execType: 'native' | 'proot';
  // Strictly opt-in via `analytics.terminal.includeCommandText`
  rawCommand?: string;
}

export interface StoreStorageUsage {
  store: AnalyticsStoreName;
  label: string;
  signal: AnalyticsSignal;
  recordCount: number;
  estimatedBytes: number;
  projectRecordCount: number;
  projectEstimatedBytes: number;
}

export interface AnalyticsStorageReport {
  totalRecords: number;
  totalEstimatedBytes: number;
  projectKey: string;
  projectTotalRecords: number;
  projectEstimatedBytes: number;
  browserQuotaBytes?: number;
  browserUsageBytes?: number;
  bySignal: StoreStorageUsage[];
}

export interface ProjectSummaryReport {
  projectKey: string;
  enabled: boolean;
  totalActiveMs: number;
  totalEdits: number;
  totalSaves: number;
  totalCommits: number;
  totalTerminalCommands: number;
  activeDays: number;
  latestSnapshot: ProjectSnapshotRecord | null;
  latestDiagnostics: DiagnosticsSnapshotRecord | null;
  topLanguages: Array<{ language: string; edits: number; saves: number; activeMs: number }>;
  topCommands: Array<{ commandName: string; count: number }>;
}

export interface FullProjectAnalyticsReport {
  projectKey: string;
  generatedAt: number;
  rangeDays: number;
  summary: ProjectSummaryReport;
  activitySeries: DailyActivityRecord[];
  languageBreakdown: LanguageBreakdownEntry[];
  diagnosticsTrend: DiagnosticsSnapshotRecord[];
  gitVelocity: GitCommitAnalyticsRecord[];
  terminalStats: {
    totalCommands: number;
    topCommands: Array<{ commandName: string; count: number; lastUsed: number }>;
    byExecType: Record<string, number>;
  };
}

export interface ClearAnalyticsOptions {
  scope: 'lastDays' | 'project' | 'all';
  days?: number;
  projectKey?: string;
  signals?: AnalyticsSignal[];
}

const ANALYTICS_DATA_STORES: Array<{
  store: AnalyticsStoreName;
  label: string;
  signal: AnalyticsSignal;
}> = [
  { store: ANALYTICS_STORES.DAILY_ACTIVITY, label: 'Coding Activity (Daily)', signal: 'codingActivity' },
  { store: ANALYTICS_STORES.CODING_SESSIONS, label: 'Coding Sessions', signal: 'codingActivity' },
  { store: ANALYTICS_STORES.PROJECT_SNAPSHOTS, label: 'Project Structure & LOC', signal: 'projectMetrics' },
  { store: ANALYTICS_STORES.DIAGNOSTICS_HISTORY, label: 'Diagnostics History', signal: 'diagnostics' },
  { store: ANALYTICS_STORES.GIT_COMMITS, label: 'Git Commits', signal: 'git' },
  { store: ANALYTICS_STORES.TERMINAL_COMMANDS, label: 'Terminal Commands', signal: 'terminal' },
];

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescriptreact',
  js: 'javascript',
  jsx: 'javascriptreact',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  rs: 'rust',
  go: 'go',
  java: 'java',
  kt: 'kotlin',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  json: 'json',
  jsonc: 'json',
  md: 'markdown',
  yml: 'yaml',
  yaml: 'yaml',
  xml: 'xml',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  sql: 'sql',
  php: 'php',
  rb: 'ruby',
  dart: 'dart',
  swift: 'swift',
  lua: 'lua',
  vue: 'vue',
  svelte: 'svelte',
  gradle: 'groovy',
  toml: 'toml',
};

const SKIPPED_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'out',
  'coverage',
  '.gradle',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  '.mscode',
  '.vscode',
]);

// Safe subcommand allowlist for common CLI tools so we never capture arguments containing secrets
const SAFE_SUBCOMMAND_BINARIES = new Set([
  'git',
  'npm',
  'pnpm',
  'yarn',
  'npx',
  'bun',
  'cargo',
  'go',
  'docker',
  'kubectl',
  'apk',
  'apt',
  'pip',
  'pip3',
  'python',
  'python3',
  'node',
  'tsc',
  'vite',
  'gradle',
  'make',
  'cmake',
]);

export function normalizeProjectKey(workspacePath?: string | null): string {
  const raw = workspacePath ?? useExplorerStore.getState().workspacePath;
  if (!raw || !raw.trim()) return '__global__';
  return raw.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/+$/, '') || '__global__';
}

export function detectLanguageFromPath(filePath?: string | null): string {
  if (!filePath) return 'plaintext';
  const base = filePath.split('/').pop()?.toLowerCase() || '';
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile') return 'makefile';
  const dot = base.lastIndexOf('.');
  if (dot < 0) return 'plaintext';
  const ext = base.slice(dot + 1);
  return EXTENSION_LANGUAGE_MAP[ext] || ext || 'plaintext';
}

function getDateKey(ts = Date.now()): string {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getHourKey(ts = Date.now()): string {
  return String(new Date(ts).getHours()).padStart(2, '0');
}

function estimateRecordBytes(record: unknown): number {
  try {
    return new Blob([JSON.stringify(record)]).size;
  } catch {
    return JSON.stringify(record ?? '').length * 2;
  }
}

export function isAnalyticsMasterEnabled(): boolean {
  const settings = useSettingsStore.getState().settings;
  return settings['analytics.enabled'] === true;
}

export function isAnalyticsSignalEnabled(signal: AnalyticsSignal): boolean {
  if (!isAnalyticsMasterEnabled()) return false;
  const settings = useSettingsStore.getState().settings;
  switch (signal) {
    case 'codingActivity':
      return settings['analytics.signals.codingActivity'] !== false;
    case 'projectMetrics':
      return settings['analytics.signals.projectMetrics'] !== false;
    case 'diagnostics':
      return settings['analytics.signals.diagnostics'] !== false;
    case 'git':
      return settings['analytics.signals.git'] !== false;
    case 'terminal':
      return settings['analytics.signals.terminal'] !== false;
  }
}

function sanitizeTerminalInput(rawLine: string): {
  commandName: string;
  subCommand?: string;
} | null {
  const cleaned = rawLine
    // Strip ANSI escape sequences & control chars
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  if (!cleaned || cleaned.startsWith('#')) return null;

  // Split by pipe/chain and inspect primary command segment
  const firstSegment = cleaned.split(/[|;&]/)[0]?.trim() || '';
  if (!firstSegment) return null;

  const tokens = firstSegment.split(/\s+/).filter(Boolean);
  // Skip leading ENV=VALUE assignments (which often hold secrets/tokens!)
  let idx = 0;
  while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx]!)) {
    idx++;
  }
  if (idx >= tokens.length) return null;

  // Skip `sudo` or `env` wrapper
  if (tokens[idx] === 'sudo' || tokens[idx] === 'env') {
    idx++;
    while (idx < tokens.length && (tokens[idx]!.startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx]!))) {
      idx++;
    }
  }
  const rawBin = tokens[idx];
  if (!rawBin) return null;

  // Strip path prefix like /usr/bin/git -> git
  const commandName = rawBin.split('/').pop()?.replace(/[^a-zA-Z0-9._+-]/g, '').slice(0, 40) || '';
  if (!commandName) return null;

  let subCommand: string | undefined;
  const nextTok = tokens[idx + 1];
  if (
    SAFE_SUBCOMMAND_BINARIES.has(commandName) &&
    nextTok &&
    !nextTok.startsWith('-') &&
    /^[a-zA-Z0-9:._-]{1,32}$/.test(nextTok) &&
    !nextTok.includes('=') &&
    !nextTok.includes('://')
  ) {
    subCommand = nextTok;
  }

  return { commandName, subCommand };
}

async function idbGetAll<T>(storeName: AnalyticsStoreName): Promise<T[]> {
  const db = await openAnalyticsDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve((req.result as T[]) || []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbGetByProject<T>(
  storeName: AnalyticsStoreName,
  projectKey: string,
): Promise<T[]> {
  const db = await openAnalyticsDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const index = tx.objectStore(storeName).index('projectKey');
      const req = index.getAll(IDBKeyRange.only(projectKey));
      req.onsuccess = () => resolve((req.result as T[]) || []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbPut(storeName: AnalyticsStoreName, value: unknown): Promise<void> {
  const db = await openAnalyticsDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbAdd(storeName: AnalyticsStoreName, value: unknown): Promise<void> {
  const db = await openAnalyticsDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).add(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbGet<T>(storeName: AnalyticsStoreName, key: IDBValidKey): Promise<T | undefined> {
  const db = await openAnalyticsDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

// In-memory throttle trackers to avoid hammering IndexedDB on every keystroke
let lastEditFlushAt = 0;
let pendingEditBuffer: {
  projectKey: string;
  language: string;
  edits: number;
  activeMs: number;
  linesDelta: number;
} | null = null;
let editFlushTimer: ReturnType<typeof setTimeout> | null = null;
let lastDiagnosticsRecordedAt = 0;
let lastDiagnosticsSig = '';
const lastProjectScanByKey = new Map<string, number>();

async function upsertDailyActivity(params: {
  projectKey: string;
  language: string;
  edits?: number;
  saves?: number;
  activeMs?: number;
  linesDelta?: number;
  timestamp?: number;
}): Promise<void> {
  const ts = params.timestamp ?? Date.now();
  const dateKey = getDateKey(ts);
  const hourKey = getHourKey(ts);
  const id = `${params.projectKey}::${dateKey}`;

  const existing = await idbGet<DailyActivityRecord>(ANALYTICS_STORES.DAILY_ACTIVITY, id);
  const lang = params.language || 'plaintext';
  const prevLang = existing?.languages?.[lang] ?? { edits: 0, saves: 0, activeMs: 0 };

  const record: DailyActivityRecord = {
    id,
    projectKey: params.projectKey,
    dateKey,
    timestamp: ts,
    activeMs: (existing?.activeMs ?? 0) + (params.activeMs ?? 0),
    editCount: (existing?.editCount ?? 0) + (params.edits ?? 0),
    saveCount: (existing?.saveCount ?? 0) + (params.saves ?? 0),
    linesDelta: (existing?.linesDelta ?? 0) + (params.linesDelta ?? 0),
    languages: {
      ...(existing?.languages ?? {}),
      [lang]: {
        edits: prevLang.edits + (params.edits ?? 0),
        saves: prevLang.saves + (params.saves ?? 0),
        activeMs: prevLang.activeMs + (params.activeMs ?? 0),
      },
    },
    hourlyActivity: {
      ...(existing?.hourlyActivity ?? {}),
      [hourKey]:
        (existing?.hourlyActivity?.[hourKey] ?? 0) + (params.edits ?? 0) + (params.saves ?? 0),
    },
  };

  await idbPut(ANALYTICS_STORES.DAILY_ACTIVITY, record);
}

async function flushPendingEdits(): Promise<void> {
  const buf = pendingEditBuffer;
  pendingEditBuffer = null;
  if (!buf) return;
  if (!isAnalyticsSignalEnabled('codingActivity')) return;

  await upsertDailyActivity({
    projectKey: buf.projectKey,
    language: buf.language,
    edits: buf.edits,
    activeMs: buf.activeMs,
    linesDelta: buf.linesDelta,
  });
}

export const projectAnalyticsService = {
  isEnabled(): boolean {
    return isAnalyticsMasterEnabled();
  },

  isSignalEnabled(signal: AnalyticsSignal): boolean {
    return isAnalyticsSignalEnabled(signal);
  },

  // ── Collectors ─────────────────────────────────────────────────────────────

  recordCodingEdit(filePath: string, workspacePath?: string | null, linesDelta = 0): void {
    if (!isAnalyticsSignalEnabled('codingActivity')) return;
    const projectKey = normalizeProjectKey(workspacePath);
    const language = detectLanguageFromPath(filePath);
    const now = Date.now();
    // Cap elapsed active time per edit gap to 60s so idle breaks aren't counted
    const elapsedMs = lastEditFlushAt > 0 ? Math.min(60_000, Math.max(0, now - lastEditFlushAt)) : 1500;
    lastEditFlushAt = now;

    if (
      pendingEditBuffer &&
      (pendingEditBuffer.projectKey !== projectKey || pendingEditBuffer.language !== language)
    ) {
      void flushPendingEdits();
    }

    if (!pendingEditBuffer) {
      pendingEditBuffer = { projectKey, language, edits: 1, activeMs: elapsedMs, linesDelta };
    } else {
      pendingEditBuffer.edits += 1;
      pendingEditBuffer.activeMs += elapsedMs;
      pendingEditBuffer.linesDelta += linesDelta;
    }

    if (!editFlushTimer) {
      editFlushTimer = setTimeout(() => {
        editFlushTimer = null;
        void flushPendingEdits();
      }, 4000);
    }
  },

  async recordCodingSave(filePath: string, workspacePath?: string | null): Promise<void> {
    if (!isAnalyticsSignalEnabled('codingActivity')) return;
    const projectKey = normalizeProjectKey(workspacePath);
    const language = detectLanguageFromPath(filePath);
    await upsertDailyActivity({
      projectKey,
      language,
      saves: 1,
    });
  },

  async recordCodingSession(
    durationMs: number,
    language: string,
    edits: number,
    saves: number,
    workspacePath?: string | null,
  ): Promise<void> {
    if (!isAnalyticsSignalEnabled('codingActivity')) return;
    const projectKey = normalizeProjectKey(workspacePath);
    await idbAdd(ANALYTICS_STORES.CODING_SESSIONS, {
      projectKey,
      timestamp: Date.now(),
      durationMs: Math.max(0, durationMs),
      language: language || 'plaintext',
      edits,
      saves,
    } satisfies CodingSessionRecord);
  },

  async recordDiagnosticsSnapshot(
    markers: Array<{ severity: number; resource?: { path?: string }; source?: string }>,
    workspacePath?: string | null,
  ): Promise<void> {
    if (!isAnalyticsSignalEnabled('diagnostics')) return;
    const projectKey = normalizeProjectKey(workspacePath);

    let errorCount = 0;
    let warningCount = 0;
    let infoCount = 0;
    const errorFiles = new Set<string>();
    const bySource: Record<string, { errors: number; warnings: number }> = {};

    for (const m of markers) {
      const src = m.source || 'editor';
      if (!bySource[src]) bySource[src] = { errors: 0, warnings: 0 };
      // MarkerSeverity: Error = 8, Warning = 4, Info = 2, Hint = 1
      if (m.severity === 8) {
        errorCount++;
        bySource[src]!.errors++;
        if (m.resource?.path) errorFiles.add(m.resource.path);
      } else if (m.severity === 4) {
        warningCount++;
        bySource[src]!.warnings++;
      } else if (m.severity === 2) {
        infoCount++;
      }
    }

    const sig = `${projectKey}:${errorCount}:${warningCount}:${infoCount}:${errorFiles.size}`;
    const now = Date.now();
    // Deduplicate identical snapshots within 60 seconds
    if (sig === lastDiagnosticsSig && now - lastDiagnosticsRecordedAt < 60_000) return;
    lastDiagnosticsSig = sig;
    lastDiagnosticsRecordedAt = now;

    await idbAdd(ANALYTICS_STORES.DIAGNOSTICS_HISTORY, {
      projectKey,
      timestamp: now,
      errorCount,
      warningCount,
      infoCount,
      filesWithErrors: errorFiles.size,
      bySource,
    } satisfies DiagnosticsSnapshotRecord);
  },

  async recordGitCommit(payload: {
    workspacePath?: string | null;
    hash?: string;
    branch?: string;
    filesChanged: number;
    insertions?: number;
    deletions?: number;
    isAmend?: boolean;
    message?: string;
    authorEmail?: string;
  }): Promise<void> {
    if (!isAnalyticsSignalEnabled('git')) return;
    const settings = useSettingsStore.getState().settings;
    const includeDetails = settings['analytics.git.includeCommitDetails'] === true;

    const record: GitCommitAnalyticsRecord = {
      projectKey: normalizeProjectKey(payload.workspacePath),
      timestamp: Date.now(),
      hash: payload.hash || `local-${Date.now().toString(36)}`,
      branch: payload.branch,
      filesChanged: Math.max(0, payload.filesChanged || 0),
      insertions: Math.max(0, payload.insertions || 0),
      deletions: Math.max(0, payload.deletions || 0),
      isAmend: Boolean(payload.isAmend),
      // Strictly privacy-gated
      ...(includeDetails && payload.message ? { message: payload.message.slice(0, 500) } : {}),
      ...(includeDetails && payload.authorEmail ? { authorEmail: payload.authorEmail } : {}),
    };

    await idbAdd(ANALYTICS_STORES.GIT_COMMITS, record);
  },

  async recordTerminalCommand(
    rawCommandLine: string,
    execType: 'native' | 'proot' = 'proot',
    workspacePath?: string | null,
  ): Promise<void> {
    if (!isAnalyticsSignalEnabled('terminal')) return;
    const parsed = sanitizeTerminalInput(rawCommandLine);
    if (!parsed) return;

    const settings = useSettingsStore.getState().settings;
    const includeCommandText = settings['analytics.terminal.includeCommandText'] === true;

    const record: TerminalCommandAnalyticsRecord = {
      projectKey: normalizeProjectKey(workspacePath),
      timestamp: Date.now(),
      commandName: parsed.commandName,
      ...(parsed.subCommand ? { subCommand: parsed.subCommand } : {}),
      execType,
      // Strictly privacy-gated
      ...(includeCommandText ? { rawCommand: rawCommandLine.trim().slice(0, 400) } : {}),
    };

    await idbAdd(ANALYTICS_STORES.TERMINAL_COMMANDS, record);
  },

  /**
   * Scans the current workspace directory (bounded for mobile performance) and stores
   * a ProjectSnapshotRecord with file counts, LOC, and language breakdown.
   */
  async scanAndRecordProjectMetrics(
    workspacePath?: string | null,
    options?: { force?: boolean; maxFiles?: number; maxDepth?: number },
  ): Promise<ProjectSnapshotRecord | null> {
    if (!isAnalyticsSignalEnabled('projectMetrics')) return null;
    const root = workspacePath ?? useExplorerStore.getState().workspacePath;
    if (!root) return null;

    const projectKey = normalizeProjectKey(root);
    const now = Date.now();
    const lastScan = lastProjectScanByKey.get(projectKey) ?? 0;
    // Throttle automatic scans to once per 15 minutes unless forced
    if (!options?.force && now - lastScan < 15 * 60_000) {
      return null;
    }
    lastProjectScanByKey.set(projectKey, now);

    const maxFiles = options?.maxFiles ?? 400;
    const maxDepth = options?.maxDepth ?? 6;
    const byLang = new Map<string, LanguageBreakdownEntry>();

    let totalFiles = 0;
    let totalDirs = 0;
    let totalLines = 0;
    let totalBytes = 0;

    const walk = async (dirPath: string, depth: number): Promise<void> => {
      if (depth > maxDepth || totalFiles >= maxFiles) return;
      let entries;
      try {
        entries = await fs.readDir(dirPath);
      } catch {
        return;
      }

      for (const entry of entries) {
        if (totalFiles >= maxFiles) break;
        if (entry.isDirectory) {
          if (SKIPPED_SCAN_DIRS.has(entry.name)) continue;
          totalDirs++;
          await walk(entry.path, depth + 1);
        } else {
          totalFiles++;
          const lang = detectLanguageFromPath(entry.path);
          let lines = 0;
          let bytes = 0;
          // Only read text-like source files up to a reasonable size
          if (lang !== 'png' && lang !== 'jpg' && lang !== 'jpeg' && lang !== 'gif' && lang !== 'webp' && lang !== 'woff2' && lang !== 'ttf' && lang !== 'zip' && lang !== 'pdf') {
            try {
              const content = await fs.readFile(entry.path);
              if (typeof content === 'string' && content.length <= 250_000) {
                bytes = content.length;
                lines = content.length === 0 ? 0 : content.split(/\r?\n/).length;
              }
            } catch {
              // Skip unreadable/binary files
            }
          }
          totalLines += lines;
          totalBytes += bytes;
          const cur = byLang.get(lang) ?? { language: lang, files: 0, lines: 0, bytes: 0 };
          cur.files += 1;
          cur.lines += lines;
          cur.bytes += bytes;
          byLang.set(lang, cur);
        }
      }
    };

    await walk(root, 0);

    const languages = Array.from(byLang.values()).sort((a, b) => b.lines - a.lines || b.files - a.files);
    const snapshot: ProjectSnapshotRecord = {
      projectKey,
      timestamp: Date.now(),
      totalFiles,
      totalDirs,
      totalLines,
      totalBytes,
      languages,
    };

    await idbAdd(ANALYTICS_STORES.PROJECT_SNAPSHOTS, snapshot);
    return snapshot;
  },

  // ── Query & Reporting API (for future visual graphs & extensions) ──────────

  async getActivityTimeSeries(
    projectKey?: string,
    days = 30,
  ): Promise<DailyActivityRecord[]> {
    const key = normalizeProjectKey(projectKey);
    const cutoff = Date.now() - Math.max(1, days) * 86_400_000;
    const all = await idbGetByProject<DailyActivityRecord>(ANALYTICS_STORES.DAILY_ACTIVITY, key);
    return all
      .filter((r) => r.timestamp >= cutoff)
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  },

  async getLanguageBreakdown(projectKey?: string): Promise<LanguageBreakdownEntry[]> {
    const key = normalizeProjectKey(projectKey);
    const snapshots = await idbGetByProject<ProjectSnapshotRecord>(
      ANALYTICS_STORES.PROJECT_SNAPSHOTS,
      key,
    );
    if (snapshots.length === 0) return [];
    snapshots.sort((a, b) => b.timestamp - a.timestamp);
    return snapshots[0]?.languages ?? [];
  },

  async getDiagnosticsTrend(
    projectKey?: string,
    days = 30,
  ): Promise<DiagnosticsSnapshotRecord[]> {
    const key = normalizeProjectKey(projectKey);
    const cutoff = Date.now() - Math.max(1, days) * 86_400_000;
    const all = await idbGetByProject<DiagnosticsSnapshotRecord>(
      ANALYTICS_STORES.DIAGNOSTICS_HISTORY,
      key,
    );
    return all
      .filter((r) => r.timestamp >= cutoff)
      .sort((a, b) => a.timestamp - b.timestamp);
  },

  async getGitVelocity(
    projectKey?: string,
    days = 30,
  ): Promise<GitCommitAnalyticsRecord[]> {
    const key = normalizeProjectKey(projectKey);
    const cutoff = Date.now() - Math.max(1, days) * 86_400_000;
    const all = await idbGetByProject<GitCommitAnalyticsRecord>(ANALYTICS_STORES.GIT_COMMITS, key);
    return all
      .filter((r) => r.timestamp >= cutoff)
      .sort((a, b) => a.timestamp - b.timestamp);
  },

  async getTerminalCommandStats(
    projectKey?: string,
    days = 30,
  ): Promise<{
    totalCommands: number;
    topCommands: Array<{ commandName: string; count: number; lastUsed: number }>;
    byExecType: Record<string, number>;
  }> {
    const key = normalizeProjectKey(projectKey);
    const cutoff = Date.now() - Math.max(1, days) * 86_400_000;
    const all = (
      await idbGetByProject<TerminalCommandAnalyticsRecord>(ANALYTICS_STORES.TERMINAL_COMMANDS, key)
    ).filter((r) => r.timestamp >= cutoff);

    const counts = new Map<string, { count: number; lastUsed: number }>();
    const byExecType: Record<string, number> = {};

    for (const rec of all) {
      const label = rec.subCommand ? `${rec.commandName} ${rec.subCommand}` : rec.commandName;
      const cur = counts.get(label) ?? { count: 0, lastUsed: 0 };
      cur.count += 1;
      cur.lastUsed = Math.max(cur.lastUsed, rec.timestamp);
      counts.set(label, cur);
      byExecType[rec.execType] = (byExecType[rec.execType] ?? 0) + 1;
    }

    const topCommands = Array.from(counts.entries())
      .map(([commandName, v]) => ({ commandName, count: v.count, lastUsed: v.lastUsed }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 25);

    return {
      totalCommands: all.length,
      topCommands,
      byExecType,
    };
  },

  async getProjectSummary(projectKey?: string, days = 30): Promise<ProjectSummaryReport> {
    const key = normalizeProjectKey(projectKey);
    const [activity, snapshots, diagnostics, commits, termStats] = await Promise.all([
      this.getActivityTimeSeries(key, days),
      idbGetByProject<ProjectSnapshotRecord>(ANALYTICS_STORES.PROJECT_SNAPSHOTS, key),
      this.getDiagnosticsTrend(key, days),
      this.getGitVelocity(key, days),
      this.getTerminalCommandStats(key, days),
    ]);

    let totalActiveMs = 0;
    let totalEdits = 0;
    let totalSaves = 0;
    const langAgg = new Map<string, { edits: number; saves: number; activeMs: number }>();

    for (const day of activity) {
      totalActiveMs += day.activeMs;
      totalEdits += day.editCount;
      totalSaves += day.saveCount;
      for (const [lang, rawStats] of Object.entries(day.languages || {})) {
        const stats = rawStats as { edits: number; saves: number; activeMs: number };
        const cur = langAgg.get(lang) ?? { edits: 0, saves: 0, activeMs: 0 };
        cur.edits += stats.edits;
        cur.saves += stats.saves;
        cur.activeMs += stats.activeMs;
        langAgg.set(lang, cur);
      }
    }

    snapshots.sort((a, b) => b.timestamp - a.timestamp);

    return {
      projectKey: key,
      enabled: isAnalyticsMasterEnabled(),
      totalActiveMs,
      totalEdits,
      totalSaves,
      totalCommits: commits.length,
      totalTerminalCommands: termStats.totalCommands,
      activeDays: activity.length,
      latestSnapshot: snapshots[0] ?? null,
      latestDiagnostics: diagnostics.length > 0 ? diagnostics[diagnostics.length - 1]! : null,
      topLanguages: Array.from(langAgg.entries())
        .map(([language, v]) => ({ language, ...v }))
        .sort((a, b) => b.activeMs - a.activeMs || b.edits - a.edits)
        .slice(0, 15),
      topCommands: termStats.topCommands.slice(0, 10).map((c) => ({
        commandName: c.commandName,
        count: c.count,
      })),
    };
  },

  async getFullProjectReport(
    projectKey?: string,
    days = 30,
  ): Promise<FullProjectAnalyticsReport> {
    const key = normalizeProjectKey(projectKey);
    const [summary, activitySeries, languageBreakdown, diagnosticsTrend, gitVelocity, terminalStats] =
      await Promise.all([
        this.getProjectSummary(key, days),
        this.getActivityTimeSeries(key, days),
        this.getLanguageBreakdown(key),
        this.getDiagnosticsTrend(key, days),
        this.getGitVelocity(key, days),
        this.getTerminalCommandStats(key, days),
      ]);

    return {
      projectKey: key,
      generatedAt: Date.now(),
      rangeDays: days,
      summary,
      activitySeries,
      languageBreakdown,
      diagnosticsTrend,
      gitVelocity,
      terminalStats,
    };
  },

  // ── Storage Usage & Selective Clear ────────────────────────────────────────

  async getStorageUsage(projectKey?: string): Promise<AnalyticsStorageReport> {
    const activeKey = normalizeProjectKey(projectKey);
    const bySignal: StoreStorageUsage[] = [];
    let totalRecords = 0;
    let totalEstimatedBytes = 0;
    let projectTotalRecords = 0;
    let projectEstimatedBytes = 0;

    for (const meta of ANALYTICS_DATA_STORES) {
      const rows = await idbGetAll<any>(meta.store);
      let storeBytes = 0;
      let projCount = 0;
      let projBytes = 0;

      for (const row of rows) {
        const size = estimateRecordBytes(row);
        storeBytes += size;
        if (row?.projectKey === activeKey) {
          projCount++;
          projBytes += size;
        }
      }

      totalRecords += rows.length;
      totalEstimatedBytes += storeBytes;
      projectTotalRecords += projCount;
      projectEstimatedBytes += projBytes;

      bySignal.push({
        store: meta.store,
        label: meta.label,
        signal: meta.signal,
        recordCount: rows.length,
        estimatedBytes: storeBytes,
        projectRecordCount: projCount,
        projectEstimatedBytes: projBytes,
      });
    }

    let browserQuotaBytes: number | undefined;
    let browserUsageBytes: number | undefined;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        browserQuotaBytes = est.quota;
        browserUsageBytes = est.usage;
      }
    } catch {
      /* ignore */
    }

    return {
      totalRecords,
      totalEstimatedBytes,
      projectKey: activeKey,
      projectTotalRecords,
      projectEstimatedBytes,
      browserQuotaBytes,
      browserUsageBytes,
      bySignal,
    };
  },

  async clearAnalytics(options: ClearAnalyticsOptions): Promise<{ deletedRecords: number }> {
    const db = await openAnalyticsDb();
    if (!db) return { deletedRecords: 0 };

    const targetStores = ANALYTICS_DATA_STORES.filter(
      (s) => !options.signals || options.signals.length === 0 || options.signals.includes(s.signal),
    ).map((s) => s.store);

    const activeProject = options.projectKey ? normalizeProjectKey(options.projectKey) : null;
    const cutoffTs =
      options.scope === 'lastDays'
        ? Date.now() - Math.max(1, options.days ?? 7) * 86_400_000
        : 0;

    let deletedRecords = 0;

    for (const storeName of targetStores) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(storeName, 'readwrite');
          const store = tx.objectStore(storeName);

          if (options.scope === 'all' && !activeProject) {
            const countReq = store.count();
            countReq.onsuccess = () => {
              deletedRecords += countReq.result || 0;
              store.clear();
            };
          } else {
            const cursorReq = store.openCursor();
            cursorReq.onsuccess = () => {
              const cursor = cursorReq.result;
              if (!cursor) return;
              const val = cursor.value as { projectKey?: string; timestamp?: number };
              const matchesProject = !activeProject || val.projectKey === activeProject;
              const matchesTime =
                options.scope === 'lastDays'
                  ? typeof val.timestamp === 'number' && val.timestamp >= cutoffTs
                  : true;

              if (matchesProject && matchesTime) {
                cursor.delete();
                deletedRecords++;
              }
              cursor.continue();
            };
          }

          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }

    return { deletedRecords };
  },
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}
