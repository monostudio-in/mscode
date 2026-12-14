// src/features/statusbar/store/statusHubStore.ts
import { create } from 'zustand';

interface StatusHubState {
  isOpen: boolean;
  highlightedItemId: string | null;
  highlightSeq: number;
  open: (highlightItemId?: string) => void;
  clearHighlight: () => void;
  close: () => void;
  toggle: () => void;
}

export const useStatusHubStore = create<StatusHubState>((set) => ({
  isOpen: false,
  highlightedItemId: null,
  highlightSeq: 0,
  open: (highlightItemId) =>
    set((s) => ({
      isOpen: true,
      highlightedItemId: highlightItemId ?? null,
      highlightSeq: highlightItemId ? s.highlightSeq + 1 : s.highlightSeq,
    })),
  clearHighlight: () => set({ highlightedItemId: null }),
  close: () => set({ isOpen: false, highlightedItemId: null }),
  toggle: () =>
    set((s) =>
      s.isOpen
        ? { isOpen: false, highlightedItemId: null }
        : { isOpen: true, highlightedItemId: null },
    ),
}));
