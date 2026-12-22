// src/features/git/components/gitIdentityPromptStore.ts
// Zustand store + helper for prompting Git author identity (split from component for fast refresh).

import { create } from 'zustand';

export interface GitIdentityResult {
  name: string;
  email: string;
  scope: 'local' | 'global';
  clearLocalOverride?: boolean;
}

export interface GitIdentityPromptOptions {
  initialName?: string;
  initialEmail?: string;
  initialScope?: 'local' | 'global';
  hasLocalOverride?: boolean;
  globalName?: string;
  globalEmail?: string;
  mode?: 'configure' | 'change';
  cwd: string;
}

interface IdentityPromptState {
  isOpen: boolean;
  sessionId: number;
  initialName: string;
  initialEmail: string;
  initialScope: 'local' | 'global';
  hasLocalOverride: boolean;
  globalName: string;
  globalEmail: string;
  mode: 'configure' | 'change';
  repoName: string;
  resolver: ((res: GitIdentityResult | null) => void) | null;
  open: (opts: GitIdentityPromptOptions) => Promise<GitIdentityResult | null>;
  closeWith: (res: GitIdentityResult | null) => void;
}

export const useGitIdentityPromptStore = create<IdentityPromptState>((set, get) => ({
  isOpen: false,
  sessionId: 0,
  initialName: '',
  initialEmail: '',
  initialScope: 'global',
  hasLocalOverride: false,
  globalName: '',
  globalEmail: '',
  mode: 'configure',
  repoName: '',
  resolver: null,
  open: ({
    initialName = '',
    initialEmail = '',
    initialScope = 'global',
    hasLocalOverride = false,
    globalName = '',
    globalEmail = '',
    mode = 'configure',
    cwd,
  }) => {
    const prev = get().resolver;
    if (prev) prev(null);
    return new Promise<GitIdentityResult | null>((resolve) => {
      const repoName = cwd.split('/').filter(Boolean).pop() || cwd || 'repo';
      set((s) => ({
        isOpen: true,
        sessionId: s.sessionId + 1,
        initialName,
        initialEmail,
        initialScope,
        hasLocalOverride,
        globalName,
        globalEmail,
        mode,
        repoName,
        resolver: resolve,
      }));
    });
  },
  closeWith: (res) => {
    const resolver = get().resolver;
    set({ isOpen: false, resolver: null });
    resolver?.(res);
  },
}));

export function promptGitUserIdentity(
  opts: GitIdentityPromptOptions,
): Promise<GitIdentityResult | null> {
  return useGitIdentityPromptStore.getState().open(opts);
}
