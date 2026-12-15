// src/features/termis/store/termisStore.ts

import { create } from 'zustand';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { useTabStore } from '@/store/tabStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';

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

export function clampPanelHeight(height: number): number {
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const maxH = Math.max(180, Math.floor(vh * 0.82));
  return Math.max(110, Math.min(maxH, Math.round(height)));
}

export function clampPanelWidth(width: number): number {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const minW = Math.min(200, Math.max(140, Math.floor(vw * 0.35)));
  const maxW = Math.max(minW + 40, Math.floor(vw * 0.85));
  return Math.max(minW, Math.min(maxW, Math.round(width)));
}

function loadSavedBottomHeight(): number {
  try {
    const raw = localStorage.getItem(TERMIS_HEIGHT_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= 110 && n <= 1200) return clampPanelHeight(n);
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
  return 'tab';
}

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
  activeView: TermisView;

  // ── Actions ──
  openPanel: () => void;
  closePanel: () => void;
  togglePanel: () => void;
  minimizePanel: () => void;
  minimizeByEditor: () => void;
  restoreFromEditorCollapse: () => void;
  restorePanel: (view?: TermisView) => void;
  toggleMinimize: () => void;
  setPanelHeight: (height: number) => void;
  setPanelWidth: (width: number) => void;
  setActiveView: (view: TermisView) => void;

  /** Open Termis in a specific location or 'auto' (reads `termis.defaultLocation` setting, default 'tab'). */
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
  activeView: 'terminal',

  openPanel: () => {
    get().openTermis(get().activeView, 'auto');
  },

  closePanel: () => {
    if (get().isOpen || get().isMinimized) {
      set({ isOpen: false, isMinimized: false, autoMinimizedByEditor: false });
      msEvents.emit('onDidCloseTermisPanel');
      notifyLayoutResize();
    }
  },

  togglePanel: () => {
    const { isOpen, location, lastDockedLocation } = get();
    if (isOpen && isDockedLocation(location)) {
      get().closePanel();
    } else {
      get().openTermis(get().activeView, lastDockedLocation);
    }
  },

  minimizePanel: () => {
    const { isOpen, location } = get();
    if (isOpen && isDockedLocation(location)) {
      set({ isMinimized: true, autoMinimizedByEditor: false });
      notifyLayoutResize();
    }
  },

  minimizeByEditor: () => {
    const { isOpen, isMinimized, location } = get();
    if (isOpen && !isMinimized && location === 'bottom-floating') {
      set({ isMinimized: true, autoMinimizedByEditor: true });
      notifyLayoutResize();
    }
  },

  restoreFromEditorCollapse: () => {
    const { autoMinimizedByEditor, isOpen, isMinimized, location, panelHeight, panelWidth } = get();
    if (autoMinimizedByEditor && isOpen && isMinimized && location === 'bottom-floating') {
      set({
        isMinimized: false,
        autoMinimizedByEditor: false,
        panelHeight: clampPanelHeight(panelHeight),
        panelWidth: clampPanelWidth(panelWidth),
      });
      notifyLayoutResize();
    }
  },

  restorePanel: (view) => {
    const { activeView: oldView, location, lastDockedLocation, panelHeight, panelWidth } = get();
    const nextView = view ?? oldView;
    const targetDock: TermisDockedLocation = isDockedLocation(location) ? location : lastDockedLocation;
    set({
      isOpen: true,
      location: targetDock,
      isMinimized: false,
      autoMinimizedByEditor: false,
      activeView: nextView,
      panelHeight: clampPanelHeight(panelHeight),
      panelWidth: clampPanelWidth(panelWidth),
    });
    if (oldView !== nextView) msEvents.emit('onDidChangeTermisActiveView', nextView);
    notifyLayoutResize();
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
    const oldView = get().activeView;
    set({ activeView: view });
    if (oldView !== view) msEvents.emit('onDidChangeTermisActiveView', view);
  },

  openTermis: (view, targetLocation = 'auto') => {
    const resolvedLocation: TermisLocation =
      targetLocation === 'auto' ? getDefaultTermisLocation() : targetLocation;
    const targetView = view ?? get().activeView;
    const oldView = get().activeView;
    const wasDockedOpen = get().isOpen && isDockedLocation(get().location);

    const tabStore = useTabStore.getState();

    if (isDockedLocation(resolvedLocation)) {
      // Ensure Termis isn't mounted simultaneously as a tab (prevents duplicate xterm attach)
      if (tabStore.tabs.some((t) => t.id === 'terminal-main')) {
        tabStore.closeTab('terminal-main');
      }
      try {
        localStorage.setItem(TERMIS_LAST_DOCK_KEY, resolvedLocation);
      } catch {
        /* ignore */
      }
      set({
        isOpen: true,
        isMinimized: false,
        autoMinimizedByEditor: false,
        location: resolvedLocation,
        lastDockedLocation: resolvedLocation,
        activeView: targetView,
        panelHeight: clampPanelHeight(get().panelHeight),
        panelWidth: clampPanelWidth(get().panelWidth),
      });
      if (!wasDockedOpen) msEvents.emit('onDidOpenTermisPanel');
      notifyLayoutResize();
    } else {
      // Close docked panel if open, then open/focus the Termis tab
      if (wasDockedOpen) {
        set({
          isOpen: false,
          isMinimized: false,
          autoMinimizedByEditor: false,
          location: 'tab',
          activeView: targetView,
        });
        notifyLayoutResize();
      } else {
        set({
          isMinimized: false,
          autoMinimizedByEditor: false,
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
    const { isOpen, location, lastDockedLocation } = get();
    if (isOpen && isDockedLocation(location)) {
      get().closePanel();
    } else {
      get().openTermis(view, lastDockedLocation);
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