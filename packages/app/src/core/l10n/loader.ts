// packages/app/src/core/l10n/loader.ts

import {
  getBaseLocale,
  normalizeLocaleTag,
  registerExternalLocaleMetadata,
  unregisterExternalLocaleMetadata,
  type LocalizationRegistration,
} from './locales';

type BundleData = Record<string, string>;
type LocaleLoader = () => Promise<{ default: BundleData } | BundleData>;

const LAZY_LOCALE_LOADERS: Record<string, LocaleLoader> = {
  ar: () => import('./locales/ar.json'),
  bn: () => import('./locales/bn.json'),
  de: () => import('./locales/de.json'),
  es: () => import('./locales/es.json'),
  fr: () => import('./locales/fr.json'),
  hi: () => import('./locales/hi.json'),
  id: () => import('./locales/id.json'),
  it: () => import('./locales/it.json'),
  ja: () => import('./locales/ja.json'),
  ko: () => import('./locales/ko.json'),
  pl: () => import('./locales/pl.json'),
  'pt-BR': () => import('./locales/pt-BR.json'),
  ru: () => import('./locales/ru.json'),
  tr: () => import('./locales/tr.json'),
  ur: () => import('./locales/ur.json'),
  vi: () => import('./locales/vi.json'),
  'zh-CN': () => import('./locales/zh-CN.json'),
  'zh-TW': () => import('./locales/zh-TW.json'),
};

const CORE_BUNDLE_CACHE = new Map<string, BundleData>();
const PENDING_LOADS = new Map<string, Promise<BundleData>>();

interface PackRegistrationRecord {
  sourceId: string;
  languageId: string;
  coreBundle: BundleData;
  extensionBundles: Map<string, BundleData>;
}

const packRecordsBySource = new Map<string, PackRegistrationRecord[]>();

function unwrapJsonModule(mod: { default: BundleData } | BundleData): BundleData {
  if (mod && typeof mod === 'object' && 'default' in mod && typeof mod.default === 'object' && mod.default !== null) {
    return mod.default as BundleData;
  }
  return (mod as BundleData) || {};
}

function findLoaderKey(locale: string): string | null {
  const norm = normalizeLocaleTag(locale);
  if (LAZY_LOCALE_LOADERS[norm]) return norm;
  const lower = norm.toLowerCase();
  for (const key of Object.keys(LAZY_LOCALE_LOADERS)) {
    if (key.toLowerCase() === lower) return key;
  }
  return null;
}

export async function loadCoreLocaleBundle(locale: string): Promise<BundleData> {
  const norm = normalizeLocaleTag(locale);
  if (norm === 'en' || norm === 'auto') {
    return {};
  }

  const cacheKey = norm.toLowerCase();
  const cached = CORE_BUNDLE_CACHE.get(cacheKey);
  if (cached) {
    return cached;
  }

  const inflight = PENDING_LOADS.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const loaderKey = findLoaderKey(norm);
  if (!loaderKey) {
    const base = getBaseLocale(norm);
    if (base && base !== norm) {
      return loadCoreLocaleBundle(base);
    }
    CORE_BUNDLE_CACHE.set(cacheKey, {});
    return {};
  }

  const promise = LAZY_LOCALE_LOADERS[loaderKey]!()
    .then((mod) => {
      const data = unwrapJsonModule(mod);
      CORE_BUNDLE_CACHE.set(cacheKey, data);
      CORE_BUNDLE_CACHE.set(loaderKey.toLowerCase(), data);
      return data;
    })
    .catch((err) => {
      console.warn(`[l10n] Failed to lazy-load locale bundle "${loaderKey}":`, err);
      return {};
    })
    .finally(() => {
      PENDING_LOADS.delete(cacheKey);
    });

  PENDING_LOADS.set(cacheKey, promise);
  return promise;
}

export function getMergedCoreBundleSync(locale: string): BundleData {
  const norm = normalizeLocaleTag(locale);
  const lower = norm.toLowerCase();
  const baseLower = getBaseLocale(norm).toLowerCase();

  const merged: BundleData = {};

  if (baseLower !== 'en' && baseLower !== lower) {
    Object.assign(merged, CORE_BUNDLE_CACHE.get(baseLower) || {});
  }
  if (lower !== 'en') {
    Object.assign(merged, CORE_BUNDLE_CACHE.get(lower) || {});
  }

  // Layer installed language pack overrides (base first, then exact tag)
  for (const list of packRecordsBySource.values()) {
    for (const rec of list) {
      const recLang = rec.languageId.toLowerCase();
      if (recLang === baseLower && recLang !== lower) {
        Object.assign(merged, rec.coreBundle);
      }
    }
  }
  for (const list of packRecordsBySource.values()) {
    for (const rec of list) {
      const recLang = rec.languageId.toLowerCase();
      if (recLang === lower) {
        Object.assign(merged, rec.coreBundle);
      }
    }
  }

  return merged;
}

export function getLanguagePackExtensionBundle(
  extensionId: string,
  locale: string,
): BundleData {
  const norm = normalizeLocaleTag(locale);
  const lower = norm.toLowerCase();
  const baseLower = getBaseLocale(norm).toLowerCase();
  const merged: BundleData = {};

  for (const list of packRecordsBySource.values()) {
    for (const rec of list) {
      const recLang = rec.languageId.toLowerCase();
      if (recLang === baseLower && recLang !== lower) {
        const extBundle = rec.extensionBundles.get(extensionId);
        if (extBundle) Object.assign(merged, extBundle);
      }
    }
  }
  for (const list of packRecordsBySource.values()) {
    for (const rec of list) {
      const recLang = rec.languageId.toLowerCase();
      if (recLang === lower) {
        const extBundle = rec.extensionBundles.get(extensionId);
        if (extBundle) Object.assign(merged, extBundle);
      }
    }
  }

  return merged;
}

export function registerLocalizationBundle(reg: LocalizationRegistration): void {
  const langId = normalizeLocaleTag(reg.languageId);
  if (langId === 'auto') return;

  registerExternalLocaleMetadata({
    id: langId,
    englishName: reg.languageName || langId,
    nativeName: reg.localizedLanguageName || reg.languageName || langId,
  });

  const coreBundle: BundleData = {};
  const extensionBundles = new Map<string, BundleData>();

  for (const tr of reg.translations) {
    if (!tr || !tr.bundle) continue;
    if (tr.id === 'core' || tr.id === 'workbench' || tr.id === 'vscode' || tr.id === 'mscode') {
      Object.assign(coreBundle, tr.bundle);
    } else {
      const existing = extensionBundles.get(tr.id) || {};
      extensionBundles.set(tr.id, { ...existing, ...tr.bundle });
    }
  }

  const list = packRecordsBySource.get(reg.sourceId) || [];
  const next = list.filter((item) => item.languageId.toLowerCase() !== langId.toLowerCase());
  next.push({ sourceId: reg.sourceId, languageId: langId, coreBundle, extensionBundles });
  packRecordsBySource.set(reg.sourceId, next);
}

export function unregisterLocalizationSource(sourceId: string): void {
  const prev = packRecordsBySource.get(sourceId);
  if (!prev) return;
  packRecordsBySource.delete(sourceId);

  for (const rec of prev) {
    const langLower = rec.languageId.toLowerCase();
    const stillUsed = Array.from(packRecordsBySource.values()).some((items) =>
      items.some((item) => item.languageId.toLowerCase() === langLower),
    );
    if (!stillUsed) {
      unregisterExternalLocaleMetadata(rec.languageId);
    }
  }
}

export function registerCoreBundleForTest(locale: string, bundle: BundleData): void {
  const norm = normalizeLocaleTag(locale);
  CORE_BUNDLE_CACHE.set(norm.toLowerCase(), { ...bundle });
}

export function clearLoaderCachesForTest(): void {
  CORE_BUNDLE_CACHE.clear();
  PENDING_LOADS.clear();
  for (const sourceId of Array.from(packRecordsBySource.keys())) {
    unregisterLocalizationSource(sourceId);
  }
}
