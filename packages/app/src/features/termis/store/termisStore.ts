// src/features/termis/store/termisStore.ts

import { create } from 'zustand';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { useTabStore } from '@/store/tabStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { getZoomedViewportSize } from '@/core/display/dpiScale';
import {
  notifyTermisDebugConsoleActivated,
  notifyTermisDebugConsoleDeactivated,
  registerTermisConsolePeer,
} from '@/core/debug/consoleSyncMediator';

export type TermisView = 'terminal' | 'output' | 'problems' | 'debug-console';
export type TermisLocation = 'tab' | 'bottom-floating' | 'bottom' | 'top' | 'left' | 'right';
export type TermisDockedLocation = Exclude<TermisLocation, 'tab'>;

const VALID_LOCATIONS: ReadonlySet<string> = new Set([
  'tab',
  'bottom-floating',
  'bottom',
  'top',
  'left',
  'right',
]);

export function isDockedLocation(loc: TermisLocation): loc is TermisDockedLocation {
  return loc !== 'tab';
}

const TERMIS_HEIGHT_KEY = 'mscode.termis.bottomHeight';
const TERMIS_WIDTH_KEY = 'mscode.termis.rightWidth';
const TERMIS_LAST_DOCK_KEY = 'mscode.termis.lastDockedLocation';

function notifyLayoutResize(): void {
  if (typeof window !== 'undefined' && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }
}

export const TERMIS_MIN_BAR_HEIGHT = 36;

export function clampPanelHeight(height: number): number {
  const vh = typeof window !== 'undefined' ? getZoomedViewportSize().height : 800;
  const maxH = Math.max(180, Math.floor(vh * 0.82));
  return Math.max(TERMIS_MIN_BAR_HEIGHT, Math.min(maxH, Math.round(height)));
}

export function clampPanelWidth(width: number): number {
  const vw = typeof window !== 'undefined' ? getZoomedViewportSize().width : 1024;
  const minW = Math.min(200, Math.max(140, Math.floor(vw * 0.35)));
  const maxW = Math.max(minW + 40, Math.floor(vw * 0.85));
  return Math.max(minW, Math.min(maxW, Math.round(width)));
}

function loadSavedBottomHeight(): number {
  try {
    const raw = localStorage.getItem(TERMIS_HEIGHT_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= TERMIS_MIN_BAR_HEIGHT && n <= 1200) return clampPanelHeight(n);
  } catch {
    /* ignore */
  }
  return clampPanelHeight(260);
}

function loadSavedRightWidth(): number {
  try {
    const raw = localStorage.getItem(TERMIS_WIDTH_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= 140 && n <= 1600) return clampPanelWidth(n);
  } catch {
    /* ignore */
  }
  return clampPanelWidth(380);
}

function loadSavedLastDockedLocation(): TermisDockedLocation {
  try {
    const raw = localStorage.getItem(TERMIS_LAST_DOCK_KEY);
    if (raw === 'bottom-floating' || raw === 'bottom' || raw === 'top' || raw === 'left' || raw === 'right') {
      return raw;
    }
  } catch {
    /* ignore */
  }
  return 'bottom-floating';
}

function getDefaultTermisLocation(): TermisLocation {
  const pref = useSettingsStore.getState().settings['termis.defaultLocation'];
  if (typeof pref === 'string' && VALID_LOCATIONS.has(pref)) {
    return pref as TermisLocation;
  }
  return 'bottom-floating';
}

// In-memory session override: remembers placement switches made from the header menu
// until app restart (or until `termis.defaultLocation` changes in Settings).
let sessionLocationOverride: TermisLocation | null = null;
let lastKnownDefaultLoc = getDefaultTermisLocation();

function syncDefaultTermisLocationOverride(): void {
  const nextDefault = getDefaultTermisLocation();
  if (nextDefault !== lastKnownDefaultLoc) {
    lastKnownDefaultLoc = nextDefault;
    sessionLocationOverride = null;
  }
}

function resolvePreferredTermisLocation(): TermisLocation {
  syncDefaultTermisLocationOverride();
  return sessionLocationOverride ?? getDefaultTermisLocation();
}

useSettingsStore.subscribe((s) => {
  const raw = s.settings['termis.defaultLocation'];
  const nextDefault: TermisLocation =
    typeof raw === 'string' && VALID_LOCATIONS.has(raw) ? (raw as TermisLocation) : 'bottom-floating';
  if (nextDefault !== lastKnownDefaultLoc) {
    lastKnownDefaultLoc = nextDefault;
    sessionLocationOverride = null;
  }
});

interface TermisState {
  /** Whether a docked Termis panel (bottom-floating, bottom, top, or right) is currently open. */
  isOpen: boolean;
  /** Whether the docked Termis panel is currently minimized (collapsed bar or floating icon). */
  isMinimized: boolean;
  /** Current host location of Termis. */
  location: TermisLocation;
  /** Last non-tab docked location used when toggling or docking from Tab. */
  lastDockedLocation: TermisDockedLocation;
  /** Resizable vertical panel height in px (for bottom-floating, bottom, and top). */
  panelHeight: number;
  /** Resizable horizontal panel width in px (for right panel). */
  panelWidth: number;
  /** True when minimized automatically by tapping into editor under smartFloatingCollapse. */
  autoMinimizedByEditor: boolean;
  /** True when minimized automatically because Debug Panel opened its Console tab. */
  autoMinimizedByDebugConsole: boolean;
  activeView: TermisView;

  // ── Actions ──
  openPanel: () => void;
  closePanel: () => void;
  togglePanel: () => void;
  minimizePanel: () => void;
  minimizePanelWithRestoreHeight: (restoreHeight: number) => void;
  minimizeByEditor: () => void;
  restoreFromEditorCollapse: () => void;
  restorePanel: (view?: TermisView) => void;
  toggleMinimize: () => void;
  setPanelHeight: (height: number) => void;
  setPanelWidth: (width: number) => void;
  setActiveView: (view: TermisView) => void;

  /** Open Termis in a specific location or 'auto' (reads `termis.defaultLocation` setting, default 'bottom-floating'). */
  openTermis: (view?: TermisView, targetLocation?: TermisLocation | 'auto') => void;
  openInTab: (view?: TermisView) => void;
  openInBottomFloating: (view?: TermisView) => void;
  openInBottomBar: (view?: TermisView) => void;
  openInTopBar: (view?: TermisView) => void;
  openInLeftPanel: (view?: TermisView) => void;
  openInRightPanel: (view?: TermisView) => void;
  toggleBottomBar: (view?: TermisView) => void;
}

export const useTermisStore = create<TermisState>((set, get) => ({
  isOpen: false,
  isMinimized: false,
  location: 'tab',
  lastDockedLocation: loadSavedLastDockedLocation(),
  panelHeight: loadSavedBottomHeight(),
  panelWidth: loadSavedRightWidth(),
  autoMinimizedByEditor: false,
  autoMinimizedByDebugConsole: false,
  activeView: 'terminal',

  openPanel: () => {
    get().openTermis(get().activeView, 'auto');
  },

  closePanel: () => {
    const prev = get();
    const wasConsoleOpen =
      prev.isOpen && isDockedLocation(prev.location) && !prev.isMinimized && prev.activeView === 'debug-console';
    if (prev.isOpen || prev.isMinimized) {
      set({
        isOpen: false,
        isMinimized: false,
        autoMinimizedByEditor: false,
        autoMinimizedByDebugConsole: false,
      });
      msEvents.emit('onDidCloseTermisPanel');
      notifyLayoutResize();
      if (wasConsoleOpen) {
        notifyTermisDebugConsoleDeactivated();
      }
    }
  },

  togglePanel: () => {
    const { isOpen, location } = get();
    if (isOpen && isDockedLocation(location)) {
      get().closePanel();
    } else {
      get().openTermis(get().activeView, 'auto');
    }
  },

  minimizePanel: () => {
    const { isOpen, isMinimized, location, activeView } = get();
    if (isOpen && isDockedLocation(location)) {
      const wasConsoleOpen = !isMinimized && activeView === 'debug-console';
      set({
        isMinimized: true,
        autoMinimizedByEditor: false,
        autoMinimizedByDebugConsole: false,
      });
      notifyLayoutResize();
      if (wasConsoleOpen) {
        notifyTermisDebugConsoleDeactivated();
      }
    }
  },

  minimizePanelWithRestoreHeight: (restoreHeight) => {
    const { isOpen, isMinimized, location, activeView } = get();
    if (isOpen && isDockedLocation(location)) {
      const wasConsoleOpen = !isMinimized && activeView === 'debug-console';
      const clampedRestore = clampPanelHeight(restoreHeight);
      set({
        panelHeight: clampedRestore,
        isMinimized: true,
        autoMinimizedByEditor: false,
        autoMinimizedByDebugConsole: false,
      });
      try {
        localStorage.setItem(TERMIS_HEIGHT_KEY, String(clampedRestore));
      } catch {
        /* ignore */
      }
      notifyLayoutResize();
      if (wasConsoleOpen) {
        notifyTermisDebugConsoleDeactivated();
      }
    }
  },

  minimizeByEditor: () => {
    const { isOpen, isMinimized, location, activeView } = get();
    if (isOpen && !isMinimized && location === 'bottom-floating') {
      set({
        isMinimized: true,
        autoMinimizedByEditor: true,
        autoMinimizedByDebugConsole: false,
      });
      notifyLayoutResize();
      if (activeView === 'debug-console') {
        notifyTermisDebugConsoleDeactivated();
      }
    }
  },

  restoreFromEditorCollapse: () => {
    const { autoMinimizedByEditor, isOpen, isMinimized, location, panelHeight, panelWidth, activeView } = get();
    if (autoMinimizedByEditor && isOpen && isMinimized && location === 'bottom-floating') {
      set({
        isMinimized: false,
        autoMinimizedByEditor: false,
        autoMinimizedByDebugConsole: false,
        panelHeight: clampPanelHeight(panelHeight),
        panelWidth: clampPanelWidth(panelWidth),
      });
      notifyLayoutResize();
      if (activeView === 'debug-console') {
        notifyTermisDebugConsoleActivated();
      }
    }
  },

  restorePanel: (view) => {
    const {
      activeView: oldView,
      location,
      lastDockedLocation,
      panelHeight,
      panelWidth,
      autoMinimizedByDebugConsole,
    } = get();
    const nextView = view ?? oldView;
    const targetDock: TermisDockedLocation = isDockedLocation(location) ? location : lastDockedLocation;
    set({
      isOpen: true,
      location: targetDock,
      isMinimized: false,
      autoMinimizedByEditor: false,
      autoMinimizedByDebugConsole: false,
      activeView: nextView,
      panelHeight: clampPanelHeight(panelHeight),
      panelWidth: clampPanelWidth(panelWidth),
    });
    if (oldView !== nextView) msEvents.emit('onDidChangeTermisActiveView', nextView);
    notifyLayoutResize();

    const switchingToConsoleFromAnotherTab = view !== undefined && view === 'debug-console' && oldView !== 'debug-console';
    if (nextView === 'debug-console' && (!autoMinimizedByDebugConsole || switchingToConsoleFromAnotherTab)) {
      notifyTermisDebugConsoleActivated();
    } else if (oldView === 'debug-console' && nextView !== 'debug-console') {
      notifyTermisDebugConsoleDeactivated();
    }
  },

  toggleMinimize: () => {
    if (get().isMinimized) get().restorePanel();
    else get().minimizePanel();
  },

  setPanelHeight: (height) => {
    const clamped = clampPanelHeight(height);
    set({ panelHeight: clamped });
    try {
      localStorage.setItem(TERMIS_HEIGHT_KEY, String(clamped));
    } catch {
      /* ignore */
    }
  },

  setPanelWidth: (width) => {
    const clamped = clampPanelWidth(width);
    set({ panelWidth: clamped });
    try {
      localStorage.setItem(TERMIS_WIDTH_KEY, String(clamped));
    } catch {
      /* ignore */
    }
  },

  setActiveView: (view) => {
    const prev = get();
    const oldView = prev.activeView;
    set({ activeView: view });
    if (oldView !== view) {
      msEvents.emit('onDidChangeTermisActiveView', view);
      if (prev.isOpen && isDockedLocation(prev.location) && !prev.isMinimized) {
        if (view === 'debug-console') {
          notifyTermisDebugConsoleActivated();
        } else if (oldView === 'debug-console') {
          notifyTermisDebugConsoleDeactivated();
        }
      }
    }
  },

  openTermis: (view, targetLocation = 'auto') => {
    if (targetLocation !== 'auto') {
      sessionLocationOverride = targetLocation;
    }
    const resolvedLocation: TermisLocation =
      targetLocation === 'auto' ? resolvePreferredTermisLocation() : targetLocation;
    const prev = get();
    const targetView = view ?? prev.activeView;
    const oldView = prev.activeView;
    const wasDockedOpen = prev.isOpen && isDockedLocation(prev.location);
    const wasAutoMinByDebug = prev.autoMinimizedByDebugConsole;

    const tabStore = useTabStore.getState();

    if (isDockedLocation(resolvedLocation)) {
      // Ensure Termis isn't mounted simultaneously as a tab (prevents duplicate xterm attach)
      if (tabStore.tabs.some((t) => t.id === 'terminal-main')) {
        tabStore.closeTab('terminal-main');
      }
      set({
        isOpen: true,
        isMinimized: false,
        autoMinimizedByEditor: false,
        autoMinimizedByDebugConsole: false,
        location: resolvedLocation,
        lastDockedLocation: resolvedLocation,
        activeView: targetView,
        panelHeight: clampPanelHeight(prev.panelHeight),
        panelWidth: clampPanelWidth(prev.panelWidth),
      });
      if (!wasDockedOpen) msEvents.emit('onDidOpenTermisPanel');
      notifyLayoutResize();

      if (targetView === 'debug-console' && (!wasAutoMinByDebug || oldView !== 'debug-console')) {
        notifyTermisDebugConsoleActivated();
      } else if (wasDockedOpen && oldView === 'debug-console' && targetView !== 'debug-console') {
        notifyTermisDebugConsoleDeactivated();
      }
    } else {
      // Close docked panel if open, then open/focus the Termis tab
      if (wasDockedOpen) {
        set({
          isOpen: false,
          isMinimized: false,
          autoMinimizedByEditor: false,
          autoMinimizedByDebugConsole: false,
          location: 'tab',
          activeView: targetView,
        });
        notifyLayoutResize();
        if (oldView === 'debug-console' && !prev.isMinimized) {
          notifyTermisDebugConsoleDeactivated();
        }
      } else {
        set({
          isMinimized: false,
          autoMinimizedByEditor: false,
          autoMinimizedByDebugConsole: false,
          location: 'tab',
          activeView: targetView,
        });
      }
      tabStore.addTab({
        id: 'terminal-main',
        type: 'termis',
        title: 'Termis',
        icon: 'terminal',
      });
      msEvents.emit('onDidOpenTermisPanel');
    }

    if (oldView !== targetView) {
      msEvents.emit('onDidChangeTermisActiveView', targetView);
    }
  },

  openInTab: (view) => {
    get().openTermis(view, 'tab');
  },

  openInBottomFloating: (view) => {
    get().openTermis(view, 'bottom-floating');
  },

  openInBottomBar: (view) => {
    get().openTermis(view, 'bottom');
  },

  openInTopBar: (view) => {
    get().openTermis(view, 'top');
  },

  openInLeftPanel: (view) => {
    get().openTermis(view, 'left');
  },

  openInRightPanel: (view) => {
    get().openTermis(view, 'right');
  },

  toggleBottomBar: (view) => {
    const { isOpen, location } = get();
    if (isOpen && isDockedLocation(location)) {
      get().closePanel();
    } else {
      get().openTermis(view, 'auto');
    }
  },
}));

/**
 * If `termis.minimizeFloatingOnErrorClick` is enabled (default: true) and Termis
 * is currently open in Bottom Floating mode, minimize it so the target line in
 * the editor is immediately visible.
 */
export function maybeMinimizeFloatingTermisOnErrorClick(): void {
  const raw = useSettingsStore.getState().settings['termis.minimizeFloatingOnErrorClick'];
  const enabled = raw === undefined ? true : Boolean(raw);
  if (!enabled) return;
  const state = useTermisStore.getState();
  if (state.isOpen && !state.isMinimized && state.location === 'bottom-floating') {
    state.minimizePanel();
  }
}

/**
 * When `termis.smartFloatingCollapse` is enabled (default: false), tapping inside the
 * editor automatically collapses an open bottom-floating Termis panel so the user gets
 * unobstructed editor space.
 */
export function maybeAutoCollapseFloatingTermisOnEditorTap(): void {
  const enabled = Boolean(useSettingsStore.getState().settings['termis.smartFloatingCollapse']);
  if (!enabled) return;
  const state = useTermisStore.getState();
  if (state.isOpen && !state.isMinimized && state.location === 'bottom-floating') {
    state.minimizeByEditor();
  }
}

/**
 * Restores a bottom-floating Termis panel that was auto-collapsed by editor tap once
 * the virtual keyboard hides (`true -> false`), unless the user manually minimized it.
 */
export function handleSmartFloatingCollapseKeyboardChange(
  prevVisible: boolean,
  nextVisible: boolean,
): void {
  if (!prevVisible || nextVisible) return;
  const enabled = Boolean(useSettingsStore.getState().settings['termis.smartFloatingCollapse']);
  if (!enabled) return;
  useTermisStore.getState().restoreFromEditorCollapse();
}

registerTermisConsolePeer({
  isConsoleOpen: () => {
    const s = useTermisStore.getState();
    return s.isOpen && isDockedLocation(s.location) && !s.isMinimized && s.activeView === 'debug-console';
  },
  isAutoMinimized: () => {
    const s = useTermisStore.getState();
    return s.isOpen && isDockedLocation(s.location) && s.isMinimized && s.autoMinimizedByDebugConsole;
  },
  autoMinimize: () => {
    const s = useTermisStore.getState();
    if (!s.isOpen || !isDockedLocation(s.location) || s.isMinimized) return;
    useTermisStore.setState({
      isMinimized: true,
      autoMinimizedByEditor: false,
      autoMinimizedByDebugConsole: true,
    });
    notifyLayoutResize();
  },
  autoExpand: () => {
    const s = useTermisStore.getState();
    if (!s.isOpen || !isDockedLocation(s.location) || !s.autoMinimizedByDebugConsole) return;
    useTermisStore.setState({
      isMinimized: false,
      autoMinimizedByEditor: false,
      autoMinimizedByDebugConsole: false,
      panelHeight: clampPanelHeight(s.panelHeight),
      panelWidth: clampPanelWidth(s.panelWidth),
    });
    notifyLayoutResize();
  },
});