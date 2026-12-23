// src/features/editor/components/EditorMenu/store/editorMenuStore.ts
import { create } from 'zustand';
import type { MenuItem } from '@/store/menuStore';
import { clientPointToBodyCss } from '@/core/display/dpiScale';

export interface EditorMenuState {
  isOpen: boolean;
  x: number;
  y: number;
  items: MenuItem[];
  styleType: 'android' | 'vertical';
  maxVisibleAndroid: number;
  moreIcon: string;
  activeHandle: 'start' | 'end' | null;
  openEditorMenu: (
    x: number,
    y: number,
    items: MenuItem[],
    opts?: {
      styleType?: 'android' | 'vertical';
      maxVisibleAndroid?: number;
      moreIcon?: string;
      activeHandle?: 'start' | 'end' | null;
    },
  ) => void;
  closeEditorMenu: () => void;
}

export const useEditorMenuStore = create<EditorMenuState>((set) => ({
  isOpen: false,
  x: 0,
  y: 0,
  items: [],
  styleType: 'android',
  maxVisibleAndroid: 5,
  moreIcon: 'ellipsis',
  activeHandle: null,
  openEditorMenu: (x, y, items, opts) => {
    const pt = clientPointToBodyCss(x, y);
    set({
      isOpen: true,
      x: pt.x,
      y: pt.y,
      items,
      styleType: opts?.styleType ?? 'android',
      maxVisibleAndroid: opts?.maxVisibleAndroid ?? 5,
      moreIcon: opts?.moreIcon ?? 'ellipsis',
      activeHandle: opts?.activeHandle ?? null,
    });
  },
  closeEditorMenu: () => set({ isOpen: false, activeHandle: null }),
}));
