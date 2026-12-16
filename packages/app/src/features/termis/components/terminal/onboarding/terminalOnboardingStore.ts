// src/features/termis/components/terminal/onboarding/terminalOnboardingStore.ts
//
// Tracks first-time Terminal execution-mode selection after fresh install.
// Gates the very first Terminal open/spawn behind a non-ignorable modal until
// the user explicitly confirms their choice with "Go".

import { create } from 'zustand';
import { applyTerminalPolicy, TERMINAL_CONFIG, type ExecMode } from '../common/config';
import { useSettingsStore } from '@/features/settings/store/settingsStore';

export const TERMINAL_ONBOARDING_STORAGE_KEY = 'mscode.terminal.execModeOnboarded.v1';

export function hasCompletedTerminalOnboarding(): boolean {
  try {
    return typeof localStorage !== 'undefined' &&
      localStorage.getItem(TERMINAL_ONBOARDING_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markTerminalOnboardingCompleted(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TERMINAL_ONBOARDING_STORAGE_KEY, '1');
    }
  } catch {
    /* ignore storage quota / private mode errors */
  }
}

export function clearTerminalOnboardingFlag(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(TERMINAL_ONBOARDING_STORAGE_KEY);
    }
  } catch {
    /* ignore */
  }
}

function getConfiguredExecMode(): ExecMode {
  const raw = useSettingsStore.getState().settings['terminal.defaultExecMode'];
  if (raw === 'native') return 'native';
  if (raw === 'proot') return 'proot';
  return TERMINAL_CONFIG.DEFAULT_EXEC_MODE === 'native' ? 'native' : 'proot';
}

type OnboardingCallback = (chosenMode: ExecMode) => void;

interface TerminalOnboardingState {
  completed: boolean;
  isOpen: boolean;
  pendingCallbacks: OnboardingCallback[];

  /**
   * Ensures the user has chosen their default terminal backend at least once.
   * - If already onboarded: immediately invokes `onReady(currentMode)` and returns `true`.
   * - If first time: opens the non-ignorable setup modal, queues `onReady`, and returns `false`.
   */
  requireOnboarding: (onReady?: OnboardingCallback) => boolean;

  /**
   * Called only when the user explicitly clicks "Go" in the onboarding modal.
   * Persists the selected backend + onboarding flag and flushes queued callbacks.
   */
  completeOnboarding: (chosenMode: ExecMode) => void;

  /** Re-opens the modal (e.g. from command palette or tests). */
  openModal: (onReady?: OnboardingCallback) => void;

  /** Resets persisted onboarding flag (useful for testing or fresh setup). */
  reset: () => void;
}

export const useTerminalOnboardingStore = create<TerminalOnboardingState>((set, get) => ({
  completed: hasCompletedTerminalOnboarding(),
  isOpen: false,
  pendingCallbacks: [],

  requireOnboarding: (onReady) => {
    const alreadyDone = get().completed || hasCompletedTerminalOnboarding();
    if (alreadyDone) {
      if (!get().completed) set({ completed: true });
      const mode = getConfiguredExecMode();
      onReady?.(mode);
      return true;
    }

    set((state) => ({
      isOpen: true,
      pendingCallbacks: onReady ? [...state.pendingCallbacks, onReady] : state.pendingCallbacks,
    }));
    return false;
  },

  completeOnboarding: (chosenMode) => {
    const normalized: ExecMode = chosenMode === 'native' ? 'native' : 'proot';
    markTerminalOnboardingCompleted();

    // Persist chosen backend in user settings and sync live TERMINAL_CONFIG
    const settingsState = useSettingsStore.getState();
    settingsState.updateSetting('terminal.defaultExecMode', normalized, 'user');
    applyTerminalPolicy({
      ...useSettingsStore.getState().settings,
      'terminal.defaultExecMode': normalized,
    });

    const callbacks = get().pendingCallbacks;
    set({
      completed: true,
      isOpen: false,
      pendingCallbacks: [],
    });

    for (const cb of callbacks) {
      try {
        cb(normalized);
      } catch (err) {
        console.error('[TerminalOnboarding] Callback failed:', err);
      }
    }
  },

  openModal: (onReady) => {
    set((state) => ({
      isOpen: true,
      pendingCallbacks: onReady ? [...state.pendingCallbacks, onReady] : state.pendingCallbacks,
    }));
  },

  reset: () => {
    clearTerminalOnboardingFlag();
    set({
      completed: false,
      isOpen: false,
      pendingCallbacks: [],
    });
  },
}));

/**
 * Blocks until the user completes first-run Terminal backend onboarding.
 * Opens the Terminal Setup confirmation modal immediately if not yet confirmed.
 */
export function waitForTerminalOnboarding(): Promise<ExecMode> {
  return new Promise<ExecMode>((resolve) => {
    useTerminalOnboardingStore.getState().requireOnboarding((chosenMode) => {
      resolve(chosenMode);
    });
  });
}
