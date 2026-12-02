// packages/app/src/core/l10n/locales.ts

export interface LocaleDescriptor {
  id: string;
  englishName: string;
  nativeName: string;
  rtl?: boolean;
}

export interface LocalizationTranslationRef {
  id: string;
  path: string;
}

export interface LocalizationRegistration {
  sourceId: string;
  languageId: string;
  languageName?: string;
  localizedLanguageName?: string;
  translations: Array<{
    id: string;
    bundle: Record<string, string>;
  }>;
}

export const RTL_BASE_LANGUAGES = new Set([
  'ar',
  'arc',
  'dv',
  'fa',
  'ha',
  'he',
  'iw',
  'khw',
  'ks',
  'ku',
  'ps',
  'sd',
  'ug',
  'ur',
  'yi',
]);

export const BUILTIN_LOCALES: readonly LocaleDescriptor[] = [
  { id: 'en', englishName: 'English', nativeName: 'English' },
  { id: 'bn', englishName: 'Bengali', nativeName: 'বাংলা' },
  { id: 'hi', englishName: 'Hindi', nativeName: 'हिन्दी' },
  { id: 'fr', englishName: 'French', nativeName: 'Français' },
  { id: 'ru', englishName: 'Russian', nativeName: 'Русский' },
  { id: 'ar', englishName: 'Arabic', nativeName: 'العربية', rtl: true },
  { id: 'zh-CN', englishName: 'Chinese (Simplified)', nativeName: '简体中文' },
  { id: 'zh-TW', englishName: 'Chinese (Traditional)', nativeName: '繁體中文' },
  { id: 'ja', englishName: 'Japanese', nativeName: '日本語' },
  { id: 'es', englishName: 'Spanish', nativeName: 'Español' },
  { id: 'de', englishName: 'German', nativeName: 'Deutsch' },
  { id: 'pt-BR', englishName: 'Portuguese (Brazil)', nativeName: 'Português (Brasil)' },
  { id: 'ko', englishName: 'Korean', nativeName: '한국어' },
  { id: 'it', englishName: 'Italian', nativeName: 'Italiano' },
  { id: 'id', englishName: 'Indonesian', nativeName: 'Bahasa Indonesia' },
  { id: 'tr', englishName: 'Turkish', nativeName: 'Türkçe' },
  { id: 'vi', englishName: 'Vietnamese', nativeName: 'Tiếng Việt' },
  { id: 'pl', englishName: 'Polish', nativeName: 'Polski' },
  { id: 'ur', englishName: 'Urdu', nativeName: 'اردو', rtl: true },
] as const;

const BUILTIN_LOCALE_IDS = new Map<string, LocaleDescriptor>(
  BUILTIN_LOCALES.map((loc) => [loc.id.toLowerCase(), loc]),
);

const externalLocaleMetadata = new Map<string, LocaleDescriptor>();

export function normalizeLocaleTag(tag?: string | null): string {
  if (!tag) return 'en';
  const trimmed = tag.trim().replace(/_/g, '-');
  if (!trimmed || trimmed.toLowerCase() === 'auto') return 'auto';
  const parts = trimmed.split('-').filter(Boolean);
  if (parts.length === 0) return 'en';
  const [lang, ...rest] = parts;
  const formattedRest = rest.map((part) => {
    if (part.length === 2) return part.toUpperCase();
    if (part.length === 4) {
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    }
    return part.toLowerCase();
  });
  return [lang!.toLowerCase(), ...formattedRest].join('-');
}

export function getBaseLocale(locale: string): string {
  const norm = normalizeLocaleTag(locale);
  if (norm === 'auto') return 'auto';
  const dash = norm.indexOf('-');
  return dash >= 0 ? norm.slice(0, dash) : norm;
}

export function isRtlLocale(locale: string): boolean {
  const norm = normalizeLocaleTag(locale);
  const builtin = BUILTIN_LOCALE_IDS.get(norm.toLowerCase());
  if (builtin?.rtl) return true;
  const ext = externalLocaleMetadata.get(norm.toLowerCase());
  if (ext?.rtl) return true;
  return RTL_BASE_LANGUAGES.has(getBaseLocale(norm).toLowerCase());
}

export function detectDeviceLocale(): string {
  if (typeof navigator !== 'undefined') {
    const raw =
      (Array.isArray(navigator.languages) && navigator.languages[0]) ||
      navigator.language;
    if (raw) return normalizeLocaleTag(raw);
  }
  return 'en';
}

export function registerExternalLocaleMetadata(desc: LocaleDescriptor): void {
  const id = normalizeLocaleTag(desc.id);
  if (id === 'auto') return;
  externalLocaleMetadata.set(id.toLowerCase(), {
    ...desc,
    id,
    rtl: desc.rtl ?? RTL_BASE_LANGUAGES.has(getBaseLocale(id).toLowerCase()),
  });
}

export function unregisterExternalLocaleMetadata(id: string): void {
  externalLocaleMetadata.delete(normalizeLocaleTag(id).toLowerCase());
}

export function resolveSupportedLocale(requested?: string | null): string {
  let candidate = normalizeLocaleTag(requested || 'auto');
  if (candidate === 'auto') {
    candidate = detectDeviceLocale();
  }

  const lower = candidate.toLowerCase();

  // Exact built-in or external pack match
  const exactBuiltin = BUILTIN_LOCALE_IDS.get(lower);
  if (exactBuiltin) return exactBuiltin.id;
  const exactExt = externalLocaleMetadata.get(lower);
  if (exactExt) return exactExt.id;

  // Regional Chinese heuristics (zh-HK/zh-MO/zh-Hant -> zh-TW; zh/zh-SG/zh-Hans -> zh-CN)
  if (lower.startsWith('zh')) {
    if (lower.includes('tw') || lower.includes('hk') || lower.includes('mo') || lower.includes('hant')) {
      return 'zh-TW';
    }
    return 'zh-CN';
  }

  // Base language match (e.g. bn-BD -> bn, pt-PT -> pt-BR)
  const base = getBaseLocale(candidate).toLowerCase();
  const baseBuiltin = BUILTIN_LOCALE_IDS.get(base);
  if (baseBuiltin) return baseBuiltin.id;
  const baseExt = externalLocaleMetadata.get(base);
  if (baseExt) return baseExt.id;

  for (const desc of BUILTIN_LOCALES) {
    if (getBaseLocale(desc.id).toLowerCase() === base) {
      return desc.id;
    }
  }
  for (const desc of externalLocaleMetadata.values()) {
    if (getBaseLocale(desc.id).toLowerCase() === base) {
      return desc.id;
    }
  }

  return 'en';
}

export function getAvailableLocales(): LocaleDescriptor[] {
  const merged = new Map<string, LocaleDescriptor>();
  for (const loc of BUILTIN_LOCALES) {
    merged.set(loc.id.toLowerCase(), loc);
  }
  for (const [key, loc] of externalLocaleMetadata.entries()) {
    const prev = merged.get(key);
    merged.set(key, prev ? { ...prev, ...loc } : loc);
  }
  return Array.from(merged.values());
}

export function getAvailableLocaleOptions(): Array<{
  value: string;
  label: string;
  englishName: string;
  nativeName: string;
}> {
  const list = getAvailableLocales();
  return [
    {
      value: 'auto',
      label: 'Auto (System Language)',
      englishName: 'Auto (System Language)',
      nativeName: 'Auto',
    },
    ...list.map((loc) => ({
      value: loc.id,
      label:
        loc.nativeName === loc.englishName
          ? loc.nativeName
          : `${loc.nativeName} — ${loc.englishName}`,
      englishName: loc.englishName,
      nativeName: loc.nativeName,
    })),
  ];
}
