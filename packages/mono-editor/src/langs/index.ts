// packages/smart-name/src/langs/index.ts
// Combines injected LanguageCatalog metadata with table-driven Smart Name detection profiles.
// ZERO @mono/editor or DOM imports.

import { createDefaultLanguageCatalog, type LanguageCatalog } from '../host';
import type { LanguageProfile } from '../types';
import { DATA_AND_DOC_PROFILES } from './profilesData';
import { EXTRA_PROFILES } from './profilesExtra';
import { JVM_AND_MOBILE_PROFILES } from './profilesJvmMobile';
import { SYSTEMS_AND_BACKEND_PROFILES } from './profilesSystems';
import { WEB_AND_DATA_PROFILES } from './profilesWeb';

const ALL_PROFILES: LanguageProfile[] = [
  ...WEB_AND_DATA_PROFILES,
  ...DATA_AND_DOC_PROFILES,
  ...JVM_AND_MOBILE_PROFILES,
  ...SYSTEMS_AND_BACKEND_PROFILES,
  ...EXTRA_PROFILES,
];

const PROFILE_BY_ID = new Map<string, LanguageProfile>(
  ALL_PROFILES.map((p) => [p.id.toLowerCase(), p]),
);

const DEFAULT_CATALOG = createDefaultLanguageCatalog();

export function getAllLanguageProfiles(): readonly LanguageProfile[] {
  return ALL_PROFILES;
}

export function getLanguageProfileById(
  langId?: string | null,
  catalog: LanguageCatalog = DEFAULT_CATALOG,
): LanguageProfile | undefined {
  if (!langId) return undefined;
  const resolved = resolveProfileIdFromHint(langId, catalog);
  return resolved ? PROFILE_BY_ID.get(resolved) : undefined;
}

export function resolveProfileIdFromHint(
  hint?: string | null,
  catalog: LanguageCatalog = DEFAULT_CATALOG,
): string | null {
  if (!hint) return null;
  const lower = hint.trim().toLowerCase().replace(/^\./, '');
  if (!lower) return null;
  if (PROFILE_BY_ID.has(lower)) return lower;

  const aliasId = catalog.aliasToId(lower);
  if (aliasId && PROFILE_BY_ID.has(aliasId)) return aliasId;

  const fallbackAlias = DEFAULT_CATALOG.aliasToId(lower);
  if (fallbackAlias && PROFILE_BY_ID.has(fallbackAlias)) return fallbackAlias;

  const byExt = catalog.byExtension(`.${lower}`);
  for (const id of byExt) {
    if (PROFILE_BY_ID.has(id)) return id;
  }

  return null;
}

export function resolveExtensionForProfile(profile: LanguageProfile): string {
  return profile.defaultExt;
}

export function getProfileByExtension(
  ext?: string | null,
  catalog: LanguageCatalog = DEFAULT_CATALOG,
): LanguageProfile | undefined {
  if (!ext) return undefined;
  const clean = (ext.startsWith('.') ? ext : `.${ext}`).toLowerCase();
  if (clean === '.tsx') return PROFILE_BY_ID.get('tsx');
  if (clean === '.jsx') return PROFILE_BY_ID.get('jsx');
  if (clean === '.gradle') return PROFILE_BY_ID.get('groovy');

  const langs = catalog.byExtension(clean);
  for (const id of langs) {
    const p = PROFILE_BY_ID.get(id);
    if (p) return p;
  }

  return ALL_PROFILES.find((p) => p.defaultExt === clean);
}

export function mergeKnownExtensions(catalog: LanguageCatalog): ReadonlySet<string> {
  const merged = new Set<string>(DEFAULT_CATALOG.knownExtensions());
  for (const ext of catalog.knownExtensions()) {
    merged.add(ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`);
  }
  return merged;
}
