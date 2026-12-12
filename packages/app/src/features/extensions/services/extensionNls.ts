// src/features/extensions/services/extensionNls.ts
// Handles extension manifest `%key%` NLS resolution (`manifest.nls*.json(c)`),
// language pack contributions (`contributes.localizations`), and runtime
// `mscode.l10n` bundle resolution (`l10n/bundle.l10n*.json`).

import {
  formatMessage,
  getBaseLocale,
  getLanguagePackExtensionBundle,
  getLocale,
  normalizeLocaleTag,
  onDidChangeLocale,
  registerLocalizationContribution,
  unregisterLocalizationContribution,
  type L10nDescriptor,
} from '../../../core/l10n';
import type { ExtensionLocalizationContribution } from '../types';

export type NlsDictionary = Record<string, string>;

export interface LoadedNlsChain {
  defaultNls: NlsDictionary;
  baseNls: NlsDictionary;
  exactNls: NlsDictionary;
}

export interface ExtensionL10nObjectDescriptor {
  message: string;
  args?: unknown[] | Record<string, unknown>;
  comment?: string | string[];
}

export type ExtensionL10nMessage = string | L10nDescriptor | ExtensionL10nObjectDescriptor;

type TryJsonReader = (fileName: string) => Promise<Record<string, unknown> | null>;

const rawManifestCache = new Map<string, Record<string, unknown>>();
const manifestNlsCache = new Map<string, LoadedNlsChain>();
const runtimeBundleCache = new Map<
  string,
  { defaultBundle: NlsDictionary; byLocale: Map<string, NlsDictionary> }
>();
const activeLocalizationSourceIds = new Set<string>();

const REMOTE_NLS_STORAGE_KEY = 'mscode-remote-ext-nls-v1';
const REMOTE_NLS_MAX_ENTRIES = 80;
const remoteNlsMemoryCache = new Map<string, Record<string, NlsDictionary>>();

function sanitizeDict(raw: unknown): NlsDictionary {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: NlsDictionary = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') {
      out[k] = v;
    } else if (v && typeof v === 'object' && typeof (v as { message?: unknown }).message === 'string') {
      // VS Code allows `{ message, comment }` values in .nls files too
      out[k] = (v as { message: string }).message;
    }
  }
  return out;
}

/**
 * Converts an unresolved NLS key (e.g. `command.startServer`, `ext.name`) into
 * clean human-readable text so raw `%...%` or dotted keys never leak in the UI.
 */
export function humanizeNlsKey(key: string, fallbackId?: string): string {
  const trimmed = key.trim();
  if ((trimmed === 'ext.name' || trimmed === 'displayName' || trimmed === 'name') && fallbackId) {
    return formatExtensionIdFallback(fallbackId);
  }
  if (trimmed === 'ext.description' || trimmed === 'description') {
    return '';
  }
  const tail = trimmed.includes('.') ? trimmed.split('.').pop() || trimmed : trimmed;
  return tail
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
}

function getLookupOrder(
  exact: NlsDictionary,
  base: NlsDictionary,
  def: NlsDictionary,
  key: string,
  fallbackId?: string,
): string {
  const fromExact = exact[key];
  if (typeof fromExact === 'string' && fromExact.length > 0) return fromExact;
  const fromBase = base[key];
  if (typeof fromBase === 'string' && fromBase.length > 0) return fromBase;
  const fromDef = def[key];
  if (typeof fromDef === 'string' && fromDef.length > 0) return fromDef;
  return humanizeNlsKey(key, fallbackId);
}

/**
 * Resolves `%key%` tokens in a single string.
 * Leaves non-placeholder strings untouched (100% backward compatible).
 */
export function resolveNlsString(
  input: string,
  defaultNls: NlsDictionary,
  baseNls: NlsDictionary = {},
  exactNls: NlsDictionary = {},
  fallbackId?: string,
): string {
  if (!input.includes('%')) return input;
  return input.replace(/%([^%\s]+)%/g, (_full, key: string) =>
    getLookupOrder(exactNls, baseNls, defaultNls, key, fallbackId),
  );
}

/**
 * Deeply resolves `%key%` placeholders across any manifest or contribution object/array.
 */
export function resolveNlsValue<T>(
  value: T,
  defaultNls: NlsDictionary,
  baseNls: NlsDictionary = {},
  exactNls: NlsDictionary = {},
  fallbackId?: string,
): T {
  if (typeof value === 'string') {
    return resolveNlsString(value, defaultNls, baseNls, exactNls, fallbackId) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveNlsValue(item, defaultNls, baseNls, exactNls, fallbackId)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = resolveNlsValue(v, defaultNls, baseNls, exactNls, fallbackId);
    }
    return out as T;
  }
  return value;
}

/**
 * Looks up a single NLS key in exact -> base -> default order without humanizing fallback.
 */
export function lookupNlsKeyInChain(chain: LoadedNlsChain, key: string): string | undefined {
  const fromExact = chain.exactNls[key];
  if (typeof fromExact === 'string' && fromExact.trim().length > 0) return fromExact;
  const fromBase = chain.baseNls[key];
  if (typeof fromBase === 'string' && fromBase.trim().length > 0) return fromBase;
  const fromDef = chain.defaultNls[key];
  if (typeof fromDef === 'string' && fromDef.trim().length > 0) return fromDef;
  return undefined;
}

function mergeNlsChains(primary: LoadedNlsChain, secondary: LoadedNlsChain): LoadedNlsChain {
  return {
    defaultNls: { ...secondary.defaultNls, ...primary.defaultNls },
    baseNls: { ...secondary.baseNls, ...primary.baseNls },
    exactNls: { ...secondary.exactNls, ...primary.exactNls },
  };
}

/**
 * Universal helper for UI components (Store cards, Detail hero, Contributions tab)
 * to resolve any `%key%` string or object using cached/inline NLS maps + humanized fallback.
 */
export function resolveNlsForExtension<T>(
  extId: string | undefined,
  value: T,
  inlineNlsMap?: unknown,
  locale: string = getLocale(),
): T {
  if (!value) return value;
  const cached = extId ? getCachedManifestNlsChain(extId) : undefined;
  const inlineChain = inlineNlsMap ? buildNlsChainFromMap(inlineNlsMap, locale) : undefined;
  const remoteCached = extId ? getCachedRemoteExtensionNls(extId) : null;
  const remoteChain = remoteCached ? buildNlsChainFromMap(remoteCached, locale) : undefined;

  let chain: LoadedNlsChain = { defaultNls: {}, baseNls: {}, exactNls: {} };
  if (remoteChain && hasAnyNlsEntries(remoteChain)) {
    chain = mergeNlsChains(remoteChain, chain);
  }
  if (inlineChain && hasAnyNlsEntries(inlineChain)) {
    chain = mergeNlsChains(inlineChain, chain);
  }
  if (cached && hasAnyNlsEntries(cached)) {
    chain = mergeNlsChains(cached, chain);
  }

  return resolveNlsValue(value, chain.defaultNls, chain.baseNls, chain.exactNls, extId);
}

/**
 * Returns `true` when any nested string contains an unresolved `%key%` NLS token.
 */
export function hasNlsPlaceholders(value: unknown): boolean {
  if (typeof value === 'string') {
    return /%[^%\s]+%/.test(value);
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasNlsPlaceholders(item));
  }
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some((v) => hasNlsPlaceholders(v));
  }
  return false;
}

export function hasAnyNlsEntries(chain: LoadedNlsChain | undefined | null): boolean {
  if (!chain) return false;
  return (
    Object.keys(chain.defaultNls).length > 0 ||
    Object.keys(chain.baseNls).length > 0 ||
    Object.keys(chain.exactNls).length > 0
  );
}

export function isUnresolvedPlaceholderFallback(raw: unknown, resolved: unknown): boolean {
  if (typeof raw !== 'string' || typeof resolved !== 'string') return false;
  const m = /^%([^%\s]+)%$/.exec(raw.trim());
  if (!m) return false;
  const key = m[1];
  const r = resolved.trim();
  return r === '' || r === key || r === humanizeNlsKey(key);
}

export function formatExtensionIdFallback(id: unknown): string {
  const raw = typeof id === 'string' ? id.trim() : '';
  if (!raw) return 'Extension';
  const base = raw.includes('.') ? raw.split('.').pop() || raw : raw;
  return base
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function applyActivityBarFallbacks(
  rawContrib: any,
  resolvedContrib: any,
  fallbackTitle: string,
): void {
  if (!rawContrib || !resolvedContrib || typeof resolvedContrib !== 'object') return;
  const rawList = Array.isArray(rawContrib.activityBar) ? rawContrib.activityBar : null;
  const resList = Array.isArray(resolvedContrib.activityBar) ? resolvedContrib.activityBar : null;
  if (!rawList || !resList) return;
  for (let i = 0; i < resList.length; i++) {
    const resItem = resList[i];
    const rawItem = rawList[i];
    if (!resItem || typeof resItem !== 'object') continue;
    if (
      (rawItem && isUnresolvedPlaceholderFallback(rawItem.title, resItem.title)) ||
      resItem.title === 'view.title'
    ) {
      resItem.title = fallbackTitle;
    }
  }
}

/**
 * Resolves localized fields inside an extension manifest with fallback:
 * exact locale (`bn-BD`) -> base locale (`bn`) -> default `manifest.nls.json(c)` -> safe fallback.
 */
export function resolveManifestNls<T extends Record<string, unknown>>(
  rawManifest: T,
  chain: LoadedNlsChain,
): T {
  if (!rawManifest || typeof rawManifest !== 'object') return rawManifest;
  const cloned = { ...rawManifest } as Record<string, unknown>;
  const extIdForFallback = typeof rawManifest.id === 'string' ? rawManifest.id : undefined;
  for (const field of ['name', 'displayName', 'description', 'category'] as const) {
    if (typeof cloned[field] === 'string') {
      cloned[field] = resolveNlsString(
        cloned[field],
        chain.defaultNls,
        chain.baseNls,
        chain.exactNls,
        extIdForFallback,
      );
    }
  }

  const rawDisplay = rawManifest.displayName;
  const rawName = rawManifest.name;
  const displayUnresolved = isUnresolvedPlaceholderFallback(rawDisplay, cloned.displayName);
  const nameUnresolved = isUnresolvedPlaceholderFallback(rawName, cloned.name);

  if (displayUnresolved) {
    const fallbackName =
      typeof cloned.name === 'string' && cloned.name.trim() && !nameUnresolved
        ? cloned.name
        : formatExtensionIdFallback(rawManifest.id);
    cloned.displayName = fallbackName;
  }

  if (nameUnresolved || !cloned.name || String(cloned.name).trim() === 'displayName') {
    const validDisplay =
      typeof cloned.displayName === 'string' &&
      cloned.displayName.trim() &&
      cloned.displayName.trim() !== 'displayName' &&
      !displayUnresolved
        ? cloned.displayName
        : null;
    cloned.name = validDisplay || formatExtensionIdFallback(rawManifest.id);
  }

  if (isUnresolvedPlaceholderFallback(rawManifest.description, cloned.description)) {
    cloned.description = '';
  }

  // Also upgrade catalog fallback names (e.g. "Cpp" from id "language-support.cpp") or empty descriptions
  // when the NLS chain explicitly defines standard extension name/description keys.
  if (hasAnyNlsEntries(chain)) {
    const idFallback = formatExtensionIdFallback(rawManifest.id);
    const currentName = typeof cloned.name === 'string' ? cloned.name.trim() : '';
    const nlsName =
      lookupNlsKeyInChain(chain, 'ext.name') ||
      lookupNlsKeyInChain(chain, 'displayName') ||
      lookupNlsKeyInChain(chain, 'extension.name');
    if (
      nlsName &&
      (!currentName ||
        currentName.toLowerCase() === idFallback.toLowerCase() ||
        currentName.toLowerCase() === String(rawManifest.id || '').toLowerCase())
    ) {
      cloned.name = nlsName;
    }

    const currentDesc = typeof cloned.description === 'string' ? cloned.description.trim() : '';
    const nlsDesc =
      lookupNlsKeyInChain(chain, 'ext.description') ||
      lookupNlsKeyInChain(chain, 'description') ||
      lookupNlsKeyInChain(chain, 'extension.description');
    if (nlsDesc && !currentDesc) {
      cloned.description = nlsDesc;
    }
  }

  const fallbackViewTitle =
    (typeof cloned.displayName === 'string' && cloned.displayName.trim()) ||
    (typeof cloned.name === 'string' && cloned.name.trim()) ||
    formatExtensionIdFallback(rawManifest.id);

  if (cloned.contributes) {
    cloned.contributes = resolveNlsValue(
      cloned.contributes,
      chain.defaultNls,
      chain.baseNls,
      chain.exactNls,
    );
    applyActivityBarFallbacks(rawManifest.contributes, cloned.contributes, fallbackViewTitle);
  }
  if (cloned.contributions) {
    cloned.contributions = resolveNlsValue(
      cloned.contributions,
      chain.defaultNls,
      chain.baseNls,
      chain.exactNls,
    );
    applyActivityBarFallbacks(rawManifest.contributions, cloned.contributions, fallbackViewTitle);
  }
  return cloned as T;
}

/**
 * Normalizes a multi-locale or flat NLS bundle (from Supabase `manifest_nls` or extracted `.msxt`)
 * into a `LoadedNlsChain` for the target locale.
 */
export function buildNlsChainFromMap(
  rawBundle: unknown,
  locale: string = getLocale(),
): LoadedNlsChain {
  if (!rawBundle || typeof rawBundle !== 'object' || Array.isArray(rawBundle)) {
    return { defaultNls: {}, baseNls: {}, exactNls: {} };
  }

  const record = rawBundle as Record<string, unknown>;
  const values = Object.values(record);
  const looksFlat = values.some((v) => typeof v === 'string');
  if (looksFlat) {
    return { defaultNls: sanitizeDict(record), baseNls: {}, exactNls: {} };
  }

  const normalizedByTag = new Map<string, NlsDictionary>();
  let defaultNls: NlsDictionary = {};

  for (const [rawKey, rawVal] of Object.entries(record)) {
    const dict = sanitizeDict(rawVal);
    if (Object.keys(dict).length === 0) continue;

    const lower = rawKey.trim().toLowerCase();
    if (
      lower === 'default' ||
      lower === 'manifest.nls' ||
      lower === 'manifest.nls.json' ||
      lower === 'manifest.nls.jsonc' ||
      lower === 'package.nls' ||
      lower === 'package.nls.json' ||
      lower === 'package.nls.jsonc'
    ) {
      if (lower.startsWith('manifest.nls') || lower === 'default' || Object.keys(defaultNls).length === 0) {
        defaultNls = dict;
      }
      continue;
    }

    const stripped = lower
      .replace(/^(?:manifest|package)\.nls\./, '')
      .replace(/\.jsonc?$/, '');
    if (stripped) {
      normalizedByTag.set(normalizeLocaleTag(stripped).toLowerCase(), dict);
      normalizedByTag.set(stripped, dict);
    }
  }

  if (Object.keys(defaultNls).length === 0) {
    defaultNls = normalizedByTag.get('en') || {};
  }

  const norm = normalizeLocaleTag(locale);
  if (norm === 'en' || norm === 'auto') {
    return { defaultNls, baseNls: {}, exactNls: {} };
  }

  const exactTag = norm.toLowerCase();
  const baseTag = getBaseLocale(norm).toLowerCase();
  const exactNls = normalizedByTag.get(exactTag) || {};
  const baseNls = baseTag && baseTag !== exactTag ? normalizedByTag.get(baseTag) || {} : {};

  return { defaultNls, baseNls, exactNls };
}

function readRemoteNlsStorage(): Record<string, Record<string, NlsDictionary>> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(REMOTE_NLS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, Record<string, NlsDictionary>>)
      : {};
  } catch {
    return {};
  }
}

function writeRemoteNlsStorage(store: Record<string, Record<string, NlsDictionary>>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const keys = Object.keys(store);
    if (keys.length > REMOTE_NLS_MAX_ENTRIES) {
      const trimmed: Record<string, Record<string, NlsDictionary>> = {};
      for (const k of keys.slice(keys.length - REMOTE_NLS_MAX_ENTRIES)) {
        trimmed[k] = store[k];
      }
      localStorage.setItem(REMOTE_NLS_STORAGE_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(REMOTE_NLS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* ignore storage quota / SSR errors */
  }
}

export function cacheRemoteExtensionNls(
  extId: string,
  version: string,
  nlsFiles: Record<string, NlsDictionary>,
): void {
  if (!extId || !nlsFiles || Object.keys(nlsFiles).length === 0) return;
  const cacheKey = `${extId}@${version || 'latest'}`;
  remoteNlsMemoryCache.set(cacheKey, nlsFiles);
  const store = readRemoteNlsStorage();
  store[cacheKey] = nlsFiles;
  writeRemoteNlsStorage(store);
}

export function getCachedRemoteExtensionNls(
  extId: string,
  version?: string,
): Record<string, NlsDictionary> | null {
  if (!extId) return null;
  const cacheKey = `${extId}@${version || 'latest'}`;
  const mem = remoteNlsMemoryCache.get(cacheKey);
  if (mem) return mem;

  const store = readRemoteNlsStorage();
  if (store[cacheKey]) {
    remoteNlsMemoryCache.set(cacheKey, store[cacheKey]);
    return store[cacheKey];
  }

  // Fallback to any cached version of the same extension if exact version wasn't cached yet
  const prefix = `${extId}@`;
  const fallbackKey = Object.keys(store).find((k) => k.startsWith(prefix));
  if (fallbackKey && store[fallbackKey]) {
    remoteNlsMemoryCache.set(fallbackKey, store[fallbackKey]);
    return store[fallbackKey];
  }
  return null;
}

async function tryReadJsonWithJsonc(tryReadJson: TryJsonReader, baseName: string): Promise<NlsDictionary> {
  const fromJsonc = await tryReadJson(`${baseName}.jsonc`);
  if (fromJsonc) return sanitizeDict(fromJsonc);
  const fromJson = await tryReadJson(`${baseName}.json`);
  if (fromJson) return sanitizeDict(fromJson);
  return {};
}

async function tryReadLocaleNls(tryReadJson: TryJsonReader, localeTag: string): Promise<NlsDictionary> {
  const norm = normalizeLocaleTag(localeTag);
  const candidates = Array.from(new Set([norm, norm.toLowerCase()]));
  for (const tag of candidates) {
    const manifestDict = await tryReadJsonWithJsonc(tryReadJson, `manifest.nls.${tag}`);
    if (Object.keys(manifestDict).length > 0) return manifestDict;
  }
  for (const tag of candidates) {
    const pkgDict = await tryReadJsonWithJsonc(tryReadJson, `package.nls.${tag}`);
    if (Object.keys(pkgDict).length > 0) return pkgDict;
  }
  return {};
}

export async function loadNlsChain(
  tryReadJson: TryJsonReader,
  locale: string = getLocale(),
): Promise<LoadedNlsChain> {
  const norm = normalizeLocaleTag(locale);
  const base = getBaseLocale(norm);
  let defaultNls = await tryReadJsonWithJsonc(tryReadJson, 'manifest.nls');
  if (Object.keys(defaultNls).length === 0) {
    defaultNls = await tryReadJsonWithJsonc(tryReadJson, 'package.nls');
  }

  if (norm === 'en' || norm === 'auto') {
    return { defaultNls, baseNls: {}, exactNls: {} };
  }

  const baseNls =
    base && base.toLowerCase() !== norm.toLowerCase()
      ? await tryReadLocaleNls(tryReadJson, base)
      : {};
  const exactNls = await tryReadLocaleNls(tryReadJson, norm);

  return { defaultNls, baseNls, exactNls };
}

export function setRawExtensionManifest(extId: string, rawManifest: Record<string, unknown>): void {
  if (!extId || !rawManifest) return;
  rawManifestCache.set(extId, rawManifest);
}

export function getRawExtensionManifest(extId: string): Record<string, unknown> | undefined {
  return rawManifestCache.get(extId);
}

export function setCachedManifestNlsChain(extId: string, chain: LoadedNlsChain): void {
  if (!extId) return;
  manifestNlsCache.set(extId, chain);
}

export function getCachedManifestNlsChain(extId: string): LoadedNlsChain {
  return manifestNlsCache.get(extId) || { defaultNls: {}, baseNls: {}, exactNls: {} };
}

export function clearExtensionNlsState(extId: string): void {
  rawManifestCache.delete(extId);
  manifestNlsCache.delete(extId);
  runtimeBundleCache.delete(extId);
}

export async function loadRuntimeBundlesForExtension(
  extId: string,
  l10nRoot: string | undefined,
  tryReadJson: TryJsonReader,
  locale: string = getLocale(),
): Promise<void> {
  if (!extId) return;
  const cleanDir = (l10nRoot || 'l10n').replace(/^\.\//, '').replace(/\/+$/, '');
  const defRaw = await tryReadJson(`${cleanDir}/bundle.l10n.json`);
  const defaultBundle = sanitizeDict(defRaw);

  const entry = runtimeBundleCache.get(extId) || {
    defaultBundle: {},
    byLocale: new Map<string, NlsDictionary>(),
  };
  entry.defaultBundle = defaultBundle;

  const norm = normalizeLocaleTag(locale);
  const tags = Array.from(new Set([norm, getBaseLocale(norm)])).filter(
    (tag) => tag && tag !== 'en' && tag !== 'auto',
  );

  for (const tag of tags) {
    const candidates = Array.from(new Set([tag, tag.toLowerCase()]));
    for (const c of candidates) {
      const raw = await tryReadJson(`${cleanDir}/bundle.l10n.${c}.json`);
      if (raw) {
        entry.byLocale.set(tag.toLowerCase(), sanitizeDict(raw));
        break;
      }
    }
  }

  runtimeBundleCache.set(extId, entry);
}

export function setExtensionRuntimeL10nForTest(
  extId: string,
  defaultBundle: NlsDictionary,
  localeBundles: Record<string, NlsDictionary> = {},
): void {
  const byLocale = new Map<string, NlsDictionary>();
  for (const [k, v] of Object.entries(localeBundles)) {
    byLocale.set(normalizeLocaleTag(k).toLowerCase(), { ...v });
  }
  runtimeBundleCache.set(extId, { defaultBundle: { ...defaultBundle }, byLocale });
}

function resolveRuntimeTemplate(extId: string, keyOrMsg: string, activeLocale: string): string {
  const packExtBundle = getLanguagePackExtensionBundle(extId, activeLocale);
  const packHit = packExtBundle[keyOrMsg];
  if (typeof packHit === 'string' && packHit.length > 0) return packHit;

  const entry = runtimeBundleCache.get(extId);
  if (entry) {
    const exactKey = normalizeLocaleTag(activeLocale).toLowerCase();
    const baseKey = getBaseLocale(exactKey).toLowerCase();
    const exactBundle = entry.byLocale.get(exactKey);
    if (exactBundle && typeof exactBundle[keyOrMsg] === 'string' && exactBundle[keyOrMsg].length > 0) {
      return exactBundle[keyOrMsg];
    }
    const baseBundle = baseKey !== exactKey ? entry.byLocale.get(baseKey) : undefined;
    if (baseBundle && typeof baseBundle[keyOrMsg] === 'string' && baseBundle[keyOrMsg].length > 0) {
      return baseBundle[keyOrMsg];
    }
    const defHit = entry.defaultBundle[keyOrMsg];
    if (typeof defHit === 'string' && defHit.length > 0) {
      return defHit;
    }
  }

  return keyOrMsg;
}

/**
 * Builds an isolated `mscode.l10n` namespace instance for a single extension.
 */
export function createExtensionRuntimeL10n(extId: string) {
  return {
    get locale(): string {
      return getLocale();
    },

    t(message: ExtensionL10nMessage, ...args: unknown[]): string {
      const activeLocale = getLocale();
      if (typeof message === 'string') {
        const template = resolveRuntimeTemplate(extId, message, activeLocale);
        return formatMessage(template, args);
      }

      if (message && typeof message === 'object' && 'key' in message) {
        const keyHit = resolveRuntimeTemplate(extId, message.key, activeLocale);
        const template =
          keyHit !== message.key
            ? keyHit
            : resolveRuntimeTemplate(extId, message.message, activeLocale);
        const resolved = template === message.key ? message.message : template;
        return formatMessage(resolved, args);
      }

      const obj = message as ExtensionL10nObjectDescriptor;
      const template = resolveRuntimeTemplate(extId, obj.message, activeLocale);
      const effectiveArgs = Array.isArray(obj.args)
        ? obj.args
        : obj.args && typeof obj.args === 'object'
          ? [obj.args]
          : args;
      return formatMessage(template, effectiveArgs);
    },

    onDidChangeLocale(listener: (locale: string) => void): { dispose: () => void } {
      return onDidChangeLocale(listener);
    },
  };
}

export function clearSyncedLocalizationPacks(silent = true): void {
  for (const sourceId of Array.from(activeLocalizationSourceIds)) {
    unregisterLocalizationContribution(sourceId, silent);
    activeLocalizationSourceIds.delete(sourceId);
  }
}

export async function syncExtensionLocalizationPacks(
  extId: string,
  localizations: ExtensionLocalizationContribution[] | undefined,
  tryReadJson: TryJsonReader,
  silent = true,
): Promise<void> {
  if (!Array.isArray(localizations) || localizations.length === 0) return;

  for (const loc of localizations) {
    if (!loc || !loc.languageId || !Array.isArray(loc.translations)) continue;
    const loadedTranslations: Array<{ id: string; bundle: Record<string, string> }> = [];
    for (const tr of loc.translations) {
      if (!tr?.id || !tr?.path) continue;
      const cleanPath = tr.path.replace(/^\.\//, '').replace(/^\/+/, '');
      const raw = await tryReadJson(cleanPath);
      if (raw) {
        // Support `{ contents: { ... } }` VS Code nls-pack format as well as flat key/value objects
        const inner =
          raw.contents && typeof raw.contents === 'object' && !Array.isArray(raw.contents)
            ? raw.contents
            : raw;
        loadedTranslations.push({ id: tr.id, bundle: sanitizeDict(inner) });
      }
    }

    if (loadedTranslations.length > 0) {
      registerLocalizationContribution(
        {
          sourceId: extId,
          languageId: loc.languageId,
          languageName: loc.languageName,
          localizedLanguageName: loc.localizedLanguageName,
          translations: loadedTranslations,
        },
        silent,
      );
      activeLocalizationSourceIds.add(extId);
    }
  }
}

export async function reResolveExtensionsForLocale<T extends { id: string; storeDir: string }>(
  extensions: T[],
  loadLocalizedManifest: (storeDir: string, ext: T) => Promise<Record<string, unknown> | null>,
): Promise<T[]> {
  return Promise.all(
    extensions.map(async (ext) => {
      if (!ext.storeDir) return ext;
      try {
        const localized = await loadLocalizedManifest(ext.storeDir, ext);
        if (!localized || typeof localized !== 'object') return ext;
        const extObj = ext as Record<string, unknown>;
        return {
          ...ext,
          name: typeof localized.name === 'string' ? localized.name : extObj.name,
          description:
            typeof localized.description === 'string'
              ? localized.description
              : extObj.description,
          category:
            typeof localized.category === 'string'
              ? localized.category
              : extObj.category,
          contributes: localized.contributes ?? extObj.contributes,
        };
      } catch {
        return ext;
      }
    }),
  );
}
