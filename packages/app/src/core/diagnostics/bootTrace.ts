// src/core/diagnostics/bootTrace.ts
// Lightweight, zero-dependency cold-start timing instrumentation.
// Records Performance marks, long-task/FCP entries, and keeps the last 5 boot reports.

export interface BootMarkEntry {
  name: string;
  atMs: number;
  deltaMs: number;
}

export interface BootReport {
  timestamp: string;
  totalMs: number;
  fcpMs?: number;
  longTaskCount: number;
  longTaskTotalMs: number;
  marks: BootMarkEntry[];
}

const STORAGE_KEY = 'mscode.bootReports';
const MAX_STORED_REPORTS = 5;

const marksList: Array<{ name: string; atMs: number }> = [];
const markMap = new Map<string, number>();
let fcpMs: number | undefined;
let longTaskCount = 0;
let longTaskTotalMs = 0;
let observersAttached = false;
let finalized = false;

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function roundMs(value: number): number {
  return Math.round(value * 10) / 10;
}

export function attachBootObservers(): void {
  if (observersAttached || typeof PerformanceObserver === 'undefined') return;
  observersAttached = true;

  try {
    const paintObs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.name === 'first-contentful-paint' && fcpMs === undefined) {
          fcpMs = roundMs(entry.startTime);
          recordBootMark('first-contentful-paint', entry.startTime);
        }
      }
    });
    paintObs.observe({ type: 'paint', buffered: true });
  } catch {
    // Paint observer not supported on this WebView
  }

  try {
    const longTaskObs = new PerformanceObserver((list) => {
      if (finalized) return;
      for (const entry of list.getEntries()) {
        longTaskCount += 1;
        longTaskTotalMs += entry.duration || 0;
      }
    });
    longTaskObs.observe({ type: 'longtask', buffered: true });
  } catch {
    // Long-task observer not supported on this WebView
  }
}

export function recordBootMark(name: string, explicitMs?: number): void {
  const atMs = roundMs(explicitMs !== undefined ? explicitMs : nowMs());
  if (!markMap.has(name)) {
    markMap.set(name, atMs);
    marksList.push({ name, atMs });
  }
  try {
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      performance.mark(`msboot:${name}`);
    }
  } catch {
    // ignore unsupported mark API
  }
}

export function measureBootSpan(label: string, startName: string, endName: string): number | null {
  const start = markMap.get(startName);
  const end = markMap.get(endName);
  if (start === undefined || end === undefined) return null;
  try {
    if (typeof performance !== 'undefined' && typeof performance.measure === 'function') {
      performance.measure(label, `msboot:${startName}`, `msboot:${endName}`);
    }
  } catch {
    // ignore
  }
  return roundMs(Math.max(0, end - start));
}

export function getBootReport(): BootReport {
  let prev = 0;
  const formatted: BootMarkEntry[] = marksList
    .slice()
    .sort((a, b) => a.atMs - b.atMs)
    .map((m) => {
      const entry: BootMarkEntry = {
        name: m.name,
        atMs: m.atMs,
        deltaMs: roundMs(Math.max(0, m.atMs - prev)),
      };
      prev = m.atMs;
      return entry;
    });

  const lastMs = formatted.length > 0 ? formatted[formatted.length - 1]!.atMs : 0;
  return {
    timestamp: new Date().toISOString(),
    totalMs: lastMs,
    fcpMs,
    longTaskCount,
    longTaskTotalMs: roundMs(longTaskTotalMs),
    marks: formatted,
  };
}

export function getStoredBootReports(): BootReport[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function finalizeBootReport(): BootReport {
  finalized = true;
  const report = getBootReport();

  try {
    (window as Window & { __msBootReport?: BootReport }).__msBootReport = report;
  } catch {
    // ignore
  }

  try {
    const prev = getStoredBootReports();
    const next = [...prev, report].slice(-MAX_STORED_REPORTS);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }

  try {
    const debugEnabled =
      Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV) ||
      localStorage.getItem('developer.bootTrace') === '1';
    if (debugEnabled && typeof console.table === 'function') {
      console.table(report.marks);
    }
  } catch {
    // ignore
  }

  return report;
}

export function formatBootReportMarkdown(report: BootReport): string {
  const lines = [
    `Total: ${report.totalMs} ms` +
      (report.fcpMs !== undefined ? ` | FCP: ${report.fcpMs} ms` : '') +
      ` | Long tasks: ${report.longTaskCount} (${report.longTaskTotalMs} ms)`,
    '',
    ...report.marks.map((m) => `${m.name}: ${m.atMs} ms (+${m.deltaMs} ms)`),
  ];
  return lines.join('\n');
}

export function resetBootTraceForTest(): void {
  marksList.length = 0;
  markMap.clear();
  fcpMs = undefined;
  longTaskCount = 0;
  longTaskTotalMs = 0;
  observersAttached = false;
  finalized = false;
}

// Seed html-start mark if index.html recorded it before bundle execution
if (typeof window !== 'undefined') {
  attachBootObservers();
  const win = window as Window & { __msHtmlStartMs?: number };
  if (typeof win.__msHtmlStartMs === 'number' && Number.isFinite(win.__msHtmlStartMs)) {
    recordBootMark('html-start', win.__msHtmlStartMs);
  }
}
