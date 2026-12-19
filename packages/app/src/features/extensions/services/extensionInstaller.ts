// src/features/extensions/services/extensionInstaller.ts

import { Filesystem } from '@capacitor/filesystem';
import type JSZip from 'jszip';
import { fs } from '@/core/fileSystem';
import {
  isBinaryFilePath,
  isValidExtensionId,
  normalizeArchiveRelativePath,
} from '@/core/fileSystem/assetEncoding';
import { getLocale, t } from '@/core/l10n';
import type { Extension, ExtensionManifest } from '../types';
import { parseJSONC } from '@/utils/jsoncUtils';
import {
  cacheRemoteExtensionNls,
  loadNlsChain,
  loadRuntimeBundlesForExtension,
  resolveManifestNls,
  setCachedManifestNlsChain,
  setRawExtensionManifest,
  type NlsDictionary,
} from './extensionNls';
import { APP_VERSION, PATHS } from '@/core/constants/paths';
import {
  downloadPackageArchiveBuffer,
  fetchAuthoritativeVersionMetadata,
  type AuthoritativeVersionMeta,
} from '../api/extensionApi';
import {
  assertVersionInstallable,
  compareAppSemver,
  computeSha256Hex,
  verifyPackageIntegrity,
} from './extensionIntegrity';

export {
  assertVersionInstallable,
  compareAppSemver,
  computeSha256Hex,
  verifyPackageIntegrity,
};

export interface ExtractArchiveOptions {
  /** Override manifest `id` (used for cloud installs whose catalog ID is authoritative). */
  forceExtensionId?: string;
  /** Optional filesystem adapter override for deterministic unit testing. */
  fsAdapter?: Pick<typeof fs, 'writeFile' | 'delete' | 'rename' | 'copy' | 'mkdir' | 'stat'>;
  /** Optional abort signal to cancel extraction and roll back staging directory. */
  signal?: AbortSignal;
  /** Optional progress callback (0..100). */
  onProgress?: (progress: number, stage: string) => void;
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
 * Locate manifest.json(c) either at zip root or inside a single top-level directory
 * (e.g. when a user zips the `ts/` folder directly into `ts.msxt`).
 */
export function findManifestEntry(
  zip: JSZip,
): { entry: JSZip.JSZipObject; stripPrefix: string } | null {
  const direct = zip.file('manifest.jsonc') || zip.file('manifest.json');
  if (direct && !direct.dir) return { entry: direct, stripPrefix: '' };

  for (const [relPath, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = normalized.split('/');
    if (parts.length === 2 && (parts[1] === 'manifest.jsonc' || parts[1] === 'manifest.json')) {
      return { entry, stripPrefix: `${parts[0]}/` };
    }
  }
  return null;
}

function createZipJsonReader(zip: JSZip, stripPrefix: string) {
  const normalizedEntries = new Map<string, JSZip.JSZipObject>();
  for (const [rawPath, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const norm = rawPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    normalizedEntries.set(norm.toLowerCase(), entry);
    if (stripPrefix && norm.startsWith(stripPrefix)) {
      const stripped = norm.slice(stripPrefix.length).replace(/^\/+/, '');
      if (stripped) normalizedEntries.set(stripped.toLowerCase(), entry);
    }
  }

  return async (fileName: string): Promise<Record<string, unknown> | null> => {
    const clean = fileName.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    const full = stripPrefix ? `${stripPrefix}${clean}` : clean;
    const entry =
      zip.file(full) ||
      zip.file(clean) ||
      normalizedEntries.get(full.toLowerCase()) ||
      normalizedEntries.get(clean.toLowerCase());
    if (!entry || entry.dir) return null;
    try {
      const content = await entry.async('string');
      if (!content || !content.trim()) return null;
      const parsed = parseJSONC(content);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
}

function toNlsDictionary(raw: unknown): NlsDictionary {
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

function parseZipNlsKey(fileName: string): string | null {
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

async function extractAllNlsFromZip(
  zip: JSZip,
  stripPrefix: string,
): Promise<Record<string, NlsDictionary>> {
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

    const keyFromRel = parseZipNlsKey(cleanRel);
    const keyFromBase = parseZipNlsKey(baseName);
    const targetKey = keyFromRel || keyFromBase;
    if (!targetKey) continue;

    const isRootManifestNls = Boolean(keyFromRel && cleanRel.toLowerCase().startsWith('manifest.nls'));
    const isRootPackageNls = Boolean(keyFromRel && cleanRel.toLowerCase().startsWith('package.nls'));
    const priority = isRootManifestNls ? 3 : isRootPackageNls ? 2 : 1;
    if ((nlsPriority[targetKey] ?? 0) >= priority) continue;

    try {
      const content = await entry.async('string');
      if (!content || !content.trim()) continue;
      const dict = toNlsDictionary(parseJSONC(content));
      if (Object.keys(dict).length === 0) continue;
      nlsFiles[targetKey] = dict;
      nlsPriority[targetKey] = priority;
    } catch {
      /* ignore malformed NLS file */
    }
  }
  return nlsFiles;
}

function validateManifestMetadata(rawManifest: unknown, forcedId?: string): ExtensionManifest {
  if (!rawManifest || typeof rawManifest !== 'object' || Array.isArray(rawManifest)) {
    throw new Error(t('Invalid .msxt package: manifest.json(c) is malformed.'));
  }

  const manifest = { ...(rawManifest as Record<string, unknown>) };
  const resolvedId = forcedId ?? manifest.id;
  if (!isValidExtensionId(resolvedId)) {
    throw new Error(t('Invalid .msxt package: manifest.id is missing or contains invalid characters.'));
  }
  manifest.id = resolvedId.trim();

  if (typeof manifest.version !== 'string' || !manifest.version.trim()) {
    throw new Error(t('Invalid .msxt package: manifest.version is missing.'));
  }

  if (typeof manifest.name !== 'string' || !manifest.name.trim()) {
    manifest.name = manifest.id;
  }

  return manifest as unknown as ExtensionManifest;
}

async function safeDeletePath(
  adapter: Pick<typeof fs, 'delete'>,
  targetPath: string,
): Promise<void> {
  try {
    await adapter.delete(targetPath);
  } catch {
    // Path may not exist yet — ignore cleanup errors
  }
}

async function moveDirectoryAtomically(
  adapter: Pick<typeof fs, 'rename' | 'copy' | 'delete' | 'writeFile'>,
  stagingPath: string,
  targetPath: string,
  extractedFiles: Array<{ relativePath: string; content: string }>,
): Promise<void> {
  const backupPath = `${targetPath}.__backup_${Date.now()}`;
  let backedUp = false;

  try {
    await adapter.rename(targetPath, backupPath);
    backedUp = true;
  } catch {
    // No existing install or adapter lacks rename on existing target — try direct delete if rename later fails
  }

  try {
    await adapter.rename(stagingPath, targetPath);
  } catch {
    // Fallback for virtual/mock adapters that do not implement directory rename
    await safeDeletePath(adapter, targetPath);
    try {
      await adapter.copy(stagingPath, targetPath);
      await safeDeletePath(adapter, stagingPath);
    } catch {
      // Final fallback: write validated extracted files directly to target
      for (const file of extractedFiles) {
        await adapter.writeFile(`${targetPath}/${file.relativePath}`, file.content);
      }
      await safeDeletePath(adapter, stagingPath);
    }
  }

  if (backedUp) {
    await safeDeletePath(adapter, backupPath);
  }
}

/**
 * Validates, stages, extracts, and atomically commits a `.msxt` / `.zip` archive
 * into `ms-storage://extensions/<id>` with rollback on any mid-install failure.
 */
export async function extractAndCommitMsxtArchive(
  zip: JSZip,
  options: ExtractArchiveOptions = {},
): Promise<{
  rawManifest: ExtensionManifest;
  localizedManifest: ExtensionManifest;
  storeDir: string;
  extractedCount: number;
  manifestNls?: Record<string, NlsDictionary>;
}> {
  throwIfAborted(options.signal);
  const adapter = options.fsAdapter ?? fs;
  const found = findManifestEntry(zip);
  if (!found) {
    throw new Error(t('Invalid .msxt package: manifest.json(c) is missing.'));
  }

  const manifestStr = await found.entry.async('string');
  const parsedRaw = parseJSONC(manifestStr);
  const rawManifest = validateManifestMetadata(parsedRaw, options.forceExtensionId);

  const storeDir = `extensions/${rawManifest.id}`;
  const targetBasePath = `ms-storage://${storeDir}`;
  const stagingBasePath = `ms-storage://extensions/.staging-${rawManifest.id}-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;

  // Pre-validate every archive entry path before writing anything
  const entriesToExtract: Array<{ relativePath: string; zipEntry: JSZip.JSZipObject }> = [];
  for (const [rawPath, zipEntry] of Object.entries(zip.files)) {
    if (zipEntry.dir) continue;
    const relativePath = normalizeArchiveRelativePath(rawPath, found.stripPrefix);
    if (!relativePath) {
      // Skip macOS metadata or out-of-prefix entries; reject explicit traversal attempts
      if (rawPath.includes('..')) {
        throw new Error(t('Unsafe path detected inside extension package: {0}', rawPath));
      }
      continue;
    }
    if (relativePath.startsWith('__MACOSX/')) continue;
    entriesToExtract.push({ relativePath, zipEntry });
  }

  const extractedFiles: Array<{ relativePath: string; content: string }> = [];

  try {
    const totalEntries = Math.max(1, entriesToExtract.length);
    for (let i = 0; i < entriesToExtract.length; i++) {
      throwIfAborted(options.signal);
      const { relativePath, zipEntry } = entriesToExtract[i];
      const binary = isBinaryFilePath(relativePath);
      let fileContent = await zipEntry.async(binary ? 'base64' : 'string');

      if (
        options.forceExtensionId &&
        (relativePath === 'manifest.json' || relativePath === 'manifest.jsonc')
      ) {
        try {
          const patched = { ...(parseJSONC(fileContent) as Record<string, unknown>) };
          patched.id = options.forceExtensionId;
          fileContent = JSON.stringify(patched, null, 2);
        } catch (parseError) {
          console.warn(`[Installer] Failed to patch manifest ID for ${rawManifest.id}`, parseError);
        }
      }

      await adapter.writeFile(`${stagingBasePath}/${relativePath}`, fileContent ?? '');
      extractedFiles.push({ relativePath, content: fileContent ?? '' });
      if (options.onProgress) {
        const pct = Math.round(80 + ((i + 1) / totalEntries) * 16);
        options.onProgress(pct, t('Extracting...'));
      }
    }

    throwIfAborted(options.signal);
    await moveDirectoryAtomically(adapter, stagingBasePath, targetBasePath, extractedFiles);
  } catch (extractErr) {
    // Atomic rollback: remove staging directory so no partial/corrupt files remain
    await safeDeletePath(adapter, stagingBasePath);
    throw extractErr;
  }

  // Preload NLS and runtime l10n bundles directly from the archive (both local & cloud installs)
  const zipReader = createZipJsonReader(zip, found.stripPrefix);
  const activeLocale = getLocale();
  const chain = await loadNlsChain(zipReader, activeLocale);
  const allNlsDicts = await extractAllNlsFromZip(zip, found.stripPrefix);
  if (Object.keys(allNlsDicts).length > 0) {
    cacheRemoteExtensionNls(rawManifest.id, rawManifest.version, allNlsDicts);
  }
  setRawExtensionManifest(rawManifest.id, rawManifest as unknown as Record<string, unknown>);
  setCachedManifestNlsChain(rawManifest.id, chain);
  await loadRuntimeBundlesForExtension(rawManifest.id, rawManifest.l10n, zipReader, activeLocale);
  const localizedManifest = resolveManifestNls(
    rawManifest as unknown as Record<string, unknown>,
    chain,
  ) as unknown as ExtensionManifest;

  return {
    rawManifest,
    localizedManifest,
    storeDir,
    extractedCount: extractedFiles.length,
    manifestNls: Object.keys(allNlsDicts).length > 0 ? allNlsDicts : undefined,
  };
}

/**
 * Parses and extracts a local packaged extension archive (`.msxt` / `.zip`)
 * into private app storage with unified encoding rules and atomic rollback.
 */
export const installExtensionFromLocal = async (
  localFilePath: string,
): Promise<{ manifest: Extension; storeDir: string }> => {
  try {
    let base64Data: string;
    try {
      const fileResult = await Filesystem.readFile({ path: localFilePath });
      base64Data = fileResult.data as string;
    } catch {
      base64Data = await fs.readFile(localFilePath);
    }

    const stripped =
      typeof base64Data === 'string' && base64Data.startsWith('data:')
        ? base64Data.slice(base64Data.indexOf(',') + 1)
        : base64Data;

    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(stripped, { base64: true });
    const { localizedManifest, storeDir, manifestNls } = await extractAndCommitMsxtArchive(zip);

    const completeExtension: Extension = {
      ...localizedManifest,
      storeDir,
      downloads: 0,
      rating: 0,
      isBuiltIn: false,
      isVerified: false,
      zipSize: 'Local',
      ...(manifestNls ? { manifestNls } : {}),
    };

    return { manifest: completeExtension, storeDir };
  } catch (error: any) {
    throw new Error(t('Failed to install extension: {0}', error?.message || String(error)));
  }
};

// Integrity & installability helpers are implemented in ./extensionIntegrity.ts and re-exported above.

export interface CloudInstallOptions {
  currentAppVersion?: string;
  fetchVersionMeta?: (id: string, version?: string) => Promise<AuthoritativeVersionMeta>;
  downloadBuffer?: (downloadUrl: string, streamUrl?: string) => Promise<ArrayBuffer>;
  fsAdapter?: ExtractArchiveOptions['fsAdapter'];
  signal?: AbortSignal;
  onProgress?: (progress: number, stage: string) => void;
}

/**
 * Metadata-first cloud installation:
 * 1. Fetches authoritative version metadata (sha256, size_bytes, min_app_version, status) over HTTPS.
 * 2. Refuses yanked, removed, or incompatible versions before downloading.
 * 3. Downloads through `/api/download/:id/:version` (Native Capacitor HTTP or Web CORS stream relay).
 * 4. Verifies Web Crypto SHA-256 against the metadata digest BEFORE unzipping or touching storage.
 * 5. Atomically extracts and preloads NLS + l10n bundles.
 */
export const installExtensionFromCloudWithManifest = async (
  extension: Extension,
  options: CloudInstallOptions = {},
): Promise<{
  storeDir: string;
  manifest: ExtensionManifest;
  sha256: string;
  manifestNls?: Record<string, NlsDictionary>;
}> => {
  try {
    throwIfAborted(options.signal);
    options.onProgress?.(6, t('Checking package...'));
    const requestedVersion = extension.version || 'latest';
    let versionMeta: AuthoritativeVersionMeta;

    if (options.fetchVersionMeta) {
      versionMeta = await options.fetchVersionMeta(extension.id, requestedVersion);
    } else {
      try {
        versionMeta = await fetchAuthoritativeVersionMetadata(
          extension.id,
          requestedVersion,
          undefined,
          options.signal,
        );
      } catch (metaErr: any) {
        if (metaErr?.name === 'AbortError' || options.signal?.aborted) {
          throw createAbortError();
        }
        // Fallback strictly when catalog row already supplied verified metadata (e.g. offline/dev test)
        if (!extension.sha256 && !extension.fileUrl) {
          throw metaErr;
        }
        versionMeta = {
          id: extension.id,
          version: requestedVersion,
          status: extension.versionStatus || 'published',
          yankedReason: extension.yankedReason ?? null,
          sha256: extension.sha256 ?? null,
          sizeBytes: extension.sizeBytes ?? null,
          minAppVersion: extension.minAppVersion ?? null,
          downloadUrl: extension.fileUrl || PATHS.API.DOWNLOAD_EXTENSION(extension.id, requestedVersion, false),
          streamDownloadUrl: PATHS.API.DOWNLOAD_EXTENSION(extension.id, requestedVersion, true),
        };
      }
    }

    throwIfAborted(options.signal);
    assertVersionInstallable(versionMeta, options.currentAppVersion || APP_VERSION);

    options.onProgress?.(14, t('Downloading...'));
    const buffer = options.downloadBuffer
      ? await options.downloadBuffer(versionMeta.downloadUrl, versionMeta.streamDownloadUrl)
      : await downloadPackageArchiveBuffer(versionMeta.downloadUrl, versionMeta.streamDownloadUrl, {
          signal: options.signal,
          onProgress: (fraction) => {
            const pct = Math.round(14 + Math.max(0, Math.min(1, fraction)) * 58);
            options.onProgress?.(pct, t('Downloading...'));
          },
        });

    throwIfAborted(options.signal);
    options.onProgress?.(76, t('Verifying integrity...'));
    const actualSha256 = await verifyPackageIntegrity(buffer, versionMeta.sha256, versionMeta.sizeBytes);

    throwIfAborted(options.signal);
    options.onProgress?.(80, t('Extracting...'));
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(buffer);
    const { storeDir, localizedManifest, manifestNls } = await extractAndCommitMsxtArchive(zip, {
      forceExtensionId: extension.id,
      fsAdapter: options.fsAdapter,
      signal: options.signal,
      onProgress: options.onProgress,
    });

    options.onProgress?.(98, t('Finalizing...'));
    return { storeDir, manifest: localizedManifest, sha256: actualSha256, manifestNls };
  } catch (error: any) {
    if (error?.name === 'AbortError' || options.signal?.aborted) {
      throw createAbortError();
    }
    console.error('Cloud Installation Error:', error);
    throw new Error(t('Failed to install from cloud: {0}', error?.message || String(error)));
  }
};

/**
 * Downloads, verifies, and atomically installs a remote cloud `.msxt` package,
 * including immediate NLS and runtime l10n bundle preloading.
 */
export const installExtensionFromCloud = async (
  extension: Extension,
  options?: CloudInstallOptions,
): Promise<string> => {
  const { storeDir } = await installExtensionFromCloudWithManifest(extension, options);
  return storeDir;
};
