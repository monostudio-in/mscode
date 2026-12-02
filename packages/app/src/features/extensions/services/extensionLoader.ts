// src/features/extensions/services/extensionLoader.ts
import { fs } from '@/core/fileSystem';
import { getLocale } from '@/core/l10n';
import { parseJSONC } from '@/utils/jsoncUtils';
import {
  isBuiltinStoreDir,
  loadBuiltinJson,
  loadBuiltinIcon,
} from '../builtin/builtinExtensions';
import {
  loadNlsChain,
  resolveManifestNls,
  setCachedManifestNlsChain,
  setRawExtensionManifest,
} from './extensionNls';

export const loadExtensionJsonSafely = async (storeDir: string, fileName: string) => {
  if (isBuiltinStoreDir(storeDir)) {
    const data = loadBuiltinJson(storeDir, fileName);
    if (data !== undefined) return data;
    throw new Error(`Built-in asset not found: ${fileName} in ${storeDir}`);
  }

  const targetPath = (storeDir.startsWith('/') || storeDir.startsWith('file://'))
    ? `${storeDir}/${fileName}`
    : `ms-storage://${storeDir}/${fileName}`;

  try {
    const fileContent = await fs.readFile(targetPath);

    if (!fileContent || fileContent.trim() === '') {
      throw new Error(`Empty file: ${fileName}`);
    }

    return parseJSONC(fileContent);
  } catch (error: any) {
    console.error(`❌ [ExtensionLoader] Failed to load '${fileName}' from '${storeDir}'`);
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
  const cleanName = fileName.replace(/^\.\//, '').replace(/^\/+/, '');
  if (isBuiltinStoreDir(storeDir)) {
    const data = loadBuiltinJson(storeDir, cleanName);
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  }

  const targetPath = (storeDir.startsWith('/') || storeDir.startsWith('file://'))
    ? `${storeDir}/${cleanName}`
    : `ms-storage://${storeDir}/${cleanName}`;

  try {
    const fileContent = await fs.readFile(targetPath);
    if (!fileContent || fileContent.trim() === '') return null;
    const parsed = parseJSONC(fileContent);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/**
 * Loads an image from the virtual file system safely as a Blob URL (or bundled URL for built-ins).
 */
export const loadExtensionIconSafely = async (storeDir: string, iconPath: string): Promise<string> => {
  if (!iconPath) return '';

  if (isBuiltinStoreDir(storeDir)) {
    return loadBuiltinIcon(storeDir) || iconPath;
  }

  const targetPath = (storeDir.startsWith('/') || storeDir.startsWith('file://'))
    ? `${storeDir}/${iconPath}`
    : `ms-storage://${storeDir}/${iconPath}`;

  try {
    const fileData = await fs.readFile(targetPath);

    const ext = iconPath.split('.').pop()?.toLowerCase();
    const mimeType = ext === 'svg' ? 'image/svg+xml' : `image/${ext || 'png'}`;

    const blob = new Blob([fileData], { type: mimeType });

    return URL.createObjectURL(blob);
  } catch (error) {
    console.error(`❌ [ExtensionLoader] Failed to load icon: '${targetPath}'`, error);
    return '/assets/default-extension-icon.png';
  }
};

export const loadRawManifestSafely = async (storeDir: string) => {
  if (isBuiltinStoreDir(storeDir)) {
    const dataJsonc = loadBuiltinJson(storeDir, 'manifest.jsonc');
    if (dataJsonc !== undefined) return dataJsonc;
    const data = loadBuiltinJson(storeDir, 'manifest.json');
    if (data !== undefined) return data;
  }
  try {
    return await loadExtensionJsonSafely(storeDir, 'manifest.jsonc');
  } catch {
    return await loadExtensionJsonSafely(storeDir, 'manifest.json');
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
  if (extId) {
    setRawExtensionManifest(extId, rawManifest);
  }

  const activeLocale = options?.locale || getLocale();
  const chain = await loadNlsChain(
    (fileName) => tryLoadExtensionJson(storeDir, fileName),
    activeLocale,
  );
  if (extId) {
    setCachedManifestNlsChain(extId, chain);
  }

  return resolveManifestNls(rawManifest, chain);
};