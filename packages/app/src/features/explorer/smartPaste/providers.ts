// src/features/explorer/smartPaste/providers.ts
// Extensible NameSuggestionProvider registry (offline engine runs first; external AI/extension providers merge later).

import { sanitizeFileName } from './sanitize';
import type { NameSuggestionProvider, RankedCandidate, RawCandidate } from './types';
import { THRESHOLDS } from './weights';

const registry = new Map<string, NameSuggestionProvider>();

export function registerNameSuggestionProvider(provider: NameSuggestionProvider): () => void {
  registry.set(provider.id, provider);
  return () => {
    registry.delete(provider.id);
  };
}

export function unregisterNameSuggestionProvider(id: string): void {
  registry.delete(id);
}

export function getRegisteredNameSuggestionProviders(): NameSuggestionProvider[] {
  return Array.from(registry.values()).sort((a, b) => b.priority - a.priority);
}

export function clearNameSuggestionProviders(): void {
  registry.clear();
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  if (timeoutMs <= 0) return promise.catch(() => null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    promise
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(null);
      });
  });
}

/**
 * Runs registered async providers with bounded sample (<= 4 KB) and strict timeouts,
 * returning sanitized RankedCandidates merged cleanly with offline candidates.
 */
export async function resolveProviderCandidates(
  rawText: string,
  langId: string | undefined,
  siblings: string[],
): Promise<RankedCandidate[]> {
  const providers = getRegisteredNameSuggestionProviders();
  if (providers.length === 0) return [];

  const boundedSample = rawText.slice(0, THRESHOLDS.providerSampleBytes);
  const siblingsLower = new Set(
    siblings.map((s) => (s.split('/').filter(Boolean).pop() || s).toLowerCase()),
  );

  const settled = await Promise.all(
    providers.map(async (p) => {
      const items: RawCandidate[] | null = await withTimeout(
        p.suggest({ sample: boundedSample, lang: langId, siblings }),
        p.timeoutMs || 1500,
      );
      if (!items || !Array.isArray(items)) return [];
      const out: RankedCandidate[] = [];
      for (const item of items) {
        const clean = sanitizeFileName(item.fileName);
        if (!clean) continue;
        const leaf = clean.split('/').filter(Boolean).pop() || clean;
        out.push({
          name: clean,
          reasonCode: item.reasonCode || 'provider',
          score: Math.max(1, Math.min(99, Math.round(item.weight || p.priority || 70))),
          exists: siblingsLower.has(leaf.toLowerCase()),
          evidence: item.evidence?.length
            ? item.evidence
            : [{ reasonCode: 'provider', weight: item.weight || p.priority, detail: p.label }],
        });
      }
      return out;
    }),
  );

  return settled.flat();
}

export function mergeProviderCandidates(
  offlineCandidates: RankedCandidate[],
  providerCandidates: RankedCandidate[],
): RankedCandidate[] {
  if (providerCandidates.length === 0) return offlineCandidates;

  const merged = new Map<string, RankedCandidate>();
  for (const cand of offlineCandidates) {
    merged.set(cand.name.toLowerCase(), cand);
  }
  for (const cand of providerCandidates) {
    const key = cand.name.toLowerCase();
    const prev = merged.get(key);
    if (!prev || cand.score > prev.score) {
      merged.set(key, cand);
    }
  }

  return Array.from(merged.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, THRESHOLDS.maxCandidates);
}
