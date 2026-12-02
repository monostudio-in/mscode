// packages/app/src/core/l10n/l10n.ts

import {
  getAvailableLocaleOptions,
  getBaseLocale,
  isRtlLocale,
  normalizeLocaleTag,
  resolveSupportedLocale,
  type LocalizationRegistration,
} from './locales';
import {
  clearLoaderCachesForTest,
  getMergedCoreBundleSync,
  loadCoreLocaleBundle,
  registerCoreBundleForTest,
  registerLocalizationBundle,
  unregisterLocalizationSource,
} from './loader';
import { resolvePluralTemplate } from './plural';
import { useL10nStore } from './l10nStore';

export interface L10nDescriptor {
  key: string;
  message: string;
  comment?: string;
}

export type L10nMessage = string | L10nDescriptor;

type LocaleChangeListener = (locale: string) => void;

const listeners = new Set<LocaleChangeListener>();

let currentSetting = 'auto';
let currentLocale = 'en';
let currentBundle: Record<string, string> = {};
let activeSetLocaleSeq = 0;

function syncBundleFromCache(): void {
  currentBundle = getMergedCoreBundleSync(currentLocale);
}

export function applyDocumentDirection(locale: string): boolean {
  const rtl = isRtlLocale(locale);
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute('dir', rtl ? 'rtl' : 'ltr');
    document.documentElement.setAttribute('lang', locale);
    document.documentElement.dataset.locale = locale;
  }
  return rtl;
}

function notifyLocaleChanged(): void {
  const rtl = applyDocumentDirection(currentLocale);
  useL10nStore.setState((s) => ({
    localeSetting: currentSetting,
    locale: currentLocale,
    isRtl: rtl,
    version: s.version + 1,
  }));
  for (const listener of Array.from(listeners)) {
    try {
      listener(currentLocale);
    } catch (err) {
      console.error('[l10n] onDidChangeLocale listener failed:', err);
    }
  }
}

export function formatMessage(template: string, args: unknown[]): string {
  if (!args || args.length === 0) return template;

  // Single object argument supports named placeholders like `Hello {name}`
  if (
    args.length === 1 &&
    args[0] !== null &&
    typeof args[0] === 'object' &&
    !Array.isArray(args[0])
  ) {
    const map = args[0] as Record<string, unknown>;
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
      if (Object.prototype.hasOwnProperty.call(map, key) && map[key] !== undefined) {
        return String(map[key]);
      }
      const numIdx = Number(key);
      if (Number.isInteger(numIdx) && numIdx === 0 && map['0'] !== undefined) {
        return String(map['0']);
      }
      return match;
    });
  }

  // Indexed `{0}`, `{1}`, ...
  return template.replace(/\{(\d+)\}/g, (match, indexStr: string) => {
    const idx = Number(indexStr);
    if (idx >= 0 && idx < args.length && args[idx] !== undefined) {
      return String(args[idx]);
    }
    return match;
  });
}

function lookupTemplate(message: L10nMessage, bundle: Record<string, string>): string {
  if (typeof message === 'string') {
    const translated = bundle[message];
    return typeof translated === 'string' && translated.length > 0 ? translated : message;
  }

  const byKey = bundle[message.key];
  if (typeof byKey === 'string' && byKey.length > 0) return byKey;

  const byMessage = bundle[message.message];
  if (typeof byMessage === 'string' && byMessage.length > 0) return byMessage;

  return message.message;
}

/**
 * Translates a message into the active human language.
 *
 * Examples:
 * - `t('Save All')`
 * - `t('Saved {0} files', count)`
 * - `t('Hello {name}', { name })`
 * - `t({ key: 'workbench.saveAll', message: 'Save All' })`
 */
export function t(message: L10nMessage, ...args: unknown[]): string {
  const template = lookupTemplate(message, currentBundle);
  return formatMessage(template, args);
}

/**
 * Plural-aware translation powered by Intl.PluralRules.
 * Example: `tn('{0} file', '{0} files', count)`
 */
export function tn(
  singular: string,
  plural: string,
  count: number,
  ...args: unknown[]
): string {
  const template = resolvePluralTemplate(
    singular,
    plural,
    count,
    currentLocale,
    currentBundle,
  );
  const effectiveArgs = args.length > 0 ? args : [count];
  return formatMessage(template, effectiveArgs);
}

/**
 * Switches active locale setting (`"auto"` or BCP-47 tag), lazy-loads bundle,
 * updates `<html dir lang>` and Zustand store, and fires `onDidChangeLocale`.
 */
export async function setLocale(requestedLocale: string = 'auto'): Promise<string> {
  const seq = ++activeSetLocaleSeq;
  currentSetting = normalizeLocaleTag(requestedLocale || 'auto');
  const resolved = resolveSupportedLocale(currentSetting);

  // Lazy-load base and exact bundles only when needed
  const base = getBaseLocale(resolved);
  if (base !== 'en' && base !== resolved.toLowerCase()) {
    await loadCoreLocaleBundle(base);
  }
  await loadCoreLocaleBundle(resolved);

  // Guard against stale overlapping async setLocale calls
  if (seq !== activeSetLocaleSeq) {
    return currentLocale;
  }

  currentLocale = resolved;
  syncBundleFromCache();
  notifyLocaleChanged();
  return currentLocale;
}

export function refreshCurrentLocaleBundles(): void {
  syncBundleFromCache();
  notifyLocaleChanged();
}

export function registerLocalizationContribution(
  reg: LocalizationRegistration,
  silent = false,
): void {
  registerLocalizationBundle(reg);
  if (
    reg.languageId.toLowerCase() === currentLocale.toLowerCase() ||
    getBaseLocale(reg.languageId).toLowerCase() === getBaseLocale(currentLocale).toLowerCase()
  ) {
    syncBundleFromCache();
  }
  if (!silent) {
    notifyLocaleChanged();
  }
}

export function unregisterLocalizationContribution(sourceId: string, silent = false): void {
  unregisterLocalizationSource(sourceId);
  syncBundleFromCache();
  if (!silent) {
    notifyLocaleChanged();
  }
}

export function getLocale(): string {
  return currentLocale;
}

export function getLocaleSetting(): string {
  return currentSetting;
}

export function isRtl(): boolean {
  return isRtlLocale(currentLocale);
}

export function onDidChangeLocale(listener: LocaleChangeListener): { dispose: () => void } {
  listeners.add(listener);
  return {
    dispose: () => {
      listeners.delete(listener);
    },
  };
}

export function useLocale(): string {
  return useL10nStore((s) => `${s.locale}:${s.version}`);
}

export function formatDate(
  value: Date | number | string,
  options?: Intl.DateTimeFormatOptions,
  localeOverride?: string,
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(localeOverride || currentLocale, options).format(date);
  } catch {
    return date.toLocaleDateString();
  }
}

export function formatTime(
  value: Date | number | string,
  options?: Intl.DateTimeFormatOptions,
  localeOverride?: string,
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(
      localeOverride || currentLocale,
      options ?? { hour: '2-digit', minute: '2-digit', second: '2-digit' },
    ).format(date);
  } catch {
    return date.toLocaleTimeString();
  }
}

export function formatDateTime(
  value: Date | number | string,
  options?: Intl.DateTimeFormatOptions,
  localeOverride?: string,
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(localeOverride || currentLocale, options).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function formatNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
  localeOverride?: string,
): string {
  if (!Number.isFinite(value)) return String(value);
  try {
    return new Intl.NumberFormat(localeOverride || currentLocale, options).format(value);
  } catch {
    return value.toLocaleString();
  }
}

export function setLocaleForTestSync(locale: string, bundle?: Record<string, string>): void {
  currentSetting = locale;
  currentLocale = resolveSupportedLocale(locale);
  if (bundle) {
    registerCoreBundleForTest(currentLocale, bundle);
  }
  syncBundleFromCache();
  notifyLocaleChanged();
}

export function resetL10nForTest(): void {
  currentSetting = 'auto';
  currentLocale = 'en';
  currentBundle = {};
  activeSetLocaleSeq = 0;
  listeners.clear();
  clearLoaderCachesForTest();
  notifyLocaleChanged();
}

export { getAvailableLocaleOptions };
