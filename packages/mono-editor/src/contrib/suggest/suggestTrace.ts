import type { CompletionItem, CompletionProvider } from '../../common/languages/providers/types';

export interface ProviderTraceMeta {
  sendToResponseMs?: number;
  mapMs?: number;
  engine?: string;
}

export interface ProviderTraceEntry {
  providerId: string;
  durationMs: number;
  itemCount: number;
  sendToResponseMs?: number;
  mapMs?: number;
  mergeMs?: number;
  timedOut?: boolean;
  failed?: boolean;
  cancelled?: boolean;
  engine?: string;
}

export interface SuggestTraceReport {
  seq: number;
  languageId: string;
  contextLabel: string;
  providers: ProviderTraceEntry[];
  firstPaintMs: number;
  fullMs: number;
  cancelledCount: number;
  cacheHit: boolean;
  formatted: string;
  firstPaintP50: number;
  firstPaintP95: number;
  fullP50: number;
  fullP95: number;
}

const TRACE_META_KEY = '__trace';

export function readProviderTraceMeta(value: unknown): ProviderTraceMeta | null {
  if (!value || typeof value !== 'object') return null;
  const raw = (value as Record<string, unknown>)[TRACE_META_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const meta = raw as Record<string, unknown>;
  return {
    sendToResponseMs: typeof meta.sendToResponseMs === 'number' ? meta.sendToResponseMs : undefined,
    mapMs: typeof meta.mapMs === 'number' ? meta.mapMs : undefined,
    engine: typeof meta.engine === 'string' ? meta.engine : undefined,
  };
}

export function resolveProviderId(
  provider: CompletionProvider & { id?: string; name?: string },
  isBuiltin: boolean,
  index: number,
): string {
  if (typeof provider.id === 'string' && provider.id.trim()) return provider.id.trim();
  if (typeof provider.name === 'string' && provider.name.trim()) return provider.name.trim();
  if (isBuiltin) return 'builtin';
  const chars = provider.triggerCharacters ?? [];
  if (chars.includes('>') && chars.includes('*') && !chars.includes('<')) return 'emmet';
  if (index === 0) return 'lsp';
  return `provider-${index + 1}`;
}

export function computePercentile(values: readonly number[], pct: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]!);
}

export function formatSuggestTrace(report: Omit<SuggestTraceReport, 'formatted'>): string {
  const header = `suggest #${report.seq} ${report.languageId}  ctx=${report.contextLabel}${report.cacheHit ? ' (cache)' : ''}`;
  const lines = [header];
  for (const p of report.providers) {
    const label = p.providerId.padEnd(9, ' ');
    const dur = `${Math.round(p.durationMs)}`.padStart(3, ' ');
    const count = `${p.itemCount}`.padStart(3, ' ');
    const breakdown: string[] = [];
    if (p.sendToResponseMs !== undefined) breakdown.push(`send→resp ${Math.round(p.sendToResponseMs)}`);
    if (p.mapMs !== undefined) breakdown.push(`map ${Math.round(p.mapMs)}`);
    if (p.mergeMs !== undefined) breakdown.push(`merge ${Math.round(p.mergeMs)}`);
    if (p.engine) breakdown.push(`engine=${p.engine}`);
    if (p.timedOut) breakdown.push('timeout');
    if (p.failed) breakdown.push('error');
    if (p.cancelled) breakdown.push('cancelled');
    const extra = breakdown.length > 0 ? `  ${breakdown.join(', ')}` : '';
    lines.push(`  ${label} ${dur} ms  (${count} items)${extra}`);
  }
  lines.push(
    `  first paint ${Math.round(report.firstPaintMs)} ms · full ${Math.round(report.fullMs)} ms · cancelled ${report.cancelledCount}` +
      ` · p50/p95 fp=${report.firstPaintP50}/${report.firstPaintP95}ms full=${report.fullP50}/${report.fullP95}ms`,
  );
  return lines.join('\n');
}

export class SuggestTraceRecorder {
  private readonly firstPaintWindow: number[] = [];
  private readonly fullWindow: number[] = [];
  private cancelledCount = 0;

  recordCancellation(): void {
    this.cancelledCount++;
  }

  getCancelledCount(): number {
    return this.cancelledCount;
  }

  finalize(input: {
    seq: number;
    languageId: string;
    contextLabel: string;
    providers: ProviderTraceEntry[];
    firstPaintMs: number;
    fullMs: number;
    cacheHit: boolean;
  }): SuggestTraceReport {
    const fp = Math.max(0, Math.round(input.firstPaintMs));
    const full = Math.max(0, Math.round(input.fullMs));
    if (fp > 0 || !input.cacheHit) {
      this.firstPaintWindow.push(fp);
      if (this.firstPaintWindow.length > 50) this.firstPaintWindow.shift();
    }
    this.fullWindow.push(full);
    if (this.fullWindow.length > 50) this.fullWindow.shift();

    const base: Omit<SuggestTraceReport, 'formatted'> = {
      seq: input.seq,
      languageId: input.languageId,
      contextLabel: input.contextLabel,
      providers: input.providers,
      firstPaintMs: fp,
      fullMs: full,
      cancelledCount: this.cancelledCount,
      cacheHit: input.cacheHit,
      firstPaintP50: computePercentile(this.firstPaintWindow, 50),
      firstPaintP95: computePercentile(this.firstPaintWindow, 95),
      fullP50: computePercentile(this.fullWindow, 50),
      fullP95: computePercentile(this.fullWindow, 95),
    };
    return {
      ...base,
      formatted: formatSuggestTrace(base),
    };
  }
}

export function attachProviderToItems(
  items: readonly CompletionItem[],
  provider: CompletionProvider,
  providerId: string,
  itemProviders: WeakMap<CompletionItem, CompletionProvider>,
  itemProviderIds: WeakMap<CompletionItem, string>,
): void {
  for (const item of items) {
    itemProviders.set(item, provider);
    itemProviderIds.set(item, providerId);
  }
}
