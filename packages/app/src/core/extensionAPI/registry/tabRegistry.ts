// src/core/extensionAPI/registry/tabRegistry.ts
import React from 'react';

type TabComponent = React.FC<any>;
type Listener = () => void;

class TabRegistry {
  private components = new Map<string, TabComponent>();
  private listeners = new Set<Listener>();
  private version = 0;

  private notify() {
    this.version += 1;
    this.listeners.forEach((listener) => {
      try {
        listener();
      } catch {
        // Ignore subscriber errors
      }
    });
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getVersion = (): number => this.version;

  /**
   * Registers custom tabs from core bootstrap or third-party extensions.
   * @param type The unique type of the tab (e.g., 'code', 'settings', 'extId.database-viewer').
   * @param component The React component that will be rendered in the tab.
   */
  registerTab(type: string, component: TabComponent) {
    this.components.set(type, component);
    this.notify();
  }

  /**
   * Unregisters a custom tab to prevent memory leaks when an extension deactivates.
   */
  unregisterTab(type: string) {
    if (this.components.delete(type)) {
      this.notify();
    }
  }

  getTab(type: string): TabComponent | undefined {
    return this.components.get(type);
  }
}

export const tabRegistry = new TabRegistry();