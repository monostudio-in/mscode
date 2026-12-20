// Tavily search key pool (rotation, 429 cooldown, quota exhaustion, 1h cache, dedupe, proxy failover)
// + safe web_fetch with HTML-to-markdown/text conversion and domain allow/deny checks.

import { redactSecrets } from '../providers/redact';

export interface TavilyKeyHealth {
  keyId: string; // masked identifier (never exposes full key in UI/logs)
  key: string;
  creditsUsedEst: number;
  cooldownUntil: number;
  exhaustedUntil: number;
  lastError?: string;
}

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  domain: string;
  score?: number;
}

export interface WebSearchResponse {
  ok: boolean;
  query: string;
  results: WebSearchResultItem[];
  source: 'tavily' | 'tavily-proxy' | 'cache' | 'none';
  error?: string;
  remainingKeys?: number;
}

interface CacheEntry {
  expiresAt: number;
  value: WebSearchResponse;
}

export function maskKey(key: string): string {
  const clean = key.trim();
  if (clean.length <= 8) return '****';
  return `${clean.slice(0, 4)}…${clean.slice(-4)}`;
}

function getMonthRolloverMs(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0);
}

function domainOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

export class TavilyKeyPool {
  private keys: TavilyKeyHealth[] = [];
  private cache = new Map<string, CacheEntry>();
  private inFlight = new Map<string, Promise<WebSearchResponse>>();

  setKeys(rawKeys: string[]): void {
    const prev = new Map(this.keys.map((k) => [k.key, k]));
    this.keys = rawKeys
      .map((k) => k.trim())
      .filter(Boolean)
      .map((key) => {
        const existing = prev.get(key);
        return (
          existing ?? {
            keyId: maskKey(key),
            key,
            creditsUsedEst: 0,
            cooldownUntil: 0,
            exhaustedUntil: 0,
          }
        );
      });
  }

  getHealth(): Array<Omit<TavilyKeyHealth, 'key'>> {
    return this.keys.map(({ key: _k, ...rest }) => rest);
  }

  selectNextKey(now = Date.now()): TavilyKeyHealth | null {
    const eligible = this.keys.filter(
      (k) => k.exhaustedUntil <= now && k.cooldownUntil <= now,
    );
    if (eligible.length === 0) return null;
    eligible.sort((a, b) => a.creditsUsedEst - b.creditsUsedEst);
    return eligible[0]!;
  }

  markSuccess(key: string, credits = 1): void {
    const slot = this.keys.find((k) => k.key === key);
    if (!slot) return;
    slot.creditsUsedEst += credits;
    slot.lastError = undefined;
  }

  markRateLimited(key: string, retryAfterMs = 15000, now = Date.now()): void {
    const slot = this.keys.find((k) => k.key === key);
    if (!slot) return;
    slot.cooldownUntil = now + Math.max(1000, retryAfterMs);
    slot.lastError = `429 rate-limited until ${new Date(slot.cooldownUntil).toISOString()}`;
  }

  markExhausted(key: string, reason = 'quota_exhausted', now = Date.now()): void {
    const slot = this.keys.find((k) => k.key === key);
    if (!slot) return;
    slot.exhaustedUntil = getMonthRolloverMs(now);
    slot.lastError = reason;
  }

  async search(
    query: string,
    opts?: {
      depth?: 'basic' | 'advanced';
      maxResults?: number;
      cacheTtlMin?: number;
      proxyUrl?: string;
      usePool?: boolean;
      domains?: string[];
      signal?: AbortSignal;
      fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
    },
  ): Promise<WebSearchResponse> {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      return { ok: false, query: '', results: [], source: 'none', error: 'Empty search query.' };
    }
    const depth = opts?.depth ?? 'basic';
    const maxResults = Math.max(1, Math.min(10, opts?.maxResults ?? 5));
    const ttlMs = Math.max(0, (opts?.cacheTtlMin ?? 60) * 60_000);
    const cacheKey = `${cleanQuery.toLowerCase()}|${depth}|${maxResults}|${(opts?.domains || []).join(',')}`;
    const now = Date.now();

    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return { ...cached.value, source: 'cache' };
    }
    const activeReq = this.inFlight.get(cacheKey);
    if (activeReq) return activeReq;

    const fetchFn = opts?.fetchImpl ?? ((u, init) => fetch(u, init));
    const creditsCost = depth === 'advanced' ? 2 : 1;

    const run = async (): Promise<WebSearchResponse> => {
      // 1. Try user's personal Tavily key pool with automatic failover on 429/401/quota
      const tried = new Set<string>();
      while (true) {
        const candidate = this.selectNextKey(Date.now());
        if (!candidate || tried.has(candidate.key)) break;
        tried.add(candidate.key);

        try {
          const res = await fetchFn('https://api.tavily.com/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              api_key: candidate.key,
              query: cleanQuery,
              search_depth: depth,
              max_results: maxResults,
              include_answer: false,
              ...(opts?.domains?.length ? { include_domains: opts.domains } : {}),
            }),
            signal: opts?.signal,
          });

          if (res.status === 429) {
            const ra = Number(res.headers?.get?.('retry-after') || '15');
            this.markRateLimited(candidate.key, Number.isFinite(ra) ? ra * 1000 : 15000);
            continue;
          }
          if (res.status === 401 || res.status === 403 || res.status === 432 || res.status === 433) {
            this.markExhausted(candidate.key, `HTTP ${res.status}`);
            continue;
          }
          if (!res.ok) {
            const text = await res.text().catch(() => '');
            if (/quota|credit|limit.*exceeded|usage.*limit/i.test(text)) {
              this.markExhausted(candidate.key, redactSecrets(text.slice(0, 120)));
              continue;
            }
            return {
              ok: false,
              query: cleanQuery,
              results: [],
              source: 'tavily',
              error: `Tavily error (${res.status}): ${redactSecrets(text.slice(0, 200))}`,
            };
          }

          const data = await res.json();
          this.markSuccess(candidate.key, creditsCost);
          const results: WebSearchResultItem[] = Array.isArray(data?.results)
            ? data.results.slice(0, maxResults).map((r: any) => ({
                title: String(r.title || r.url || 'Result'),
                url: String(r.url || ''),
                snippet: String(r.content || r.snippet || '').slice(0, 320),
                domain: domainOf(String(r.url || '')),
                score: typeof r.score === 'number' ? r.score : undefined,
              }))
            : [];

          const out: WebSearchResponse = {
            ok: true,
            query: cleanQuery,
            results,
            source: 'tavily',
            remainingKeys: this.keys.filter((k) => k.exhaustedUntil <= Date.now()).length,
          };
          if (ttlMs > 0) this.cache.set(cacheKey, { expiresAt: Date.now() + ttlMs, value: out });
          return out;
        } catch (err: any) {
          if (opts?.signal?.aborted) {
            return { ok: false, query: cleanQuery, results: [], source: 'none', error: 'Search aborted.' };
          }
          return {
            ok: false,
            query: cleanQuery,
            results: [],
            source: 'tavily',
            error: redactSecrets(err?.message || String(err)),
          };
        }
      }

      // 2. Fallback to optional configured owner proxy pool (never ships raw keys in extension!)
      if (opts?.usePool !== false && opts?.proxyUrl && opts.proxyUrl.trim()) {
        try {
          const res = await fetchFn(opts.proxyUrl.trim(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: cleanQuery, search_depth: depth, max_results: maxResults }),
            signal: opts?.signal,
          });
          if (res.ok) {
            const data = await res.json();
            const results: WebSearchResultItem[] = Array.isArray(data?.results)
              ? data.results.slice(0, maxResults).map((r: any) => ({
                  title: String(r.title || r.url || 'Result'),
                  url: String(r.url || ''),
                  snippet: String(r.content || r.snippet || '').slice(0, 320),
                  domain: domainOf(String(r.url || '')),
                }))
              : [];
            const out: WebSearchResponse = { ok: true, query: cleanQuery, results, source: 'tavily-proxy' };
            if (ttlMs > 0) this.cache.set(cacheKey, { expiresAt: Date.now() + ttlMs, value: out });
            return out;
          }
        } catch {
          // fall through to clear configuration error
        }
      }

      return {
        ok: false,
        query: cleanQuery,
        results: [],
        source: 'none',
        error:
          this.keys.length === 0
            ? 'No Tavily API keys configured. Add one via Mono AI → Add API Key.'
            : 'All configured Tavily keys are rate-limited or exhausted.',
        remainingKeys: 0,
      };
    };

    const promise = run().finally(() => {
      this.inFlight.delete(cacheKey);
    });
    this.inFlight.set(cacheKey, promise);
    return promise;
  }

  clearCache(): void {
    this.cache.clear();
  }
}

export function htmlToReadableText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function safeWebFetch(
  url: string,
  opts?: {
    mode?: 'text' | 'markdown' | 'raw';
    maxBytes?: number;
    allowDomains?: string[];
    denyDomains?: string[];
    signal?: AbortSignal;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  },
): Promise<{ ok: boolean; content: string; status?: number; url: string }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, content: `Invalid URL: ${url}`, url };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, content: `Unsupported URL protocol: ${parsed.protocol}`, url };
  }

  const host = parsed.hostname.toLowerCase();
  if (opts?.denyDomains?.some((d) => host === d.toLowerCase() || host.endsWith(`.${d.toLowerCase()}`))) {
    return { ok: false, content: `Domain '${host}' is blocked by mono-ai.web.domains.deny.`, url };
  }
  if (
    opts?.allowDomains &&
    opts.allowDomains.length > 0 &&
    !opts.allowDomains.some((d) => host === d.toLowerCase() || host.endsWith(`.${d.toLowerCase()}`))
  ) {
    return { ok: false, content: `Domain '${host}' is not in mono-ai.web.domains.allow.`, url };
  }

  const maxBytes = opts?.maxBytes ?? 1_048_576;
  const fetchFn = opts?.fetchImpl ?? ((u, init) => fetch(u, init));
  try {
    const res = await fetchFn(parsed.toString(), { signal: opts?.signal });
    if (!res.ok) {
      return { ok: false, content: `HTTP ${res.status} fetching ${redactSecrets(parsed.toString())}`, status: res.status, url };
    }
    const raw = await res.text();
    const capped = raw.length > maxBytes ? raw.slice(0, maxBytes) : raw;
    const ct = res.headers?.get?.('content-type') || '';
    const isHtml = /text\/html/i.test(ct) || /^\s*<!doctype html|<html/i.test(capped);
    const content = opts?.mode === 'raw' || !isHtml ? capped : htmlToReadableText(capped);
    return { ok: true, content: redactSecrets(content), status: res.status, url: parsed.toString() };
  } catch (err: any) {
    return { ok: false, content: redactSecrets(err?.message || String(err)), url };
  }
}

export const defaultTavilyPool = new TavilyKeyPool();
