// src/features/explorer/smartPaste/languages/index.ts
// Combines @monostudio/editor language registry metadata with Smart Paste detection profiles.

import type { LanguageProfile } from '../types';
import { getMonoLanguageCatalog } from './monoCatalog';
import { JVM_AND_MOBILE_PROFILES } from './profilesJvmMobile';
import { SYSTEMS_AND_BACKEND_PROFILES } from './profilesSystems';
import { WEB_AND_DATA_PROFILES } from './profilesWeb';

const ALL_PROFILES: LanguageProfile[] = [
  ...WEB_AND_DATA_PROFILES,
  ...JVM_AND_MOBILE_PROFILES,
  ...SYSTEMS_AND_BACKEND_PROFILES,
];

const PROFILE_BY_ID = new Map<string, LanguageProfile>(
  ALL_PROFILES.map((p) => [p.id.toLowerCase(), p]),
);

const ALIAS_TO_PROFILE_ID: Record<string, string> = {
  ts: 'typescript',
  typescriptreact: 'tsx',
  tsx: 'tsx',
  js: 'javascript',
  javascriptreact: 'jsx',
  jsx: 'jsx',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  rs: 'rust',
  kt: 'kotlin',
  kts: 'kotlin',
  cs: 'csharp',
  'c#': 'csharp',
  csharp: 'csharp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  rb: 'ruby',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  shellscript: 'shell',
  yml: 'yaml',
  md: 'markdown',
  docker: 'dockerfile',
  dockerfile: 'dockerfile',
  gradle: 'groovy',
  svg: 'xml',
  htm: 'html',
};

export function getAllLanguageProfiles(): readonly LanguageProfile[] {
  return ALL_PROFILES;
}

export function getLanguageProfileById(langId?: string | null): LanguageProfile | undefined {
  if (!langId) return undefined;
  const resolved = resolveProfileIdFromHint(langId);
  return resolved ? PROFILE_BY_ID.get(resolved) : undefined;
}

export function resolveProfileIdFromHint(hint?: string | null): string | null {
  if (!hint) return null;
  const lower = hint.trim().toLowerCase().replace(/^\./, '');
  if (!lower) return null;
  if (PROFILE_BY_ID.has(lower)) return lower;
  if (ALIAS_TO_PROFILE_ID[lower]) return ALIAS_TO_PROFILE_ID[lower];

  const catalog = getMonoLanguageCatalog();
  const monoId = catalog.aliasToId.get(lower);
  if (monoId && PROFILE_BY_ID.has(monoId)) return monoId;

  const byExt = catalog.extToLangIds.get(`.${lower}`);
  if (byExt) {
    for (const id of byExt) {
      if (PROFILE_BY_ID.has(id)) return id;
    }
  }

  return null;
}

export function resolveExtensionForProfile(profile: LanguageProfile): string {
  if (profile.defaultExt === '') return '';
  const catalog = getMonoLanguageCatalog();
  const regExts = catalog.byId.get(profile.id)?.extensions;
  if (regExts && regExts.length > 0 && regExts.includes(profile.defaultExt)) {
    return profile.defaultExt;
  }
  return profile.defaultExt;
}

export function getProfileByExtension(ext?: string | null): LanguageProfile | undefined {
  if (!ext) return undefined;
  const clean = (ext.startsWith('.') ? ext : `.${ext}`).toLowerCase();
  if (clean === '.tsx') return PROFILE_BY_ID.get('tsx');
  if (clean === '.jsx') return PROFILE_BY_ID.get('jsx');
  if (clean === '.gradle') return PROFILE_BY_ID.get('groovy');

  const catalog = getMonoLanguageCatalog();
  const langs = catalog.extToLangIds.get(clean);
  if (langs) {
    for (const id of langs) {
      const p = PROFILE_BY_ID.get(id);
      if (p) return p;
    }
  }

  return ALL_PROFILES.find((p) => p.defaultExt === clean);
}
