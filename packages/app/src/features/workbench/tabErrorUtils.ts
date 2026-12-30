// src/features/workbench/tabErrorUtils.ts
// Pure helpers for coloring editor tab labels red when a file has error-severity diagnostics.

export const TAB_ERROR_COLOR = 'var(--ms-error, var(--ms-editor-error, #f14c4c))';
export const MARKER_SEVERITY_ERROR = 8;

export interface DiagnosticMarkerLike {
  severity?: number;
  resource?: string | { path?: string; fsPath?: string; toString?: () => string } | null;
}

/**
 * Canonical case-insensitive match key for comparing diagnostic marker URIs against editor tab paths.
 * Normalizes `file://`, percent-encoding, backslashes, trailing slashes, and Android `/sdcard` ↔ `/storage/emulated/0`.
 */
export function normalizeTabErrorPathKey(
  rawInput?: string | { path?: string; fsPath?: string; toString?: () => string } | null,
): string {
  if (!rawInput) return '';
  let raw = '';
  if (typeof rawInput === 'string') {
    raw = rawInput;
  } else if (typeof rawInput === 'object') {
    const asStr = typeof rawInput.toString === 'function' ? rawInput.toString() : '';
    if (asStr && (asStr.startsWith('inmemory:') || asStr.startsWith('untitled:') || asStr.startsWith('mscode:'))) {
      raw = asStr;
    } else {
      raw = rawInput.path || rawInput.fsPath || asStr || '';
    }
  }
  raw = raw.trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (lower.startsWith('inmemory:') || lower === 'inmemory') return '';
  if (lower.startsWith('untitled:') || lower.startsWith('mscode:')) {
    return lower;
  }

  let p = raw.replace(/^file:\/\//i, '');
  if (p.includes('%')) {
    try {
      p = decodeURIComponent(p);
    } catch {
      /* keep raw */
    }
  }
  p = p.replace(/\\/g, '/').replace(/^\/+/, '/');
  if (!p.startsWith('/')) p = `/${p}`;
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p.replace(/^\/storage\/emulated\/0(?=\/|$)/i, '/sdcard').toLowerCase();
}

/** Collects normalized path keys for every file that currently has at least one Error diagnostic. */
export function buildErrorFileKeySet(markers: ReadonlyArray<DiagnosticMarkerLike>): Set<string> {
  const keys = new Set<string>();
  for (const m of markers) {
    if (m.severity !== MARKER_SEVERITY_ERROR) continue;
    const key = normalizeTabErrorPathKey(m.resource);
    if (key) keys.add(key);
  }
  return keys;
}

/**
 * Returns the tab label color:
 * - Red (`TAB_ERROR_COLOR`) when the file has any Error diagnostic
 * - Otherwise preserves git/file decoration color (or `undefined` for default theme color)
 */
export function resolveTabLabelColor(
  filePath: string | undefined,
  decorationColor: string | undefined,
  errorFileKeys: ReadonlySet<string>,
): string | undefined {
  if (filePath && errorFileKeys.size > 0) {
    const key = normalizeTabErrorPathKey(filePath);
    if (key && errorFileKeys.has(key)) {
      return TAB_ERROR_COLOR;
    }
  }
  return decorationColor;
}
