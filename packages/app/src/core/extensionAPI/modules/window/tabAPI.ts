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
export const createTabAPI = (extId: string) => {
  const openTab = (tabOptions: Partial<Tab> & { id: string; title: string; type: Tab['type'] }) => {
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
  };

  const closeTab = (tabId: string) => {
    useTabStore.getState().closeTab(tabId);
  };

  const closeAllTabs = () => {
    useTabStore.getState().clearTabs();
  };

  const focusTab = (tabId: string) => {
    useTabStore.getState().setActiveTab(tabId);
  };

  const registerCustomTab = (type: string, component: React.FC<any>) => {
    const fullType = type.startsWith(`${extId}.`) ? type : `${extId}.${type}`;
    tabRegistry.registerTab(fullType, component);

    return {
      dispose: () => {
        tabRegistry.unregisterTab(fullType);
      },
    };
  };

  const onDidOpenTab = (handler: (tab: Tab) => void) => ({
    dispose: msEvents.on('onDidOpenTab', handler),
  });

  const onDidCloseTab = (handler: (tabId: string) => void) => ({
    dispose: msEvents.on('onDidCloseTab', handler),
  });

  const onDidChangeActiveTab = (handler: (tab: Tab | undefined) => void) => ({
    dispose: msEvents.on('onDidChangeActiveTab', handler),
  });

  const getActiveTab = (): Tab | undefined => {
    const { tabs, activeTabId } = useTabStore.getState();
    return tabs.find(t => t.id === activeTabId);
  };

  return {
    /**
     * Retrieves a list of all currently open tabs.
     * Also attaches non-enumerable tab controller methods for compatibility with extensions
     * accessing `window.tabs.*` directly while preserving standard Array behavior.
     * @returns {Tab[]} An array of Tab objects.
     */
    get tabs(): Tab[] {
      const copy = [...useTabStore.getState().tabs];
      Object.defineProperties(copy, {
        activeTab: { get: getActiveTab, configurable: true },
        openTab: { value: openTab, configurable: true },
        closeTab: { value: closeTab, configurable: true },
        closeAllTabs: { value: closeAllTabs, configurable: true },
        focusTab: { value: focusTab, configurable: true },
        registerCustomTab: { value: registerCustomTab, configurable: true },
        onDidOpenTab: { value: onDidOpenTab, configurable: true },
        onDidCloseTab: { value: onDidCloseTab, configurable: true },
        onDidChangeActiveTab: { value: onDidChangeActiveTab, configurable: true },
      });
      return copy;
    },

    /**
     * Retrieves the currently active (focused) tab.
     * @returns {Tab | undefined} The active Tab object or undefined if no tabs are open.
     */
    get activeTab(): Tab | undefined {
      return getActiveTab();
    },

    /**
     * Opens a new tab or switches focus to it if it is already open.
     * Automatically resolves extension-namespaced custom tab types registered via `registerCustomTab`.
     */
    openTab,

    /**
     * Closes a specific tab by its unique identifier.
     * @param tabId The unique ID of the tab to be closed.
     */
    closeTab,

    /**
     * Closes all currently open tabs at once.
     */
    closeAllTabs,

    /**
     * Programmatically switches focus to a specific tab.
     * @param tabId The unique ID of the tab to focus.
     */
    focusTab,

    /**
     * Registers a custom React component to render when a specific tab type is opened.
     * @param type The unique type of the tab (e.g., 'my-view').
     * @param component The React component to render inside the tab.
     */
    registerCustomTab,

    // ────────────────────────────────────────────────────────
    // EVENT LISTENERS
    // ────────────────────────────────────────────────────────

    /**
     * Fired immediately after a new tab is opened.
     * @param handler Callback function receiving the opened Tab object.
     */
    onDidOpenTab,

    /**
     * Fired when a tab is closed.
     * @param handler Callback function receiving the ID of the closed tab.
     */
    onDidCloseTab,

    /**
     * Fired when the user switches between tabs or when the active tab changes.
     * @param handler Callback function receiving the new active Tab or undefined if all tabs are closed.
     */
    onDidChangeActiveTab,
  };
};