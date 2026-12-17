// src/features/settings/store/settingsStore.ts
// Layered configuration store implementing VS Code precedence:
//   Workspace (.mscode/settings.json) > User Global Settings > Default Schema
import { create } from 'zustand';
import { getDefaultSettings } from '@/features/settings/config/settingsSchema';
import { configRegistry } from '@/core/extensionAPI/registry/configurationRegistry';
import { saveUserSettingsText, loadUserSettingsText } from '@/core/services/storageService';
import {
  EMPTY_SETTINGS_JSONC_TEMPLATE,
  generateDefaultSettingsJSONC,
  generateSettingsJsonSchema,
  modifyJsoncText,
  parseSettingsText,
  type SettingsParseError,
} from '@/utils/jsoncUtils';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import {
  notifyVirtualDocumentChanged,
  registerVirtualDocument,
} from '@/core/services/virtualDocumentRegistry';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { toast } from '@/store/toastStore';

export type SettingsScope = 'user' | 'workspace';
export type SettingsChangeSource = 'ui' | 'editor' | 'disk';

export const USER_SETTINGS_VIRTUAL_URI = 'mscode://internal/settings.json';
export const LEGACY_USER_SETTINGS_VIRTUAL_URI = 'mscode://user/settings.json';
export const DEFAULT_SETTINGS_VIRTUAL_URI = 'mscode://internal/default-settings.json';
export const SETTINGS_SCHEMA_VIRTUAL_URI = 'mscode://internal/settings.schema.json';

export interface SettingsTextChangeEvent {
  scope: SettingsScope;
  text: string;
  source: SettingsChangeSource;
}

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

const settingsTextListeners = new Set<(event: SettingsTextChangeEvent) => void>();

export function onDidChangeSettingsText(
  listener: (event: SettingsTextChangeEvent) => void,
): () => void {
  settingsTextListeners.add(listener);
  return () => {
    settingsTextListeners.delete(listener);
  };
}

function emitSettingsTextChanged(
  scope: SettingsScope,
  text: string,
  source: SettingsChangeSource,
): void {
  for (const listener of Array.from(settingsTextListeners)) {
    try {
      listener({ scope, text, source });
    } catch {
      /* ignore listener errors */
    }
  }
  if (scope === 'user') {
    notifyVirtualDocumentChanged(USER_SETTINGS_VIRTUAL_URI, text);
  }
}

function notifySyntaxErrorBeforeUiEdit(scope: SettingsScope): void {
  toast.warning(
    scope === 'workspace'
      ? 'Workspace settings.json has syntax errors — fix it first'
      : 'User settings.json has syntax errors — fix it first',
    {
      action: {
        label: 'Open',
        onClick: () => {
          void import('@/core/extensionAPI/registry/commandRegistry').then(({ commands }) =>
            commands.executeCommand(
              scope === 'workspace'
                ? 'workbench.action.openWorkspaceSettingsFile'
                : 'workbench.action.openSettingsJson',
            ),
          );
        },
      },
    },
  );
}

interface SettingsState {
  /** Merged effective settings: Workspace > User > Default. */
  settings: Record<string, any>;
  /** User global overrides parsed from User settings.json. */
  userOverrides: Record<string, any>;
  /** Workspace overrides loaded from `<ws>/.mscode/settings.json`. */
  workspaceOverrides: Record<string, any>;
  /** Raw JSONC text for User settings (null if file does not exist yet). */
  userRawText: string | null;
  /** Raw JSONC text for Workspace settings (null if file does not exist yet). */
  workspaceRawText: string | null;
  /** Parse error status per scope — blocks destructive UI overwrites when non-null. */
  parseError: {
    user: SettingsParseError[] | null;
    workspace: SettingsParseError[] | null;
  };
  /** Currently active workspace root path (null when no folder is open). */
  workspacePath: string | null;
  /** Currently selected scope in the Settings UI. */
  activeScope: SettingsScope;

  setActiveScope: (scope: SettingsScope) => void;
  getUserSettingsDocumentText: () => string;
  getWorkspaceSettingsDocumentText: () => string;

  /**
   * Updates a setting in the given scope (or current activeScope if omitted — falling back to 'user'
   * when no workspace folder is open).
   * Preserves comments/formatting/unknown keys and refuses to overwrite when JSONC has syntax errors.
   */
  updateSetting: (id: string, value: any, scope?: SettingsScope) => void;

  /**
   * Updates a language-scoped override under `[languageId]` (e.g. `"[markdown]": { "editor.tabSize": 2 }`).
   */
  updateLanguageSetting: (languageId: string, id: string, value: any, scope?: SettingsScope) => void;

  /** Resets a single setting in the target scope. */
  resetSetting: (id: string, scope?: SettingsScope) => void;

  /** Applies raw JSONC text for User settings (from editor save or disk), guarding last-good overrides on parse error. */
  applyUserSettingsText: (
    text: string,
    source?: SettingsChangeSource,
  ) => Promise<{ ok: boolean; errors?: SettingsParseError[] }>;

  /** Loads `<workspacePath>/.mscode/settings.json` (distinguishing missing/empty/error) and recomputes settings. */
  loadWorkspaceSettings: (
    workspacePath: string | null,
    source?: SettingsChangeSource,
  ) => Promise<void>;

  mergeDefaults: (newDefaults: Record<string, unknown>) => void;
  resetToDefaults: (scope?: SettingsScope) => Promise<void>;
  initSettings: () => Promise<void>;
  saveSettingsToDisk: () => Promise<void>;
  saveWorkspaceSettingsToDisk: () => Promise<void>;
}

let userSaveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let workspaceSaveDebounceTimer: ReturnType<typeof setTimeout> | null = null;

function cancelPendingSave(scope: SettingsScope): void {
  if (scope === 'user' && userSaveDebounceTimer) {
    clearTimeout(userSaveDebounceTimer);
    userSaveDebounceTimer = null;
  }
  if (scope === 'workspace' && workspaceSaveDebounceTimer) {
    clearTimeout(workspaceSaveDebounceTimer);
    workspaceSaveDebounceTimer = null;
  }
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: getDefaultSettings(),
  userOverrides: {},
  workspaceOverrides: {},
  userRawText: null,
  workspaceRawText: null,
  parseError: {
    user: null,
    workspace: null,
  },
  workspacePath: null,
  activeScope: 'user',

  setActiveScope: (scope) => {
    const ws = get().workspacePath;
    set({ activeScope: scope === 'workspace' && !ws ? 'user' : scope });
  },

  getUserSettingsDocumentText: () => {
    return get().userRawText ?? EMPTY_SETTINGS_JSONC_TEMPLATE;
  },

  getWorkspaceSettingsDocumentText: () => {
    return get().workspaceRawText ?? EMPTY_SETTINGS_JSONC_TEMPLATE;
  },

  updateSetting: (id, value, explicitScope) => {
    const state = get();
    const targetScope: SettingsScope =
      explicitScope ?? (state.activeScope === 'workspace' && state.workspacePath ? 'workspace' : 'user');

    if (targetScope === 'workspace' && state.workspacePath) {
      if (state.parseError.workspace) {
        notifySyntaxErrorBeforeUiEdit('workspace');
        return;
      }
      const nextRaw = modifyJsoncText(state.workspaceRawText, [id], value);
      const parsed = parseSettingsText(nextRaw);
      const nextWs = parsed.ok ? parsed.value : { ...state.workspaceOverrides, [id]: value };
      const defaults = getDefaultSettings();
      const nextSettings = computeEffectiveSettings(defaults, state.userOverrides, nextWs);

      set({
        workspaceRawText: nextRaw,
        workspaceOverrides: nextWs,
        settings: nextSettings,
        parseError: { ...state.parseError, workspace: null },
      });
      emitConfigurationChanged(state.settings, nextSettings);
      emitSettingsTextChanged('workspace', nextRaw, 'ui');

      if (workspaceSaveDebounceTimer) clearTimeout(workspaceSaveDebounceTimer);
      workspaceSaveDebounceTimer = setTimeout(() => {
        workspaceSaveDebounceTimer = null;
        void get().saveWorkspaceSettingsToDisk();
      }, 250);
      return;
    }

    if (state.parseError.user) {
      notifySyntaxErrorBeforeUiEdit('user');
      return;
    }

    const defaults = getDefaultSettings();
    const writeVal = valuesEqual(value, defaults[id]) ? undefined : value;
    const nextRaw = modifyJsoncText(state.userRawText, [id], writeVal);
    const parsed = parseSettingsText(nextRaw);
    const nextUser = parsed.ok
      ? parsed.value
      : (() => {
          const fallback = { ...state.userOverrides };
          if (writeVal === undefined) delete fallback[id];
          else fallback[id] = writeVal;
          return fallback;
        })();

    const nextSettings = computeEffectiveSettings(defaults, nextUser, state.workspaceOverrides);
    set({
      userRawText: nextRaw,
      userOverrides: nextUser,
      settings: nextSettings,
      parseError: { ...state.parseError, user: null },
    });
    emitConfigurationChanged(state.settings, nextSettings);
    emitSettingsTextChanged('user', nextRaw, 'ui');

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

    if (targetScope === 'workspace' && state.workspacePath) {
      if (state.parseError.workspace) {
        notifySyntaxErrorBeforeUiEdit('workspace');
        return;
      }
      let nextRaw = modifyJsoncText(state.workspaceRawText, [langKey, id], value);
      let parsed = parseSettingsText(nextRaw);
      if (parsed.ok && value === undefined) {
        const block = toPlainObj(parsed.value[langKey]);
        if (Object.keys(block).length === 0 && langKey in parsed.value) {
          nextRaw = modifyJsoncText(nextRaw, [langKey], undefined);
          parsed = parseSettingsText(nextRaw);
        }
      }
      const defaults = getDefaultSettings();
      const nextWs = parsed.ok ? parsed.value : state.workspaceOverrides;
      const nextSettings = computeEffectiveSettings(defaults, state.userOverrides, nextWs);
      set({
        workspaceRawText: nextRaw,
        workspaceOverrides: nextWs,
        settings: nextSettings,
        parseError: { ...state.parseError, workspace: null },
      });
      emitConfigurationChanged(state.settings, nextSettings);
      emitSettingsTextChanged('workspace', nextRaw, 'ui');

      if (workspaceSaveDebounceTimer) clearTimeout(workspaceSaveDebounceTimer);
      workspaceSaveDebounceTimer = setTimeout(() => {
        workspaceSaveDebounceTimer = null;
        void get().saveWorkspaceSettingsToDisk();
      }, 250);
      return;
    }

    if (state.parseError.user) {
      notifySyntaxErrorBeforeUiEdit('user');
      return;
    }

    let nextRaw = modifyJsoncText(state.userRawText, [langKey, id], value);
    let parsed = parseSettingsText(nextRaw);
    if (parsed.ok && value === undefined) {
      const block = toPlainObj(parsed.value[langKey]);
      if (Object.keys(block).length === 0 && langKey in parsed.value) {
        nextRaw = modifyJsoncText(nextRaw, [langKey], undefined);
        parsed = parseSettingsText(nextRaw);
      }
    }
    const defaults = getDefaultSettings();
    const nextUser = parsed.ok ? parsed.value : state.userOverrides;
    const nextSettings = computeEffectiveSettings(defaults, nextUser, state.workspaceOverrides);
    set({
      userRawText: nextRaw,
      userOverrides: nextUser,
      settings: nextSettings,
      parseError: { ...state.parseError, user: null },
    });
    emitConfigurationChanged(state.settings, nextSettings);
    emitSettingsTextChanged('user', nextRaw, 'ui');

    if (userSaveDebounceTimer) clearTimeout(userSaveDebounceTimer);
    userSaveDebounceTimer = setTimeout(() => {
      userSaveDebounceTimer = null;
      void get().saveSettingsToDisk();
    }, 250);
  },

  resetSetting: (id, explicitScope) => {
    const state = get();
    const targetScope: SettingsScope =
      explicitScope ?? (state.activeScope === 'workspace' && state.workspacePath ? 'workspace' : 'user');
    const defaults = getDefaultSettings();

    if (targetScope === 'workspace' && state.workspacePath) {
      if (state.parseError.workspace) {
        notifySyntaxErrorBeforeUiEdit('workspace');
        return;
      }
      if (!(id in state.workspaceOverrides)) return;
      const nextRaw = modifyJsoncText(state.workspaceRawText, [id], undefined);
      const parsed = parseSettingsText(nextRaw);
      const nextWs = parsed.ok
        ? parsed.value
        : (() => {
            const copy = { ...state.workspaceOverrides };
            delete copy[id];
            return copy;
          })();
      const nextSettings = computeEffectiveSettings(defaults, state.userOverrides, nextWs);
      set({
        workspaceRawText: nextRaw,
        workspaceOverrides: nextWs,
        settings: nextSettings,
        parseError: { ...state.parseError, workspace: null },
      });
      emitConfigurationChanged(state.settings, nextSettings);
      emitSettingsTextChanged('workspace', nextRaw, 'ui');

      if (workspaceSaveDebounceTimer) clearTimeout(workspaceSaveDebounceTimer);
      workspaceSaveDebounceTimer = setTimeout(() => {
        workspaceSaveDebounceTimer = null;
        void get().saveWorkspaceSettingsToDisk();
      }, 250);
      return;
    }

    if (state.parseError.user) {
      notifySyntaxErrorBeforeUiEdit('user');
      return;
    }

    const nextRaw = modifyJsoncText(state.userRawText, [id], undefined);
    const parsed = parseSettingsText(nextRaw);
    const nextUser = parsed.ok
      ? parsed.value
      : (() => {
          const copy = { ...state.userOverrides };
          delete copy[id];
          return copy;
        })();
    const nextSettings = computeEffectiveSettings(defaults, nextUser, state.workspaceOverrides);
    set({
      userRawText: nextRaw,
      userOverrides: nextUser,
      settings: nextSettings,
      parseError: { ...state.parseError, user: null },
    });
    emitConfigurationChanged(state.settings, nextSettings);
    emitSettingsTextChanged('user', nextRaw, 'ui');

    if (userSaveDebounceTimer) clearTimeout(userSaveDebounceTimer);
    userSaveDebounceTimer = setTimeout(() => {
      userSaveDebounceTimer = null;
      void get().saveSettingsToDisk();
    }, 250);
  },

  applyUserSettingsText: async (text, source = 'editor') => {
    cancelPendingSave('user');
    const state = get();
    const defaults = getDefaultSettings();

    if (source === 'editor') {
      await saveUserSettingsText(text);
    }

    const parsed = parseSettingsText(text);
    if (!parsed.ok) {
      set({
        userRawText: text,
        parseError: { ...state.parseError, user: parsed.errors },
      });
      if (source === 'editor') {
        toast.warning('User settings.json contains syntax errors — keeping previous valid settings');
      }
      return { ok: false, errors: parsed.errors };
    }

    const nextSettings = computeEffectiveSettings(defaults, parsed.value, state.workspaceOverrides);
    set({
      userRawText: text,
      userOverrides: parsed.value,
      settings: nextSettings,
      parseError: { ...state.parseError, user: null },
    });
    emitConfigurationChanged(state.settings, nextSettings);
    emitSettingsTextChanged('user', text, source);
    return { ok: true };
  },

  loadWorkspaceSettings: async (workspacePath, source = 'disk') => {
    cancelPendingSave('workspace');
    contextKeyService.setContext('workspacePath', workspacePath);
    const state = get();
    const prevSettings = state.settings;
    const defaults = getDefaultSettings();
    const { userOverrides } = state;

    if (!workspacePath) {
      const nextSettings = computeEffectiveSettings(defaults, userOverrides, {});
      set({
        workspacePath: null,
        workspaceOverrides: {},
        workspaceRawText: null,
        parseError: { ...state.parseError, workspace: null },
        activeScope: 'user',
        settings: nextSettings,
      });
      emitConfigurationChanged(prevSettings, nextSettings);
      return;
    }

    const effectiveUser = { ...defaults, ...userOverrides };
    const folderName = workspaceConfigService.getConfigFolderName(effectiveUser);
    const result = await workspaceConfigService.readWorkspaceSettingsResult(workspacePath, folderName);

    if (result.status === 'error') {
      // Keep last good workspace overrides active when disk/editor JSON has syntax errors
      const keptWs = state.workspacePath === workspacePath ? state.workspaceOverrides : {};
      const nextSettings = computeEffectiveSettings(defaults, userOverrides, keptWs);
      set({
        workspacePath,
        workspaceRawText: result.rawText,
        workspaceOverrides: keptWs,
        parseError: { ...state.parseError, workspace: result.errors },
        settings: nextSettings,
      });
      if (source === 'editor') {
        toast.warning('Workspace settings.json contains syntax errors — keeping previous valid settings');
      }
      return;
    }

    const wsOverrides = result.overrides ?? {};
    const nextSettings = computeEffectiveSettings(defaults, userOverrides, wsOverrides);

    set({
      workspacePath,
      workspaceRawText: result.rawText,
      workspaceOverrides: wsOverrides,
      parseError: { ...state.parseError, workspace: null },
      settings: nextSettings,
    });
    emitConfigurationChanged(prevSettings, nextSettings);
    if (result.rawText !== null) {
      emitSettingsTextChanged('workspace', result.rawText, source);
    }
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
    notifyDefaultSettingsDocsChanged();
  },

  resetToDefaults: async (explicitScope) => {
    const state = get();
    const targetScope: SettingsScope = explicitScope ?? state.activeScope;
    const defaults = getDefaultSettings();

    if (targetScope === 'workspace' && state.workspacePath) {
      cancelPendingSave('workspace');
      const nextSettings = computeEffectiveSettings(defaults, state.userOverrides, {});
      set({
        workspaceRawText: EMPTY_SETTINGS_JSONC_TEMPLATE,
        workspaceOverrides: {},
        parseError: { ...state.parseError, workspace: null },
        settings: nextSettings,
      });
      emitConfigurationChanged(state.settings, nextSettings);
      emitSettingsTextChanged('workspace', EMPTY_SETTINGS_JSONC_TEMPLATE, 'ui');
      await get().saveWorkspaceSettingsToDisk();
      return;
    }

    cancelPendingSave('user');
    const nextSettings = computeEffectiveSettings(defaults, {}, state.workspaceOverrides);
    set({
      userRawText: EMPTY_SETTINGS_JSONC_TEMPLATE,
      userOverrides: {},
      parseError: { ...state.parseError, user: null },
      settings: nextSettings,
    });
    emitConfigurationChanged(state.settings, nextSettings);
    emitSettingsTextChanged('user', EMPTY_SETTINGS_JSONC_TEMPLATE, 'ui');
    await get().saveSettingsToDisk();
  },

  initSettings: async () => {
    const state = get();
    const prevSettings = state.settings;
    const defaults = getDefaultSettings();
    const { workspaceOverrides } = state;
    try {
      const jsoncText = await loadUserSettingsText();

      if (jsoncText !== null) {
        const parsed = parseSettingsText(jsoncText);
        if (!parsed.ok) {
          // Preserve in-memory overrides and raw disk text without overwriting
          set({
            userRawText: jsoncText,
            parseError: { ...get().parseError, user: parsed.errors },
            settings: computeEffectiveSettings(defaults, get().userOverrides, workspaceOverrides),
          });
          return;
        }

        const nextSettings = computeEffectiveSettings(defaults, parsed.value, workspaceOverrides);
        set({
          userRawText: jsoncText,
          userOverrides: parsed.value,
          parseError: { ...get().parseError, user: null },
          settings: nextSettings,
        });
        emitConfigurationChanged(prevSettings, nextSettings);
      } else {
        // Missing user settings file: do not write defaults/files eagerly
        const nextSettings = computeEffectiveSettings(defaults, {}, workspaceOverrides);
        set({
          userRawText: null,
          userOverrides: {},
          parseError: { ...get().parseError, user: null },
          settings: nextSettings,
        });
        emitConfigurationChanged(prevSettings, nextSettings);
      }
    } catch (e) {
      console.error('[settingsStore] initSettings failed safely without wiping user settings:', e);
      set({
        settings: computeEffectiveSettings(defaults, get().userOverrides, workspaceOverrides),
      });
    }
  },

  saveSettingsToDisk: async () => {
    const { userRawText, parseError } = get();
    if (parseError.user) return;
    const textToWrite = userRawText ?? EMPTY_SETTINGS_JSONC_TEMPLATE;
    await saveUserSettingsText(textToWrite);
  },

  saveWorkspaceSettingsToDisk: async () => {
    const { workspacePath, workspaceRawText, settings, parseError } = get();
    if (!workspacePath || parseError.workspace) return;
    const folderName = workspaceConfigService.getConfigFolderName(settings);
    const ignoreLocal = settings['workbench.workspace.gitignoreLocal'] !== false;
    const ignoreConfigFolder = Boolean(settings['workbench.workspace.gitignoreConfigFolder']);

    await workspaceConfigService.writeWorkspaceSettingsText(
      workspacePath,
      workspaceRawText ?? EMPTY_SETTINGS_JSONC_TEMPLATE,
      {
        folderName,
        ignoreLocal,
        ignoreConfigFolder,
      },
    );
  },
}));

function buildDefaultSettingsText(): string {
  return generateDefaultSettingsJSONC(configRegistry.getAllSettings());
}

function buildSettingsSchemaText(): string {
  return `${JSON.stringify(generateSettingsJsonSchema(configRegistry.getAllSettings()), null, 2)}\n`;
}

function notifyDefaultSettingsDocsChanged(): void {
  notifyVirtualDocumentChanged(DEFAULT_SETTINGS_VIRTUAL_URI, buildDefaultSettingsText());
  notifyVirtualDocumentChanged(SETTINGS_SCHEMA_VIRTUAL_URI, buildSettingsSchemaText());
}

configRegistry.subscribe(() => {
  notifyDefaultSettingsDocsChanged();
});

registerVirtualDocument(USER_SETTINGS_VIRTUAL_URI, {
  title: 'settings.json',
  language: 'jsonc',
  readOnly: false,
  read: () => useSettingsStore.getState().getUserSettingsDocumentText(),
  write: async (text: string) => {
    await useSettingsStore.getState().applyUserSettingsText(text, 'editor');
  },
});

registerVirtualDocument(DEFAULT_SETTINGS_VIRTUAL_URI, {
  title: 'Default Settings',
  language: 'jsonc',
  readOnly: true,
  read: () => buildDefaultSettingsText(),
});

registerVirtualDocument(SETTINGS_SCHEMA_VIRTUAL_URI, {
  title: 'settings.schema.json',
  language: 'json',
  readOnly: true,
  read: () => buildSettingsSchemaText(),
});