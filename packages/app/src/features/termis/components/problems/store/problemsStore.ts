// src/features/termis/components/problems/store/problemsStore.ts
import { create } from 'zustand';
import { Capacitor } from '@capacitor/core';
import * as monaco from '@/core/mono';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { projectAnalyticsService } from '@/core/services/projectAnalyticsService';
import { useTabStore } from '@/store/tabStore';

export interface DiagnosticRelatedInfo {
  filePath: string;
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
  message: string;
}

/**
 * True for internal/virtual Monaco/Mono URIs that should never be opened as disk files.
 */
export function isVirtualInMemoryPath(raw: string | undefined | null): boolean {
  if (!raw) return true;
  const trimmed = raw.trim().toLowerCase();
  return (
    trimmed.startsWith('inmemory:') ||
    trimmed === 'inmemory' ||
    trimmed.startsWith('inmemory//')
  );
}

/**
 * Canonicalize a file path or file:// URI into a consistent absolute filesystem path
 * aligned with the active workspace root (handling Android /sdcard ↔ /storage/emulated/0).
 */
export function normalizeDiagnosticPath(
  rawInput: string | { path?: string; fsPath?: string; toString?: () => string } | undefined | null,
  workspacePath?: string | null,
): string {
  if (!rawInput) return '';

  let raw = '';
  if (typeof rawInput === 'string') {
    raw = rawInput;
  } else if (typeof rawInput === 'object') {
    // Prefer full URI string if it has a scheme like inmemory: or untitled:
    const asStr = typeof rawInput.toString === 'function' ? rawInput.toString() : '';
    if (asStr && (asStr.startsWith('inmemory:') || asStr.startsWith('untitled:') || asStr.startsWith('mscode:'))) {
      raw = asStr;
    } else {
      raw = rawInput.path || rawInput.fsPath || asStr || '';
    }
  }

  raw = raw.trim();
  if (!raw) return '';

  // Keep virtual schemes intact so callers can detect and guard against them
  if (/^(inmemory|untitled|mscode):/i.test(raw)) {
    return raw;
  }

  let p = raw.replace(/^file:\/\//i, '');
  if (p.includes('%')) {
    try {
      p = decodeURIComponent(p);
    } catch {
      /* keep raw if malformed percent sequence */
    }
  }
  p = p.replace(/\\/g, '/').replace(/^\/+/, '/');
  if (!p.startsWith('/')) p = `/${p}`;
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);

  const ws = (workspacePath ?? useTabStore.getState().currentWorkspacePath ?? '').trim();
  if (ws.startsWith('/storage/emulated/0')) {
    p = p.replace(/^\/sdcard(?=\/|$)/i, '/storage/emulated/0');
  } else if (ws.startsWith('/sdcard')) {
    p = p.replace(/^\/storage\/emulated\/0(?=\/|$)/i, '/sdcard');
  } else if (Capacitor.isNativePlatform()) {
    p = p.replace(/^\/sdcard(?=\/|$)/i, '/storage/emulated/0');
  }

  return p;
}

/**
 * Case/encoding/storage-prefix insensitive comparison key for matching two file paths.
 */
export function diagnosticPathMatchKey(raw: string | undefined | null): string {
  const norm = normalizeDiagnosticPath(raw);
  if (!norm) return '';
  return norm.replace(/^\/storage\/emulated\/0(?=\/|$)/i, '/sdcard').toLowerCase();
}

function attachNormalizedResource(
  marker: monaco.editor.IMarker,
  filePath: string,
  owner: string,
): monaco.editor.IMarker {
  const resource =
    filePath.startsWith('untitled:') || filePath.startsWith('mscode:')
      ? monaco.Uri.parse(filePath)
      : monaco.Uri.file(filePath);
  return {
    ...marker,
    owner: marker.owner || owner,
    resource,
  };
}

function flattenBuckets(
  buckets: Record<string, Record<string, monaco.editor.IMarker[]>>,
): monaco.editor.IMarker[] {
  const out: monaco.editor.IMarker[] = [];
  const seen = new Set<string>();

  for (const ownerMap of Object.values(buckets)) {
    for (const [filePath, list] of Object.entries(ownerMap)) {
      if (!filePath || isVirtualInMemoryPath(filePath)) continue;
      for (const m of list) {
        const codeStr =
          typeof m.code === 'object' && m.code !== null
            ? String((m.code as any).value ?? '')
            : String(m.code ?? '');
        const key = `${filePath}|${m.startLineNumber}:${m.startColumn}-${m.endLineNumber}:${m.endColumn}|${m.severity}|${codeStr}|${m.message}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(m);
      }
    }
  }
  return out;
}

interface ProblemsState {
  /** owner → canonical filePath → markers */
  buckets: Record<string, Record<string, monaco.editor.IMarker[]>>;
  /** Flat deduplicated array of all workspace markers */
  markers: monaco.editor.IMarker[];

  setFileMarkers: (owner: string, filePath: string, markers: monaco.editor.IMarker[]) => void;
  clearFileMarkers: (filePath: string, owner?: string) => void;
  clearOwnerMarkers: (owner: string) => void;
  syncEditorMarkers: (markers: monaco.editor.IMarker[]) => void;
  setMarkers: (markers: monaco.editor.IMarker[]) => void;
  clearMarkers: () => void;
  getMarkersForFile: (filePath: string) => monaco.editor.IMarker[];

  showErrors: boolean;
  showWarnings: boolean;
  showInfos: boolean;
  showHints: boolean;
  activeFileOnly: boolean;
  toggleErrors: () => void;
  toggleWarnings: () => void;
  toggleInfos: () => void;
  toggleHints: () => void;
  toggleActiveFileOnly: () => void;

  filterText: string;
  setFilterText: (t: string) => void;

  showExcludeInput: boolean;
  showIncludeInput: boolean;
  excludeFilter: string;
  includeFilter: string;
  toggleExcludeInput: () => void;
  toggleIncludeInput: () => void;
  setExcludeFilter: (v: string) => void;
  setIncludeFilter: (v: string) => void;

  getFilteredMarkers: (activeFilePath?: string | null) => monaco.editor.IMarker[];
}

export const useProblemsStore = create<ProblemsState>((set, get) => ({
  buckets: {},
  markers: [],
  showErrors: true,
  showWarnings: true,
  showInfos: true,
  showHints: true,
  activeFileOnly: false,
  filterText: '',
  showExcludeInput: false,
  showIncludeInput: false,
  excludeFilter: '',
  includeFilter: '',

  setFileMarkers: (owner, rawFilePath, incoming) => {
    const filePath = normalizeDiagnosticPath(rawFilePath);
    if (!filePath || isVirtualInMemoryPath(filePath)) return;

    const prevBuckets = get().buckets;
    const prevOwnerMap = prevBuckets[owner] ?? {};

    if (!incoming || incoming.length === 0) {
      if (!(filePath in prevOwnerMap)) return;
      const nextOwnerMap = { ...prevOwnerMap };
      delete nextOwnerMap[filePath];
      const nextBuckets = { ...prevBuckets };
      if (Object.keys(nextOwnerMap).length === 0) {
        delete nextBuckets[owner];
      } else {
        nextBuckets[owner] = nextOwnerMap;
      }
      const nextMarkers = flattenBuckets(nextBuckets);
      set({ buckets: nextBuckets, markers: nextMarkers });
      msEvents.emit('onDidChangeDiagnostics', nextMarkers);
      void projectAnalyticsService.recordDiagnosticsSnapshot(nextMarkers);
      return;
    }

    const normalizedList = incoming.map((m) => attachNormalizedResource(m, filePath, owner));
    const nextBuckets = {
      ...prevBuckets,
      [owner]: {
        ...prevOwnerMap,
        [filePath]: normalizedList,
      },
    };
    const nextMarkers = flattenBuckets(nextBuckets);
    set({ buckets: nextBuckets, markers: nextMarkers });
    msEvents.emit('onDidChangeDiagnostics', nextMarkers);
    void projectAnalyticsService.recordDiagnosticsSnapshot(nextMarkers);
  },

  clearFileMarkers: (rawFilePath, owner) => {
    const targetKey = diagnosticPathMatchKey(rawFilePath);
    if (!targetKey) return;

    const prevBuckets = get().buckets;
    let changed = false;
    const nextBuckets: Record<string, Record<string, monaco.editor.IMarker[]>> = {};

    for (const [bucketOwner, ownerMap] of Object.entries(prevBuckets)) {
      if (owner && bucketOwner !== owner) {
        nextBuckets[bucketOwner] = ownerMap;
        continue;
      }
      const nextOwnerMap: Record<string, monaco.editor.IMarker[]> = {};
      for (const [fp, list] of Object.entries(ownerMap)) {
        if (diagnosticPathMatchKey(fp) === targetKey) {
          changed = true;
        } else {
          nextOwnerMap[fp] = list;
        }
      }
      if (Object.keys(nextOwnerMap).length > 0) {
        nextBuckets[bucketOwner] = nextOwnerMap;
      }
    }

    if (!changed) return;
    const nextMarkers = flattenBuckets(nextBuckets);
    set({ buckets: nextBuckets, markers: nextMarkers });
    msEvents.emit('onDidChangeDiagnostics', nextMarkers);
    void projectAnalyticsService.recordDiagnosticsSnapshot(nextMarkers);
  },

  clearOwnerMarkers: (owner) => {
    const prevBuckets = get().buckets;
    if (!(owner in prevBuckets)) return;
    const nextBuckets = { ...prevBuckets };
    delete nextBuckets[owner];
    const nextMarkers = flattenBuckets(nextBuckets);
    set({ buckets: nextBuckets, markers: nextMarkers });
    msEvents.emit('onDidChangeDiagnostics', nextMarkers);
    void projectAnalyticsService.recordDiagnosticsSnapshot(nextMarkers);
  },

  syncEditorMarkers: (editorMarkers) => {
    // Preserve all LSP-owned workspace buckets (`lsp` / `lsp:*`); only refresh non-LSP editor buckets.
    const prevBuckets = get().buckets;
    const nextBuckets: Record<string, Record<string, monaco.editor.IMarker[]>> = {};

    for (const [owner, ownerMap] of Object.entries(prevBuckets)) {
      if (owner === 'lsp' || owner.startsWith('lsp:')) {
        nextBuckets[owner] = ownerMap;
      }
    }

    for (const m of editorMarkers) {
      const owner = m.owner || 'editor';
      if (owner === 'lsp' || owner.startsWith('lsp:')) continue;
      const filePath = normalizeDiagnosticPath(m.resource);
      if (!filePath || isVirtualInMemoryPath(filePath)) continue;
      if (!nextBuckets[owner]) nextBuckets[owner] = {};
      if (!nextBuckets[owner][filePath]) nextBuckets[owner][filePath] = [];
      nextBuckets[owner][filePath].push(attachNormalizedResource(m, filePath, owner));
    }

    const nextMarkers = flattenBuckets(nextBuckets);
    set({ buckets: nextBuckets, markers: nextMarkers });
    msEvents.emit('onDidChangeDiagnostics', nextMarkers);
    void projectAnalyticsService.recordDiagnosticsSnapshot(nextMarkers);
  },

  setMarkers: (markers) => {
    const nextBuckets: Record<string, Record<string, monaco.editor.IMarker[]>> = {};
    for (const m of markers) {
      const owner = m.owner || 'lsp';
      const filePath = normalizeDiagnosticPath(m.resource);
      if (!filePath || isVirtualInMemoryPath(filePath)) continue;
      if (!nextBuckets[owner]) nextBuckets[owner] = {};
      if (!nextBuckets[owner][filePath]) nextBuckets[owner][filePath] = [];
      nextBuckets[owner][filePath].push(attachNormalizedResource(m, filePath, owner));
    }
    const nextMarkers = flattenBuckets(nextBuckets);
    set({ buckets: nextBuckets, markers: nextMarkers });
    msEvents.emit('onDidChangeDiagnostics', nextMarkers);
    void projectAnalyticsService.recordDiagnosticsSnapshot(nextMarkers);
  },

  clearMarkers: () => {
    set({ buckets: {}, markers: [] });
    try {
      monaco.editor.removeAllMarkers('lsp');
    } catch { /* ignore */ }
    msEvents.emit('onDidChangeDiagnostics', []);
  },

  getMarkersForFile: (rawFilePath) => {
    const targetKey = diagnosticPathMatchKey(rawFilePath);
    if (!targetKey) return [];
    const { markers } = get();
    return markers.filter((m) => diagnosticPathMatchKey(m.resource?.path ?? '') === targetKey);
  },

  toggleErrors: () => set((s) => ({ showErrors: !s.showErrors })),
  toggleWarnings: () => set((s) => ({ showWarnings: !s.showWarnings })),
  toggleInfos: () => set((s) => ({ showInfos: !s.showInfos })),
  toggleHints: () => set((s) => ({ showHints: !s.showHints })),
  toggleActiveFileOnly: () => set((s) => ({ activeFileOnly: !s.activeFileOnly })),

  setFilterText: (filterText) => set({ filterText }),
  toggleExcludeInput: () => set((s) => ({ showExcludeInput: !s.showExcludeInput })),
  toggleIncludeInput: () => set((s) => ({ showIncludeInput: !s.showIncludeInput })),
  setExcludeFilter: (excludeFilter) => set({ excludeFilter }),
  setIncludeFilter: (includeFilter) => set({ includeFilter }),

  getFilteredMarkers: (activeFilePath) => {
    const {
      markers,
      showErrors,
      showWarnings,
      showInfos,
      showHints,
      activeFileOnly,
      filterText,
      excludeFilter,
      includeFilter,
    } = get();

    const activeKey = activeFileOnly && activeFilePath ? diagnosticPathMatchKey(activeFilePath) : '';

    return markers.filter((m) => {
      if (m.severity === monaco.MarkerSeverity.Error && !showErrors) return false;
      if (m.severity === monaco.MarkerSeverity.Warning && !showWarnings) return false;
      if (m.severity === monaco.MarkerSeverity.Info && !showInfos) return false;
      if (m.severity === monaco.MarkerSeverity.Hint && !showHints) return false;

      const rawPath = m.resource?.path ?? '';
      if (!rawPath || isVirtualInMemoryPath(rawPath)) return false;

      if (activeKey && diagnosticPathMatchKey(rawPath) !== activeKey) {
        return false;
      }

      const pathLower = rawPath.toLowerCase();

      if (includeFilter.trim()) {
        const patterns = includeFilter
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        if (!patterns.some((p) => pathLower.includes(p) || matchGlob(pathLower, p))) return false;
      }
      if (excludeFilter.trim()) {
        const patterns = excludeFilter
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        if (patterns.some((p) => pathLower.includes(p) || matchGlob(pathLower, p))) return false;
      }
      if (filterText.trim()) {
        const terms = filterText
          .split(',')
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean);
        const includeTerms = terms.filter((t) => !t.startsWith('!'));
        const excludeTerms = terms
          .filter((t) => t.startsWith('!') && t.length > 1)
          .map((t) => t.slice(1));

        const sourceLower = String(m.source ?? '').toLowerCase();
        const codeLower =
          typeof m.code === 'object' && m.code !== null
            ? String((m.code as any).value ?? '').toLowerCase()
            : String(m.code ?? '').toLowerCase();
        const msgLower = String(m.message ?? '').toLowerCase();

        if (
          excludeTerms.some(
            (q) => pathLower.includes(q) || matchGlob(pathLower, q) || msgLower.includes(q),
          )
        ) {
          return false;
        }
        if (
          includeTerms.length > 0 &&
          !includeTerms.some(
            (q) =>
              msgLower.includes(q) ||
              pathLower.includes(q) ||
              sourceLower.includes(q) ||
              codeLower.includes(q) ||
              matchGlob(pathLower, q),
          )
        ) {
          return false;
        }
      }
      return true;
    });
  },
}));

function matchGlob(str: string, pattern: string): boolean {
  try {
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(
      '^' + escaped.replace(/\*\*/g, '§').replace(/\*/g, '[^/]*').replace(/§/g, '.*') + '$',
    );
    return re.test(str);
  } catch {
    return false;
  }
}