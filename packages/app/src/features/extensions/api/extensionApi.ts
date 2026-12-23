// src/features/extensions/api/extensionApi.ts

import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type JSZip from 'jszip';
import type { Extension, ExtensionDetail, ExtensionContributions } from '../types';
import {
  loadExtensionJsonSafely,
  loadManifestSafely,
  normalizeExtensionStoreDir,
  resolveExtensionStoragePath,
} from '../services/extensionLoader';
import {
  buildNlsChainFromMap,
  cacheRemoteExtensionNls,
  formatExtensionIdFallback,
  getCachedManifestNlsChain,
  getCachedRemoteExtensionNls,
  getRawExtensionManifest,
  hasAnyNlsEntries,
  hasNlsPlaceholders,
  lookupNlsKeyInChain,
  resolveManifestNls,
  resolveNlsForExtension,
  resolveNlsValue,
  setCachedManifestNlsChain,
  setRawExtensionManifest,
  type NlsDictionary,
} from '../services/extensionNls';
import { findManifestEntry } from '../services/extensionInstaller';
import { useExtensionStore } from '../store/extensionStore';
import { APP_VERSION, PATHS } from '@/core/constants/paths';
import { fs } from '@/core/fileSystem';
import { getLocale } from '@/core/l10n';
import { supabase } from '@/core/server/supabaseClient';
import { parseJSONC } from '@/utils/jsoncUtils';
import { isBuiltinStoreDir, loadBuiltinText } from '../builtin/builtinExtensions';

const CATALOG_OFFLINE_CACHE_KEY = 'mscode-marketplace-catalog-v2';
const DEVICE_ID_STORAGE_KEY = 'mscode-install-device-uuid-v1';

export interface AuthoritativeVersionMeta {
  id: string;
  version: string;
  status: string;
  yankedReason?: string | null;
  registryRepo?: string | null;
  releaseTag?: string | null;
  sha256?: string | null;
  sizeBytes?: number | null;
  minAppVersion?: string | null;
  downloadUrl: string;
  streamDownloadUrl: string;
}

interface RemoteArchiveSnapshot {
  nlsFiles: Record<string, NlsDictionary>;
  rawManifest?: Record<string, unknown>;
  readme?: string;
  changelog?: string;
  license?: string;
  externalConfig?: Record<string, unknown>;
  externalLanguages?: unknown[];
}

const remoteArchiveRequests = new Map<string, Promise<RemoteArchiveSnapshot | null>>();
const remoteArchiveSnapshots = new Map<string, RemoteArchiveSnapshot>();

function formatBytesLabel(bytes: unknown): string | undefined {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Generates or retrieves an anonymous random installation UUID stored locally in the app
 * for daily-salted download deduplication (never tied to user PII).
 */
export function getOrCreateInstallDeviceId(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (existing && existing.length >= 16) return existing;
      const generated =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `ms-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
      window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
      return generated;
    }
  } catch {
    /* ignore storage restrictions */
  }
  return 'anonymous-device';
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const clean = b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64;
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

function createAbortError(): Error {
  const err = new Error('Installation cancelled');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

/**
 * Downloads a `.msxt` binary through the counted `/api/download/:id/:version` gateway.
 * - On Android/iOS Capacitor Native: uses `CapacitorHttp` against the 302 endpoint (bypasses WebView CORS on GitHub Releases).
 * - On Web builds: uses the strictly allowlisted `?stream=1` CORS streaming relay.
 */
export async function downloadPackageArchiveBuffer(
  downloadUrl: string,
  streamDownloadUrl?: string,
  options?: {
    deviceId?: string;
    appVersion?: string;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    onProgress?: (fraction: number) => void;
  },
): Promise<ArrayBuffer> {
  throwIfAborted(options?.signal);
  const deviceId = options?.deviceId || getOrCreateInstallDeviceId();
  const appVersion = options?.appVersion || APP_VERSION;
  const headers: Record<string, string> = {
    'X-Mono-Device-Id': deviceId,
    'X-Mono-App-Version': appVersion,
  };

  // Native Capacitor path bypasses browser WebView CORS restrictions on GitHub 302 redirects
  if (!options?.fetchImpl && Capacitor.isNativePlatform()) {
    try {
      options?.onProgress?.(0.15);
      const nativeRes = await CapacitorHttp.get({
        url: downloadUrl,
        headers,
        responseType: 'arraybuffer',
      });
      throwIfAborted(options?.signal);
      if (nativeRes.status >= 200 && nativeRes.status < 300 && nativeRes.data) {
        options?.onProgress?.(1);
        if (nativeRes.data instanceof ArrayBuffer) return nativeRes.data;
        if (typeof nativeRes.data === 'string') return base64ToArrayBuffer(nativeRes.data);
      }
      if (nativeRes.status === 410 || nativeRes.status === 426) {
        const msg =
          typeof nativeRes.data === 'object' && nativeRes.data?.message
            ? nativeRes.data.message
            : `Download rejected (HTTP ${nativeRes.status}).`;
        throw new Error(msg);
      }
    } catch (nativeErr: any) {
      if (nativeErr?.name === 'AbortError') throw nativeErr;
      if (nativeErr?.message && (nativeErr.message.includes('yanked') || nativeErr.message.includes('requires Mono Studio'))) {
        throw nativeErr;
      }
      // Fallback to web streaming URL if native HTTP fails
    }
  }

  throwIfAborted(options?.signal);
  const fetchFn = options?.fetchImpl ?? fetch;
  const targetUrl = streamDownloadUrl || downloadUrl;
  const response = await fetchFn(targetUrl, { headers, signal: options?.signal });
  if (!response.ok) {
    let reason = `HTTP ${response.status}`;
    try {
      const errJson = await response.json();
      if (errJson?.message || errJson?.error) {
        reason = errJson.message || errJson.error;
      }
    } catch {
      /* ignore non-JSON body */
    }
    throw new Error(`Failed to download package: ${reason}`);
  }

  // Stream chunks when ReadableStream is available so UI receives live download progress and fast cancel
  if (response.body && typeof response.body.getReader === 'function' && options?.onProgress) {
    const contentLength = Number(response.headers.get('content-length') || 0);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;

    try {
      while (true) {
        throwIfAborted(options.signal);
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          if (contentLength > 0) {
            options.onProgress(Math.min(1, received / contentLength));
          } else {
            // Smooth indeterminate progress curve up to 92% when content-length is omitted
            options.onProgress(Math.min(0.92, 1 - Math.exp(-received / 250000)));
          }
        }
      }
    } catch (err) {
      try {
        await reader.cancel();
      } catch {
        /* ignore */
      }
      throw err;
    }

    throwIfAborted(options.signal);
    options.onProgress(1);
    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged.buffer;
  }

  const buf = await response.arrayBuffer();
  throwIfAborted(options?.signal);
  options?.onProgress?.(1);
  return buf;
}

/**
 * Fetches authoritative version metadata (SHA-256, byte size, minAppVersion, yank status)
 * over HTTPS BEFORE downloading the `.msxt` binary.
 */
export async function fetchAuthoritativeVersionMetadata(
  extId: string,
  version: string = 'latest',
  fetchImpl?: typeof fetch,
  signal?: AbortSignal,
): Promise<AuthoritativeVersionMeta> {
  throwIfAborted(signal);
  const fetchFn = fetchImpl ?? fetch;
  const metaUrl = PATHS.API.VERSION_METADATA(extId, version);
  try {
    const res = await fetchFn(metaUrl, { headers: { Accept: 'application/json' }, signal });
    if (res.ok) {
      const data = await res.json();
      return {
        id: data.id || extId,
        version: data.version || version,
        status: data.status || 'published',
        yankedReason: data.yankedReason ?? null,
        registryRepo: data.registryRepo ?? null,
        releaseTag: data.releaseTag ?? null,
        sha256: data.sha256 ?? null,
        sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : null,
        minAppVersion: data.minAppVersion ?? null,
        downloadUrl: data.downloadUrl || PATHS.API.DOWNLOAD_EXTENSION(extId, data.version || version, false),
        streamDownloadUrl: data.streamDownloadUrl || PATHS.API.DOWNLOAD_EXTENSION(extId, data.version || version, true),
      };
    }
  } catch (err: any) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      throw createAbortError();
    }
    /* fallback to direct Supabase detail RPC below */
  }

  const { data: rpcDetail, error: rpcErr } = await supabase.rpc('get_extension_detail', {
    p_ext_id: extId,
    p_version: version === 'latest' ? null : version,
  });

  if (rpcErr || !rpcDetail) {
    throw new Error(`Unable to fetch authoritative version metadata for ${extId}@${version}.`);
  }

  const resolvedVer = rpcDetail.version || rpcDetail.latest_version || version;
  return {
    id: rpcDetail.id || extId,
    version: resolvedVer,
    status: rpcDetail.version_status || (rpcDetail.status === 'active' ? 'published' : rpcDetail.status),
    yankedReason: rpcDetail.yanked_reason ?? null,
    registryRepo: rpcDetail.registry_repo ?? null,
    releaseTag: rpcDetail.release_tag ?? null,
    sha256: rpcDetail.sha256 ?? null,
    sizeBytes: typeof rpcDetail.size_bytes === 'number' ? rpcDetail.size_bytes : null,
    minAppVersion: rpcDetail.min_app_version ?? null,
    downloadUrl: PATHS.API.DOWNLOAD_EXTENSION(extId, resolvedVer, false),
    streamDownloadUrl: PATHS.API.DOWNLOAD_EXTENSION(extId, resolvedVer, true),
  };
}

function toNlsDict(raw: unknown): NlsDictionary {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: NlsDictionary = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') {
      out[k] = v;
    } else if (v && typeof v === 'object' && typeof (v as { message?: unknown }).message === 'string') {
      out[k] = (v as { message: string }).message;
    }
  }
  return out;
}

async function readZipEntryText(
  zip: JSZip,
  stripPrefix: string,
  relPath: string | undefined,
): Promise<string | undefined> {
  if (!relPath) return undefined;
  const clean = relPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const full = stripPrefix ? `${stripPrefix}${clean}` : clean;
  const direct = zip.file(full) || zip.file(clean);
  if (direct && !direct.dir) {
    return direct.async('string');
  }
  const targetLower = full.toLowerCase();
  const cleanLower = clean.toLowerCase();
  for (const [p, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const norm = p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').toLowerCase();
    if (norm === targetLower || norm === cleanLower) {
      return entry.async('string');
    }
  }
  return undefined;
}

async function downloadRemoteArchiveBuffer(extension: Extension): Promise<ArrayBuffer | null> {
  const version = extension.version || 'latest';
  const downloadUrl = extension.fileUrl || PATHS.API.DOWNLOAD_EXTENSION(extension.id, version, false);
  const streamUrl = PATHS.API.DOWNLOAD_EXTENSION(extension.id, version, true);
  try {
    return await downloadPackageArchiveBuffer(downloadUrl, streamUrl);
  } catch {
    /* ignore */
  }
  return null;
}

function parseNlsEntryName(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  if (
    lower === 'manifest.nls.json' ||
    lower === 'manifest.nls.jsonc' ||
    lower === 'package.nls.json' ||
    lower === 'package.nls.jsonc'
  ) {
    return 'default';
  }
  const match = /^(?:manifest|package)\.nls\.([^/]+)\.jsonc?$/i.exec(lower);
  return match?.[1] || null;
}

async function fetchRemoteArchiveSnapshot(extension: Extension): Promise<RemoteArchiveSnapshot | null> {
  if (!extension.fileUrl && !extension.id) return null;
  const cacheKey = `${extension.id}@${extension.version || 'latest'}`;
  const cached = remoteArchiveSnapshots.get(cacheKey);
  if (cached) return cached;

  const inflight = remoteArchiveRequests.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<RemoteArchiveSnapshot | null> => {
    try {
      const buffer = await downloadRemoteArchiveBuffer(extension);
      if (!buffer) return null;

      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(buffer);
      const found = findManifestEntry(zip);
      const stripPrefix = found?.stripPrefix || '';

      const nlsFiles: Record<string, NlsDictionary> = {};
      const nlsPriority: Record<string, number> = {};
      for (const [rawPath, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const norm = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
        const rel = stripPrefix && norm.startsWith(stripPrefix) ? norm.slice(stripPrefix.length) : norm;
        const cleanRel = rel.replace(/^\.\//, '').replace(/^\/+/, '');
        if (/^(?:node_modules|tests?|__tests__|fixtures?)\//i.test(cleanRel) || cleanRel.includes('/node_modules/')) {
          continue;
        }
        const baseName = cleanRel.split('/').pop() || cleanRel;

        const keyFromRel = parseNlsEntryName(cleanRel);
        const keyFromBase = parseNlsEntryName(baseName);
        const targetKey = keyFromRel || (!keyFromRel && keyFromBase ? keyFromBase : null);
        if (!targetKey) continue;

        const isRootManifestNls = Boolean(keyFromRel && cleanRel.toLowerCase().startsWith('manifest.nls'));
        const isRootPackageNls = Boolean(keyFromRel && cleanRel.toLowerCase().startsWith('package.nls'));
        const priority = isRootManifestNls ? 3 : isRootPackageNls ? 2 : 1;
        if ((nlsPriority[targetKey] ?? 0) >= priority) continue;

        try {
          const text = await entry.async('string');
          const parsed = parseJSONC(text);
          const dict = toNlsDict(parsed);
          if (Object.keys(dict).length === 0) continue;
          nlsFiles[targetKey] = dict;
          nlsPriority[targetKey] = priority;
        } catch {
          /* ignore malformed individual NLS file */
        }
      }

      if (Object.keys(nlsFiles).length > 0) {
        cacheRemoteExtensionNls(extension.id, extension.version || 'latest', nlsFiles);
      }

      let rawManifest: Record<string, unknown> | undefined;
      if (found) {
        try {
          const manifestText = await found.entry.async('string');
          const parsed = parseJSONC(manifestText);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length > 0) {
            rawManifest = parsed as Record<string, unknown>;
          }
        } catch {
          /* ignore */
        }
      }

      const readmePath = typeof rawManifest?.readme === 'string' ? rawManifest.readme : extension.readme;
      const changelogPath = typeof rawManifest?.changelog === 'string' ? rawManifest.changelog : extension.changelog;
      const licensePath = typeof rawManifest?.license === 'string' ? rawManifest.license : extension.license;

      const [readme, changelog, license] = await Promise.all([
        readmePath && !readmePath.includes(' ') ? readZipEntryText(zip, stripPrefix, readmePath) : Promise.resolve(undefined),
        changelogPath && !changelogPath.includes(' ') ? readZipEntryText(zip, stripPrefix, changelogPath) : Promise.resolve(undefined),
        licensePath && !licensePath.includes(' ') ? readZipEntryText(zip, stripPrefix, licensePath) : Promise.resolve(undefined),
      ]);

      let externalConfig: Record<string, unknown> | undefined;
      let externalLanguages: unknown[] | undefined;
      const contrib = (rawManifest?.contributes ?? extension.contributes) as Record<string, unknown> | undefined;
      if (contrib && typeof contrib.configuration === 'string') {
        const cfgText = await readZipEntryText(zip, stripPrefix, contrib.configuration);
        if (cfgText) {
          try {
            const parsed = parseJSONC(cfgText);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              externalConfig = parsed as Record<string, unknown>;
            }
          } catch {
            /* ignore */
          }
        }
      }
      if (contrib && typeof contrib.languages === 'string') {
        const langText = await readZipEntryText(zip, stripPrefix, contrib.languages);
        if (langText) {
          try {
            const parsed = parseJSONC(langText);
            if (Array.isArray(parsed)) {
              externalLanguages = parsed;
            }
          } catch {
            /* ignore */
          }
        }
      }

      const snapshot: RemoteArchiveSnapshot = {
        nlsFiles,
        rawManifest,
        readme,
        changelog,
        license,
        externalConfig,
        externalLanguages,
      };
      remoteArchiveSnapshots.set(cacheKey, snapshot);
      return snapshot;
    } catch (err) {
      console.warn(`[ExtensionApi] Failed to inspect remote NLS archive for ${extension.id}:`, err);
      return null;
    } finally {
      remoteArchiveRequests.delete(cacheKey);
    }
  })();

  remoteArchiveRequests.set(cacheKey, task);
  return task;
}

/**
 * Applies cached or inline `manifest.nls*.json` resolution to a marketplace extension
 * without mutating the underlying raw manifest cached for future locale switches.
 */
export function resolveMarketplaceExtensionSync(
  ext: Extension,
  inlineNls?: unknown,
  locale: string = getLocale(),
): Extension {
  const existingRaw = getRawExtensionManifest(ext.id);
  const rawBase = existingRaw
    ? ({ ...ext, ...existingRaw, id: ext.id, storeDir: ext.storeDir, fileUrl: ext.fileUrl } as Record<
        string,
        unknown
      >)
    : ({ ...ext } as Record<string, unknown>);

  if (!existingRaw && hasNlsPlaceholders(rawBase)) {
    setRawExtensionManifest(ext.id, {
      id: ext.id,
      name: ext.name,
      description: ext.description,
      category: ext.category,
      contributes: ext.contributes,
    });
  }

  const cachedRemoteNls = getCachedRemoteExtensionNls(ext.id, ext.version);
  const nlsSource = inlineNls || ext.manifestNls || cachedRemoteNls;
  if (!nlsSource) {
    if (hasNlsPlaceholders(rawBase)) {
      return resolveManifestNls(rawBase, {
        defaultNls: {},
        baseNls: {},
        exactNls: {},
      }) as unknown as Extension;
    }
    return ext;
  }

  const chain = buildNlsChainFromMap(nlsSource, locale);
  if (!hasAnyNlsEntries(chain)) {
    if (hasNlsPlaceholders(rawBase)) {
      return resolveManifestNls(rawBase, chain) as unknown as Extension;
    }
    return ext;
  }

  setCachedManifestNlsChain(ext.id, chain);
  return resolveManifestNls(rawBase, chain) as unknown as Extension;
}

/**
 * Hydrates NLS translations for a marketplace (or fallback-installed) extension by inspecting
 * its registry detail `manifest_nls` first, falling back to `.msxt` archive inspection only if needed.
 */
export async function hydrateRemoteExtensionNls(
  extension: Extension,
  locale: string = getLocale(),
): Promise<Extension | null> {
  const cachedNls = extension.manifestNls || getCachedRemoteExtensionNls(extension.id, extension.version);
  if (cachedNls) {
    const chain = buildNlsChainFromMap(cachedNls, locale);
    if (hasAnyNlsEntries(chain)) {
      const rawBase = (getRawExtensionManifest(extension.id) || extension) as Record<string, unknown>;
      setCachedManifestNlsChain(extension.id, chain);
      const resolved = resolveManifestNls({ ...extension, ...rawBase }, chain);
      return resolved as unknown as Extension;
    }
  }

  // Prefer lightweight detail RPC before downloading any zip archive
  try {
    const { data: detail } = await supabase.rpc('get_extension_detail', { p_ext_id: extension.id });
    if (detail?.manifest_nls && typeof detail.manifest_nls === 'object') {
      cacheRemoteExtensionNls(extension.id, detail.version || extension.version || 'latest', detail.manifest_nls);
      const chain = buildNlsChainFromMap(detail.manifest_nls, locale);
      if (hasAnyNlsEntries(chain)) {
        setCachedManifestNlsChain(extension.id, chain);
        const remoteRawManifest = (detail.manifest && typeof detail.manifest === 'object' ? detail.manifest : {}) as Record<string, unknown>;
        if (hasNlsPlaceholders(remoteRawManifest)) {
          setRawExtensionManifest(extension.id, remoteRawManifest);
        }
        const preferredName =
          (typeof remoteRawManifest.name === 'string' && remoteRawManifest.name.trim()) ||
          detail.name ||
          extension.name;
        const preferredDesc =
          (typeof remoteRawManifest.description === 'string' && remoteRawManifest.description.trim()) ||
          detail.short_description ||
          extension.description;
        return resolveManifestNls(
          {
            ...extension,
            ...remoteRawManifest,
            id: extension.id,
            name: preferredName,
            description: preferredDesc,
            manifestNls: detail.manifest_nls,
          } as Record<string, unknown>,
          chain,
        ) as unknown as Extension;
      }
    }
  } catch {
    /* continue to archive snapshot fallback */
  }

  const snapshot = await fetchRemoteArchiveSnapshot(extension);
  if (!snapshot) return null;

  if (snapshot.rawManifest) {
    setRawExtensionManifest(extension.id, snapshot.rawManifest);
  }

  const chain = buildNlsChainFromMap(snapshot.nlsFiles, locale);
  const baseForSnapshot = {
    ...extension,
    ...(snapshot.rawManifest || {}),
    id: extension.id,
    storeDir: extension.storeDir,
    fileUrl: extension.fileUrl,
    downloads: extension.downloads,
    rating: extension.rating,
    isBuiltIn: extension.isBuiltIn,
    isVerified: extension.isVerified,
    zipSize: extension.zipSize,
  } as Record<string, unknown>;

  if (hasAnyNlsEntries(chain)) {
    setCachedManifestNlsChain(extension.id, chain);
  }
  return resolveManifestNls(baseForSnapshot, chain) as unknown as Extension;
}

export function mapSlimCatalogRow(ext: any, activeLocale: string): Extension {
  const version = ext.latest_version || ext.version || '1.0.0';
  const rawMapped: Extension = {
    id: ext.id,
    name: typeof ext.name === 'string' && ext.name.trim() ? ext.name : ext.id,
    publisher: typeof ext.publisher_display === 'string' && ext.publisher_display.trim()
      ? ext.publisher_display
      : typeof ext.publisher === 'string'
        ? ext.publisher
        : 'Unknown',
    description: typeof ext.short_description === 'string'
      ? ext.short_description
      : typeof ext.description === 'string'
        ? ext.description
        : '',
    version,
    category: (ext.category || 'Other') as any,
    tags: Array.isArray(ext.tags) ? ext.tags : [],
    icon: ext.icon_url || ext.icon,
    iconUrlLarge: ext.icon_url_large || ext.icon_url || ext.icon,
    iconColor: ext.icon_color,
    iconLetter: ext.icon_letter,
    activates: [],
    contributes: {},
    storeDir: `extensions/${ext.id}`,
    isBuiltIn: Boolean(ext.is_built_in),
    isVerified: Boolean(ext.is_verified),
    downloads: Number(ext.downloads_total ?? ext.downloads ?? 0) || 0,
    rating: Number(ext.rating_avg ?? ext.rating ?? 0) || 0,
    ratingCount: Number(ext.rating_count ?? 0) || 0,
    zipSize: formatBytesLabel(ext.latest_size_bytes ?? ext.size_bytes) || ext.zip_size,
    sizeBytes: Number(ext.latest_size_bytes ?? ext.size_bytes ?? 0) || undefined,
    sha256: ext.latest_sha256 || ext.sha256 || undefined,
    minAppVersion: ext.latest_min_app_ver || ext.min_app_version || undefined,
    releaseTag: ext.latest_release_tag || ext.release_tag || undefined,
    registryRepo: ext.latest_registry_repo || ext.registry_repo || undefined,
    versionStatus: ext.latest_version_status || ext.version_status || 'published',
    fileUrl: PATHS.API.DOWNLOAD_EXTENSION(ext.id, version, false),
    manifestNls: ext.manifest_nls && typeof ext.manifest_nls === 'object' ? ext.manifest_nls : undefined,
  };

  const inlineNls = ext.manifest_nls || ext.nls;
  if (inlineNls && typeof inlineNls === 'object') {
    cacheRemoteExtensionNls(ext.id, version, inlineNls as Record<string, NlsDictionary>);
    const nlsChain = buildNlsChainFromMap(inlineNls, activeLocale);
    const idFallback = formatExtensionIdFallback(ext.id);
    if (
      (!rawMapped.name ||
        rawMapped.name === ext.id ||
        rawMapped.name.toLowerCase() === idFallback.toLowerCase()) &&
      (lookupNlsKeyInChain(nlsChain, 'ext.name') || lookupNlsKeyInChain(nlsChain, 'displayName'))
    ) {
      rawMapped.name =
        lookupNlsKeyInChain(nlsChain, 'ext.name') ||
        lookupNlsKeyInChain(nlsChain, 'displayName') ||
        rawMapped.name;
    }
    if (
      !rawMapped.description.trim() &&
      (lookupNlsKeyInChain(nlsChain, 'ext.description') || lookupNlsKeyInChain(nlsChain, 'description'))
    ) {
      rawMapped.description =
        lookupNlsKeyInChain(nlsChain, 'ext.description') ||
        lookupNlsKeyInChain(nlsChain, 'description') ||
        rawMapped.description;
    }
  }

  return resolveMarketplaceExtensionSync(rawMapped, inlineNls, activeLocale);
}

function saveOfflineCatalogCache(extensions: Extension[]): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        CATALOG_OFFLINE_CACHE_KEY,
        JSON.stringify({ savedAt: Date.now(), items: extensions }),
      );
    }
  } catch {
    /* ignore quota errors */
  }
}

function readOfflineCatalogCache(): Extension[] {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(CATALOG_OFFLINE_CACHE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed?.items) ? (parsed.items as Extension[]) : [];
    }
  } catch {
    /* ignore parse errors */
  }
  return [];
}

/**
 * Retrieves the slim paginated Marketplace catalog via `list_marketplace_extensions` RPC
 * (never `select('*')`), caching the latest page locally for offline availability.
 */
export const fetchExtensionRegistry = async (
  page: number = 0,
  limit: number = 100,
  cursor?: { downloads: number; id: string },
): Promise<Extension[]> => {
  const activeLocale = getLocale();

  try {
    const rpcParams: Record<string, unknown> = {
      p_limit: limit,
      p_sort: 'popular',
    };
    const loadedRemote =
      page > 0
        ? useExtensionStore
            .getState()
            .allExtensions.filter((e) => !e.isBuiltIn)
            .sort((a, b) => (b.downloads || 0) - (a.downloads || 0) || a.id.localeCompare(b.id))
        : [];
    const loadedRemoteIds = new Set(loadedRemote.map((e) => e.id));

    if (cursor) {
      rpcParams.p_cursor_downloads = cursor.downloads;
      rpcParams.p_cursor_id = cursor.id;
    } else if (page > 0) {
      // Derive keyset cursor from already-loaded remote extensions when caller passes page index
      const last = loadedRemote[loadedRemote.length - 1];
      if (last) {
        rpcParams.p_cursor_downloads = last.downloads || 0;
        rpcParams.p_cursor_id = last.id;
      }
    }

    const { data, error } = await supabase.rpc('list_marketplace_extensions', rpcParams);

    if (!error && Array.isArray(data)) {
      const mapped = data.map((row: any) => mapSlimCatalogRow(row, activeLocale));
      // Guard against older remote RPCs whose tuple `<` cursor reversed `id ASC` ordering and
      // re-returned already-loaded extensions instead of subsequent pages.
      const hasCursorOverlap =
        page > 0 && mapped.length > 0 && mapped.some((ext) => loadedRemoteIds.has(ext.id));

      if (!hasCursorOverlap) {
        if (page === 0 && mapped.length > 0) {
          saveOfflineCatalogCache(mapped);
        }
        return mapped;
      }
    }

    // Fallback to explicit slim column list (never select('*')) if RPC is unavailable or cursor overlaps
    const from = page * limit;
    const to = from + limit - 1;
    const { data: slimRows, error: slimErr } = await supabase
      .from('extensions')
      .select(
        'id, publisher, name, short_description, category, tags, latest_version, icon_url, icon_url_large, icon_color, icon_letter, downloads_total, rating_avg, rating_count, is_verified, status, updated_at',
      )
      .eq('status', 'active')
      .not('latest_version', 'is', null)
      .order('downloads_total', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to);

    if (slimErr || !Array.isArray(slimRows)) {
      console.error('Supabase catalog fetch error:', slimErr || error);
      return page === 0 ? readOfflineCatalogCache() : [];
    }

    const mapped = slimRows.map((row: any) => mapSlimCatalogRow(row, activeLocale));
    if (page === 0 && mapped.length > 0) {
      saveOfflineCatalogCache(mapped);
    }
    return mapped;
  } catch (err) {
    console.error('Failed to fetch marketplace catalog (falling back to offline cache):', err);
    return page === 0 ? readOfflineCatalogCache() : [];
  }
};

/**
 * Searches the active marketplace catalog using explicit slim columns so users
 * can discover extensions beyond the currently paginated slice.
 */
export const searchExtensionRegistry = async (
  rawQuery: string,
  limit: number = 50,
): Promise<Extension[]> => {
  const activeLocale = getLocale();
  const sanitized = rawQuery
    .trim()
    .replace(/[,()*%\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!sanitized) return [];

  const filterOffline = (): Extension[] => {
    const q = sanitized.toLowerCase();
    return readOfflineCatalogCache().filter(
      (ext) =>
        ext.name?.toLowerCase().includes(q) ||
        ext.id?.toLowerCase().includes(q) ||
        ext.publisher?.toLowerCase().includes(q) ||
        ext.description?.toLowerCase().includes(q) ||
        (Array.isArray(ext.tags) && ext.tags.some((tag) => tag.toLowerCase().includes(q))),
    );
  };

  try {
    const pattern = `%${sanitized}%`;
    const { data, error } = await supabase
      .from('extensions')
      .select(
        'id, publisher, name, short_description, category, tags, latest_version, icon_url, icon_url_large, icon_color, icon_letter, downloads_total, rating_avg, rating_count, is_verified, status, updated_at',
      )
      .eq('status', 'active')
      .not('latest_version', 'is', null)
      .or(
        `name.ilike.${pattern},id.ilike.${pattern},publisher.ilike.${pattern},short_description.ilike.${pattern}`,
      )
      .order('downloads_total', { ascending: false })
      .order('id', { ascending: true })
      .limit(limit);

    if (error || !Array.isArray(data)) {
      console.error('Supabase catalog search error:', error);
      return filterOffline();
    }

    return data.map((row: any) => mapSlimCatalogRow(row, activeLocale));
  } catch (err) {
    console.error('Failed to search marketplace catalog:', err);
    return filterOffline();
  }
};

async function resolveContributionData(storeDir: string, data: any, extId?: string, inlineNls?: unknown) {
  if (!data) return undefined;
  const applyNls = (payload: any) => {
    if (!payload) return payload;
    return resolveNlsForExtension(extId, payload, inlineNls, getLocale());
  };
  if (typeof data === 'string') {
    try {
      const loaded = await loadExtensionJsonSafely(storeDir, data);
      return applyNls(loaded);
    } catch {
      return undefined;
    }
  }
  return applyNls(data);
}

async function loadTextSafely(storeDir: string, filePath: string | undefined, fallbackText: string): Promise<string> {
  if (!filePath) return fallbackText;
  if (isBuiltinStoreDir(storeDir)) {
    return loadBuiltinText(storeDir, filePath) ?? fallbackText;
  }
  try {
    const targetPath = resolveExtensionStoragePath(storeDir, filePath);
    return await fs.readFile(targetPath);
  } catch {
    return fallbackText;
  }
}

/**
 * Fetches full ExtensionDetail on demand (README, CHANGELOG, license, contributions,
 * version integrity metadata, and full `manifest_nls`), resolving every `%key%` token
 * across both installed and uninstalled extensions.
 */
export const fetchExtensionDetail = async (id: string): Promise<ExtensionDetail> => {
  const storeState = useExtensionStore.getState();
  const manifest = storeState.allExtensions.find((e) => e.id === id);
  const record = storeState.records[id];
  const activeLocale = getLocale();

  let remoteDetail: any = null;
  if (!manifest?.isBuiltIn) {
    try {
      const { data: rpcData } = await supabase.rpc('get_extension_detail', { p_ext_id: id });
      if (rpcData && typeof rpcData === 'object') {
        remoteDetail = rpcData;
        if (rpcData.manifest_nls && typeof rpcData.manifest_nls === 'object') {
          cacheRemoteExtensionNls(id, rpcData.version || rpcData.latest_version || 'latest', rpcData.manifest_nls);
          const chain = buildNlsChainFromMap(rpcData.manifest_nls, activeLocale);
          if (hasAnyNlsEntries(chain)) {
            setCachedManifestNlsChain(id, chain);
          }
        }
      }
    } catch {
      /* continue with local/store fallback */
    }
  }

  if (!manifest && !remoteDetail) {
    throw new Error(`Extension not found: ${id}`);
  }

  const baseManifest: Extension =
    manifest ??
    mapSlimCatalogRow(remoteDetail, activeLocale);

  const candidateStoreDir = normalizeExtensionStoreDir(record?.installedFrom || baseManifest.storeDir);
  let manifestData: any = null;
  let remoteSnapshot: RemoteArchiveSnapshot | null = null;

  try {
    manifestData = await loadManifestSafely(candidateStoreDir);
  } catch {
    // Expected when extension is not installed locally
  }

  const inlineNls = remoteDetail?.manifest_nls || baseManifest.manifestNls || getCachedRemoteExtensionNls(id, baseManifest.version);

  // Merge remote version manifest when not installed locally or when local manifest lacks contributions
  if (remoteDetail?.manifest && typeof remoteDetail.manifest === 'object' && hasNlsPlaceholders(remoteDetail.manifest)) {
    setRawExtensionManifest(id, remoteDetail.manifest as Record<string, unknown>);
  }
  if (!manifestData && remoteDetail?.manifest) {
    const chain = inlineNls
      ? buildNlsChainFromMap(inlineNls, activeLocale)
      : getCachedManifestNlsChain(id);
    manifestData = resolveManifestNls(
      { ...baseManifest, ...remoteDetail.manifest, id } as Record<string, unknown>,
      chain,
    );
  }

  const hasEmptyContribs = (c: unknown): boolean =>
    !c || typeof c !== 'object' || Object.keys(c as Record<string, unknown>).length === 0;

  if (
    !manifestData ||
    hasNlsPlaceholders(manifestData) ||
    hasEmptyContribs(manifestData.contributes)
  ) {
    if (inlineNls) {
      const chain = buildNlsChainFromMap(inlineNls, activeLocale);
      if (hasAnyNlsEntries(chain)) {
        setCachedManifestNlsChain(id, chain);
      }
      const rawBase = {
        ...baseManifest,
        ...(manifestData || {}),
        ...(remoteDetail?.manifest || {}),
        id,
      } as Record<string, unknown>;
      manifestData = resolveManifestNls(rawBase, chain);
    } else if (!record && !remoteDetail?.readme) {
      remoteSnapshot = await fetchRemoteArchiveSnapshot(baseManifest);
      if (remoteSnapshot?.rawManifest) {
        setRawExtensionManifest(id, remoteSnapshot.rawManifest);
        const chain = buildNlsChainFromMap(remoteSnapshot.nlsFiles, activeLocale);
        if (hasAnyNlsEntries(chain)) {
          setCachedManifestNlsChain(id, chain);
        }
        manifestData = resolveManifestNls(
          { ...baseManifest, ...remoteSnapshot.rawManifest } as Record<string, unknown>,
          chain,
        );
      }
    }
  }

  const resolvedNlsChain = inlineNls
    ? buildNlsChainFromMap(inlineNls, activeLocale)
    : getCachedManifestNlsChain(id);
  const idFallbackName = formatExtensionIdFallback(id);
  const pickBestName = (): string => {
    const candidates = [
      typeof manifestData?.name === 'string' ? manifestData.name.trim() : '',
      lookupNlsKeyInChain(resolvedNlsChain, 'ext.name') || lookupNlsKeyInChain(resolvedNlsChain, 'displayName') || '',
      typeof remoteDetail?.name === 'string' ? remoteDetail.name.trim() : '',
      typeof baseManifest.name === 'string' ? baseManifest.name.trim() : '',
    ].filter(Boolean);
    const nonFallback = candidates.find(
      (c) => !hasNlsPlaceholders(c) && c.toLowerCase() !== idFallbackName.toLowerCase() && c.toLowerCase() !== id.toLowerCase(),
    );
    return nonFallback || candidates[0] || idFallbackName;
  };
  const pickBestDescription = (): string => {
    const candidates = [
      typeof manifestData?.description === 'string' ? manifestData.description.trim() : '',
      lookupNlsKeyInChain(resolvedNlsChain, 'ext.description') || lookupNlsKeyInChain(resolvedNlsChain, 'description') || '',
      typeof remoteDetail?.short_description === 'string' ? remoteDetail.short_description.trim() : '',
      typeof baseManifest.description === 'string' ? baseManifest.description.trim() : '',
    ].filter((c) => Boolean(c) && !hasNlsPlaceholders(c));
    return candidates[0] || '';
  };

  const effectiveManifest: Extension = resolveNlsForExtension(
    id,
    {
      ...baseManifest,
      name: pickBestName(),
      description: pickBestDescription(),
      category:
        (typeof manifestData?.category === 'string' && manifestData.category.trim()) ||
        remoteDetail?.category ||
        baseManifest.category,
      publisher:
        (typeof remoteDetail?.publisher_display === 'string' && remoteDetail.publisher_display.trim()) ||
        (typeof manifestData?.publisher === 'string' && manifestData.publisher.trim()) ||
        baseManifest.publisher,
      icon:
        (typeof manifestData?.icon === 'string' && manifestData.icon.trim()) ||
        remoteDetail?.icon_url_large ||
        remoteDetail?.icon_url ||
        baseManifest.icon,
      iconColor:
        (typeof manifestData?.iconColor === 'string' && manifestData.iconColor.trim()) ||
        baseManifest.iconColor,
      iconLetter:
        (typeof manifestData?.iconLetter === 'string' && manifestData.iconLetter.trim()) ||
        baseManifest.iconLetter,
      iconUrlLarge:
        manifestData?.icon && record
          ? undefined
          : remoteDetail?.icon_url_large || baseManifest.iconUrlLarge,
      version: record?.version || remoteDetail?.version || remoteDetail?.latest_version || baseManifest.version,
      downloads: Number(remoteDetail?.downloads_total ?? baseManifest.downloads ?? 0),
      rating: Number(remoteDetail?.rating_avg ?? baseManifest.rating ?? 0),
      ratingCount: Number(remoteDetail?.rating_count ?? baseManifest.ratingCount ?? 0),
      isVerified: Boolean(remoteDetail?.is_verified ?? baseManifest.isVerified),
      sha256: remoteDetail?.sha256 || baseManifest.sha256,
      sizeBytes: Number(remoteDetail?.size_bytes ?? baseManifest.sizeBytes ?? 0) || undefined,
      zipSize: formatBytesLabel(remoteDetail?.size_bytes) || baseManifest.zipSize,
      minAppVersion: remoteDetail?.min_app_version || baseManifest.minAppVersion,
      releaseTag: remoteDetail?.release_tag || baseManifest.releaseTag,
      registryRepo: remoteDetail?.registry_repo || baseManifest.registryRepo,
      versionStatus: remoteDetail?.version_status || baseManifest.versionStatus,
      yankedReason: remoteDetail?.yanked_reason || baseManifest.yankedReason,
      manifestNls: inlineNls || baseManifest.manifestNls,
      ownerId: remoteDetail?.owner_id || baseManifest.ownerId,
      tags: Array.isArray(manifestData?.tags)
        ? manifestData.tags
        : Array.isArray(remoteDetail?.tags)
          ? remoteDetail.tags
          : baseManifest.tags || [],
      activates: Array.isArray(manifestData?.activates) ? manifestData.activates : baseManifest.activates || [],
      contributes: manifestData?.contributes ?? remoteDetail?.manifest?.contributes ?? baseManifest.contributes,
      storeDir: candidateStoreDir || baseManifest.storeDir,
      fileUrl: PATHS.API.DOWNLOAD_EXTENSION(
        id,
        remoteDetail?.version || remoteDetail?.latest_version || baseManifest.version || 'latest',
        false,
      ),
    } as Extension,
    inlineNls,
    activeLocale,
  );

  try {
    const rawContributions = manifestData?.contributes || remoteDetail?.manifest?.contributes || effectiveManifest.contributes || {};

    const resolvedConfig =
      (await resolveContributionData(candidateStoreDir, rawContributions.configuration, id, inlineNls)) ||
      (remoteSnapshot?.externalConfig
        ? await resolveContributionData(candidateStoreDir, remoteSnapshot.externalConfig, id, inlineNls)
        : undefined);
    const resolvedLanguages =
      (await resolveContributionData(candidateStoreDir, rawContributions.languages, id, inlineNls)) ||
      (remoteSnapshot?.externalLanguages
        ? await resolveContributionData(candidateStoreDir, remoteSnapshot.externalLanguages, id, inlineNls)
        : undefined);

    const contributions: ExtensionContributions = resolveNlsForExtension(
      id,
      {
        ...rawContributions,
        configuration: resolvedConfig || {},
        languages: resolvedLanguages || [],
      },
      inlineNls,
      activeLocale,
    );

    const isRealMarkdown = (text: string | undefined | null): text is string =>
      typeof text === 'string' && text.trim().length > 0 && !/^\.?\/?[a-z0-9_\-/]+\.md$/i.test(text.trim());

    const localReadme =
      record && candidateStoreDir && typeof manifestData?.readme === 'string' && manifestData.readme.trim()
        ? await loadTextSafely(candidateStoreDir, manifestData.readme, '')
        : '';
    const readmeStr = isRealMarkdown(localReadme)
      ? localReadme
      : isRealMarkdown(remoteDetail?.readme)
        ? remoteDetail.readme
        : isRealMarkdown(baseManifest.readme)
          ? baseManifest.readme
          : remoteSnapshot?.readme ||
            (await loadTextSafely(
              candidateStoreDir,
              manifestData?.readme,
              `# ${effectiveManifest.name}\n\nDocumentation coming soon.`,
            ));

    const localChangelog =
      record && candidateStoreDir && typeof manifestData?.changelog === 'string' && manifestData.changelog.trim()
        ? await loadTextSafely(candidateStoreDir, manifestData.changelog, '')
        : '';
    const changelogStr = isRealMarkdown(localChangelog)
      ? localChangelog
      : isRealMarkdown(remoteDetail?.changelog)
        ? remoteDetail.changelog
        : isRealMarkdown(baseManifest.changelog)
          ? baseManifest.changelog
          : remoteSnapshot?.changelog ||
            (await loadTextSafely(
              candidateStoreDir,
              manifestData?.changelog,
              '# Changelog\n\nNo changelog provided.',
            ));

    const localLicense =
      record && candidateStoreDir && typeof manifestData?.license === 'string' && manifestData.license.trim()
        ? await loadTextSafely(candidateStoreDir, manifestData.license, '')
        : '';
    const licenseStr = isRealMarkdown(localLicense)
      ? localLicense
      : isRealMarkdown(remoteDetail?.license)
        ? remoteDetail.license
        : isRealMarkdown(baseManifest.license)
          ? baseManifest.license
          : remoteSnapshot?.license ||
            (await loadTextSafely(candidateStoreDir, manifestData?.license, 'No license provided.'));

    return {
      manifest: effectiveManifest,
      contributions,
      readme: readmeStr,
      changelog: changelogStr,
      license: licenseStr,
      versions: Array.isArray(remoteDetail?.versions) ? remoteDetail.versions : undefined,
      ownerId: remoteDetail?.owner_id || baseManifest.ownerId,
    };
  } catch (err) {
    console.error(`[ExtensionApi] Error formatting details for ${id}`, err);
    return {
      manifest: effectiveManifest,
      contributions: {},
      readme: `# ${effectiveManifest.name}\n\nError loading documentation.`,
      changelog: 'Error loading changelog.',
      license: 'Error loading license.',
      versions: Array.isArray(remoteDetail?.versions) ? remoteDetail.versions : undefined,
      ownerId: remoteDetail?.owner_id || baseManifest.ownerId,
    };
  }
};
