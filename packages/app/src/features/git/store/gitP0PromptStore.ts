// src/features/git/store/gitP0PromptStore.ts
// Lightweight Zustand prompt store driving MS Code native Modal sheets for Reset and Force Push.

import { create } from 'zustand';
import type { GitResetMode } from '../types';

export interface ResetPromptState {
  isOpen: boolean;
  targetRef: string;
  targetLabel: string;
  initialMode: GitResetMode;
  commitsDropped: number;
  uncommittedCount: number;
  resolver: ((mode: GitResetMode | null) => void) | null;
}

export interface ForcePushPromptState {
  isOpen: boolean;
  branch: string;
  upstream: string;
  ahead: number;
  behind: number;
  withLease: boolean;
  resolver: ((confirmed: boolean) => void) | null;
}

interface GitP0PromptStore {
  reset: ResetPromptState;
  forcePush: ForcePushPromptState;
  openResetPrompt: (opts: {
    targetRef: string;
    targetLabel?: string;
    initialMode?: GitResetMode;
    commitsDropped?: number;
    uncommittedCount?: number;
  }) => Promise<GitResetMode | null>;
  closeResetPrompt: (mode: GitResetMode | null) => void;
  openForcePushPrompt: (opts: {
    branch: string;
    upstream?: string;
    ahead: number;
    behind: number;
    withLease: boolean;
  }) => Promise<boolean>;
  closeForcePushPrompt: (confirmed: boolean) => void;
}

export const useGitP0PromptStore = create<GitP0PromptStore>((set, get) => ({
  reset: {
    isOpen: false,
    targetRef: '',
    targetLabel: '',
    initialMode: 'mixed',
    commitsDropped: 0,
    uncommittedCount: 0,
    resolver: null,
  },
  forcePush: {
    isOpen: false,
    branch: '',
    upstream: '',
    ahead: 0,
    behind: 0,
    withLease: true,
    resolver: null,
  },

  openResetPrompt: (opts) => {
    const prev = get().reset.resolver;
    if (prev) prev(null);
    return new Promise<GitResetMode | null>((resolve) => {
      set({
        reset: {
          isOpen: true,
          targetRef: opts.targetRef,
          targetLabel: opts.targetLabel || opts.targetRef.slice(0, 7),
          initialMode: opts.initialMode ?? 'mixed',
          commitsDropped: opts.commitsDropped ?? 0,
          uncommittedCount: opts.uncommittedCount ?? 0,
          resolver: resolve,
        },
      });
    });
  },
  closeResetPrompt: (mode) => {
    const resolver = get().reset.resolver;
    set((s) => ({ reset: { ...s.reset, isOpen: false, resolver: null } }));
    resolver?.(mode);
  },

  openForcePushPrompt: (opts) => {
    const prev = get().forcePush.resolver;
    if (prev) prev(false);
    return new Promise<boolean>((resolve) => {
      set({
        forcePush: {
          isOpen: true,
          branch: opts.branch,
          upstream: opts.upstream || 'origin',
          ahead: opts.ahead,
          behind: opts.behind,
          withLease: opts.withLease,
          resolver: resolve,
        },
      });
    });
  },
  closeForcePushPrompt: (confirmed) => {
    const resolver = get().forcePush.resolver;
    set((s) => ({ forcePush: { ...s.forcePush, isOpen: false, resolver: null } }));
    resolver?.(confirmed);
  },
}));
