// src/features/git/store/virtualGitPromptStore.ts
// UI state & async prompt queue for Large `.git` migration options and Virtual Git Orphan Cleanup.

import { create } from 'zustand';
import type {
  ExtractedGitConfigSummary,
  VirtualGitMigrationMode,
} from '../core/modules/virtualGitMigration';
import { DEFAULT_SHALLOW_COMMIT_DEPTH } from '../core/modules/virtualGitMigration';

export interface LargeGitPromptPayload {
  workspacePath: string;
  rootGitPath: string;
  sizeBytes: number;
  summary: ExtractedGitConfigSummary;
}

export interface LargeGitPromptDecision {
  mode: VirtualGitMigrationMode;
  depth: number;
  removeOriginal: boolean;
}

interface QueuedLargeGitPrompt extends LargeGitPromptPayload {
  id: number;
  resolve: (decision: LargeGitPromptDecision | null) => void;
}

interface VirtualGitPromptStore {
  activeLargeGitPrompt: QueuedLargeGitPrompt | null;
  largeGitQueue: QueuedLargeGitPrompt[];
  cleanupModalOpen: boolean;
  enqueueLargeGitPrompt: (
    payload: LargeGitPromptPayload,
  ) => Promise<LargeGitPromptDecision | null>;
  resolveLargeGitPrompt: (decision: LargeGitPromptDecision | null) => void;
  openCleanupModal: () => void;
  closeCleanupModal: () => void;
}

let nextPromptId = 1;

export const useVirtualGitPromptStore = create<VirtualGitPromptStore>((set, get) => ({
  activeLargeGitPrompt: null,
  largeGitQueue: [],
  cleanupModalOpen: false,

  enqueueLargeGitPrompt: (payload) => {
    return new Promise<LargeGitPromptDecision | null>((resolve) => {
      const entry: QueuedLargeGitPrompt = {
        ...payload,
        id: nextPromptId++,
        resolve,
      };
      const cur = get();
      if (!cur.activeLargeGitPrompt) {
        set({ activeLargeGitPrompt: entry });
      } else {
        set({ largeGitQueue: [...cur.largeGitQueue, entry] });
      }
    });
  },

  resolveLargeGitPrompt: (decision) => {
    const cur = get();
    const active = cur.activeLargeGitPrompt;
    if (!active) return;

    const [next, ...rest] = cur.largeGitQueue;
    set({
      activeLargeGitPrompt: next ?? null,
      largeGitQueue: rest,
    });

    try {
      active.resolve(decision);
    } catch {
      /* ignore */
    }
  },

  openCleanupModal: () => set({ cleanupModalOpen: true }),
  closeCleanupModal: () => set({ cleanupModalOpen: false }),
}));

export async function requestLargeGitMigrationChoice(
  payload: LargeGitPromptPayload,
): Promise<LargeGitPromptDecision | null> {
  // In headless unit tests without DOM, default safely to Fresh without removing original
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return {
      mode: 'fresh',
      depth: DEFAULT_SHALLOW_COMMIT_DEPTH,
      removeOriginal: false,
    };
  }
  return useVirtualGitPromptStore.getState().enqueueLargeGitPrompt(payload);
}
