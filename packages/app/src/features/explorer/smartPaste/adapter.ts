// packages/app/src/features/explorer/smartPaste/adapter.ts
// App-side host adapter wiring @mono/editor's language registry into @monostudio/smart-name.

import { getLanguages, registerDefaultLanguageConfigurations } from '@mono/editor';
import {
  createEngine,
  type LanguageCatalog,
  type SmartNameEngine,
} from '@monostudio/smart-name';

let cachedCatalog: LanguageCatalog | null = null;
let cachedEngine: SmartNameEngine | null = null;

export function getMonoSmartNameCatalog(): LanguageCatalog {
  if (cachedCatalog) return cachedCatalog;

  registerDefaultLanguageConfigurations();
  const langs = getLanguages();

  const extToIds = new Map<string, string[]>();
  const aliasToIdMap = new Map<string, string>();
  const filenameToId = new Map<string, string>();
  const knownExtensions = new Set<string>();

  for (const lang of langs) {
    const id = lang.id.toLowerCase();
    aliasToIdMap.set(id, id);

    for (const alias of lang.aliases ?? []) {
      const clean = alias.trim().toLowerCase();
      if (clean && !aliasToIdMap.has(clean)) {
        aliasToIdMap.set(clean, id);
      }
    }

    for (const rawExt of lang.extensions ?? []) {
      const ext = (rawExt.startsWith('.') ? rawExt : `.${rawExt}`).toLowerCase();
      knownExtensions.add(ext);
      const list = extToIds.get(ext) ?? [];
      if (!list.includes(id)) list.push(id);
      extToIds.set(ext, list);
    }

    for (const rawName of lang.filenames ?? []) {
      filenameToId.set(rawName.trim().toLowerCase(), id);
    }
  }

  cachedCatalog = {
    byExtension: (ext: string) => {
      const clean = (ext.startsWith('.') ? ext : `.${ext}`).toLowerCase();
      return extToIds.get(clean) ?? [];
    },
    byFilename: (name: string) => filenameToId.get(name.trim().toLowerCase()) ?? null,
    aliasToId: (alias: string) => aliasToIdMap.get(alias.trim().toLowerCase()) ?? null,
    knownExtensions: () => knownExtensions,
  };

  return cachedCatalog;
}

export function getAppSmartNameEngine(): SmartNameEngine {
  if (!cachedEngine) {
    cachedEngine = createEngine({ catalog: getMonoSmartNameCatalog() });
  }
  return cachedEngine;
}
