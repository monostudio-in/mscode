// src/features/settings/store/settingsStore.ts
// Layered configuration store implementing VS Code precedence:
//   Workspace (.mscode/settings.json) > User Global Settings > Default Schema
import { create } from 'zustand';
import { getDefaultSettings } from '@/features/settings/config/settingsSchema';
import { saveUserSettingsText, loadUserSettingsText } from '@/core/services/storageService';
import { generateSettingsJSONC, parseJSONC } from '@/utils/jsoncUtils';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';

export type SettingsScope = 'user' | 'workspace';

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

function computeEffectiveSettings(
  defaults: Record<string, any>,
  userOverrides: Record<string, any>,
  workspaceOverrides: Record<string, any>,
): Record<string, any> {
  return {
    ...toPlainObj(defaults),
    ...toPlainObj(userOverrides),
    ...toPlainObj(workspaceOverrides),
  };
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
      set({
        workspaceOverrides: nextWs,
        settings: computeEffectiveSettings(defaults, state.userOverrides, nextWs),
      });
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

    set({
      userOverrides: nextUser,
      settings: computeEffectiveSettings(defaults, nextUser, state.workspaceOverrides),
    });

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
      if (!(id in state.workspaceOverrides)) return;
      const nextWs = { ...state.workspaceOverrides };
      delete nextWs[id];
      set({
        workspaceOverrides: nextWs,
        settings: computeEffectiveSettings(defaults, state.userOverrides, nextWs),
      });
      if (workspaceSaveDebounceTimer) clearTimeout(workspaceSaveDebounceTimer);
      workspaceSaveDebounceTimer = setTimeout(() => {
        workspaceSaveDebounceTimer = null;
        void get().saveWorkspaceSettingsToDisk();
      }, 250);
      return;
    }

    const nextUser = { ...state.userOverrides };
    delete nextUser[id];
    set({
      userOverrides: nextUser,
      settings: computeEffectiveSettings(defaults, nextUser, state.workspaceOverrides),
    });
    if (userSaveDebounceTimer) clearTimeout(userSaveDebounceTimer);
    userSaveDebounceTimer = setTimeout(() => {
      userSaveDebounceTimer = null;
      void get().saveSettingsToDisk();
    }, 250);
  },

  loadWorkspaceSettings: async (workspacePath) => {
    const defaults = getDefaultSettings();
    const { userOverrides } = get();

    if (!workspacePath) {
      set({
        workspacePath: null,
        workspaceOverrides: {},
        activeScope: 'user',
        settings: computeEffectiveSettings(defaults, userOverrides, {}),
      });
      return;
    }

    const effectiveUser = { ...defaults, ...userOverrides };
    const folderName = workspaceConfigService.getConfigFolderName(effectiveUser);
    const wsOverrides = await workspaceConfigService.readWorkspaceSettings(workspacePath, folderName);

    set({
      workspacePath,
      workspaceOverrides: wsOverrides,
      settings: computeEffectiveSettings(defaults, userOverrides, wsOverrides),
    });
  },

  mergeDefaults: (newDefaults) => {
    set((state) => {
      const merged = { ...state.settings };
      let changed = false;

      for (const [key, val] of Object.entries(newDefaults)) {
        if (!(key in merged)) {
          merged[key] = val;
          changed = true;
        }
      }
      return changed ? { settings: merged } : state;
    });
  },

  resetToDefaults: async (explicitScope) => {
    const state = get();
    const targetScope: SettingsScope = explicitScope ?? state.activeScope;
    const defaults = getDefaultSettings();

    if (targetScope === 'workspace' && state.workspacePath) {
      set({
        workspaceOverrides: {},
        settings: computeEffectiveSettings(defaults, state.userOverrides, {}),
      });
      await get().saveWorkspaceSettingsToDisk();
      return;
    }

    set({
      userOverrides: {},
      settings: computeEffectiveSettings(defaults, {}, state.workspaceOverrides),
    });
    await get().saveSettingsToDisk();
  },

  initSettings: async () => {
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
        set({
          userOverrides: cleanedUser,
          settings: computeEffectiveSettings(defaults, cleanedUser, workspaceOverrides),
        });
      } else {
        set({
          userOverrides: {},
          settings: computeEffectiveSettings(defaults, {}, workspaceOverrides),
        });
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