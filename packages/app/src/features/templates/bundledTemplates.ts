// packages/app/src/features/templates/bundledTemplates.ts
// Optional built-in offline Starter Templates + remote catalog fetch/cache helper.
// Starter templates (`html`, `vanilla-js`, etc.) are served externally from `template-registry`.
// To bundle an offline built-in template in the future, see `packages/templates/README.md`.

import type { TemplateCatalogPayload, TemplateDefinition } from './types';
import { normalizeRemoteCatalog } from './templateHelpers';

export const DEFAULT_REMOTE_TEMPLATES_URL =
  'https://cdn.jsdelivr.net/gh/monostudio-in/template-registry@main/catalog/templates.json';

const CATALOG_CACHE_STORAGE_KEY = 'ms-template-remote-catalog-v1';

export const BUNDLED_TEMPLATES: TemplateDefinition[] = [];

interface CachedCatalogRecord {
  url: string;
  etag?: string;
  fetchedAt: number;
  payload: TemplateCatalogPayload;
}

export function readCachedRemoteCatalog(): TemplateCatalogPayload | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CATALOG_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedCatalogRecord;
    return normalizeRemoteCatalog(parsed?.payload);
  } catch {
    return null;
  }
}

export function writeCachedRemoteCatalog(
  url: string,
  payload: TemplateCatalogPayload,
  etag?: string,
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const record: CachedCatalogRecord = {
      url,
      etag,
      fetchedAt: Date.now(),
      payload,
    };
    localStorage.setItem(CATALOG_CACHE_STORAGE_KEY, JSON.stringify(record));
  } catch {
    /* ignore quota errors */
  }
}

export async function fetchRemoteTemplateCatalog(
  url: string = DEFAULT_REMOTE_TEMPLATES_URL,
  signal?: AbortSignal,
): Promise<{ catalog: TemplateCatalogPayload | null; fromCache: boolean; error?: string }> {
  const cached = readCachedRemoteCatalog();
  const targetUrl = String(url || '').trim() || DEFAULT_REMOTE_TEMPLATES_URL;

  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return {
        catalog: cached,
        fromCache: Boolean(cached),
        error: `HTTP ${res.status}`,
      };
    }
    const json = await res.json();
    const normalized = normalizeRemoteCatalog(json);
    if (!normalized) {
      return {
        catalog: cached,
        fromCache: Boolean(cached),
        error: 'Invalid template catalog format',
      };
    }
    writeCachedRemoteCatalog(targetUrl, normalized, res.headers.get('etag') || undefined);
    return { catalog: normalized, fromCache: false };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { catalog: cached, fromCache: Boolean(cached) };
    }
    return {
      catalog: cached,
      fromCache: Boolean(cached),
      error: err?.message || 'Network unavailable',
    };
  }
}

export function mergeBundledAndRemoteTemplates(
  remote: TemplateDefinition[] | null | undefined,
): TemplateDefinition[] {
  const map = new Map<string, TemplateDefinition>();
  for (const tpl of BUNDLED_TEMPLATES) {
    map.set(tpl.id, tpl);
  }
  if (Array.isArray(remote)) {
    for (const tpl of remote) {
      // Preserve bundled offline files if remote references the same id without bundledFiles
      const existing = map.get(tpl.id);
      if (existing?.isBundled && tpl.files.source === 'zip') {
        map.set(tpl.id, { ...existing, ...tpl, files: existing.files, isBundled: true });
      } else {
        map.set(tpl.id, tpl);
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
}
