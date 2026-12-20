// src/store/sidebarStore.ts
import { create } from 'zustand';
import { loadGlobalState, saveGlobalState } from '@/core/services/storageService';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import {
  clampSidebarWidth,
  getCurrentViewportWidth,
  getDefaultSidebarWidth,
  MOBILE_VIEWPORT_BREAKPOINT,
} from './sidebarWidth';
import {
  isActivityBarInsideSidebar,
  normalizeActivityBarYAxisPosition,
} from '@/ui/layouts/components/ActivityBar/activityBarLayout';

function isIconOnlySidebarDisabledBySettings(): boolean {
  const settings = useSettingsStore.getState().settings;
  const yAxis = normalizeActivityBarYAxisPosition(settings['workbench.activityBar.yAxisPosition']);
  return isActivityBarInsideSidebar(yAxis, settings['workbench.activityBar.insideSidebar']);
}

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
  suppressExpandedReserve = false,
): boolean {
  if (sidebarState === 'hidden') return true;
  if (sidebarState === 'expanded' && !isLargeScreen && !suppressExpandedReserve) return true;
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
   * @param options Optional behavior flags (`syncSetting`: whether to persist to `workbench.sidebar.width`).
   */
  setWidth: (newWidth: number, options?: { syncSetting?: boolean }) => void;

  /** Streams saved configuration matrices back from localized data records during boot sequences. */
  initSidebar: () => Promise<void>; 

  /** Commits the running session variables cleanly into the local client instance database storage. */
  saveToStorage: () => Promise<void>; 
}

/**
 * Resolves the sidebar visibility to restore on app launch.
 * An expanded drawer is intentionally downgraded to icon-only (`'collapsed'`)
 * so the workspace starts clean on restart, while `'collapsed'`, `'hidden'`,
 * `activePanel`, `width`, and `lastActiveState` remain persisted.
 */
export function resolveStartupSidebarState(saved?: SidebarState | null): SidebarState {
  if (saved === 'hidden') return 'hidden';
  if (isIconOnlySidebarDisabledBySettings()) return 'hidden';
  return 'collapsed';
}

const initialSnapshot = readSidebarSnapshot();

function hasExplicitSidebarWidthSetting(): boolean {
  const s = useSettingsStore.getState();
  return (
    Object.prototype.hasOwnProperty.call(s.workspaceOverrides, 'workbench.sidebar.width') ||
    Object.prototype.hasOwnProperty.call(s.userOverrides, 'workbench.sidebar.width')
  );
}

function resolveInitialSidebarWidth(savedWidth?: number): number {
  const vw = getCurrentViewportWidth();
  const isMobile = vw > 0 && vw < MOBILE_VIEWPORT_BREAKPOINT;

  if (hasExplicitSidebarWidthSetting()) {
    return clampSidebarWidth(useSettingsStore.getState().settings['workbench.sidebar.width'], vw);
  }

  // On mobile, users previously could not drag-resize, so legacy default 270/300 migrates cleanly
  // to the automatic proportional first-time mobile width (e.g. 310px @ 424px).
  if (!savedWidth || savedWidth === 270 || (isMobile && savedWidth === 300)) {
    return getDefaultSidebarWidth(vw);
  }

  return clampSidebarWidth(savedWidth, vw);
}

/**
 * Core Platform Store Engine: Sidebar Layout Coordinator.
 * Governs visual containers and binds lifecycle changes instantly to the EventBus proxy ecosystem.
 * * @internal This is a private core platform manager. System modules interface with this layer via the public window API.
 */
export const useSidebarStore = create<SidebarStoreState>((set, get) => ({
  // ────────────────────────────────────────────────────────
  // INITIAL STATE
  // ────────────────────────────────────────────────────────
  state: resolveStartupSidebarState(initialSnapshot?.state),
  lastActiveState: initialSnapshot?.lastActiveState || 'collapsed',
  activePanel: normalizePanelId(initialSnapshot?.activePanel),
  width: resolveInitialSidebarWidth(initialSnapshot?.width),
  initialized: false,

  // ────────────────────────────────────────────────────────
  // ACTIONS
  // ────────────────────────────────────────────────────────

  toggleMenu: () => {
    const { state, lastActiveState } = get();
    // Intercept active workbench profile configurations
    const actionPreference = useSettingsStore.getState().settings['workbench.sidebar.hamburgerAction'] || 'toggle-remember';
    const iconOnlyDisabled = isIconOnlySidebarDisabledBySettings();
    
    let newState: SidebarState = 'hidden';

    // Mono calculation maps for Hamburger layout queries
    if (state === 'hidden') {
      if (iconOnlyDisabled) {
        newState = 'expanded';
      } else if (actionPreference === 'toggle-expanded') {
        newState = 'expanded';
      } else if (actionPreference === 'toggle-collapsed') {
        newState = 'collapsed';
      } else {
        newState = lastActiveState;
      }
    } else {
      newState = 'hidden';
    }

    const nextLastActiveState: 'expanded' | 'collapsed' =
      newState !== 'hidden'
        ? newState
        : iconOnlyDisabled
          ? 'expanded'
          : lastActiveState;

    set({ 
      state: newState, 
      lastActiveState: nextLastActiveState,
    });

    // Dispatch status payloads downstream to listening extension modules
    msEvents.emit('onDidChangeSidebarState', newState);
    void get().saveToStorage();
  },

  clickActivityIcon: (panel) => {
    const normalizedPanel = normalizePanelId(panel);
    const { activePanel, state } = get();
    const iconOnlyDisabled = isIconOnlySidebarDisabledBySettings();

    if (activePanel === normalizedPanel) {
      // Toggle structure dynamically when clicking matching tracking nodes
      const newState: SidebarState =
        state === 'expanded' ? (iconOnlyDisabled ? 'hidden' : 'collapsed') : 'expanded';
      set({
        state: newState,
        lastActiveState: newState === 'hidden' ? 'expanded' : newState,
      });
      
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
    const iconOnlyDisabled = isIconOnlySidebarDisabledBySettings();
    const effectiveState: SidebarState =
      newState === 'collapsed' && iconOnlyDisabled ? 'hidden' : newState;
    const { state } = get();
    if (state !== effectiveState) { 
      set((prev) => ({ 
        state: effectiveState,
        lastActiveState:
          effectiveState === 'expanded' || iconOnlyDisabled ? 'expanded' : prev.lastActiveState,
      }));
      msEvents.emit('onDidChangeSidebarState', effectiveState);
      void get().saveToStorage();
    }
  },
  
  setWidth: (newWidth, options) => {
    const clamped = clampSidebarWidth(newWidth);
    const shouldSyncSetting = options?.syncSetting !== false;

    if (get().width !== clamped) {
      set({ width: clamped });
      msEvents.emit('onDidChangeSidebarWidth', clamped);
      void get().saveToStorage();
    }

    if (shouldSyncSetting) {
      const settingsState = useSettingsStore.getState();
      if (settingsState.settings['workbench.sidebar.width'] !== clamped) {
        settingsState.updateSetting('workbench.sidebar.width', clamped, 'user');
      }
    }
  },

  initSidebar: async () => {
    try {
      const globalState = await loadGlobalState();
      if (globalState && globalState.sidebarState) {
        const savedWidth = globalState.sidebarState.width;
        const resolved: SidebarSnapshot = {
          state: resolveStartupSidebarState(globalState.sidebarState.state),
          lastActiveState: globalState.sidebarState.lastActiveState || 'collapsed',
          activePanel: normalizePanelId(globalState.sidebarState.activePanel),
          width: resolveInitialSidebarWidth(savedWidth),
        };
        set({ ...resolved, initialized: true });
        writeSidebarSnapshot(resolved);
        if (
          resolved.state === 'expanded' &&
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
      const { state, lastActiveState, activePanel } = get();
      const width = resolveInitialSidebarWidth();
      set({ width, initialized: true });
      writeSidebarSnapshot({ state, lastActiveState, activePanel, width });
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

// Keep sidebar width live-synced whenever `workbench.sidebar.width` changes in Settings UI,
// settings.json, workspace settings, or reset-to-default.
useSettingsStore.subscribe((state, prevState) => {
  const nextRaw = state.settings['workbench.sidebar.width'];
  const prevRaw = prevState.settings['workbench.sidebar.width'];
  if (nextRaw !== prevRaw) {
    const clamped = clampSidebarWidth(nextRaw);
    if (useSidebarStore.getState().width !== clamped) {
      useSidebarStore.getState().setWidth(clamped, { syncSetting: false });
    }
  }

  const nextYAxis = normalizeActivityBarYAxisPosition(state.settings['workbench.activityBar.yAxisPosition']);
  const prevYAxis = normalizeActivityBarYAxisPosition(prevState.settings['workbench.activityBar.yAxisPosition']);
  const nextInside = state.settings['workbench.activityBar.insideSidebar'];
  const prevInside = prevState.settings['workbench.activityBar.insideSidebar'];
  if (nextYAxis !== prevYAxis || nextInside !== prevInside) {
    if (isActivityBarInsideSidebar(nextYAxis, nextInside)) {
      const sb = useSidebarStore.getState();
      if (sb.state === 'collapsed') {
        sb.setState('hidden');
      } else if (sb.lastActiveState === 'collapsed') {
        useSidebarStore.setState({ lastActiveState: 'expanded' });
        void sb.saveToStorage();
      }
    }
  }
});