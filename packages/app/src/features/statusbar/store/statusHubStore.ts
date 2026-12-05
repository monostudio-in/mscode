// src/features/statusbar/store/statusHubStore.ts
import { create } from 'zustand';

interface StatusHubState {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
}

export const useStatusHubStore = create<StatusHubState>((set) => ({
  isOpen: false,
  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false }),
  toggle: () => set((s) => ({ isOpen: !s.isOpen })),
}));
