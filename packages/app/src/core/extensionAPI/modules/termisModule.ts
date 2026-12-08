// src/core/extensionAPI/modules/termisModule.ts
//
// Termis panel control — open/close the terminal panel, switch views, and listen to events.

import { useTermisStore }   from '@/features/termis/store/termisStore';
import { useTerminalStore } from '@/features/termis/components/terminal/store/terminalStore';
import { msEvents }         from '@/core/extensionAPI/events/EventManager';
import type { TermisLocation, TermisView } from '@/features/termis/store/termisStore';

export const ensureTermisTabOpen = (view?: TermisView): void => {
  useTermisStore.getState().openInTab(view);
};

export const ensureTermisBottomFloatingOpen = (view?: TermisView): void => {
  useTermisStore.getState().openInBottomFloating(view);
};

export const ensureTermisBottomBarOpen = (view?: TermisView): void => {
  useTermisStore.getState().openInBottomBar(view);
};

export const ensureTermisTopBarOpen = (view?: TermisView): void => {
  useTermisStore.getState().openInTopBar(view);
};

export const ensureTermisLeftPanelOpen = (view?: TermisView): void => {
  useTermisStore.getState().openInLeftPanel(view);
};

export const ensureTermisRightPanelOpen = (view?: TermisView): void => {
  useTermisStore.getState().openInRightPanel(view);
};

const ensureTerminalInstanceIfNeeded = (targetView: TermisView): void => {
  if (targetView === 'terminal') {
    const store = useTerminalStore.getState();
    if (store.instances.length === 0) store.createInstance();
  }
};

export const createTermisModule = (_extId: string) => ({
  get isVisible(): boolean {
    return useTermisStore.getState().isOpen;
  },

  get activeView(): TermisView {
    return useTermisStore.getState().activeView;
  },

  get location(): TermisLocation {
    return useTermisStore.getState().location;
  },

  get isMinimized(): boolean {
    return useTermisStore.getState().isMinimized;
  },

  // Panel Opening (Respects settings default location unless options.location is specified)
  openPanel: (view?: TermisView, options?: { location?: TermisLocation | 'auto' }): void => {
    const targetView = view || useTermisStore.getState().activeView;
    ensureTerminalInstanceIfNeeded(targetView);
    useTermisStore.getState().openTermis(targetView, options?.location ?? 'auto');
  },

  openInTab: (view?: TermisView): void => {
    const targetView = view || useTermisStore.getState().activeView;
    ensureTerminalInstanceIfNeeded(targetView);
    useTermisStore.getState().openInTab(targetView);
  },

  openInBottomFloating: (view?: TermisView): void => {
    const targetView = view || useTermisStore.getState().activeView;
    ensureTerminalInstanceIfNeeded(targetView);
    useTermisStore.getState().openInBottomFloating(targetView);
  },

  openInBottomBar: (view?: TermisView): void => {
    const targetView = view || useTermisStore.getState().activeView;
    ensureTerminalInstanceIfNeeded(targetView);
    useTermisStore.getState().openInBottomBar(targetView);
  },

  openInTopBar: (view?: TermisView): void => {
    const targetView = view || useTermisStore.getState().activeView;
    ensureTerminalInstanceIfNeeded(targetView);
    useTermisStore.getState().openInTopBar(targetView);
  },

  openInLeftPanel: (view?: TermisView): void => {
    const targetView = view || useTermisStore.getState().activeView;
    ensureTerminalInstanceIfNeeded(targetView);
    useTermisStore.getState().openInLeftPanel(targetView);
  },

  openInRightPanel: (view?: TermisView): void => {
    const targetView = view || useTermisStore.getState().activeView;
    ensureTerminalInstanceIfNeeded(targetView);
    useTermisStore.getState().openInRightPanel(targetView);
  },

  toggleBottomBar: (view?: TermisView): void => {
    const targetView = view || useTermisStore.getState().activeView;
    const state = useTermisStore.getState();
    if (!state.isOpen || state.location === 'tab') {
      ensureTerminalInstanceIfNeeded(targetView);
    }
    state.toggleBottomBar(targetView);
  },

  minimizePanel: (): void => {
    useTermisStore.getState().minimizePanel();
  },

  restorePanel: (view?: TermisView): void => {
    useTermisStore.getState().restorePanel(view);
  },

  setBottomHeight: (height: number): void => {
    useTermisStore.getState().setPanelHeight(height);
  },

  setRightWidth: (width: number): void => {
    useTermisStore.getState().setPanelWidth(width);
  },

  closePanel: (): void => {
    useTermisStore.getState().closePanel();
  },

  setActiveView: (view: TermisView, options?: { location?: TermisLocation | 'auto' }): void => {
    ensureTerminalInstanceIfNeeded(view);
    useTermisStore.getState().openTermis(view, options?.location ?? 'auto');
  },

  // ────────────────────────────────────────────────────────
  // EVENT LISTENERS
  // ────────────────────────────────────────────────────────

  onDidOpenTermisPanel: (handler: () => void) => {
    return { dispose: msEvents.on('onDidOpenTermisPanel', handler) };
  },

  onDidCloseTermisPanel: (handler: () => void) => {
    return { dispose: msEvents.on('onDidCloseTermisPanel', handler) };
  },

  onDidChangeTermisActiveView: (handler: (view: TermisView) => void) => {
    return { dispose: msEvents.on('onDidChangeTermisActiveView', handler) };
  }
});

export type TermisModule = ReturnType<typeof createTermisModule>;





// Example :
/* 
```javascript
// 1. Check user exist on which section (output | terminal | problems | ... )
const currentView = mscode.termis.activeView;
console.log(`Currently looking at: ${currentView}`);

// 2. Event track
mscode.termis.onDidChangeTermisActiveView((newView) => {
    if (newView === 'problems') {
        mscode.window.showInformationMessage("Checking for code errors...");
        // Run Errors Checking 
    }
});

mscode.termis.onDidCloseTermisPanel(() => {
    console.log("Panel closed, pausing background checks to save battery.");
});
```
*/