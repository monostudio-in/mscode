// src/features/settings/store/settingsStore.ts
// Layered configuration store implementing VS Code precedence:
//   Workspace (.mscode/settings.json) > User Global Settings > Default Schema
import { create } from 'zustand';
import { getDefaultSettings } from '@/features/settings/config/settingsSchema';
import { saveUserSettingsText, loadUserSettingsText } from '@/core/services/storageService';
import { generateSettingsJSONC, parseJSONC } from '@/utils/jsoncUtils';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import { msEvents } from '@/core/extensionAPI/events/EventManager';

export type SettingsScope = 'user' | 'workspace';

export interface ConfigurationChangeEvent {
  affectsConfiguration: (section: string, scope?: { languageId?: string; uri?: string } | string) => boolean;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}

const toPlainObj = (v: unknown): Record<string, any> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, any>) : {};

export function normalizeLanguageSectionKey(languageId: string): string {
  const clean = languageId.trim();
  if (clean.startsWith('[') && clean.endsWith(']')) return clean;
  return `[${clean}]`;
}

function findLanguageOverrides(
  settings: Record<string, any>,
  languageId?: string | null,
): Record<string, any> | undefined {
  if (!languageId || !languageId.trim()) return undefined;
  const exactKey = normalizeLanguageSectionKey(languageId);
  if (typeof settings[exactKey] === 'object' && settings[exactKey] !== null && !Array.isArray(settings[exactKey])) {
    return settings[exactKey] as Record<string, any>;
  }
  const lowerKey = exactKey.toLowerCase();
  for (const [k, v] of Object.entries(settings)) {
    if (k.toLowerCase() === lowerKey && typeof v === 'object' && v !== null && !Array.isArray(v)) {
      return v as Record<string, any>;
    }
  }
  return undefined;
}

export function resolveSettingForLanguage<T = any>(
  settings: Record<string, any>,
  key: string,
  languageId?: string | null,
): T {
  const langOverrides = findLanguageOverrides(settings, languageId);
  if (langOverrides && key in langOverrides && langOverrides[key] !== undefined) {
    return langOverrides[key] as T;
  }
  return settings[key] as T;
}

export function getEffectiveSettingsForLanguage(
  settings: Record<string, any>,
  languageId?: string | null,
): Record<string, any> {
  const langOverrides = findLanguageOverrides(settings, languageId);
  if (!langOverrides) return settings;
  return { ...settings, ...langOverrides };
}

function computeEffectiveSettings(
  defaults: Record<string, any>,
  userOverrides: Record<string, any>,
  workspaceOverrides: Record<string, any>,
): Record<string, any> {
  const combined: Record<string, any> = {
    ...toPlainObj(defaults),
    ...toPlainObj(userOverrides),
    ...toPlainObj(workspaceOverrides),
  };

  // Merge `[languageId]` blocks from both userOverrides and workspaceOverrides so
  // workspace language overrides augment user language overrides rather than wiping them.
  const langKeys = new Set<string>();
  for (const k of Object.keys(userOverrides)) {
    if (k.startsWith('[') && k.endsWith(']')) langKeys.add(k);
  }
  for (const k of Object.keys(workspaceOverrides)) {
    if (k.startsWith('[') && k.endsWith(']')) langKeys.add(k);
  }
  for (const lk of langKeys) {
    combined[lk] = {
      ...toPlainObj(userOverrides[lk]),
      ...toPlainObj(workspaceOverrides[lk]),
    };
  }
  return combined;
}

function emitConfigurationChanged(prevSettings: Record<string, any>, nextSettings: Record<string, any>): void {
  const changedKeys = new Set<string>();
  const allKeys = new Set([...Object.keys(prevSettings), ...Object.keys(nextSettings)]);
  for (const k of allKeys) {
    if (!valuesEqual(prevSettings[k], nextSettings[k])) {
      changedKeys.add(k);
      if (k.startsWith('[') && k.endsWith(']')) {
        const prevLang = toPlainObj(prevSettings[k]);
        const nextLang = toPlainObj(nextSettings[k]);
        const subKeys = new Set([...Object.keys(prevLang), ...Object.keys(nextLang)]);
        for (const sk of subKeys) {
          if (!valuesEqual(prevLang[sk], nextLang[sk])) {
            changedKeys.add(sk);
          }
        }
      }
    }
  }
  if (changedKeys.size === 0) return;

  const event: ConfigurationChangeEvent = {
    affectsConfiguration: (section: string) => {
      if (!section) return changedKeys.size > 0;
      if (changedKeys.has(section)) return true;
      const prefix = `${section}.`;
      for (const k of changedKeys) {
        if (k.startsWith(prefix) || section.startsWith(`${k}.`)) {
          return true;
        }
      }
      return false;
    },
  };
  msEvents.emit('onDidChangeConfiguration', event);
}

interface SettingsState {
  /** Merged effective settings: Workspace > User > Default. */
  settings: Record<string, any>;
  /** User global overrides persisted in app storage. */
  userOverrides: Record<string, any>;
  /** Workspace overrides loaded from `<ws>/.mscode/settings.json`. */
  workspaceOverrides: Record<string, any>;
  /** Currently active workspace root path (null when no folder is open). */
  workspacePath: string | null;
  /** Currently selected scope in the Settings UI. */
  activeScope: SettingsScope;

  setActiveScope: (scope: SettingsScope) => void;

  /**
   * Updates a setting in the given scope (or current activeScope if omitted — falling back to 'user'
   * when no workspace folder is open).
   * Workspace scope writes lazily to `<ws>/.mscode/settings.json`.
   */
  updateSetting: (id: string, value: any, scope?: SettingsScope) => void;

  /**
   * Updates a language-scoped override under `[languageId]` (e.g. `"[typescript]": { "editor.defaultFormatter": "..." }`).
   */
  updateLanguageSetting: (languageId: string, id: string, value: any, scope?: SettingsScope) => void;

  /** Resets a single setting in the target scope (removes workspace override when in workspace scope). */
  resetSetting: (id: string, scope?: SettingsScope) => void;

  /** Loads `<workspacePath>/.mscode/settings.json` (silently empty if missing) and recomputes settings. */
  loadWorkspaceSettings: (workspacePath: string | null) => Promise<void>;

  mergeDefaults: (newDefaults: Record<string, unknown>) => void;
  resetToDefaults: (scope?: SettingsScope) => Promise<void>;
  initSettings: () => Promise<void>;
  saveSettingsToDisk: () => Promise<void>;
  saveWorkspaceSettingsToDisk: () => Promise<void>;
}

let userSaveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let workspaceSaveDebounceTimer: ReturnType<typeof setTimeout> | null = null;

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: getDefaultSettings(),
  userOverrides: {},
  workspaceOverrides: {},
  workspacePath: null,
  activeScope: 'user',

  setActiveScope: (scope) => {
    const ws = get().workspacePath;
    set({ activeScope: scope === 'workspace' && !ws ? 'user' : scope });
  },

  updateSetting: (id, value, explicitScope) => {
    const state = get();
    const targetScope: SettingsScope =
      explicitScope ?? (state.activeScope === 'workspace' && state.workspacePath ? 'workspace' : 'user');
    const defaults = getDefaultSettings();

    if (targetScope === 'workspace' && state.workspacePath) {
      const nextWs = { ...state.workspaceOverrides, [id]: value };
      const nextSettings = computeEffectiveSettings(defaults, state.userOverrides, nextWs);
      set({
        workspaceOverrides: nextWs,
        settings: nextSettings,
      });
      emitConfigurationChanged(state.settings, nextSettings);
      if (workspaceSaveDebounceTimer) clearTimeout(workspaceSaveDebounceTimer);
      workspaceSaveDebounceTimer = setTimeout(() => {
        workspaceSaveDebounceTimer = null;
        void get().saveWorkspaceSettingsToDisk();
      }, 250);
      return;
    }

    const nextUser = { ...state.userOverrides };
    if (valuesEqual(value, defaults[id])) {
      delete nextUser[id];
    } else {
      nextUser[id] = value;
    }

    const nextSettings = computeEffectiveSettings(defaults, nextUser, state.workspaceOverrides);
    set({
      userOverrides: nextUser,
      settings: nextSettings,
    });
    emitConfigurationChanged(state.settings, nextSettings);

    if (userSaveDebounceTimer) clearTimeout(userSaveDebounceTimer);
    userSaveDebounceTimer = setTimeout(() => {
      userSaveDebounceTimer = null;
      void get().saveSettingsToDisk();
    }, 250);
  },

  updateLanguageSetting: (languageId, id, value, explicitScope) => {
    const langKey = normalizeLanguageSectionKey(languageId);
    const state = get();
    const targetScope: SettingsScope =
      explicitScope ?? (state.activeScope === 'workspace' && state.workspacePath ? 'workspace' : 'user');

    const currentScopeObj =
      targetScope === 'workspace' && state.workspacePath
        ? toPlainObj(state.workspaceOverrides[langKey])
        : toPlainObj(state.userOverrides[langKey]);

    const nextBlock = { ...currentScopeObj };
    if (value === undefined) {
      delete nextBlock[id];
    } else {
      nextBlock[id] = value;
    }

    if (Object.keys(nextBlock).length === 0) {
      get().resetSetting(langKey, targetScope);
    } else {
      get().updateSetting(langKey, nextBlock, targetScope);
    }
  },

  resetSetting: (id, explicitScope) => {
    const state = get();
    const targetScope: SettingsScope =
      explicitScope ?? (state.activeScope === 'workspace' && state.workspacePath ? 'workspace' : 'user');
    const defaults = getDefaultSettings();

    if (targetScope === 'workspace' && state.workspacePath) {
      if (!(id in state.workspaceOverrides)) return;
      const nextWs = { ...state.workspaceOverrides };
      delete nextWs[id];
      const nextSettings = computeEffectiveSettings(defaults, state.userOverrides, nextWs);
      set({
        workspaceOverrides: nextWs,
        settings: nextSettings,
      });
      emitConfigurationChanged(state.settings, nextSettings);
      if (workspaceSaveDebounceTimer) clearTimeout(workspaceSaveDebounceTimer);
      workspaceSaveDebounceTimer = setTimeout(() => {
        workspaceSaveDebounceTimer = null;
        void get().saveWorkspaceSettingsToDisk();
      }, 250);
      return;
    }

    const nextUser = { ...state.userOverrides };
    delete nextUser[id];
    const nextSettings = computeEffectiveSettings(defaults, nextUser, state.workspaceOverrides);
    set({
      userOverrides: nextUser,
      settings: nextSettings,
    });
    emitConfigurationChanged(state.settings, nextSettings);
    if (userSaveDebounceTimer) clearTimeout(userSaveDebounceTimer);
    userSaveDebounceTimer = setTimeout(() => {
      userSaveDebounceTimer = null;
      void get().saveSettingsToDisk();
    }, 250);
  },

  loadWorkspaceSettings: async (workspacePath) => {
    const prevSettings = get().settings;
    const defaults = getDefaultSettings();
    const { userOverrides } = get();

    if (!workspacePath) {
      const nextSettings = computeEffectiveSettings(defaults, userOverrides, {});
      set({
        workspacePath: null,
        workspaceOverrides: {},
        activeScope: 'user',
        settings: nextSettings,
      });
      emitConfigurationChanged(prevSettings, nextSettings);
      return;
    }

    const effectiveUser = { ...defaults, ...userOverrides };
    const folderName = workspaceConfigService.getConfigFolderName(effectiveUser);
    const wsOverrides = await workspaceConfigService.readWorkspaceSettings(workspacePath, folderName);
    const nextSettings = computeEffectiveSettings(defaults, userOverrides, wsOverrides);

    set({
      workspacePath,
      workspaceOverrides: wsOverrides,
      settings: nextSettings,
    });
    emitConfigurationChanged(prevSettings, nextSettings);
  },

  mergeDefaults: (newDefaults) => {
    let changed = false;
    const prevSettings = get().settings;
    let nextSettings = prevSettings;
    set((state) => {
      const merged = { ...state.settings };
      for (const [key, val] of Object.entries(newDefaults)) {
        if (!(key in merged)) {
          merged[key] = val;
          changed = true;
        }
      }
      if (!changed) return state;
      nextSettings = merged;
      return { settings: merged };
    });
    if (changed) {
      emitConfigurationChanged(prevSettings, nextSettings);
    }
  },

  resetToDefaults: async (explicitScope) => {
    const state = get();
    const targetScope: SettingsScope = explicitScope ?? state.activeScope;
    const defaults = getDefaultSettings();

    if (targetScope === 'workspace' && state.workspacePath) {
      const nextSettings = computeEffectiveSettings(defaults, state.userOverrides, {});
      set({
        workspaceOverrides: {},
        settings: nextSettings,
      });
      emitConfigurationChanged(state.settings, nextSettings);
      await get().saveWorkspaceSettingsToDisk();
      return;
    }

    const nextSettings = computeEffectiveSettings(defaults, {}, state.workspaceOverrides);
    set({
      userOverrides: {},
      settings: nextSettings,
    });
    emitConfigurationChanged(state.settings, nextSettings);
    await get().saveSettingsToDisk();
  },

  initSettings: async () => {
    const prevSettings = get().settings;
    const defaults = getDefaultSettings();
    const { workspaceOverrides } = get();
    try {
      const jsoncText = await loadUserSettingsText();

      if (jsoncText !== null) {
        const userConfig = parseJSONC(jsoncText) || {};
        const cleanedUser: Record<string, any> = {};
        for (const [k, v] of Object.entries(userConfig)) {
          if (!valuesEqual(v, defaults[k])) {
            cleanedUser[k] = v;
          }
        }
        const nextSettings = computeEffectiveSettings(defaults, cleanedUser, workspaceOverrides);
        set({
          userOverrides: cleanedUser,
          settings: nextSettings,
        });
        emitConfigurationChanged(prevSettings, nextSettings);
      } else {
        const nextSettings = computeEffectiveSettings(defaults, {}, workspaceOverrides);
        set({
          userOverrides: {},
          settings: nextSettings,
        });
        emitConfigurationChanged(prevSettings, nextSettings);
        void get().saveSettingsToDisk();
      }
    } catch (e) {
      console.error('[settingsStore] initSettings failed safely without wiping user settings:', e);
      set({
        settings: computeEffectiveSettings(defaults, get().userOverrides, workspaceOverrides),
      });
    }
  },

  saveSettingsToDisk: async () => {
    const { userOverrides } = get();
    const defaults = getDefaultSettings();
    const overridesOnly: Record<string, any> = {};

    Object.keys(userOverrides).forEach((key) => {
      if (!valuesEqual(userOverrides[key], defaults[key])) {
        overridesOnly[key] = userOverrides[key];
      }
    });

    const jsoncString = generateSettingsJSONC(overridesOnly);
    await saveUserSettingsText(jsoncString);
  },

  saveWorkspaceSettingsToDisk: async () => {
    const { workspacePath, workspaceOverrides, settings } = get();
    if (!workspacePath) return;
    const folderName = workspaceConfigService.getConfigFolderName(settings);
    const ignoreLocal = settings['workbench.workspace.gitignoreLocal'] !== false;
    const ignoreConfigFolder = Boolean(settings['workbench.workspace.gitignoreConfigFolder']);

    await workspaceConfigService.writeWorkspaceSettings(workspacePath, workspaceOverrides, {
      folderName,
      ignoreLocal,
      ignoreConfigFolder,
    });
  },
}));