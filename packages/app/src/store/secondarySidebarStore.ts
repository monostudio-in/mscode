// src/store/secondarySidebarStore.ts
// Lightweight right-side (secondary) sidebar store supporting docked wide view & phone slide-over drawer.

import { create } from 'zustand';
import { clampSidebarWidth, getDefaultSidebarWidth } from './sidebarWidth';

const STORAGE_KEY = 'ms-secondary-sidebar-snapshot';

export type ViewLocation = 'left' | 'right';

interface SecondarySnapshot {
  isOpen: boolean;
  activePanel: string | null;
  width: number;
  locations: Record<string, ViewLocation>;
}

function readSnapshot(): Partial<SecondarySnapshot> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSnapshot(snap: SecondarySnapshot): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snap));
  } catch {
    // ignore storage errors
  }
}

interface SecondarySidebarState {
  isOpen: boolean;
  activePanel: string | null;
  width: number;
  /** Remembered container location ('left' | 'right') per panel id */
  locations: Record<string, ViewLocation>;

  openPanel: (panelId: string) => void;
  close: () => void;
  togglePanel: (panelId: string) => void;
  setWidth: (width: number) => void;
  setPanelLocation: (panelId: string, location: ViewLocation) => void;
  getPanelLocation: (panelId: string, fallback?: ViewLocation) => ViewLocation;
}

const snap = readSnapshot();

export const useSecondarySidebarStore = create<SecondarySidebarState>((set, get) => ({
  // Always launch closed on restart to match primary sidebar professionalism
  isOpen: false,
  activePanel: typeof snap.activePanel === 'string' ? snap.activePanel : null,
  width: typeof snap.width === 'number' && Number.isFinite(snap.width)
    ? clampSidebarWidth(snap.width)
    : getDefaultSidebarWidth(),
  locations: snap.locations && typeof snap.locations === 'object' ? snap.locations : {},

  openPanel: (panelId) => {
    set({ isOpen: true, activePanel: panelId });
    const s = get();
    writeSnapshot({ isOpen: false, activePanel: s.activePanel, width: s.width, locations: s.locations });
  },

  close: () => {
    if (!get().isOpen) return;
    set({ isOpen: false });
  },

  togglePanel: (panelId) => {
    const { isOpen, activePanel } = get();
    if (isOpen && activePanel === panelId) {
      get().close();
    } else {
      get().openPanel(panelId);
    }
  },

  setWidth: (width) => {
    const clamped = clampSidebarWidth(width);
    if (get().width === clamped) return;
    set({ width: clamped });
    const s = get();
    writeSnapshot({ isOpen: false, activePanel: s.activePanel, width: s.width, locations: s.locations });
  },

  setPanelLocation: (panelId, location) => {
    const nextLocations = { ...get().locations, [panelId]: location };
    set({ locations: nextLocations });
    const s = get();
    writeSnapshot({ isOpen: false, activePanel: s.activePanel, width: s.width, locations: nextLocations });
  },

  getPanelLocation: (panelId, fallback = 'left') => {
    return get().locations[panelId] ?? fallback;
  },
}));
