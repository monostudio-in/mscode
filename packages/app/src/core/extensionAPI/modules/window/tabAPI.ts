// src/core/extensionAPI/modules/window/tabAPI.ts

import type { Tab } from '@/store/tabStore';
import { useTabStore } from '@/store/tabStore';
import { useEditorPartStore } from '@/features/workbench/editorPartStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import type { OpenEditorOptions } from '@/features/workbench/types';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { tabRegistry } from '@/core/extensionAPI/registry/tabRegistry';

export type ExtendedTabOptions = Partial<Tab> & {
  id: string;
  title: string;
  type: Tab['type'];
} & OpenEditorOptions;

function enrichTab(tab: Tab): Tab & {
  group?: string;
  viewColumn?: number;
  isActive?: boolean;
  isDirty?: boolean;
  isPinned?: boolean;
  isPreview?: boolean;
  resource?: string;
} {
  const partState = useEditorPartStore.getState();
  const viewStates = useEditorViewStateStore.getState().viewStates;
  const groups = partState.getOrderedGroups();
  const activeGroup = partState.groups[partState.activeGroupId];

  // Prefer active group when the same tab exists in multiple groups
  let ownerGroup =
    activeGroup && activeGroup.editors.some((e) => e.id === tab.id)
      ? activeGroup
      : groups.find((g) => g.editors.some((e) => e.id === tab.id));

  const viewColumn = ownerGroup ? partState.getViewColumn(ownerGroup.id) : 1;
  const rawPath = tab.filePath || tab.id;
  const resource = /^(file|untitled|mscode|content):/i.test(rawPath)
    ? rawPath
    : `file://${rawPath}`;

  return {
    ...tab,
    group: ownerGroup?.id,
    viewColumn,
    isActive: Boolean(ownerGroup && ownerGroup.activeEditorId === tab.id && ownerGroup.id === partState.activeGroupId),
    isDirty: Boolean(viewStates[tab.id]?.isDirty),
    isPinned: Boolean(ownerGroup?.pinnedIds.includes(tab.id)),
    isPreview: Boolean(ownerGroup && ownerGroup.previewEditorId === tab.id),
    resource: tab.filePath ? resource : undefined,
  };
}

/**
 * Factory function to create the Tab API for extensions.
 * Preserves 100% v1 `window.tabs` compatibility while supporting multi-group OpenEditorOptions.
 */
export const createTabAPI = (extId: string) => {
  const openTab = (tabOptions: ExtendedTabOptions) => {
    let resolvedType = tabOptions.type;
    if (resolvedType && !tabRegistry.getTab(resolvedType)) {
      const namespaced = resolvedType.startsWith(`${extId}.`)
        ? resolvedType
        : `${extId}.${resolvedType}`;
      if (tabRegistry.getTab(namespaced)) {
        resolvedType = namespaced;
      }
    }

    const { group, viewColumn, preview, pinned, preserveFocus, index, ...tabFields } = tabOptions;
    const hasGroupOpts =
      group !== undefined ||
      viewColumn !== undefined ||
      preview !== undefined ||
      pinned !== undefined ||
      preserveFocus !== undefined ||
      index !== undefined;

    if (hasGroupOpts) {
      useEditorPartStore.getState().openEditor(
        { ...tabFields, type: resolvedType } as Tab,
        { group, viewColumn, preview, pinned, preserveFocus, index },
      );
    } else {
      useTabStore.getState().addTab({ ...tabFields, type: resolvedType } as Tab);
    }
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
    const active = tabs.find((t) => t.id === activeTabId);
    return active ? enrichTab(active) : undefined;
  };

  return {
    /**
     * Retrieves a list of all currently open tabs.
     * Also attaches non-enumerable tab controller methods for compatibility with extensions
     * accessing `window.tabs.*` directly while preserving standard Array behavior.
     */
    get tabs(): Tab[] {
      const copy = useTabStore.getState().tabs.map(enrichTab);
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

    get activeTab(): Tab | undefined {
      return getActiveTab();
    },

    openTab,
    closeTab,
    closeAllTabs,
    focusTab,
    registerCustomTab,
    onDidOpenTab,
    onDidCloseTab,
    onDidChangeActiveTab,
  };
};