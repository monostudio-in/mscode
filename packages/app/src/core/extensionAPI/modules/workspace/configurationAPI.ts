// src/core/extensionAPI/modules/workspace/configurationAPI.ts

import { configRegistry } from '@/core/extensionAPI/registry/configurationRegistry';
import {
  resolveSettingForLanguage,
  normalizeLanguageSectionKey,
  useSettingsStore,
  type ConfigurationChangeEvent,
  type SettingsScope,
} from '@/features/settings/store/settingsStore';
import { getDefaultSettings } from '@/features/settings/config/settingsSchema';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export type ConfigurationScope =
  | string
  | {
      languageId?: string;
      uri?: string | { fsPath?: string; path?: string; toString?: () => string };
    }
  | undefined
  | null;

const EXT_TO_LANG: Record<string, string> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript',
  jsx: 'javascriptreact',
  ts: 'typescript', mts: 'typescript', cts: 'typescript',
  tsx: 'typescriptreact',
  json: 'json', jsonc: 'jsonc', json5: 'json5',
  html: 'html', htm: 'html',
  css: 'css', scss: 'scss', less: 'less',
  md: 'markdown', mdx: 'mdx',
  yaml: 'yaml', yml: 'yaml',
  graphql: 'graphql', gql: 'graphql',
  vue: 'vue', svelte: 'svelte',
  py: 'python', c: 'c', cpp: 'cpp', java: 'java', rs: 'rust', go: 'go',
  dart: 'dart', sql: 'sql', sh: 'shellscript', bash: 'shellscript', zsh: 'shellscript',
  php: 'php', phtml: 'php', php3: 'php', php4: 'php', php5: 'php', phps: 'php',
};

function resolveLanguageIdFromScope(scope: ConfigurationScope): string | undefined {
  if (!scope) return undefined;
  if (typeof scope === 'string') {
    const trimmed = scope.trim();
    if (!trimmed) return undefined;
    if (trimmed.includes('/') || trimmed.includes('.') || trimmed.includes(':')) {
      const ext = trimmed.split('.').pop()?.toLowerCase() || '';
      return EXT_TO_LANG[ext];
    }
    return trimmed;
  }
  if (typeof scope === 'object') {
    if (typeof scope.languageId === 'string' && scope.languageId.trim()) {
      return scope.languageId.trim();
    }
    const rawUri = scope.uri;
    const uriStr =
      typeof rawUri === 'string'
        ? rawUri
        : rawUri?.fsPath || rawUri?.path || rawUri?.toString?.() || '';
    if (uriStr) {
      const ext = uriStr.split('.').pop()?.toLowerCase() || '';
      return EXT_TO_LANG[ext];
    }
  }
  return undefined;
}

function resolveTargetScope(target?: boolean | number | SettingsScope): SettingsScope | undefined {
  if (target === 'user' || target === true || target === 1) return 'user';
  if (target === 'workspace' || target === false || target === 2) return 'workspace';
  return undefined;
}

/**
 * Factory function to create the Configuration API.
 * @param {string} extId - The unique identifier of the extension.
 */
export const createConfigurationAPI = (extId: string) => ({
  /**
   * Accesses configuration settings for a specific section (and optional language/URI scope).
   */
  getConfiguration: (section?: string, scope?: ConfigurationScope) => {
    const languageId = resolveLanguageIdFromScope(scope);

    return {
      get: <T = any>(key: string, defaultValue?: T): T => {
        const fullKey = section ? `${section}.${key}` : key;
        const val = resolveSettingForLanguage<T>(
          useSettingsStore.getState().settings,
          fullKey,
          languageId,
        );
        return val !== undefined ? val : (defaultValue as T);
      },

      has: (key: string): boolean => {
        const fullKey = section ? `${section}.${key}` : key;
        const val = resolveSettingForLanguage(
          useSettingsStore.getState().settings,
          fullKey,
          languageId,
        );
        return val !== undefined;
      },

      inspect: <T = any>(key: string) => {
        const fullKey = section ? `${section}.${key}` : key;
        const state = useSettingsStore.getState();
        const defaults = getDefaultSettings();
        const langKey = languageId ? normalizeLanguageSectionKey(languageId) : undefined;
        return {
          key: fullKey,
          defaultValue: defaults[fullKey] as T | undefined,
          globalValue: state.userOverrides[fullKey] as T | undefined,
          workspaceValue: state.workspaceOverrides[fullKey] as T | undefined,
          globalLanguageValue: langKey
            ? (state.userOverrides[langKey]?.[fullKey] as T | undefined)
            : undefined,
          workspaceLanguageValue: langKey
            ? (state.workspaceOverrides[langKey]?.[fullKey] as T | undefined)
            : undefined,
        };
      },

      update: async (
        key: string,
        value: any,
        configurationTarget?: boolean | number | SettingsScope,
        overrideInLanguage?: boolean,
      ) => {
        const fullKey = section && !key.startsWith(`${section}.`) ? `${section}.${key}` : key;
        const targetScope = resolveTargetScope(configurationTarget);
        const store = useSettingsStore.getState();
        if (overrideInLanguage && languageId) {
          store.updateLanguageSetting(languageId, fullKey, value, targetScope);
        } else {
          store.updateSetting(fullKey, value, targetScope);
        }
      },
    };
  },

  /**
   * Event fired when any user/workspace setting changes.
   */
  onDidChangeConfiguration: (handler: (e: ConfigurationChangeEvent) => void) => {
    return { dispose: msEvents.on('onDidChangeConfiguration', handler) };
  },

  /**
   * Registers a new configuration schema to the IDE settings UI.
   */
  registerConfiguration: (schema: IConfigurationSection) => {
    const taggedProperties: Record<string, any> = {};

    for (const [key, prop] of Object.entries(schema.properties)) {
      taggedProperties[key] = {
        ...prop,
        tags: [...((prop as any).tags || []), extId],
      };
    }

    const taggedSchema = { ...schema, properties: taggedProperties };

    configRegistry.registerConfiguration(taggedSchema);
    useSettingsStore.getState().mergeDefaults(configRegistry.getDefaults());

    return {
      dispose: () => {
        configRegistry.removeSettingsByTag(extId);
      },
    };
  },
});