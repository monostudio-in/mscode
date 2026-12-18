// src/core/debug/BreakpointManager.ts
// Manages source, function, data, and exception breakpoints with workspace persistence,
// live document-edit line tracking, and adapter verification reconciliation.

import type {
  DapBreakpoint,
  DapDataBreakpoint,
  DapExceptionBreakpointsFilter,
  DapFunctionBreakpoint,
  DapSourceBreakpoint,
} from './dap/protocol';

export interface ManagedSourceBreakpoint {
  kind: 'source';
  id: string;
  filePath: string;
  line: number;
  column?: number;
  enabled: boolean;
  condition?: string;
  hitCondition?: string;
  logMessage?: string;
  verified?: boolean;
  message?: string;
  adapterId?: number;
  adapterLine?: number;
}

export interface ManagedFunctionBreakpoint {
  kind: 'function';
  id: string;
  functionName: string;
  enabled: boolean;
  condition?: string;
  hitCondition?: string;
  logMessage?: string;
  verified?: boolean;
  message?: string;
  adapterId?: number;
}

export interface ManagedDataBreakpoint {
  kind: 'data';
  id: string;
  dataId: string;
  label: string;
  accessType: 'read' | 'write' | 'readWrite';
  enabled: boolean;
  condition?: string;
  hitCondition?: string;
  verified?: boolean;
  message?: string;
  adapterId?: number;
}

export type ManagedBreakpoint =
  | ManagedSourceBreakpoint
  | ManagedFunctionBreakpoint
  | ManagedDataBreakpoint;

export interface ExceptionFilterState {
  filter: string;
  label: string;
  description?: string;
  enabled: boolean;
  supportsCondition?: boolean;
  condition?: string;
}

export interface BreakpointChangeEvent {
  added: ManagedBreakpoint[];
  removed: ManagedBreakpoint[];
  changed: ManagedBreakpoint[];
  fromAdapter?: boolean;
}

export interface DocumentLineEdit {
  startLineNumber: number;
  endLineNumber: number;
  newLineCount: number;
}

const STORAGE_PREFIX = 'mscode.debug.breakpoints.v1:';
let bpSeq = 1;

export function normalizeDebugPath(rawPath: string): string {
  if (!rawPath) return '';
  let p = rawPath.trim();
  if (/^file:\/\//i.test(p)) {
    p = p.replace(/^file:\/\//i, '');
    try {
      p = decodeURIComponent(p);
    } catch {
      /* keep raw */
    }
  }
  p = p.replace(/\\/g, '/');
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)(.*)$/.exec(p);
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase();
    const rest = schemeMatch[2]!.replace(/^\/+/, '').replace(/\/{2,}/g, '/');
    p = `${scheme}${rest}`;
  } else {
    p = p.replace(/\/{2,}/g, '/');
  }
  if (p.length > 1 && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/$/.test(p)) {
    p = p.replace(/\/+$/, '');
  }
  return p;
}

export function toCanonicalDebugPath(rawPath: string): string {
  const norm = normalizeDebugPath(rawPath);
  if (!norm) return '';
  return norm.replace(/^\/storage\/(?:emulated\/\d+|self\/primary)(?=\/|$)/i, '/sdcard');
}

function extractMsStorageRelative(path: string): string | null {
  if (path.startsWith('ms-storage://')) {
    return path.slice('ms-storage://'.length).replace(/^\/+/, '');
  }
  if (path.startsWith('/root/')) {
    return path.slice('/root/'.length);
  }
  const androidDataMatch = /^\/data\/(?:user\/\d+|data)\/[^/]+\/files\/(.*)$/.exec(path);
  if (androidDataMatch) {
    return androidDataMatch[1] ?? '';
  }
  return null;
}

export function debugPathsEqual(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const ca = toCanonicalDebugPath(a);
  const cb = toCanonicalDebugPath(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  if (ca.startsWith('ms-storage://') || cb.startsWith('ms-storage://')) {
    const relA = extractMsStorageRelative(ca);
    const relB = extractMsStorageRelative(cb);
    return relA !== null && relB !== null && relA === relB;
  }
  return false;
}

export class BreakpointManager {
  private breakpoints = new Map<string, ManagedBreakpoint>();
  private exceptionFilters = new Map<string, ExceptionFilterState>();
  private allMuted = false;
  private workspaceKey = '__global__';
  private listeners = new Set<(ev: BreakpointChangeEvent) => void>();

  onDidChangeBreakpoints(listener: (ev: BreakpointChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(ev: BreakpointChangeEvent): void {
    this.saveToStorage();
    for (const l of this.listeners) {
      try {
        l(ev);
      } catch {
        /* isolate */
      }
    }
  }

  setWorkspace(workspacePath: string | null | undefined): void {
    const key = workspacePath ? normalizeDebugPath(workspacePath) : '__global__';
    if (key === this.workspaceKey) return;
    const prevKey = this.workspaceKey;
    const pendingInMemory = prevKey === '__global__' ? this.getAllBreakpoints() : [];
    this.workspaceKey = key;
    this.loadFromStorage();
    if (pendingInMemory.length > 0) {
      let mergedAny = false;
      for (const bp of pendingInMemory) {
        const duplicate =
          bp.kind === 'source'
            ? this.getSourceBreakpoints(bp.filePath).some(
                (existing) => existing.line === bp.line && existing.column === bp.column,
              )
            : bp.kind === 'function'
              ? this.getFunctionBreakpoints().some((existing) => existing.functionName === bp.functionName)
              : this.getDataBreakpoints().some((existing) => existing.dataId === bp.dataId);
        if (!duplicate) {
          this.breakpoints.set(bp.id, bp);
          mergedAny = true;
        }
      }
      if (mergedAny) {
        this.emit({ added: [], removed: [], changed: this.getAllBreakpoints() });
      }
    }
  }

  getAllBreakpoints(): ManagedBreakpoint[] {
    return Array.from(this.breakpoints.values());
  }

  getBreakpointById(id: string): ManagedBreakpoint | undefined {
    return this.breakpoints.get(id);
  }

  getSourceBreakpoints(filePath?: string): ManagedSourceBreakpoint[] {
    const target = filePath ? normalizeDebugPath(filePath) : null;
    const list: ManagedSourceBreakpoint[] = [];
    for (const bp of this.breakpoints.values()) {
      if (bp.kind !== 'source') continue;
      if (target && !debugPathsEqual(bp.filePath, target)) continue;
      list.push(bp);
    }
    return list.sort((a, b) => a.filePath.localeCompare(b.filePath) || a.line - b.line);
  }

  getSourceBreakpointFiles(): string[] {
    const files = new Set<string>();
    for (const bp of this.breakpoints.values()) {
      if (bp.kind === 'source') files.add(bp.filePath);
    }
    return Array.from(files);
  }

  getFunctionBreakpoints(): ManagedFunctionBreakpoint[] {
    return Array.from(this.breakpoints.values()).filter(
      (b): b is ManagedFunctionBreakpoint => b.kind === 'function',
    );
  }

  getDataBreakpoints(): ManagedDataBreakpoint[] {
    return Array.from(this.breakpoints.values()).filter(
      (b): b is ManagedDataBreakpoint => b.kind === 'data',
    );
  }

  isAllMuted(): boolean {
    return this.allMuted;
  }

  setAllMuted(muted: boolean): void {
    if (this.allMuted === muted) return;
    this.allMuted = muted;
    this.emit({ added: [], removed: [], changed: this.getAllBreakpoints() });
  }

  setAllEnabled(enabled: boolean): void {
    const changed: ManagedBreakpoint[] = [];
    for (const bp of this.breakpoints.values()) {
      if (bp.enabled !== enabled) {
        bp.enabled = enabled;
        changed.push(bp);
      }
    }
    if (changed.length > 0) this.emit({ added: [], removed: [], changed });
  }

  toggleSourceBreakpoint(filePath: string, line: number, column?: number): ManagedSourceBreakpoint | null {
    const norm = normalizeDebugPath(filePath);
    const existing = this.getSourceBreakpoints(norm).find(
      (b) => b.line === line && (column === undefined || b.column === column),
    );
    if (existing) {
      this.removeBreakpoints([existing.id]);
      return null;
    }
    return this.addSourceBreakpoint({ filePath: norm, line, column });
  }

  addSourceBreakpoint(input: {
    filePath: string;
    line: number;
    column?: number;
    enabled?: boolean;
    condition?: string;
    hitCondition?: string;
    logMessage?: string;
  }): ManagedSourceBreakpoint {
    const norm = normalizeDebugPath(input.filePath);
    const existing = this.getSourceBreakpoints(norm).find(
      (b) => b.line === input.line && b.column === input.column,
    );
    if (existing) {
      const updated: ManagedSourceBreakpoint = {
        ...existing,
        enabled: input.enabled ?? existing.enabled,
        condition: input.condition !== undefined ? input.condition || undefined : existing.condition,
        hitCondition: input.hitCondition !== undefined ? input.hitCondition || undefined : existing.hitCondition,
        logMessage: input.logMessage !== undefined ? input.logMessage || undefined : existing.logMessage,
      };
      this.breakpoints.set(updated.id, updated);
      this.emit({ added: [], removed: [], changed: [updated] });
      return updated;
    }

    const bp: ManagedSourceBreakpoint = {
      kind: 'source',
      id: `bp_src_${bpSeq++}`,
      filePath: norm,
      line: Math.max(1, Math.floor(input.line)),
      ...(input.column ? { column: input.column } : {}),
      enabled: input.enabled ?? true,
      ...(input.condition ? { condition: input.condition } : {}),
      ...(input.hitCondition ? { hitCondition: input.hitCondition } : {}),
      ...(input.logMessage ? { logMessage: input.logMessage } : {}),
    };
    this.breakpoints.set(bp.id, bp);
    this.emit({ added: [bp], removed: [], changed: [] });
    return bp;
  }

  addFunctionBreakpoint(input: {
    functionName: string;
    enabled?: boolean;
    condition?: string;
    hitCondition?: string;
    logMessage?: string;
  }): ManagedFunctionBreakpoint {
    const bp: ManagedFunctionBreakpoint = {
      kind: 'function',
      id: `bp_fn_${bpSeq++}`,
      functionName: input.functionName.trim(),
      enabled: input.enabled ?? true,
      ...(input.condition ? { condition: input.condition } : {}),
      ...(input.hitCondition ? { hitCondition: input.hitCondition } : {}),
      ...(input.logMessage ? { logMessage: input.logMessage } : {}),
    };
    this.breakpoints.set(bp.id, bp);
    this.emit({ added: [bp], removed: [], changed: [] });
    return bp;
  }

  addDataBreakpoint(input: {
    dataId: string;
    label: string;
    accessType?: 'read' | 'write' | 'readWrite';
    enabled?: boolean;
    condition?: string;
    hitCondition?: string;
  }): ManagedDataBreakpoint {
    const bp: ManagedDataBreakpoint = {
      kind: 'data',
      id: `bp_data_${bpSeq++}`,
      dataId: input.dataId,
      label: input.label,
      accessType: input.accessType ?? 'write',
      enabled: input.enabled ?? true,
      ...(input.condition ? { condition: input.condition } : {}),
      ...(input.hitCondition ? { hitCondition: input.hitCondition } : {}),
    };
    this.breakpoints.set(bp.id, bp);
    this.emit({ added: [bp], removed: [], changed: [] });
    return bp;
  }

  updateBreakpoint(
    id: string,
    patch: Partial<Pick<ManagedSourceBreakpoint, 'enabled' | 'condition' | 'hitCondition' | 'logMessage' | 'line'>>,
  ): ManagedBreakpoint | null {
    const existing = this.breakpoints.get(id);
    if (!existing) return null;
    const updated = { ...existing, ...patch } as ManagedBreakpoint;
    this.breakpoints.set(id, updated);
    this.emit({ added: [], removed: [], changed: [updated] });
    return updated;
  }

  removeBreakpoints(ids: string[]): void {
    const removed: ManagedBreakpoint[] = [];
    for (const id of ids) {
      const bp = this.breakpoints.get(id);
      if (bp) {
        this.breakpoints.delete(id);
        removed.push(bp);
      }
    }
    if (removed.length > 0) this.emit({ added: [], removed, changed: [] });
  }

  removeAllBreakpoints(): void {
    const removed = this.getAllBreakpoints();
    if (removed.length === 0) return;
    this.breakpoints.clear();
    this.emit({ added: [], removed, changed: [] });
  }

  /**
   * Shifts source breakpoints when document lines are inserted/deleted.
   */
  applyDocumentEdits(filePath: string, edits: DocumentLineEdit[]): void {
    const norm = normalizeDebugPath(filePath);
    const bps = this.getSourceBreakpoints(norm);
    if (bps.length === 0 || edits.length === 0) return;

    const changed: ManagedBreakpoint[] = [];
    for (const bp of bps) {
      let line = bp.line;
      for (const edit of edits) {
        const oldSpan = Math.max(1, edit.endLineNumber - edit.startLineNumber + 1);
        const delta = edit.newLineCount - oldSpan;
        if (delta === 0) continue;
        if (line > edit.endLineNumber) {
          line = Math.max(1, line + delta);
        } else if (line >= edit.startLineNumber && line <= edit.endLineNumber && delta < 0) {
          line = Math.max(1, edit.startLineNumber);
        }
      }
      if (line !== bp.line) {
        bp.line = line;
        changed.push(bp);
      }
    }
    if (changed.length > 0) this.emit({ added: [], removed: [], changed });
  }

  toDapSourceBreakpoints(filePath: string): DapSourceBreakpoint[] {
    if (this.allMuted) return [];
    return this.getSourceBreakpoints(filePath)
      .filter((b) => b.enabled)
      .map((b) => ({
        line: b.line,
        ...(b.column ? { column: b.column } : {}),
        ...(b.condition ? { condition: b.condition } : {}),
        ...(b.hitCondition ? { hitCondition: b.hitCondition } : {}),
        ...(b.logMessage ? { logMessage: b.logMessage } : {}),
      }));
  }

  toDapFunctionBreakpoints(): DapFunctionBreakpoint[] {
    if (this.allMuted) return [];
    return this.getFunctionBreakpoints()
      .filter((b) => b.enabled)
      .map((b) => ({
        name: b.functionName,
        ...(b.condition ? { condition: b.condition } : {}),
        ...(b.hitCondition ? { hitCondition: b.hitCondition } : {}),
      }));
  }

  toDapDataBreakpoints(): DapDataBreakpoint[] {
    if (this.allMuted) return [];
    return this.getDataBreakpoints()
      .filter((b) => b.enabled)
      .map((b) => ({
        dataId: b.dataId,
        accessType: b.accessType,
        ...(b.condition ? { condition: b.condition } : {}),
        ...(b.hitCondition ? { hitCondition: b.hitCondition } : {}),
      }));
  }

  reconcileSourceBreakpoints(filePath: string, dapBreakpoints: DapBreakpoint[]): void {
    const active = this.getSourceBreakpoints(filePath).filter((b) => b.enabled && !this.allMuted);
    const changed: ManagedBreakpoint[] = [];
    for (let i = 0; i < active.length; i++) {
      const local = active[i]!;
      const remote = dapBreakpoints[i];
      if (!remote) continue;
      local.verified = Boolean(remote.verified);
      local.message = remote.message;
      local.adapterId = remote.id;
      local.adapterLine = remote.line ?? local.line;
      changed.push(local);
    }
    if (changed.length > 0) this.emit({ added: [], removed: [], changed, fromAdapter: true });
  }

  reconcileFunctionBreakpoints(dapBreakpoints: DapBreakpoint[]): void {
    const active = this.getFunctionBreakpoints().filter((b) => b.enabled && !this.allMuted);
    const changed: ManagedBreakpoint[] = [];
    for (let i = 0; i < active.length; i++) {
      const local = active[i]!;
      const remote = dapBreakpoints[i];
      if (!remote) continue;
      local.verified = Boolean(remote.verified);
      local.message = remote.message;
      local.adapterId = remote.id;
      changed.push(local);
    }
    if (changed.length > 0) this.emit({ added: [], removed: [], changed, fromAdapter: true });
  }

  handleBreakpointEvent(reason: string, bp: DapBreakpoint): void {
    if (bp.id === undefined) return;
    for (const local of this.breakpoints.values()) {
      if (local.adapterId === bp.id) {
        if (reason === 'removed') {
          this.removeBreakpoints([local.id]);
          return;
        }
        local.verified = Boolean(bp.verified);
        local.message = bp.message;
        if (local.kind === 'source' && bp.line) {
          local.adapterLine = bp.line;
        }
        this.emit({ added: [], removed: [], changed: [local], fromAdapter: true });
        return;
      }
    }
  }

  clearVerificationState(): void {
    const changed: ManagedBreakpoint[] = [];
    for (const bp of this.breakpoints.values()) {
      if (bp.verified !== undefined || bp.adapterId !== undefined) {
        bp.verified = undefined;
        bp.message = undefined;
        bp.adapterId = undefined;
        if (bp.kind === 'source') bp.adapterLine = undefined;
        changed.push(bp);
      }
    }
    if (changed.length > 0) this.emit({ added: [], removed: [], changed, fromAdapter: true });
  }

  setExceptionFiltersFromCapabilities(filters: DapExceptionBreakpointsFilter[] | undefined): void {
    const next = new Map<string, ExceptionFilterState>();
    for (const f of filters ?? []) {
      const prev = this.exceptionFilters.get(f.filter);
      next.set(f.filter, {
        filter: f.filter,
        label: f.label,
        description: f.description,
        enabled: prev ? prev.enabled : Boolean(f.default),
        supportsCondition: f.supportsCondition,
        condition: prev?.condition,
      });
    }
    this.exceptionFilters = next;
    this.emit({ added: [], removed: [], changed: [], fromAdapter: true });
  }

  getExceptionFilters(): ExceptionFilterState[] {
    return Array.from(this.exceptionFilters.values());
  }

  setExceptionFilterEnabled(filterId: string, enabled: boolean): void {
    const f = this.exceptionFilters.get(filterId);
    if (!f || f.enabled === enabled) return;
    f.enabled = enabled;
    this.emit({ added: [], removed: [], changed: [] });
  }

  getEnabledExceptionFilterIds(): string[] {
    if (this.allMuted) return [];
    return Array.from(this.exceptionFilters.values())
      .filter((f) => f.enabled)
      .map((f) => f.filter);
  }

  private saveToStorage(): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      const serializable = this.getAllBreakpoints().map((b) => {
        const copy = { ...b } as any;
        delete copy.verified;
        delete copy.message;
        delete copy.adapterId;
        delete copy.adapterLine;
        return copy;
      });
      window.localStorage.setItem(`${STORAGE_PREFIX}${this.workspaceKey}`, JSON.stringify(serializable));
    } catch {
      /* ignore */
    }
  }

  private loadFromStorage(): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${this.workspaceKey}`);
      this.breakpoints.clear();
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
          for (const item of list) {
            if (item && typeof item.id === 'string' && typeof item.kind === 'string') {
              this.breakpoints.set(item.id, item);
            }
          }
        }
      }
      for (const l of this.listeners) l({ added: [], removed: [], changed: this.getAllBreakpoints() });
    } catch {
      /* ignore */
    }
  }
}
