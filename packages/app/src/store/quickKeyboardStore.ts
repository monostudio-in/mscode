// src/store/quickKeyboardStore.ts

import { create } from 'zustand';
import {
  consumeArmedModifiers,
  createInitialModifierSnapshot,
  getActiveModifiers,
  lockModifier,
  tapModifier,
  type ModifierKey,
  type ModifierSnapshot,
  type ModifierStates,
} from './quickKeyboardModifiers';

export type { ModifierKey, ModifierState, ModifierStates } from './quickKeyboardModifiers';

/**
 * Represents a single auxiliary key action displayed in the mobile quick-access bar.
 */
export interface QuickKey {
  /** Unique identifier for the key binding. */
  id: string;
  /** Visible label or symbol displayed on the key. */
  label?: string;
  /** Optional icon name for the key. */
  icon?: string;
  /** The command ID or action trigger string executed when pressed. */
  action: string;
  /** Whether holding the key repeats its action. Defaults to true for non-modifier keys; set false to disable. */
  repeatable?: boolean;
}

export interface DoubleRowKeysConfig {
  row1: QuickKey[];
  row2: QuickKey[];
}

interface QuickKeyboardState {
  isVisible: boolean;
  isExpanded: boolean;
  hiddenBySwipe: boolean;
  singleRowKeys: QuickKey[];
  doubleRowKeys: DoubleRowKeysConfig;
  /** Legacy fields kept for backwards compatibility with callers. */
  keys: QuickKey[];
  row2Keys: QuickKey[];
  /** Boolean active flags (`armed` or `locked`) for backwards compatibility. */
  modifiers: { ctrl: boolean; alt: boolean; shift: boolean };
  /** 3-state sticky modifier state (`off` | `armed` | `locked`). In-memory only (never persisted). */
  modifierStates: ModifierStates;
  _modSnapshot: ModifierSnapshot;

  toggleVisibility: () => void;
  setVisible: (visible: boolean) => void;
  hideBySwipe: () => void;
  revealIfHiddenBySwipe: () => void;
  setExpanded: (expanded: boolean) => void;
  toggleExpanded: () => void;
  setSingleRowKeys: (keys: QuickKey[]) => void;
  setDoubleRowKeys: (config: DoubleRowKeysConfig) => void;
  setKeys: (keys: QuickKey[]) => void;
  setRow2Keys: (keys: QuickKey[]) => void;
  toggleModifier: (mod: ModifierKey, nowMs?: number) => void;
  lockModifier: (mod: ModifierKey, nowMs?: number) => void;
  /** Consumes one-shot (`armed`) modifiers while preserving `locked` modifiers. */
  consumeArmedModifiers: () => void;
  /** Hard-resets all modifiers (including locked) to `off`. */
  resetModifiers: () => void;
}

const initialSnap = createInitialModifierSnapshot();

export const useQuickKeyboardStore = create<QuickKeyboardState>((set) => ({
  isVisible: false,
  isExpanded: false,
  hiddenBySwipe: false,
  singleRowKeys: [],
  doubleRowKeys: { row1: [], row2: [] },
  keys: [],
  row2Keys: [],
  modifiers: getActiveModifiers(initialSnap.states),
  modifierStates: initialSnap.states,
  _modSnapshot: initialSnap,

  toggleVisibility: () => set((s) => ({ isVisible: !s.isVisible, hiddenBySwipe: false })),
  setVisible: (visible: boolean) => set({ isVisible: visible, hiddenBySwipe: false }),
  hideBySwipe: () => set({ isVisible: false, hiddenBySwipe: true }),
  revealIfHiddenBySwipe: () =>
    set((s) => (s.hiddenBySwipe ? { isVisible: true, hiddenBySwipe: false } : s)),
  setExpanded: (isExpanded: boolean) => set({ isExpanded }),
  toggleExpanded: () => set((s) => ({ isExpanded: !s.isExpanded })),

  setSingleRowKeys: (singleRowKeys: QuickKey[]) => set({ singleRowKeys, keys: singleRowKeys }),
  setDoubleRowKeys: (doubleRowKeys: DoubleRowKeysConfig) =>
    set({ doubleRowKeys, row2Keys: doubleRowKeys.row2 }),
  setKeys: (keys: QuickKey[]) => set({ keys, singleRowKeys: keys }),
  setRow2Keys: (row2Keys: QuickKey[]) =>
    set((s) => ({ row2Keys, doubleRowKeys: { ...s.doubleRowKeys, row2: row2Keys } })),

  toggleModifier: (mod, nowMs = Date.now()) =>
    set((s) => {
      const next = tapModifier(s._modSnapshot, mod, nowMs);
      return {
        _modSnapshot: next,
        modifierStates: next.states,
        modifiers: getActiveModifiers(next.states),
      };
    }),

  lockModifier: (mod, nowMs = Date.now()) =>
    set((s) => {
      const next = lockModifier(s._modSnapshot, mod, nowMs);
      if (next === s._modSnapshot) return s;
      return {
        _modSnapshot: next,
        modifierStates: next.states,
        modifiers: getActiveModifiers(next.states),
      };
    }),

  consumeArmedModifiers: () =>
    set((s) => {
      const next = consumeArmedModifiers(s._modSnapshot);
      if (next === s._modSnapshot) return s;
      return {
        _modSnapshot: next,
        modifierStates: next.states,
        modifiers: getActiveModifiers(next.states),
      };
    }),

  resetModifiers: () => {
    const fresh = createInitialModifierSnapshot();
    set({
      _modSnapshot: fresh,
      modifierStates: fresh.states,
      modifiers: getActiveModifiers(fresh.states),
    });
  },
}));
