// src/store/sidebarStore.ts
import { create } from 'zustand';
import { loadGlobalState, saveGlobalState } from '@/core/services/storageService';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { msEvents } from '@/core/extensionAPI/events/EventManager';

/**
 * Structural layout operational modes representing the visibility of the primary sidebar container.
 * - `'expanded'`: Fully open container displaying complete panels and section views.
 * - `'collapsed'`: Compact layout mode keeping structural alignment intact.
 * - `'hidden'`: Completely unmounted or removed from active visual viewpoint coordinates.
 */
export type SidebarState = 'expanded' | 'collapsed' | 'hidden';

/**
 * Determines whether the TopBar should reserve horizontal leading space for the hamburger button.
 * - `'hidden'`: Sidebar and Activity Bar are hidden → show interactive hamburger button.
 * - `'collapsed'` (Activity Bar icons-only): Activity Bar already renders the hamburger on the left
 *   and MainLayout's spacer occupies its width → do not reserve extra space in TopBar.
 * - `'expanded'` on compact/mobile screens: Sidebar overlays content (MainLayout spacer is 0) →
 *   keep invisible placeholder width so tabs never jump left when opening/closing the sidebar.
 * - `'expanded'` on large screens: Docked sidebar spacer already pushes content → no dead gap.
 */
export function shouldReserveTopBarHamburgerSpace(
  sidebarState: SidebarState,
  isLargeScreen: boolean,
): boolean {
  if (sidebarState === 'hidden') return true;
  if (sidebarState === 'expanded' && !isLargeScreen) return true;
  return false;
}

/** Unique semantic token taxonomy matching registered workflow channels (e.g., `'explorer'`, `'search'`, `'git'`). */
export type PanelType = string;

export const DEFAULT_SIDEBAR_PANEL: PanelType = 'explorer';

function normalizePanelId(panel?: string | null): PanelType {
  if (!panel || panel === 'files') return DEFAULT_SIDEBAR_PANEL;
  return panel;
}

/**
 * Interface blueprint holding requirements for the IDE Sidebar control orchestration system.
 */
const SIDEBAR_SNAPSHOT_KEY = 'ms-sidebar-snapshot';

interface SidebarSnapshot {
  state: SidebarState;
  lastActiveState: 'expanded' | 'collapsed';
  activePanel: PanelType;
  width: number;
}

function readSidebarSnapshot(): Partial<SidebarSnapshot> | null {
  try {
    const raw = localStorage.getItem(SIDEBAR_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeSidebarSnapshot(snap: SidebarSnapshot): void {
  try {
    localStorage.setItem(SIDEBAR_SNAPSHOT_KEY, JSON.stringify(snap));
  } catch {
    // ignore storage errors
  }
}

interface SidebarStoreState {
  // ── State ──

  /** The current visual rendering state layout mode of the viewport wrapper. */
  state: SidebarState;

  /** Cache buffer tracking the last visible configuration prior to a `'hidden'` command workflow trigger. */
  lastActiveState: 'expanded' | 'collapsed'; 

  /** Target token identity string identifying the currently visible module view structure (e.g., `'explorer'`). */
  activePanel: PanelType;

  /** Boundary scale tracking layout dimensions directly in screen pixels. */
  width: number;

  /** Whether persisted sidebar state has finished initial hydration. */
  initialized: boolean;
  
  // ── Actions ──

  /**
   * Toggles the viewport visibility state utilizing user preference configurations mapping.
   * Intercepts settings like `'workbench.sidebar.hamburgerAction'` to route states safely.
   */
  toggleMenu: () => void;

  /**
   * Orchestrates display states when a user triggers or clicks a panel switch button within the activity frame.
   * - Toggles identical panel references between `'expanded'` and `'collapsed'`.
   * - Forces external panels to initialize straight into a high-visibility `'expanded'` footprint.
   * @param panel Target unique string identifier matching registered layout nodes.
   */
  clickActivityIcon: (panel: PanelType) => void;

  /**
   * Manually forces a global mutations update onto the layout viewport visibility layers.
   * @param newState Target structural layout requirement mode.
   */
  setState: (newState: SidebarState) => void;

  /**
   * Re-evaluates dimensional boundary scopes on the drag handle Mono pipeline.
   * @param newWidth The new explicit boundary sizing target scale in pixels.
   */
  setWidth: (newWidth: number) => void; 

  /** Streams saved configuration matrices back from localized data records during boot sequences. */
  initSidebar: () => Promise<void>; 

  /** Commits the running session variables cleanly into the local client instance database storage. */
  saveToStorage: () => Promise<void>; 
}

const initialSnapshot = readSidebarSnapshot();

/**
 * Core Platform Store Engine: Sidebar Layout Coordinator.
 * Governs visual containers and binds lifecycle changes instantly to the EventBus proxy ecosystem.
 * * @internal This is a private core platform manager. System modules interface with this layer via the public window API.
 */
export const useSidebarStore = create<SidebarStoreState>((set, get) => ({
  // ────────────────────────────────────────────────────────
  // INITIAL STATE
  // ────────────────────────────────────────────────────────
  state: initialSnapshot?.state || 'expanded',
  lastActiveState: initialSnapshot?.lastActiveState || 'expanded',
  activePanel: normalizePanelId(initialSnapshot?.activePanel),
  width: !initialSnapshot?.width || initialSnapshot.width === 270 ? 300 : initialSnapshot.width,
  initialized: false,

  // ────────────────────────────────────────────────────────
  // ACTIONS
  // ────────────────────────────────────────────────────────

  toggleMenu: () => {
    const { state, lastActiveState } = get();
    // Intercept active workbench profile configurations
    const actionPreference = useSettingsStore.getState().settings['workbench.sidebar.hamburgerAction'] || 'toggle-remember';
    
    let newState: SidebarState = 'hidden';

    // Mono calculation maps for Hamburger layout queries
    if (state === 'hidden') {
      if (actionPreference === 'toggle-expanded') newState = 'expanded';
      else if (actionPreference === 'toggle-collapsed') newState = 'collapsed';
      else newState = lastActiveState; 
    } else {
      newState = 'hidden';
    }

    set({ 
      state: newState, 
      lastActiveState: newState !== 'hidden' ? newState : lastActiveState 
    });

    // Dispatch status payloads downstream to listening extension modules
    msEvents.emit('onDidChangeSidebarState', newState);
    void get().saveToStorage();
  },

  clickActivityIcon: (panel) => {
    const normalizedPanel = normalizePanelId(panel);
    const { activePanel, state } = get();

    if (activePanel === normalizedPanel) {
      // Toggle structure dynamically when clicking matching tracking nodes
      const newState = state === 'expanded' ? 'collapsed' : 'expanded';
      set({ state: newState, lastActiveState: newState });
      
      msEvents.emit('onDidChangeSidebarState', newState);
    } else {
      // Direct pass translation converting new node injections straight into an open window
      set({ activePanel: normalizedPanel, state: 'expanded', lastActiveState: 'expanded' });
      
      msEvents.emit('onDidChangeActiveSidebarPanel', normalizedPanel);
      if (state !== 'expanded') {
        msEvents.emit('onDidChangeSidebarState', 'expanded');
      }
    }
    void get().saveToStorage();
  },

  setState: (newState) => {
    const { state } = get();
    if (state !== newState) { 
      set((prev) => ({ 
        state: newState,
        lastActiveState: newState === 'expanded' ? 'expanded' : prev.lastActiveState 
      }));
      msEvents.emit('onDidChangeSidebarState', newState);
      void get().saveToStorage();
    }
  },
  
  setWidth: (newWidth) => {
    set({ width: newWidth });
    msEvents.emit('onDidChangeSidebarWidth', newWidth);
    void get().saveToStorage();
  },

  initSidebar: async () => {
    try {
      const globalState = await loadGlobalState();
      if (globalState && globalState.sidebarState) {
        const savedWidth = globalState.sidebarState.width;
        const resolved: SidebarSnapshot = {
          state: globalState.sidebarState.state || 'expanded',
          lastActiveState: globalState.sidebarState.lastActiveState || 'expanded',
          activePanel: normalizePanelId(globalState.sidebarState.activePanel),
          width: !savedWidth || savedWidth === 270 ? 300 : savedWidth,
        };
        set({ ...resolved, initialized: true });
        writeSidebarSnapshot(resolved);
        if (
          resolved.activePanel &&
          typeof window !== 'undefined' &&
          typeof window.dispatchEvent === 'function'
        ) {
          window.dispatchEvent(
            new CustomEvent('ms-trigger-activation', {
              detail: `onView:${resolved.activePanel}`,
            }),
          );
        }
        return;
      }
      const { state, lastActiveState, activePanel, width } = get();
      writeSidebarSnapshot({ state, lastActiveState, activePanel, width });
      set({ initialized: true });
    } catch {
      set({ initialized: true });
    }
  },

  saveToStorage: async () => {
    const { state, lastActiveState, activePanel, width } = get();
    writeSidebarSnapshot({ state, lastActiveState, activePanel, width });
    const currentGlobalState = await loadGlobalState() || {};
    
    await saveGlobalState({
      ...currentGlobalState,
      sidebarState: { state, lastActiveState, activePanel, width }
    });
  }
}));