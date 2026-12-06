// src/core/extensionAPI/modules/window/tabAPI.ts

import type { Tab } from '@/store/tabStore';
import { useTabStore } from '@/store/tabStore';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { tabRegistry } from '@/core/extensionAPI/registry/tabRegistry';

/**
 * Factory function to create the Tab API for extensions.
 * Provides methods to manage the editor tab system and subscribe to tab-related events.
 * 
 * @param {string} extId - The unique identifier of the extension.
 */
export const createTabAPI = (extId: string) => ({
  /**
   * Retrieves a list of all currently open tabs.
   * @returns {Tab[]} An array of Tab objects.
   */
  get tabs(): Tab[] {
    return useTabStore.getState().tabs;
  },

  /**
   * Retrieves the currently active (focused) tab.
   * @returns {Tab | undefined} The active Tab object or undefined if no tabs are open.
   */
  get activeTab(): Tab | undefined {
    const { tabs, activeTabId } = useTabStore.getState();
    return tabs.find(t => t.id === activeTabId);
  },

  /**
   * Opens a new tab or switches focus to it if it is already open.
   * Automatically resolves extension-namespaced custom tab types registered via `registerCustomTab`.
   */
  openTab: (tabOptions: Partial<Tab> & { id: string; title: string; type: Tab['type'] }) => {
    let resolvedType = tabOptions.type;
    if (resolvedType && !tabRegistry.getTab(resolvedType)) {
      const namespaced = resolvedType.startsWith(`${extId}.`)
        ? resolvedType
        : `${extId}.${resolvedType}`;
      if (tabRegistry.getTab(namespaced)) {
        resolvedType = namespaced;
      }
    }
    useTabStore.getState().addTab({ ...tabOptions, type: resolvedType } as Tab);
  },

  /**
   * Closes a specific tab by its unique identifier.
   * @param tabId The unique ID of the tab to be closed.
   */
  closeTab: (tabId: string) => {
    useTabStore.getState().closeTab(tabId);
  },

  /**
   * Closes all currently open tabs at once.
   */
  closeAllTabs: () => {
    useTabStore.getState().clearTabs();
  },

  /**
   * Programmatically switches focus to a specific tab.
   * @param tabId The unique ID of the tab to focus.
   */
  focusTab: (tabId: string) => {
    useTabStore.getState().setActiveTab(tabId);
  },

  /**
   * Registers a custom React component to render when a specific tab type is opened.
   * @param type The unique type of the tab (e.g., 'my-view').
   * @param component The React component to render inside the tab.
   */
  registerCustomTab: (type: string, component: React.FC<any>) => {
    const fullType = type.startsWith(`${extId}.`) ? type : `${extId}.${type}`;
    tabRegistry.registerTab(fullType, component);

    return {
      dispose: () => {
        tabRegistry.unregisterTab(fullType);
      },
    };
  },

  // ────────────────────────────────────────────────────────
  // EVENT LISTENERS
  // ────────────────────────────────────────────────────────

  /**
   * Fired immediately after a new tab is opened.
   * @param handler Callback function receiving the opened Tab object.
   */
  onDidOpenTab: (handler: (tab: Tab) => void) => {
    return { dispose: msEvents.on('onDidOpenTab', handler) };
  },

  /**
   * Fired when a tab is closed.
   * @param handler Callback function receiving the ID of the closed tab.
   */
  onDidCloseTab: (handler: (tabId: string) => void) => {
    return { dispose: msEvents.on('onDidCloseTab', handler) };
  },

  /**
   * Fired when the user switches between tabs or when the active tab changes.
   * @param handler Callback function receiving the new active Tab or undefined if all tabs are closed.
   */
  onDidChangeActiveTab: (handler: (tab: Tab | undefined) => void) => {
    return { dispose: msEvents.on('onDidChangeActiveTab', handler) };
  },
});