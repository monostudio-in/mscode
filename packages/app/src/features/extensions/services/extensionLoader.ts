// src/features/extensions/services/extensionLoader.ts
import { fs } from '@/core/fileSystem';
import { toIconDataUri } from '@/core/fileSystem/assetEncoding';
import { getLocale } from '@/core/l10n';
import { parseJSONC } from '@/utils/jsoncUtils';
import {
  isBuiltinStoreDir,
  loadBuiltinJson,
  loadBuiltinIcon,
} from '../builtin/builtinExtensions';
import {
  buildNlsChainFromMap,
  getCachedRemoteExtensionNls,
  hasAnyNlsEntries,
  loadNlsChain,
  resolveManifestNls,
  setCachedManifestNlsChain,
  setRawExtensionManifest,
} from './extensionNls';

/**
 * Normalizes an extension `storeDir` / `installedFrom` path across legacy and modern formats:
 * - Preserves `builtin://...`, absolute filesystem paths (`/...`), and `file://...` URIs.
 * - Strips redundant `ms-storage://` schemes and legacy `store/` prefixes (e.g. `store/extensions/foo` -> `extensions/foo`).
 */
export function normalizeExtensionStoreDir(storeDir: string | undefined | null): string {
  if (!storeDir) return '';
  const trimmed = storeDir.trim();
  if (!trimmed) return '';

  if (isBuiltinStoreDir(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('file://')) {
    return trimmed.replace(/\/+$/, '') || trimmed;
  }

  let clean = trimmed.replace(/^ms-storage:\/\/\/?/, '');
  while (clean.startsWith('store/')) {
    clean = clean.slice('store/'.length);
  }
  return clean.replace(/^\/+/, '').replace(/\/+$/, '');
}

/**
 * Resolves a storage path for an extension directory or a relative file inside it.
 */
export function resolveExtensionStoragePath(storeDir: string, relativePath?: string): string {
  const normalized = normalizeExtensionStoreDir(storeDir);
  const cleanRel = relativePath ? relativePath.replace(/^\.\//, '').replace(/^\/+/, '') : '';

  if (isBuiltinStoreDir(normalized)) {
    return cleanRel ? `${normalized}/${cleanRel}` : normalized;
  }

  const base =
    normalized.startsWith('/') || normalized.startsWith('file://')
      ? normalized
      : `ms-storage://${normalized}`;

  return cleanRel ? `${base}/${cleanRel}` : base;
}

export const loadExtensionJsonSafely = async (storeDir: string, fileName: string) => {
  const normalizedDir = normalizeExtensionStoreDir(storeDir);
  if (isBuiltinStoreDir(normalizedDir)) {
    const data = loadBuiltinJson(normalizedDir, fileName);
    if (data !== undefined) return data;
    throw new Error(`Built-in asset not found: ${fileName} in ${normalizedDir}`);
  }

  const targetPath = resolveExtensionStoragePath(normalizedDir, fileName);

  try {
    const fileContent = await fs.readFile(targetPath);

    if (!fileContent || fileContent.trim() === '') {
      throw new Error(`Empty file: ${fileName}`);
    }

    return parseJSONC(fileContent);
  } catch (error: any) {
    console.error(`❌ [ExtensionLoader] Failed to load '${fileName}' from '${normalizedDir}'`);
    throw error;
  }
};

/**
 * Silent JSON/JSONC loader returning `null` when an optional localization file is absent.
 */
export const tryLoadExtensionJson = async (
  storeDir: string,
  fileName: string,
): Promise<Record<string, unknown> | null> => {
  const normalizedDir = normalizeExtensionStoreDir(storeDir);
  const cleanName = fileName.replace(/^\.\//, '').replace(/^\/+/, '');
  if (isBuiltinStoreDir(normalizedDir)) {
    const data = loadBuiltinJson(normalizedDir, cleanName);
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  }

  const targetPath = resolveExtensionStoragePath(normalizedDir, cleanName);

  try {
    const fileContent = await fs.readFile(targetPath);
    if (!fileContent || fileContent.trim() === '') return null;
    const parsed = parseJSONC(fileContent);
    if (!parsed || typeof parsed !== 'object' || Object.keys(parsed).length === 0) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
};

/**
 * Loads an extension icon from storage safely as a display-ready URI (data URI or bundled URL).
 * Handles UTF-8 SVG markup and Base64 raster icons identically without corrupting binary payloads.
 */
export const loadExtensionIconSafely = async (storeDir: string, iconPath: string): Promise<string> => {
  if (!iconPath) return '';

  if (iconPath.startsWith('data:') || /^https?:\/\//i.test(iconPath)) {
    return iconPath;
  }

  const normalizedDir = normalizeExtensionStoreDir(storeDir);
  if (isBuiltinStoreDir(normalizedDir)) {
    return loadBuiltinIcon(normalizedDir) || iconPath;
  }

  const cleanIconPath = iconPath.replace(/^\.\//, '').replace(/^\/+/, '');
  const targetPath = resolveExtensionStoragePath(normalizedDir, cleanIconPath);

  try {
    const fileData = await fs.readFile(targetPath);
    if (!fileData) return '/assets/default-extension-icon.png';
    return toIconDataUri(cleanIconPath, fileData);
  } catch (error) {
    console.error(`❌ [ExtensionLoader] Failed to load icon: '${targetPath}'`, error);
    return '/assets/default-extension-icon.png';
  }
};

function assertValidManifestPayload(data: unknown, storeDir: string): Record<string, any> {
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    (!('id' in data) && !('name' in data) && !('version' in data))
  ) {
    throw new Error(`Invalid or empty manifest in '${storeDir}'`);
  }
  return data as Record<string, any>;
}

export const loadRawManifestSafely = async (storeDir: string) => {
  if (isBuiltinStoreDir(storeDir)) {
    const dataJsonc = loadBuiltinJson(storeDir, 'manifest.jsonc');
    if (dataJsonc !== undefined) return dataJsonc;
    const data = loadBuiltinJson(storeDir, 'manifest.json');
    if (data !== undefined) return data;
  }
  try {
    return assertValidManifestPayload(
      await loadExtensionJsonSafely(storeDir, 'manifest.jsonc'),
      storeDir,
    );
  } catch {
    return assertValidManifestPayload(
      await loadExtensionJsonSafely(storeDir, 'manifest.json'),
      storeDir,
    );
  }
};

/**
 * Manifest Loader
 * Resolves the manifest file (`manifest.jsonc` or `manifest.json`) and interpolates
 * `%key%` placeholders from `manifest.nls(.<locale>).json(c)` for the active locale.
 */
export const loadManifestSafely = async (
  storeDir: string,
  options?: { raw?: boolean; locale?: string },
) => {
  const rawManifest = await loadRawManifestSafely(storeDir);
  if (!rawManifest || typeof rawManifest !== 'object' || options?.raw) {
    return rawManifest;
  }

  const extId = typeof rawManifest.id === 'string' ? rawManifest.id : '';
  const extVer = typeof rawManifest.version === 'string' ? rawManifest.version : undefined;
  if (extId) {
    setRawExtensionManifest(extId, rawManifest);
  }

  const activeLocale = options?.locale || getLocale();
  let chain = await loadNlsChain(
    (fileName) => tryLoadExtensionJson(storeDir, fileName),
    activeLocale,
  );

  // Fallback to cached remote/archive NLS dictionaries when local NLS files are absent
  if (!hasAnyNlsEntries(chain) && extId) {
    const cachedRemoteNls = getCachedRemoteExtensionNls(extId, extVer);
    if (cachedRemoteNls) {
      const remoteChain = buildNlsChainFromMap(cachedRemoteNls, activeLocale);
      if (hasAnyNlsEntries(remoteChain)) {
        chain = remoteChain;
      }
    }
  }

  if (extId) {
    setCachedManifestNlsChain(extId, chain);
  }

  return resolveManifestNls(rawManifest, chain);
};
