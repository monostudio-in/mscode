// src/store/filePickerTabStore.ts
// Globally persisted FilePicker tabs (independent of active workspace).

import { create } from 'zustand';
import { loadGlobalState, saveGlobalState } from '@/core/services/storageService';
import {
  closeFilePickerTab,
  createFilePickerTab,
  normalizeFilePickerTabsSnapshot,
  type FilePickerTab,
  type FilePickerTabsSnapshot,
} from '@/ui/components/FilePicker/filePickerTabs';

const FILE_PICKER_TABS_LS_KEY = 'mscode.filePicker.tabs';

function readLocalSnapshot(): FilePickerTabsSnapshot | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(FILE_PICKER_TABS_LS_KEY);
    if (!raw) return null;
    return normalizeFilePickerTabsSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeLocalSnapshot(snapshot: FilePickerTabsSnapshot): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(FILE_PICKER_TABS_LS_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore storage quota errors
  }
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let persistChain: Promise<void> = Promise.resolve();

function scheduleGlobalPersist(getSnapshot: () => FilePickerTabsSnapshot): void {
  const immediate = getSnapshot();
  writeLocalSnapshot(immediate);
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const latest = getSnapshot();
    const run = async () => {
      const config = (await loadGlobalState()) || {};
      await saveGlobalState({
        ...config,
        filePickerTabs: latest,
      });
    };
    persistChain = persistChain.then(run, run);
  }, 160);
}

interface FilePickerTabStoreState {
  tabs: FilePickerTab[];
  activeTabId: string | null;
  hydrated: boolean;

  loadTabs: () => Promise<void>;
  openPathInNewTab: (path: string, navStack?: string[]) => FilePickerTab;
  setActiveTab: (tabId: string | null) => void;
  updateTabLocation: (tabId: string, path: string, navStack: string[]) => void;
  closeTab: (tabId: string) => void;
  saveTabScroll: (tabId: string, path: string, scrollTop: number) => void;
  ensureTabForPath: (path: string, navStack?: string[]) => FilePickerTab;
}

const initialLocal = readLocalSnapshot();

export const useFilePickerTabStore = create<FilePickerTabStoreState>((set, get) => {
  const snapshotOf = (): FilePickerTabsSnapshot => ({
    tabs: get().tabs,
    activeTabId: get().activeTabId,
  });

  return {
    tabs: initialLocal?.tabs ?? [],
    activeTabId: initialLocal?.activeTabId ?? null,
    hydrated: false,

    loadTabs: async () => {
      try {
        const config = await loadGlobalState();
        if (config && config.filePickerTabs) {
          const normalized = normalizeFilePickerTabsSnapshot(config.filePickerTabs);
          set({ ...normalized, hydrated: true });
          writeLocalSnapshot(normalized);
          return;
        }
        const local = readLocalSnapshot();
        if (local) {
          set({ ...local, hydrated: true });
          return;
        }
      } catch {
        // ignore read failures
      }
      set({ hydrated: true });
    },

    openPathInNewTab: (path, navStack) => {
      const trimmed = typeof path === 'string' ? path.trim() : '';
      if (!trimmed || trimmed === 'ROOT') {
        const existingStorage = get().tabs.find((t) => !t.path || t.path.trim() === 'ROOT');
        if (existingStorage) {
          if (get().activeTabId !== existingStorage.id) {
            set({ activeTabId: existingStorage.id });
            scheduleGlobalPersist(snapshotOf);
          }
          return existingStorage;
        }
        set({ activeTabId: null });
        scheduleGlobalPersist(snapshotOf);
        return { id: 'ROOT', number: 1, path: 'ROOT', navStack: ['ROOT'] };
      }
      const newTab = createFilePickerTab(get().tabs, trimmed, navStack);
      set((prev) => ({
        tabs: [...prev.tabs, newTab],
        activeTabId: newTab.id,
      }));
      scheduleGlobalPersist(snapshotOf);
      return newTab;
    },

    ensureTabForPath: (path, navStack) => {
      const trimmed = typeof path === 'string' ? path.trim() : '';
      if (!trimmed || trimmed === 'ROOT') {
        const existingStorage = get().tabs.find((t) => !t.path || t.path.trim() === 'ROOT');
        if (existingStorage) {
          if (get().activeTabId !== existingStorage.id) {
            set({ activeTabId: existingStorage.id });
            scheduleGlobalPersist(snapshotOf);
          }
          return existingStorage;
        }
        if (get().activeTabId !== null) {
          set({ activeTabId: null });
          scheduleGlobalPersist(snapshotOf);
        }
        return { id: 'ROOT', number: 1, path: 'ROOT', navStack: ['ROOT'] };
      }
      const existing = get().tabs.find((t) => t.path === trimmed);
      if (existing) {
        if (get().activeTabId !== existing.id) {
          set({ activeTabId: existing.id });
          scheduleGlobalPersist(snapshotOf);
        }
        return existing;
      }
      return get().openPathInNewTab(trimmed, navStack);
    },

    setActiveTab: (tabId) => {
      if (tabId !== null && !get().tabs.some((t) => t.id === tabId)) {
        return;
      }
      if (get().activeTabId === tabId) return;
      set({ activeTabId: tabId });
      scheduleGlobalPersist(snapshotOf);
    },

    updateTabLocation: (tabId, path, navStack) => {
      if (!path || path === 'ROOT') return;
      let changed = false;
      const nextTabs = get().tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        const sameStack =
          tab.navStack.length === navStack.length &&
          tab.navStack.every((s, i) => s === navStack[i]);
        if (tab.path === path && sameStack) return tab;
        changed = true;
        return {
          ...tab,
          path,
          navStack: [...navStack],
        };
      });
      if (!changed) return;
      set({ tabs: nextTabs });
      scheduleGlobalPersist(snapshotOf);
    },

    closeTab: (tabId) => {
      const next = closeFilePickerTab(snapshotOf(), tabId);
      set(next);
      scheduleGlobalPersist(snapshotOf);
    },

    saveTabScroll: (tabId, path, scrollTop) => {
      if (!path || path === 'ROOT') return;
      const rounded = Math.max(0, Math.round(scrollTop));
      let changed = false;
      const nextTabs = get().tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        const prevVal = tab.scrollByPath?.[path] ?? 0;
        if (prevVal === rounded) return tab;
        changed = true;
        return {
          ...tab,
          scrollByPath: {
            ...(tab.scrollByPath ?? {}),
            [path]: rounded,
          },
        };
      });
      if (!changed) return;
      set({ tabs: nextTabs });
      scheduleGlobalPersist(snapshotOf);
    },
  };
});
