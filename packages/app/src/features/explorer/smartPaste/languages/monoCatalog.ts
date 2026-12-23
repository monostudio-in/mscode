// src/features/explorer/smartPaste/languages/monoCatalog.ts
// Single source of truth connecting Smart Paste extensions, filenames, and aliases
// to @monostudio/editor's registered language registry.

import {
  getLanguages,
  registerDefaultLanguageConfigurations,
  type ILanguageExtensionPoint,
} from '@monostudio/editor';

export interface MonoLanguageCatalog {
  byId: Map<string, ILanguageExtensionPoint>;
  extToLangIds: Map<string, string[]>;
  aliasToId: Map<string, string>;
  knownExtensions: Set<string>;
  knownFilenames: Set<string>;
}

let cachedCatalog: MonoLanguageCatalog | null = null;

function buildCatalog(): MonoLanguageCatalog {
  registerDefaultLanguageConfigurations();
  const langs = getLanguages();

  const byId = new Map<string, ILanguageExtensionPoint>();
  const extToLangIds = new Map<string, string[]>();
  const aliasToId = new Map<string, string>();
  const knownExtensions = new Set<string>();
  const knownFilenames = new Set<string>();

  for (const lang of langs) {
    const id = lang.id.toLowerCase();
    byId.set(id, lang);
    aliasToId.set(id, id);

    for (const alias of lang.aliases ?? []) {
      const clean = alias.trim().toLowerCase();
      if (clean && !aliasToId.has(clean)) {
        aliasToId.set(clean, id);
      }
    }

    for (const rawExt of lang.extensions ?? []) {
      const ext = (rawExt.startsWith('.') ? rawExt : `.${rawExt}`).toLowerCase();
      knownExtensions.add(ext);
      const list = extToLangIds.get(ext) ?? [];
      if (!list.includes(id)) list.push(id);
      extToLangIds.set(ext, list);
    }

    for (const rawName of lang.filenames ?? []) {
      knownFilenames.add(rawName.trim().toLowerCase());
    }
  }

  return {
    byId,
    extToLangIds,
    aliasToId,
    knownExtensions,
    knownFilenames,
  };
}

export function getMonoLanguageCatalog(): MonoLanguageCatalog {
  if (!cachedCatalog) {
    cachedCatalog = buildCatalog();
  }
  return cachedCatalog;
}

export function getRegisteredExtensionsForLang(langId: string): string[] {
  const catalog = getMonoLanguageCatalog();
  return catalog.byId.get(langId.toLowerCase())?.extensions ?? [];
}

export function isKnownRegisteredExtension(ext: string): boolean {
  const clean = (ext.startsWith('.') ? ext : `.${ext}`).toLowerCase();
  return getMonoLanguageCatalog().knownExtensions.has(clean);
}
