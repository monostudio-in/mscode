// src/core/constants/paths.ts

/**
 * ⚠️ NOTE: This central registry file has been drafted but is NOT YET YOKED / USED
 * anywhere in the application. Integrate this whenever refactoring hardcoded paths.
 */

/**
 * Matrix Studio Path & URL Central Registry
 * Centralizes all application paths and URL generation.
 * Modifying values here will update path routing across the entire application,
 * making future production migrations or remote server setups seamless.
 */

const IS_PROD = import.meta.env.PROD;
const APP_ORIGIN = typeof window !== 'undefined' ? window.location.origin : '';
const MARKETPLACE_BASE_URL = (
  (import.meta as any).env?.VITE_MARKETPLACE_API_URL || 'https://monostudio-code.vercel.app'
).replace(/\/+$/, '');

export const APP_VERSION = '1.0.0';

export const PATHS = {
  APP_ORIGIN,
  APP_VERSION,
  MARKETPLACE_BASE_URL,

  // ─── Local Development vs Production Paths ─────────────────────────────────
  EXT_DEV_STORE_PREFIX: '/src/local/extensions/store',
  EXT_PROD_STORE_PREFIX: '/public/extensions/installed',

  getExtensionBaseUrl(storeDir: string, extId?: string): string {
    const prefix = IS_PROD ? this.EXT_PROD_STORE_PREFIX : this.EXT_DEV_STORE_PREFIX;
    const folder = IS_PROD && extId ? extId : storeDir;
    return `${APP_ORIGIN}${prefix}/${folder}/`;
  },

  getExtensionAssetUrl(storeDir: string, assetPath: string, extId?: string): string {
    const baseUrl = this.getExtensionBaseUrl(storeDir, extId);
    return `${baseUrl}${assetPath.replace(/^\//, '')}`;
  },

  // ─── Unified Extensions Marketplace API & Store URLs ───────────────────────
  API: {
    BASE_URL: MARKETPLACE_BASE_URL,
    STORE_BASE_URL: `${MARKETPLACE_BASE_URL}/store`,
    STORE_ITEM: (id: string) => `${MARKETPLACE_BASE_URL}/store/item?id=${encodeURIComponent(id)}`,
    VERSION_METADATA: (id: string, version: string = 'latest') =>
      `${MARKETPLACE_BASE_URL}/api/versions/${encodeURIComponent(id)}/${encodeURIComponent(version)}`,
    DOWNLOAD_EXTENSION: (id: string, version: string = 'latest', stream = false) =>
      `${MARKETPLACE_BASE_URL}/api/download/${encodeURIComponent(id)}/${encodeURIComponent(version)}${stream ? '?stream=1' : ''}`,
    HEALTH: `${MARKETPLACE_BASE_URL}/api/health`,
  },
};
