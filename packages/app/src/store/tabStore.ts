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

/**
 * Defines the schema for a workspace tab.
 */
export interface Tab {
  id: string;
  type: 'code' | 'extension' | 'page' | 'settings' | 'image' | 'welcome' | 'termis' | 'keybindings' | 'diff' | 'custom' | string;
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
  
  addTab: (tab: Tab) => void;
  closeTab: (id: string) => void;
  setActiveTab: (id: string) => void;
  reorderTabs: (ids: string[]) => void;
  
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
    
    msEvents.emit('onDidOpenTab', processedTab);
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
    
    set({ tabs: newTabs, activeTabId: newActive, recentTabIds: newRecentIds });
    msEvents.emit('onDidCloseTab', id);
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
    try {
      const data = await loadWorkspaceState(workspacePath);
      if (data && typeof data === 'object') {
        const safeTabs = Array.isArray(data.tabs)
          ? data.tabs.filter((t: any): t is Tab => Boolean(t && typeof t === 'object' && typeof t.id === 'string' && typeof t.type === 'string'))
          : [];
        const safeRecent = Array.isArray(data.recentTabIds)
          ? data.recentTabIds.filter((id: any): id is string => typeof id === 'string')
          : [];
        const safeActive = typeof data.activeTabId === 'string' && safeTabs.some((t) => t.id === data.activeTabId)
          ? data.activeTabId
          : (safeTabs[0]?.id ?? null);
        set({
          currentWorkspacePath: workspacePath,
          tabs: safeTabs,
          activeTabId: safeActive,
          recentTabIds: safeRecent,
        });
        return;
      }
    } catch (e) {
      console.warn('[tabStore] Failed to hydrate workspace tabs:', e);
    }
    set({ currentWorkspacePath: workspacePath, tabs: [], activeTabId: null, recentTabIds: [] });
  },

  saveTabsToStorage: async () => {
    const { tabs, activeTabId, recentTabIds, currentWorkspacePath } = get();
    await saveWorkspaceState(currentWorkspacePath, { tabs, activeTabId, recentTabIds });
  },

  clearTabs: () => {
    set({ tabs: [], activeTabId: null, recentTabIds: [] });
  },
}));
