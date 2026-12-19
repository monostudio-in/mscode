// src/core/debug/DebugModels.ts
// Reactive models for Watch expressions, Debug Console REPL (ANSI strip + clickable source links + history),
// and changed-variable diff tracking.

import { normalizeDebugPath } from './BreakpointManager';
import type { DapSource, DapVariable } from './dap/protocol';

// ─── WATCH MODEL ──────────────────────────────────────────────────────────────

export interface WatchExpressionItem {
  id: string;
  expression: string;
  value?: string;
  type?: string;
  variablesReference: number;
  error?: string;
  changed?: boolean;
}

const WATCH_STORAGE_PREFIX = 'mscode.debug.watches.v1:';
let watchSeq = 1;

export class WatchModel {
  private items: WatchExpressionItem[] = [];
  private workspaceKey = '__global__';
  private listeners = new Set<() => void>();

  onDidChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    this.saveToStorage();
    for (const l of this.listeners) l();
  }

  setWorkspace(workspacePath: string | null | undefined): void {
    const key = workspacePath ? normalizeDebugPath(workspacePath) : '__global__';
    if (key === this.workspaceKey) return;
    this.workspaceKey = key;
    this.loadFromStorage();
  }

  getAll(): WatchExpressionItem[] {
    return [...this.items];
  }

  add(expression: string): WatchExpressionItem {
    const item: WatchExpressionItem = {
      id: `watch_${watchSeq++}`,
      expression: expression.trim(),
      variablesReference: 0,
    };
    this.items.push(item);
    this.emit();
    return item;
  }

  updateExpression(id: string, expression: string): void {
    const item = this.items.find((i) => i.id === id);
    if (!item) return;
    item.expression = expression.trim();
    item.value = undefined;
    item.error = undefined;
    item.variablesReference = 0;
    this.emit();
  }

  updateResult(
    id: string,
    result: { value?: string; type?: string; variablesReference?: number; error?: string },
  ): void {
    const item = this.items.find((i) => i.id === id);
    if (!item) return;
    item.changed = item.value !== undefined && result.value !== undefined && item.value !== result.value;
    item.value = result.value;
    item.type = result.type;
    item.variablesReference = result.variablesReference ?? 0;
    item.error = result.error;
    for (const l of this.listeners) l();
  }

  clearValues(): void {
    for (const item of this.items) {
      item.value = undefined;
      item.type = undefined;
      item.error = undefined;
      item.variablesReference = 0;
      item.changed = false;
    }
    for (const l of this.listeners) l();
  }

  remove(id: string): void {
    this.items = this.items.filter((i) => i.id !== id);
    this.emit();
  }

  removeAll(): void {
    this.items = [];
    this.emit();
  }

  private saveToStorage(): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(
        `${WATCH_STORAGE_PREFIX}${this.workspaceKey}`,
        JSON.stringify(this.items.map((i) => i.expression)),
      );
    } catch {
      /* ignore */
    }
  }

  private loadFromStorage(): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      const raw = window.localStorage.getItem(`${WATCH_STORAGE_PREFIX}${this.workspaceKey}`);
      if (!raw) {
        this.items = [];
      } else {
        const exprs = JSON.parse(raw);
        this.items = Array.isArray(exprs)
          ? exprs
              .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
              .map((expression) => ({
                id: `watch_${watchSeq++}`,
                expression,
                variablesReference: 0,
              }))
          : [];
      }
      for (const l of this.listeners) l();
    } catch {
      /* ignore */
    }
  }
}

// ─── REPL / DEBUG CONSOLE MODEL ───────────────────────────────────────────────

export type ReplEntryKind = 'input' | 'result' | 'output' | 'error' | 'info';

export interface ReplSourceLink {
  filePath: string;
  line: number;
  column?: number;
  label: string;
  startIndex: number;
  endIndex: number;
}

export interface ReplEntry {
  id: string;
  sessionId?: string;
  kind: ReplEntryKind;
  category?: string;
  text: string;
  type?: string;
  variablesReference?: number;
  source?: DapSource;
  line?: number;
  column?: number;
  links: ReplSourceLink[];
  timestamp: number;
}

export function stripAnsi(text: string): string {
  if (!text) return '';
  return text
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '') // OSC sequences (title, hyperlinks, etc.)
    // eslint-disable-next-line no-control-regex
    .replace(/\x1bP[^\x1b]*\x1b\\/g, '') // DCS sequences
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?<>!]*[ -/]*[@-~]/g, '') // CSI sequences (incl. [?2004h, [K, colors)
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b[()][A-Za-z0-9]/g, '') // Charset switches
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b[@-Z\\-_]/g, '') // Two-byte ESC controls
    .replace(/\r/g, '');
}

export function extractSourceLinks(text: string): ReplSourceLink[] {
  const links: ReplSourceLink[] = [];
  const regex = /(?:file:\/\/)?(\/[^\s:()"'<>]+\.[A-Za-z0-9_+-]+):(\d+)(?::(\d+))?/g;
  for (const m of text.matchAll(regex)) {
    const full = m[0]!;
    const filePath = m[1]!;
    const line = Number.parseInt(m[2]!, 10);
    const col = m[3] ? Number.parseInt(m[3], 10) : undefined;
    if (!Number.isFinite(line) || line < 1) continue;
    links.push({
      filePath,
      line,
      column: col,
      label: full,
      startIndex: m.index ?? 0,
      endIndex: (m.index ?? 0) + full.length,
    });
  }
  return links;
}

let replSeq = 1;
const MAX_REPL_ENTRIES = 2000;

export class ReplModel {
  private entries: ReplEntry[] = [];
  private history: string[] = [];
  private historyCursor = -1;
  private historyDraft = '';
  private listeners = new Set<() => void>();

  onDidChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  getEntries(): ReplEntry[] {
    return [...this.entries];
  }

  getHistory(): string[] {
    return [...this.history];
  }

  historyUp(currentInput: string): string {
    if (this.history.length === 0) return currentInput;
    if (this.historyCursor === -1) {
      this.historyDraft = currentInput;
      this.historyCursor = this.history.length - 1;
    } else if (this.historyCursor > 0) {
      this.historyCursor -= 1;
    }
    return this.history[this.historyCursor] ?? currentInput;
  }

  historyDown(): string {
    if (this.historyCursor === -1) return '';
    if (this.historyCursor < this.history.length - 1) {
      this.historyCursor += 1;
      return this.history[this.historyCursor] ?? '';
    }
    this.historyCursor = -1;
    const draft = this.historyDraft;
    this.historyDraft = '';
    return draft;
  }

  append(input: {
    sessionId?: string;
    kind: ReplEntryKind;
    category?: string;
    text: string;
    type?: string;
    variablesReference?: number;
    source?: DapSource;
    line?: number;
    column?: number;
  }): ReplEntry {
    const cleanText = stripAnsi(input.text);
    const entry: ReplEntry = {
      id: `repl_${replSeq++}`,
      sessionId: input.sessionId,
      kind: input.kind,
      category: input.category,
      text: cleanText,
      type: input.type,
      variablesReference: input.variablesReference,
      source: input.source,
      line: input.line,
      column: input.column,
      links: extractSourceLinks(cleanText),
      timestamp: Date.now(),
    };
    this.entries.push(entry);
    if (this.entries.length > MAX_REPL_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_REPL_ENTRIES);
    }
    if (input.kind === 'input' && cleanText.trim()) {
      this.historyCursor = -1;
      this.historyDraft = '';
      if (this.history[this.history.length - 1] !== cleanText) {
        this.history.push(cleanText);
        if (this.history.length > 200) this.history.shift();
      }
    }
    this.emit();
    return entry;
  }

  clear(): void {
    this.entries = [];
    this.emit();
  }
}

// ─── VARIABLE CHANGE DIFF ─────────────────────────────────────────────────────

export function diffVariables(prev: DapVariable[], next: DapVariable[]): Set<string> {
  const prevMap = new Map(prev.map((v) => [v.name, v.value]));
  const changed = new Set<string>();
  for (const v of next) {
    const oldVal = prevMap.get(v.name);
    if (oldVal !== undefined && oldVal !== v.value) {
      changed.add(v.name);
    }
  }
  return changed;
}
