// packages/app/src/features/termis/components/terminal/core/terminalSetupModalStore.ts
// Global UI state for the terminal runtime bootstrap modal (Alpine Linux / Android Native).

import { create } from 'zustand';
import type { ExecMode } from '../common/config';

export type TerminalSetupModalStatus = 'idle' | 'running' | 'done' | 'error';

interface TerminalSetupModalState {
  isOpen: boolean;
  runtime: ExecMode;
  status: TerminalSetupModalStatus;
  message: string;
  lastLog: string;
  error: string | null;
  openSetupModal: (runtime: ExecMode, message?: string) => void;
  setSetupLog: (line: string) => void;
  finishSetupModal: (result: { ok: boolean; error?: string }) => void;
  closeSetupModal: () => void;
}

function defaultRunningMessage(runtime: ExecMode): string {
  return runtime === 'proot'
    ? 'Downloading and preparing Alpine Linux environment…'
    : 'Initializing Android native terminal environment…';
}

export const useTerminalSetupModalStore = create<TerminalSetupModalState>((set) => ({
  isOpen: false,
  runtime: 'proot',
  status: 'idle',
  message: '',
  lastLog: '',
  error: null,

  openSetupModal: (runtime, message) =>
    set({
      isOpen: true,
      runtime,
      status: 'running',
      message: message || defaultRunningMessage(runtime),
      lastLog: '',
      error: null,
    }),

  setSetupLog: (line) => {
    const clean = String(line ?? '').trim();
    if (!clean) return;
    set((state) => (state.status === 'running' ? { lastLog: clean } : state));
  },

  finishSetupModal: (result) =>
    set((state) => {
      if (!state.isOpen && state.status === 'idle') return state;
      if (result.ok) {
        return {
          status: 'done',
          message:
            state.runtime === 'proot'
              ? 'Alpine Linux terminal is installed and ready to use.'
              : 'Android native terminal is installed and ready to use.',
          error: null,
        };
      }
      return {
        status: 'error',
        message:
          result.error ||
          (state.runtime === 'proot'
            ? 'Failed to set up Alpine Linux terminal.'
            : 'Failed to set up Android native terminal.'),
        error: result.error || 'Setup failed.',
      };
    }),

  closeSetupModal: () =>
    set((state) => {
      if (state.status === 'running') return state;
      return {
        isOpen: false,
        status: 'idle',
        message: '',
        lastLog: '',
        error: null,
      };
    }),
}));
