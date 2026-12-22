// src/features/git/ui/diff/openDiffTab.ts
// Single consolidated helper for opening Git diff tabs across Changes, Commit Graph, Timeline, and Stash views.

import { useTabStore } from '@/store/tabStore';

export interface OpenDiffTabOptions {
  id: string;
  title: string;
  filePath: string;
  originalContent: string;
  modifiedContent: string | null;
  readOnly?: boolean;
  gitDiffContext?: {
    cwd: string;
    filePath: string;
    isStaged: boolean;
  };
}

export function openDiffTab(opts: OpenDiffTabOptions): void {
  useTabStore.getState().addTab({
    id: opts.id,
    type: 'diff' as any,
    title: opts.title,
    icon: 'git-compare',
    filePath: opts.filePath,
    diffData: {
      originalContent: opts.originalContent,
      modifiedContent: opts.modifiedContent,
      readOnly: Boolean(opts.readOnly),
      filePath: opts.filePath,
      ...(opts.gitDiffContext ? { gitDiffContext: opts.gitDiffContext } : {}),
    },
  } as any);
}
