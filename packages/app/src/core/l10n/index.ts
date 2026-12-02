// packages/app/src/core/l10n/index.ts

export {
  t,
  tn,
  setLocale,
  getLocale,
  getLocaleSetting,
  isRtl,
  useLocale,
  onDidChangeLocale,
  formatMessage,
  formatDate,
  formatTime,
  formatDateTime,
  formatNumber,
  applyDocumentDirection,
  registerLocalizationContribution,
  unregisterLocalizationContribution,
  refreshCurrentLocaleBundles,
  setLocaleForTestSync,
  resetL10nForTest,
  type L10nDescriptor,
  type L10nMessage,
} from './l10n';

export {
  BUILTIN_LOCALES,
  RTL_BASE_LANGUAGES,
  normalizeLocaleTag,
  getBaseLocale,
  isRtlLocale,
  detectDeviceLocale,
  resolveSupportedLocale,
  getAvailableLocales,
  getAvailableLocaleOptions,
  type LocaleDescriptor,
  type LocalizationRegistration,
  type LocalizationTranslationRef,
} from './locales';

export {
  loadCoreLocaleBundle,
  getLanguagePackExtensionBundle,
  registerCoreBundleForTest,
} from './loader';

export { selectPluralCategory, resolvePluralTemplate } from './plural';
export { useL10nStore } from './l10nStore';
