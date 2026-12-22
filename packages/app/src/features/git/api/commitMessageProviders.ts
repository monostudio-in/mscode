// src/features/git/api/commitMessageProviders.ts
// Lightweight provider registry for AI / custom commit message generators (`mscode.git.registerCommitMessageProvider`).

import { create } from 'zustand';

export interface CommitMessageContext {
  cwd: string;
  stagedPaths: string[];
  unstagedPaths: string[];
  currentMessage: string;
}

export interface CommitMessageProvider {
  id: string;
  label?: string;
  generate: (ctx: CommitMessageContext) => Promise<string | undefined | null>;
}

interface ProviderEntry extends CommitMessageProvider {
  extId: string;
}

interface CommitMessageProviderState {
  providers: ProviderEntry[];
  register: (extId: string, provider: CommitMessageProvider) => () => void;
}

export const useCommitMessageProviderStore = create<CommitMessageProviderState>((set) => ({
  providers: [],
  register: (extId, provider) => {
    const entry: ProviderEntry = { ...provider, extId };
    set((s) => ({
      providers: [
        ...s.providers.filter((p) => !(p.extId === extId && p.id === provider.id)),
        entry,
      ],
    }));
    return () => {
      set((s) => ({
        providers: s.providers.filter((p) => !(p.extId === extId && p.id === provider.id)),
      }));
    };
  },
}));
