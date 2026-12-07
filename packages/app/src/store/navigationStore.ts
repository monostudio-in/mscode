// src/store/navigationStore.ts
import { create } from 'zustand';

export interface PendingNavigation {
  path: string;
  line: number;
  column: number;
  matchLength?: number;
  highlightMatch?: boolean;
  timestamp: number;
}

export interface NavigationOptions {
  matchLength?: number;
  highlightMatch?: boolean;
}

interface NavigationState {
  pendingNavigation: PendingNavigation | null;
  setNavigation: (path: string, line: number, column: number, options?: NavigationOptions) => void;
  clearNavigation: () => void;
}

export const useNavigationStore = create<NavigationState>((set) => ({
  pendingNavigation: null,
  setNavigation: (path, line, column, options) => set({
    pendingNavigation: {
      path,
      line,
      column,
      matchLength: options?.matchLength,
      highlightMatch: options?.highlightMatch,
      timestamp: Date.now(),
    },
  }),
  clearNavigation: () => set({ pendingNavigation: null }),
}));