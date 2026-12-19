// src/store/tabStore.ts
// Backward-compatible facade over `useEditorPartStore` so all existing callers,
// components, and extension APIs (`mscode.window.tabs`, `openTab`, `closeTab`, etc.)
// keep identical v1 single-list semantics while multi-group split editing powers the workbench.
import { create } from 'zustand';
import { getActiveTextEditorSnapshot } from '@/core/extensionAPI/modules/window/editorAPI';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import {
  deriveFlatTabs,
  useEditorPartStore,
} from '@/features/workbench/editorPartStore';
import type { OpenEditorOptions } from '@/features/workbench/types';

/**
 * Defines the schema for a workspace tab.
 */
export interface Tab {
  id: string;
  type:
    | 'code'
    | 'extension'
    | 'page'
    | 'settings'
    | 'image'
    | 'welcome'
    | 'termis'
    | 'keybindings'
    | 'diff'
    | 'browser'
    | 'custom'
    | string;
  title: string;
  filePath?: string;
  icon?: string;
  readOnly?: boolean;
  showQuickBar?: boolean;
  showStatusBar?: boolean;
  showBreadcrumb?: boolean;
  /** Selected custom editor provider ID (e.g., 'default', 'mscode.markdownEditor', 'mscode.searchEditor') */
  customEditorId?: string;
  /** Optional resource URI (e.g. file:///...) */
  resource?: string;
  /** Optional target group / viewColumn metadata (additive). */
  group?: string;
  viewColumn?: number;
  isActive?: boolean;
  isDirty?: boolean;
  isPinned?: boolean;
  isPreview?: boolean;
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
    compareMeta?: {
      targetFilePath: string;
      targetTitle: string;
      sourceLabel: string;
      replaceContent: string;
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

  addTab: (tab: Tab, options?: OpenEditorOptions) => void;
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

function snapshotFromEditorPart() {
  const part = useEditorPartStore.getState();
  const flat = deriveFlatTabs(part.grid, part.groups, part.activeGroupId);
  return {
    currentWorkspacePath: part.currentWorkspacePath,
    tabs: flat.tabs,
    activeTabId: flat.activeTabId,
    recentTabIds: flat.recentTabIds,
    tabBarScrollLeft: part.tabBarScrollLeft,
  };
}

/**
 * Global store facade for managing active workspace tabs, active selection, and history.
 */
export const useTabStore = create<TabState>(() => ({
  ...snapshotFromEditorPart(),

  addTab: (tab, options) => {
    const mergedOptions: OpenEditorOptions = {
      ...(options ?? {}),
      group: options?.group ?? (tab.group as any),
      viewColumn: options?.viewColumn ?? tab.viewColumn,
      pinned: options?.pinned ?? tab.isPinned,
      preview: options?.preview ?? tab.isPreview,
    };
    useEditorPartStore.getState().openEditor(tab, mergedOptions);
    queueMicrotask(() => {
      msEvents.emit('onDidChangeActiveTextEditor', getActiveTextEditorSnapshot());
    });
  },

  closeTab: (id) => {
    useEditorPartStore.getState().closeEditorInAllGroups(id);
    queueMicrotask(() => {
      msEvents.emit('onDidChangeActiveTextEditor', getActiveTextEditorSnapshot());
    });
  },

  setActiveTab: (id) => {
    useEditorPartStore.getState().setActiveEditor(id);
    queueMicrotask(() => {
      msEvents.emit('onDidChangeActiveTextEditor', getActiveTextEditorSnapshot());
    });
  },

  reorderTabs: (ids) => {
    const part = useEditorPartStore.getState();
    part.reorderEditorsInGroup(part.activeGroupId, ids);
  },

  setTabBarScrollLeft: (scrollLeft) => {
    useEditorPartStore.getState().setTabBarScrollLeft(scrollLeft);
  },

  updateTab: (id, updates) => {
    useEditorPartStore.getState().updateEditor(id, updates);
  },

  updateTabPaths: (oldPath, newPath) => {
    useEditorPartStore.getState().updateEditorPaths(oldPath, newPath);
  },

  initTabs: async (workspacePath) => {
    await useEditorPartStore.getState().initWorkbenchState(workspacePath);
  },

  saveTabsToStorage: async () => {
    await useEditorPartStore.getState().saveWorkbenchState();
  },

  clearTabs: () => {
    useEditorPartStore.getState().clearAllEditors();
  },
}));

// Keep the legacy facade synchronized synchronously whenever EditorPart mutates.
useEditorPartStore.subscribe(() => {
  useTabStore.setState(snapshotFromEditorPart());
});
