// src/features/extensions/api/extensionApi.ts

import JSZip from 'jszip';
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
  getCachedManifestNlsChain,
  getCachedRemoteExtensionNls,
  getRawExtensionManifest,
  hasAnyNlsEntries,
  hasNlsPlaceholders,
  resolveManifestNls,
  resolveNlsValue,
  setCachedManifestNlsChain,
  setRawExtensionManifest,
  type NlsDictionary,
} from '../services/extensionNls';
import { findManifestEntry } from '../services/extensionInstaller';
import { useExtensionStore } from '../store/extensionStore';
import { fs } from '@/core/fileSystem';
import { getLocale } from '@/core/l10n';
import { supabase } from '@/core/server/supabaseClient';
import { parseJSONC } from '@/utils/jsoncUtils';
import { isBuiltinStoreDir, loadBuiltinText } from '../builtin/builtinExtensions';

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

async function downloadRemoteArchiveBuffer(fileUrl: string): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(fileUrl);
    if (response.ok) {
      return await response.arrayBuffer();
    }
  } catch {
    /* fallback to Supabase Storage download below */
  }

  // Fallback for private/CORS-restricted Supabase Storage URLs
  try {
    const match = /\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+?)(?:\?.*)?$/i.exec(
      fileUrl,
    );
    if (match) {
      const bucket = decodeURIComponent(match[1]);
      const objectPath = decodeURIComponent(match[2]);
      const { data, error } = await supabase.storage.from(bucket).download(objectPath);
      if (!error && data) {
        return await data.arrayBuffer();
      }
    }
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
  if (!extension.fileUrl) return null;
  const cacheKey = `${extension.id}@${extension.version || 'latest'}`;
  const cached = remoteArchiveSnapshots.get(cacheKey);
  if (cached) return cached;

  const inflight = remoteArchiveRequests.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<RemoteArchiveSnapshot | null> => {
    try {
      const buffer = await downloadRemoteArchiveBuffer(extension.fileUrl!);
      if (!buffer) return null;

      const zip = await JSZip.loadAsync(buffer);
      const found = findManifestEntry(zip);
      const stripPrefix = found?.stripPrefix || '';

      const nlsFiles: Record<string, NlsDictionary> = {};
      for (const [rawPath, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const norm = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
        const rel = stripPrefix && norm.startsWith(stripPrefix) ? norm.slice(stripPrefix.length) : norm;
        const cleanRel = rel.replace(/^\.\//, '').replace(/^\/+/, '');
        const baseName = cleanRel.split('/').pop() || cleanRel;

        const keyFromRel = parseNlsEntryName(cleanRel);
        const keyFromBase = parseNlsEntryName(baseName);
        const targetKey = keyFromRel || (!keyFromRel && keyFromBase ? keyFromBase : null);
        if (!targetKey) continue;

        try {
          const text = await entry.async('string');
          const parsed = parseJSONC(text);
          const dict = toNlsDict(parsed);
          if (Object.keys(dict).length === 0) continue;
          // Prefer root/stripPrefix-relative NLS entries over deeply nested copies
          if (keyFromRel || !nlsFiles[targetKey]) {
            nlsFiles[targetKey] = dict;
          }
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
      const changelogPath =
        typeof rawManifest?.changelog === 'string' ? rawManifest.changelog : extension.changelog;
      const licensePath = typeof rawManifest?.license === 'string' ? rawManifest.license : extension.license;

      const [readme, changelog, license] = await Promise.all([
        readmePath && !readmePath.includes(' ')
          ? readZipEntryText(zip, stripPrefix, readmePath)
          : Promise.resolve(undefined),
        changelogPath && !changelogPath.includes(' ')
          ? readZipEntryText(zip, stripPrefix, changelogPath)
          : Promise.resolve(undefined),
        licensePath && !licensePath.includes(' ')
          ? readZipEntryText(zip, stripPrefix, licensePath)
          : Promise.resolve(undefined),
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
  const nlsSource = inlineNls || cachedRemoteNls;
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
 * its `.msxt` package once and caching the `manifest.nls*.json` dictionaries locally.
 */
export async function hydrateRemoteExtensionNls(
  extension: Extension,
  locale: string = getLocale(),
): Promise<Extension | null> {
  const cachedNls = getCachedRemoteExtensionNls(extension.id, extension.version);
  if (cachedNls) {
    const chain = buildNlsChainFromMap(cachedNls, locale);
    if (hasAnyNlsEntries(chain)) {
      const rawBase = (getRawExtensionManifest(extension.id) || extension) as Record<string, unknown>;
      setCachedManifestNlsChain(extension.id, chain);
      const resolved = resolveManifestNls({ ...extension, ...rawBase }, chain);
      return resolved as unknown as Extension;
    }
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

  if (!hasAnyNlsEntries(chain)) {
    // Even if archive lacks manifest.nls.json, recover rawManifest fields safely without raw %...% leakage
    if (snapshot.rawManifest) {
      return resolveManifestNls(baseForSnapshot, chain) as unknown as Extension;
    }
    return null;
  }

  setCachedManifestNlsChain(extension.id, chain);
  const baseForResolution = {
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

  return resolveManifestNls(baseForResolution, chain) as unknown as Extension;
}

/**
 * Connects to the remote Supabase catalog repository to retrieve a paginated index
 * of available plugins sorted by active downloads metadata metrics.
 *
 * @param page Zero-indexed sequential pointer matching current offset limits.
 * @param limit Total allocation size targeted per discrete pagination block.
 */
export const fetchExtensionRegistry = async (page: number = 0, limit: number = 10): Promise<Extension[]> => {
  try {
    console.log(`Fetching Marketplace data from Supabase (Page: ${page})...`);

    const from = page * limit;
    const to = from + limit - 1;

    const { data, error } = await supabase
      .from('extensions')
      .select('*')
      .order('downloads', { ascending: false })
      .range(from, to);

    if (error) {
      console.error('Supabase fetch error:', error);
      return [];
    }

    const activeLocale = getLocale();

    return data.map((ext: any) => {
      let downloadUrl = ext.file_url;
      if (ext.file_url && !ext.file_url.startsWith('http')) {
        const { data: urlData } = supabase.storage.from('extensions').getPublicUrl(ext.file_url);
        downloadUrl = urlData.publicUrl;
      }

      const rawMapped: Extension = {
        id: ext.id,
        name: typeof ext.name === 'string' ? ext.name : ext.id,
        publisher: typeof ext.publisher === 'string' ? ext.publisher : 'Unknown',
        description: typeof ext.description === 'string' ? ext.description : '',
        version: ext.version || '1.0.0',
        category: ext.category || 'Other',
        tags: Array.isArray(ext.tags) ? ext.tags : [],
        icon: ext.icon,
        iconColor: ext.icon_color,
        iconLetter: ext.icon_letter,
        main: ext.main,
        activates: Array.isArray(ext.activates) ? ext.activates : [],
        readme: ext.readme,
        changelog: ext.changelog,
        license: ext.license,
        contributes: ext.contributes || {},
        storeDir: `extensions/${ext.id}`,
        isBuiltIn: Boolean(ext.is_built_in),
        isVerified: Boolean(ext.is_verified),
        downloads: typeof ext.downloads === 'number' ? ext.downloads : 0,
        rating: typeof ext.rating === 'number' ? ext.rating : 0,
        zipSize: ext.zip_size,
        fileUrl: downloadUrl,
      };

      const inlineNls = ext.manifest_nls || ext.nls;
      if (inlineNls && typeof inlineNls === 'object') {
        cacheRemoteExtensionNls(ext.id, rawMapped.version, inlineNls as Record<string, NlsDictionary>);
      }

      return resolveMarketplaceExtensionSync(rawMapped, inlineNls, activeLocale);
    }) as Extension[];
  } catch (error) {
    console.error('Failed to fetch marketplace data:', error);
    return [];
  }
};

/**
 * Resolves supplementary structural features schema configuration objects
 * either raw or out of nested partition target sub-files.
 */
async function resolveContributionData(storeDir: string, data: any, extId?: string) {
  if (!data) return undefined;
  const applyCachedNls = (payload: any) => {
    if (!extId || !payload) return payload;
    const chain = getCachedManifestNlsChain(extId);
    if (!hasAnyNlsEntries(chain)) return payload;
    return resolveNlsValue(payload, chain.defaultNls, chain.baseNls, chain.exactNls);
  };
  if (typeof data === 'string') {
    try {
      const loaded = await loadExtensionJsonSafely(storeDir, data);
      return applyCachedNls(loaded);
    } catch {
      return undefined;
    }
  }
  return applyCachedNls(data);
}

/**
 * Sanitizes file extraction pipeline exceptions by catching read errors
 * and supplying contextual structured default textual information.
 */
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
 * Resolves explicit configuration definitions, structural contribution schema mappings,
 * and localized human documentation structures for any individual extension item record.
 * Supports handling un-hydrated installations by fallback routing onto marketplace schema records
 * and resolving `.msxt` NLS bundles for uninstalled extensions.
 *
 * @param id Unique identification registry hash key.
 */
export const fetchExtensionDetail = async (id: string): Promise<ExtensionDetail> => {
  const storeState = useExtensionStore.getState();
  const manifest = storeState.allExtensions.find((e) => e.id === id);
  if (!manifest) throw new Error(`Extension not found: ${id}`);

  const record = storeState.records[id];
  const candidateStoreDir = normalizeExtensionStoreDir(record?.installedFrom || manifest.storeDir);

  let manifestData: any = null;
  let remoteSnapshot: RemoteArchiveSnapshot | null = null;

  try {
    manifestData = await loadManifestSafely(candidateStoreDir);
  } catch {
    console.log(`[ExtensionApi] Local manifest not found for ${id} (Probably not installed yet).`);
  }

  const hasEmptyContribs = (c: unknown): boolean =>
    !c || typeof c !== 'object' || Object.keys(c as Record<string, unknown>).length === 0;

  const isRealMarkdownText = (text: string | undefined): text is string =>
    typeof text === 'string' && text.length > 25 && text.includes(' ');

  // Resolve from cached/remote `.msxt` NLS bundle when local files are absent, incomplete, or still contain `%...%`
  if (
    !manifestData ||
    hasNlsPlaceholders(manifestData) ||
    !manifestData.description ||
    hasEmptyContribs(manifestData.contributes) ||
    (!record && manifest.fileUrl && !isRealMarkdownText(manifest.readme))
  ) {
    const cachedRemoteNls = getCachedRemoteExtensionNls(id, manifest.version);
    const activeLocale = getLocale();
    if (cachedRemoteNls) {
      const chain = buildNlsChainFromMap(cachedRemoteNls, activeLocale);
      if (hasAnyNlsEntries(chain)) {
        setCachedManifestNlsChain(id, chain);
        const rawBase = (getRawExtensionManifest(id) || manifest) as Record<string, unknown>;
        manifestData = resolveManifestNls({ ...manifest, ...rawBase }, chain);
      }
    }
    if (
      !manifestData ||
      hasNlsPlaceholders(manifestData) ||
      hasEmptyContribs(manifestData.contributes) ||
      (!record && manifest.fileUrl && !isRealMarkdownText(manifest.readme))
    ) {
      remoteSnapshot = await fetchRemoteArchiveSnapshot(manifest);
      if (remoteSnapshot) {
        if (remoteSnapshot.rawManifest) {
          setRawExtensionManifest(id, remoteSnapshot.rawManifest);
        }
        const chain = buildNlsChainFromMap(remoteSnapshot.nlsFiles, activeLocale);
        if (hasAnyNlsEntries(chain)) {
          setCachedManifestNlsChain(id, chain);
          manifestData = resolveManifestNls(
            {
              ...manifest,
              ...(remoteSnapshot.rawManifest || {}),
            } as Record<string, unknown>,
            chain,
          );
        } else if (remoteSnapshot.rawManifest) {
          manifestData = resolveManifestNls(
            {
              ...manifest,
              ...remoteSnapshot.rawManifest,
            } as Record<string, unknown>,
            chain,
          );
        }
      }
    }
  }

  const effectiveManifest: Extension = manifestData
    ? {
        ...manifest,
        name:
          typeof manifestData.name === 'string' && manifestData.name.trim()
            ? manifestData.name
            : manifest.name,
        description:
          typeof manifestData.description === 'string' && manifestData.description.trim()
            ? manifestData.description
            : manifest.description,
        category:
          typeof manifestData.category === 'string' && manifestData.category.trim()
            ? manifestData.category
            : manifest.category,
        publisher:
          typeof manifestData.publisher === 'string' && manifestData.publisher.trim()
            ? manifestData.publisher
            : manifest.publisher,
        tags: Array.isArray(manifestData.tags) ? manifestData.tags : manifest.tags || [],
        activates: Array.isArray(manifestData.activates)
          ? manifestData.activates
          : manifest.activates || [],
        contributes: manifestData.contributes ?? manifest.contributes,
        storeDir: candidateStoreDir || manifest.storeDir,
      }
    : manifest;

  try {
    const rawContributions = manifestData?.contributes || effectiveManifest.contributes || {};

    const resolvedConfig =
      (await resolveContributionData(candidateStoreDir, rawContributions.configuration, id)) ||
      (remoteSnapshot?.externalConfig
        ? await resolveContributionData(candidateStoreDir, remoteSnapshot.externalConfig, id)
        : undefined);
    const resolvedLanguages =
      (await resolveContributionData(candidateStoreDir, rawContributions.languages, id)) ||
      (remoteSnapshot?.externalLanguages
        ? await resolveContributionData(candidateStoreDir, remoteSnapshot.externalLanguages, id)
        : undefined);

    const contributions: ExtensionContributions = {
      ...rawContributions,
      configuration: resolvedConfig || {},
      languages: resolvedLanguages || [],
    };

    /** Type guard to distinguish loaded raw document records from relative file addresses */
    const isRealMarkdown = (text: string | undefined): text is string =>
      typeof text === 'string' && text.length > 25 && text.includes(' ');

    const readmeStr = isRealMarkdown(manifest.readme)
      ? manifest.readme
      : manifestData
        ? remoteSnapshot?.readme ||
          (await loadTextSafely(
            candidateStoreDir,
            manifestData?.readme,
            `# ${effectiveManifest.name}\n\nDocumentation coming soon.`,
          ))
        : `# ${effectiveManifest.name}\n\nDocumentation coming soon.`;

    const changelogStr = isRealMarkdown(manifest.changelog)
      ? manifest.changelog
      : manifestData
        ? remoteSnapshot?.changelog ||
          (await loadTextSafely(
            candidateStoreDir,
            manifestData?.changelog,
            '# Changelog\n\nNo changelog provided.',
          ))
        : '# Changelog\n\nNo changelog provided.';

    const licenseStr = isRealMarkdown(manifest.license)
      ? manifest.license
      : manifestData
        ? remoteSnapshot?.license ||
          (await loadTextSafely(candidateStoreDir, manifestData?.license, 'No license provided.'))
        : 'No license provided.';

    return {
      manifest: effectiveManifest,
      contributions,
      readme: readmeStr,
      changelog: changelogStr,
      license: licenseStr,
    };
  } catch (err) {
    console.error(`[ExtensionApi] Error formatting details for ${id}`, err);
    return {
      manifest: effectiveManifest,
      contributions: {},
      readme: `# ${effectiveManifest.name}\n\nError loading documentation.`,
      changelog: 'Error loading changelog.',
      license: 'Error loading license.',
    };
  }
};
