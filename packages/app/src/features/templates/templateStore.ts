// packages/app/src/features/templates/templateStore.ts
// Zustand state store for Template Page overlay, persisted first-run flags, remote catalog, and setup run.

import { create } from 'zustand';
import type { TemplateDefinition, TemplateSetupRun } from './types';
import {
  BUNDLED_TEMPLATES,
  DEFAULT_REMOTE_TEMPLATES_URL,
  fetchRemoteTemplateCatalog,
  mergeBundledAndRemoteTemplates,
  readCachedRemoteCatalog,
} from './bundledTemplates';
import { useSettingsStore } from '@/features/settings/store/settingsStore';

export const TEMPLATE_FIRST_RUN_KEY = 'templates.firstRunShown';
export const TEMPLATE_PREFERENCES_SHOWN_KEY = 'templates.preferencesShown';
export const TEMPLATE_SETUP_PERSIST_KEY = 'ms-template-setup-v1';

export type TemplatePageTab = 'templates' | 'labs';

function readBoolFlag(key: string): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeBoolFlag(key: string, val: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (val) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function loadPersistedSetupRun(): TemplateSetupRun | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(TEMPLATE_SETUP_PERSIST_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as TemplateSetupRun;
  } catch {
    return null;
  }
}

export function persistSetupRun(run: TemplateSetupRun | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!run) {
      localStorage.removeItem(TEMPLATE_SETUP_PERSIST_KEY);
    } else {
      localStorage.setItem(TEMPLATE_SETUP_PERSIST_KEY, JSON.stringify(run));
    }
  } catch {
    /* ignore */
  }
}

let activeCatalogAbort: AbortController | null = null;

interface TemplateStoreState {
  isOpen: boolean;
  activeTab: TemplatePageTab;
  selectedTemplateId: string | null;
  startupPromptOpen: boolean;
  preferencesOpen: boolean;

  firstRunShown: boolean;
  preferencesShown: boolean;

  templates: TemplateDefinition[];
  isLoadingRemote: boolean;
  remoteError: string | null;
  remoteLoadedOnce: boolean;
  thumbnailCacheBust: number;

  activeSetupRun: TemplateSetupRun | null;

  openTemplates: (opts?: { tab?: TemplatePageTab; templateId?: string | null }) => void;
  closeTemplates: () => void;
  setActiveTab: (tab: TemplatePageTab) => void;
  selectTemplate: (templateId: string | null) => void;

  setStartupPromptOpen: (open: boolean) => void;
  setPreferencesOpen: (open: boolean) => void;

  markFirstRunShown: () => void;
  markPreferencesShown: () => void;
  resetFirstRun: () => void;

  loadRemoteCatalog: (force?: boolean) => Promise<void>;
  setActiveSetupRun: (run: TemplateSetupRun | null) => void;
}

const initialCachedRemote = readCachedRemoteCatalog();

export const useTemplateStore = create<TemplateStoreState>((set, get) => ({
  isOpen: false,
  activeTab: 'templates',
  selectedTemplateId: null,
  startupPromptOpen: false,
  preferencesOpen: false,

  firstRunShown: readBoolFlag(TEMPLATE_FIRST_RUN_KEY),
  preferencesShown: readBoolFlag(TEMPLATE_PREFERENCES_SHOWN_KEY),

  templates: mergeBundledAndRemoteTemplates(initialCachedRemote?.templates),
  isLoadingRemote: false,
  remoteError: null,
  remoteLoadedOnce: false,
  thumbnailCacheBust: 0,

  activeSetupRun: loadPersistedSetupRun(),

  openTemplates: (opts) => {
    const nextTab = opts?.tab ?? 'templates';
    const nextTemplateId = opts?.templateId !== undefined ? opts.templateId : null;
    set({
      isOpen: true,
      activeTab: nextTab,
      selectedTemplateId: nextTemplateId,
      startupPromptOpen: false,
    });
    if (!get().remoteLoadedOnce && !get().isLoadingRemote) {
      void get().loadRemoteCatalog(false);
    }
  },

  closeTemplates: () => {
    set({ isOpen: false, selectedTemplateId: null });
  },

  setActiveTab: (tab) => set({ activeTab: tab }),

  selectTemplate: (templateId) => set({ selectedTemplateId: templateId }),

  setStartupPromptOpen: (open) => set({ startupPromptOpen: open }),

  setPreferencesOpen: (open) => set({ preferencesOpen: open }),

  markFirstRunShown: () => {
    writeBoolFlag(TEMPLATE_FIRST_RUN_KEY, true);
    set({ firstRunShown: true });
  },

  markPreferencesShown: () => {
    writeBoolFlag(TEMPLATE_PREFERENCES_SHOWN_KEY, true);
    set({ preferencesShown: true });
  },

  resetFirstRun: () => {
    writeBoolFlag(TEMPLATE_FIRST_RUN_KEY, false);
    writeBoolFlag(TEMPLATE_PREFERENCES_SHOWN_KEY, false);
    set({ firstRunShown: false, preferencesShown: false });
  },

  loadRemoteCatalog: async (force = false) => {
    if (get().isLoadingRemote && !force) return;
    if (activeCatalogAbort) {
      activeCatalogAbort.abort();
      activeCatalogAbort = null;
    }
    const controller = new AbortController();
    activeCatalogAbort = controller;

    const remoteUrl = String(
      useSettingsStore.getState().settings['templates.remoteUrl'] || DEFAULT_REMOTE_TEMPLATES_URL,
    ).trim();

    set({ isLoadingRemote: true, remoteError: null });

    const result = await fetchRemoteTemplateCatalog(remoteUrl, controller.signal, force);
    if (controller.signal.aborted) return;

    const merged = mergeBundledAndRemoteTemplates(result.catalog?.templates ?? null);
    set((state) => ({
      templates: merged.length > 0 ? merged : BUNDLED_TEMPLATES,
      isLoadingRemote: false,
      remoteLoadedOnce: true,
      remoteError: result.error ? result.error : null,
      thumbnailCacheBust: force && !result.fromCache ? Date.now() : state.thumbnailCacheBust,
    }));
  },

  setActiveSetupRun: (run) => {
    persistSetupRun(run);
    set({ activeSetupRun: run });
  },
}));
