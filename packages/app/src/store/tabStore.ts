// src/store/tabStore.ts
import { create } from 'zustand';
import { saveWorkspaceState, loadWorkspaceState } from '@/core/services/storageService';
import { accessLRUItem, removeLRUItem } from '@/utils/lruUtils';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { recordFileOpened } from '@/core/services/fileMetadataService';
import { clearExternalConflictForTab } from '@/core/services/externalFileSyncService';
import {
  clearCleanContentFingerprint,
  migrateCleanContentFingerprint,
} from '@/core/utils/contentFingerprint';
import { getActiveTextEditorSnapshot } from '@/core/extensionAPI/modules/window/editorAPI';
import { contextKeyService } from '@/core/keybindings/contextKeyService';

function syncActiveTabTypeContext(tab: Tab | undefined): void {
  const resolvedType = tab?.type === 'fallback_text' ? 'code' : (tab?.type ?? '');
  contextKeyService.setContext('activeTabType', resolvedType);
}

const TAB_SCROLL_SNAPSHOT_KEY = 'ms-tab-scroll-snapshot';
const MAX_TAB_SCROLL_WORKSPACES = 12;

interface TabScrollSnapshotEntry {
  scrollLeft: number;
  savedAt: number;
}

function tabScrollWsKey(workspacePath: string | null): string {
  return workspacePath || '__default_workspace__';
}

function readTabScrollSnapshot(workspacePath: string | null): TabScrollSnapshotEntry | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(TAB_SCROLL_SNAPSHOT_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, TabScrollSnapshotEntry>;
    const entry = map?.[tabScrollWsKey(workspacePath)];
    if (entry && typeof entry.scrollLeft === 'number' && Number.isFinite(entry.scrollLeft)) {
      return entry;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function writeTabScrollSnapshot(workspacePath: string | null, scrollLeft: number, savedAt: number): void {
  if (typeof localStorage === 'undefined') return;
  try {
    let map: Record<string, TabScrollSnapshotEntry> = {};
    try {
      const raw = localStorage.getItem(TAB_SCROLL_SNAPSHOT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          map = parsed;
        }
      }
    } catch {
      map = {};
    }
    map[tabScrollWsKey(workspacePath)] = { scrollLeft, savedAt };
    const keys = Object.keys(map);
    if (keys.length > MAX_TAB_SCROLL_WORKSPACES) {
      keys
        .sort((a, b) => (map[b]?.savedAt ?? 0) - (map[a]?.savedAt ?? 0))
        .slice(MAX_TAB_SCROLL_WORKSPACES)
        .forEach((k) => delete map[k]);
    }
    localStorage.setItem(TAB_SCROLL_SNAPSHOT_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

let tabScrollSaveTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Defines the schema for a workspace tab.
 */
export interface Tab {
  id: string;
  type: 'code' | 'extension' | 'page' | 'settings' | 'image' | 'welcome' | 'termis' | 'keybindings' | 'diff' | 'browser' | 'custom' | string;
  title: string;
  filePath?: string;
  icon?: string;
  readOnly?: boolean;
  showQuickBar?: boolean; 
  showStatusBar?: boolean;
  showBreadcrumb?: boolean;
  diffData?: {
    originalContent: string;
    modifiedContent: string | null;
    readOnly: boolean;
    filePath: string;
    gitDiffContext?: {
      cwd: string;
      filePath: string;
      isStaged: boolean;
    };
  };
}

/**
 * Interface representing the tab manager state and operations.
 */
interface TabState {
  currentWorkspacePath: string | null;
  tabs: Tab[];
  activeTabId: string | null;
  recentTabIds: string[];
  tabBarScrollLeft: number;

  addTab: (tab: Tab) => void;
  closeTab: (id: string) => void;
  setActiveTab: (id: string) => void;
  reorderTabs: (ids: string[]) => void;
  setTabBarScrollLeft: (scrollLeft: number) => void;

  updateTab: (id: string, updates: Partial<Tab>) => void;
  /** Updates tab IDs and file paths recursively, typically after folder/file renames. */
  updateTabPaths: (oldPath: string, newPath: string) => void;

  initTabs: (workspacePath: string | null) => Promise<void>;
  saveTabsToStorage: () => Promise<void>;
  clearTabs: () => void;
}

/**
 * Global store for managing active workspace tabs, active selection, and history.
 */
export const useTabStore = create<TabState>((set, get) => ({
  currentWorkspacePath: null,
  tabs: [],
  activeTabId: null,
  recentTabIds: [],
  tabBarScrollLeft: 0,

  addTab: (tab) => {
    const { tabs, recentTabIds, saveTabsToStorage } = get();
    const processedTab: Tab = {
      ...tab,
      showStatusBar: tab.showStatusBar ?? (tab.type === 'page' || tab.type === 'code'),
      showBreadcrumb: tab.showBreadcrumb ?? (tab.type === 'code')
    };

    const exists = tabs.find(t => t.id === processedTab.id);
    if (!exists) {
      set({ 
        tabs: [...tabs, processedTab], 
        activeTabId: processedTab.id,
        recentTabIds: accessLRUItem(recentTabIds, processedTab.id)
      });
    } else {
      // Update existing tab data if it re-opens
      const updatedTabs = tabs.map(t => 
        t.id === processedTab.id ? { ...t, ...processedTab } : t
      );
      
      set({ 
        tabs: updatedTabs,
        activeTabId: processedTab.id,
        recentTabIds: accessLRUItem(recentTabIds, processedTab.id)
      });
    }
    
    syncActiveTabTypeContext(processedTab);
    msEvents.emit('onDidOpenTab', processedTab);
    msEvents.emit('onDidChangeActiveTab', processedTab);
    queueMicrotask(() => {
      msEvents.emit('onDidChangeActiveTextEditor', getActiveTextEditorSnapshot());
    });
    saveTabsToStorage();
  },

  closeTab: (id) => {
    const { tabs, activeTabId, recentTabIds, saveTabsToStorage } = get();
    const closingTab = tabs.find(t => t.id === id);
    const newTabs = tabs.filter(t => t.id !== id);
    const newRecentIds = removeLRUItem(recentTabIds, id); 
    
    let newActive = activeTabId;
    if (activeTabId === id) {
      newActive = newRecentIds.length > 0 ? newRecentIds[0] : null; 
    }
    
    const nextActiveTab = newTabs.find(t => t.id === newActive);
    set({ tabs: newTabs, activeTabId: newActive, recentTabIds: newRecentIds });
    syncActiveTabTypeContext(nextActiveTab);
    msEvents.emit('onDidCloseTab', id);
    if (activeTabId === id) {
      msEvents.emit('onDidChangeActiveTab', nextActiveTab);
      queueMicrotask(() => {
        msEvents.emit('onDidChangeActiveTextEditor', getActiveTextEditorSnapshot());
      });
    }
    saveTabsToStorage();

    // Drop editor buffer cache & conflict baseline so closing without saving
    // and reopening always loads fresh content from disk.
    clearExternalConflictForTab(id, closingTab?.filePath);
    clearCleanContentFingerprint(id);
    const vs = useEditorViewStateStore.getState().viewStates;
    if (vs[id] !== undefined) {
      const next = { ...vs };
      delete next[id];
      useEditorViewStateStore.setState({ viewStates: next });
      void useEditorViewStateStore.getState().saveToStorage();
    }
  },

  setActiveTab: (id) => {
    set(state => ({ 
      activeTabId: id,
      recentTabIds: accessLRUItem(state.recentTabIds, id)
    }));
    
    const activeTab = get().tabs.find(t => t.id === id);
    syncActiveTabTypeContext(activeTab);
    if (activeTab?.filePath) {
      recordFileOpened(activeTab.filePath, get().currentWorkspacePath);
    }
    msEvents.emit('onDidChangeActiveTab', activeTab);
    queueMicrotask(() => {
      msEvents.emit('onDidChangeActiveTextEditor', getActiveTextEditorSnapshot());
    });
    
    get().saveTabsToStorage();
  },

  reorderTabs: (ids) => {
    const { tabs, saveTabsToStorage } = get();
    const reordered = ids
      .map(id => tabs.find(t => t.id === id))
      .filter((t): t is Tab => t !== undefined);

    const changed = reordered.some((t, i) => tabs[i]?.id !== t.id);
    if (!changed) return;

    set({ tabs: reordered });
    saveTabsToStorage();
  },

  setTabBarScrollLeft: (scrollLeft) => {
    const safeScrollLeft = Math.max(0, Math.round(Number.isFinite(scrollLeft) ? scrollLeft : 0));
    const { currentWorkspacePath } = get();
    set({ tabBarScrollLeft: safeScrollLeft });
    writeTabScrollSnapshot(currentWorkspacePath, safeScrollLeft, Date.now());
    if (tabScrollSaveTimer) clearTimeout(tabScrollSaveTimer);
    tabScrollSaveTimer = setTimeout(() => {
      tabScrollSaveTimer = null;
      void get().saveTabsToStorage();
    }, 450);
  },
  
  // Perticular tab's data update
  updateTab: (id, updates) => set((state) => ({
    tabs: state.tabs.map(tab => tab.id === id ? { ...tab, ...updates } : tab)
  })),

  updateTabPaths: (oldPath, newPath) => {
    const { tabs, activeTabId, recentTabIds, saveTabsToStorage } = get();
    
    let changed = false;
    const newTabs = tabs.map(t => {
      // Handle file path updates for single files or within renamed folders
      if (t.id === oldPath || t.id.startsWith(oldPath + '/')) {
        changed = true;
        const updatedId = t.id === oldPath ? newPath : newPath + t.id.substring(oldPath.length);
        const updatedTitle = updatedId.split('/').pop() || t.title;
        migrateCleanContentFingerprint(t.id, updatedId);
        return { ...t, id: updatedId, filePath: updatedId, title: updatedTitle };
      }
      if (t.filePath === oldPath || t.filePath?.startsWith(oldPath + '/')) {
        changed = true;
        const updatedFilePath = t.filePath === oldPath ? newPath : newPath + t.filePath.substring(oldPath.length);
        const updatedTitle = updatedFilePath.split('/').pop() || t.title;
        return { ...t, filePath: updatedFilePath, title: updatedTitle };
      }
      return t;
    });

    if (!changed) return;

    const newActive = activeTabId === oldPath || activeTabId?.startsWith(oldPath + '/')
      ? (activeTabId === oldPath ? newPath : newPath + activeTabId.substring(oldPath.length))
      : activeTabId;

    const newRecent = recentTabIds.map(id => {
      if (id === oldPath) return newPath;
      if (id.startsWith(oldPath + '/')) return newPath + id.substring(oldPath.length);
      return id;
    });

    set({ tabs: newTabs, activeTabId: newActive, recentTabIds: newRecent });
    saveTabsToStorage();
  },

  initTabs: async (workspacePath) => {
    const lsScroll = readTabScrollSnapshot(workspacePath);
    try {
      const data = await loadWorkspaceState(workspacePath);
      if (data && typeof data === 'object') {
        // Never restore transient extension detail tabs across restart
        const safeTabs = Array.isArray(data.tabs)
          ? data.tabs.filter(
              (t: any): t is Tab =>
                Boolean(
                  t &&
                    typeof t === 'object' &&
                    typeof t.id === 'string' &&
                    typeof t.type === 'string' &&
                    t.type !== 'extension',
                ),
            )
          : [];
        const validIds = new Set(safeTabs.map((t) => t.id));
        const safeRecent = Array.isArray(data.recentTabIds)
          ? data.recentTabIds.filter((id: any): id is string => typeof id === 'string' && validIds.has(id))
          : [];
        const safeActive =
          typeof data.activeTabId === 'string' && validIds.has(data.activeTabId)
            ? data.activeTabId
            : (safeRecent[0] ?? safeTabs[0]?.id ?? null);
        const fsSavedAt = typeof data.savedAt === 'number' ? data.savedAt : 0;
        const fsScrollLeft =
          typeof data.tabBarScrollLeft === 'number' && Number.isFinite(data.tabBarScrollLeft)
            ? Math.max(0, Math.round(data.tabBarScrollLeft))
            : 0;
        const resolvedScrollLeft =
          lsScroll && lsScroll.savedAt >= fsSavedAt ? Math.max(0, Math.round(lsScroll.scrollLeft)) : fsScrollLeft;
        set({
          currentWorkspacePath: workspacePath,
          tabs: safeTabs,
          activeTabId: safeActive,
          recentTabIds: safeRecent,
          tabBarScrollLeft: resolvedScrollLeft,
        });
        const restoredActiveTab = safeTabs.find(t => t.id === safeActive);
        syncActiveTabTypeContext(restoredActiveTab);
        msEvents.emit('onDidChangeActiveTab', restoredActiveTab);
        return;
      }
    } catch (e) {
      console.warn('[tabStore] Failed to hydrate workspace tabs:', e);
    }
    set({
      currentWorkspacePath: workspacePath,
      tabs: [],
      activeTabId: null,
      recentTabIds: [],
      tabBarScrollLeft: lsScroll ? Math.max(0, Math.round(lsScroll.scrollLeft)) : 0,
    });
    syncActiveTabTypeContext(undefined);
    msEvents.emit('onDidChangeActiveTab', undefined);
  },

  saveTabsToStorage: async () => {
    const { tabs, activeTabId, recentTabIds, tabBarScrollLeft, currentWorkspacePath } = get();
    const savedAt = Date.now();
    writeTabScrollSnapshot(currentWorkspacePath, tabBarScrollLeft, savedAt);
    const persistableTabs = tabs.filter((t) => t.type !== 'extension');
    const persistableIds = new Set(persistableTabs.map((t) => t.id));
    const persistableRecent = recentTabIds.filter((id) => persistableIds.has(id));
    const persistableActive =
      activeTabId && persistableIds.has(activeTabId)
        ? activeTabId
        : (persistableRecent[0] ?? persistableTabs[0]?.id ?? null);
    await saveWorkspaceState(currentWorkspacePath, {
      tabs: persistableTabs,
      activeTabId: persistableActive,
      recentTabIds: persistableRecent,
      tabBarScrollLeft,
      savedAt,
    });
  },

  clearTabs: () => {
    set({ tabs: [], activeTabId: null, recentTabIds: [], tabBarScrollLeft: 0 });
    syncActiveTabTypeContext(undefined);
  },
}));
