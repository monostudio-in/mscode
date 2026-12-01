// src/features/termis/store/termisStore.ts

import { create } from 'zustand';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { useTabStore } from '@/store/tabStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';

export type TermisView = 'terminal' | 'output' | 'problems';
export type TermisLocation = 'tab' | 'bottom';

const TERMIS_HEIGHT_KEY = 'mscode.termis.bottomHeight';

function loadSavedBottomHeight(): number {
  try {
    const raw = localStorage.getItem(TERMIS_HEIGHT_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= 120 && n <= 900) return Math.round(n);
  } catch {
    /* ignore */
  }
  return 260;
}

function getDefaultTermisLocation(): TermisLocation {
  const pref = useSettingsStore.getState().settings['termis.defaultLocation'];
  return pref === 'bottom' ? 'bottom' : 'tab';
}

interface TermisState {
  /** Whether the bottom resizable Termis panel is currently open. */
  isOpen: boolean;
  /** Current host location of Termis ('tab' or 'bottom'). */
  location: TermisLocation;
  /** Resizable bottom panel height in px. */
  panelHeight: number;
  activeView: TermisView;

  // ── Actions ──
  openPanel: () => void;
  closePanel: () => void;
  togglePanel: () => void;
  setPanelHeight: (height: number) => void;
  setActiveView: (view: TermisView) => void;

  /** Open Termis in 'tab', 'bottom', or 'auto' (reads `termis.defaultLocation` setting, default 'tab'). */
  openTermis: (view?: TermisView, targetLocation?: TermisLocation | 'auto') => void;
  openInTab: (view?: TermisView) => void;
  openInBottomBar: (view?: TermisView) => void;
  toggleBottomBar: (view?: TermisView) => void;
}

export const useTermisStore = create<TermisState>((set, get) => ({
  isOpen: false,
  location: 'tab',
  panelHeight: loadSavedBottomHeight(),
  activeView: 'terminal',

  openPanel: () => {
    get().openTermis(get().activeView, 'auto');
  },

  closePanel: () => {
    if (get().isOpen) {
      set({ isOpen: false });
      msEvents.emit('onDidCloseTermisPanel');
    }
  },

  togglePanel: () => {
    const { isOpen, location } = get();
    if (isOpen && location === 'bottom') {
      get().closePanel();
    } else {
      get().openInBottomBar(get().activeView);
    }
  },

  setPanelHeight: (height) => {
    const maxH = typeof window !== 'undefined' ? Math.max(220, Math.floor(window.innerHeight * 0.78)) : 600;
    const clamped = Math.max(120, Math.min(maxH, Math.round(height)));
    set({ panelHeight: clamped });
    try {
      localStorage.setItem(TERMIS_HEIGHT_KEY, String(clamped));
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
    const wasBottomOpen = get().isOpen && get().location === 'bottom';

    const tabStore = useTabStore.getState();

    if (resolvedLocation === 'bottom') {
      // Ensure Termis isn't mounted simultaneously as a tab (prevents duplicate xterm attach)
      if (tabStore.tabs.some((t) => t.id === 'terminal-main')) {
        tabStore.closeTab('terminal-main');
      }
      set({ isOpen: true, location: 'bottom', activeView: targetView });
      if (!wasBottomOpen) msEvents.emit('onDidOpenTermisPanel');
    } else {
      // Close bottom dock if open, then open/focus the Termis tab
      if (wasBottomOpen) {
        set({ isOpen: false, location: 'tab', activeView: targetView });
      } else {
        set({ location: 'tab', activeView: targetView });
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

  openInBottomBar: (view) => {
    get().openTermis(view, 'bottom');
  },

  toggleBottomBar: (view) => {
    const { isOpen, location } = get();
    if (isOpen && location === 'bottom') {
      get().closePanel();
    } else {
      get().openInBottomBar(view);
    }
  },
}));