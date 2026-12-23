// packages/app/src/features/explorer/store/explorerFileOpStore.ts
// State store for the Explorer bulk file operation progress modal (delete / move / copy).

import { create } from 'zustand';

export type ExplorerFileOpKind = 'delete' | 'move' | 'copy';
export type ExplorerFileOpStatus =
  | 'idle'
  | 'scanning'
  | 'running'
  | 'cancelling'
  | 'done'
  | 'cancelled'
  | 'error';

export interface ExplorerFileOpItem {
  path: string;
  name: string;
  parentDisplay: string;
  isDirectory: boolean;
}

export interface ExplorerFileOpHistoryEntry extends ExplorerFileOpItem {
  status: 'done' | 'failed';
  error?: string;
}

interface ExplorerFileOpState {
  isOpen: boolean;
  operation: ExplorerFileOpKind;
  status: ExplorerFileOpStatus;
  totalCount: number;
  completedCount: number;
  failedCount: number;
  totalBytes: number;
  processedBytes: number;
  currentItem: ExplorerFileOpItem | null;
  recentItems: ExplorerFileOpHistoryEntry[];
  moreOpen: boolean;
  cancelRequested: boolean;
  error: string | null;
  onCancelCallback: (() => void) | null;

  openOp: (opts: {
    operation: ExplorerFileOpKind;
    totalCount?: number;
    totalBytes?: number;
    status?: ExplorerFileOpStatus;
    onCancel?: () => void;
  }) => void;
  updateOp: (patch: Partial<Pick<
    ExplorerFileOpState,
    'status' | 'totalCount' | 'completedCount' | 'failedCount' | 'totalBytes' | 'processedBytes' | 'currentItem' | 'error'
  >>) => void;
  recordItem: (entry: ExplorerFileOpHistoryEntry) => void;
  toggleMore: () => void;
  requestCancel: () => void;
  finishOp: (status: 'done' | 'cancelled' | 'error', error?: string | null) => void;
  closeOp: () => void;
}

const MAX_RECENT_ITEMS = 40;

export const useExplorerFileOpStore = create<ExplorerFileOpState>((set, get) => ({
  isOpen: false,
  operation: 'copy',
  status: 'idle',
  totalCount: 0,
  completedCount: 0,
  failedCount: 0,
  totalBytes: 0,
  processedBytes: 0,
  currentItem: null,
  recentItems: [],
  moreOpen: false,
  cancelRequested: false,
  error: null,
  onCancelCallback: null,

  openOp: ({ operation, totalCount = 0, totalBytes = 0, status = 'running', onCancel }) =>
    set({
      isOpen: true,
      operation,
      status,
      totalCount,
      completedCount: 0,
      failedCount: 0,
      totalBytes,
      processedBytes: 0,
      currentItem: null,
      recentItems: [],
      moreOpen: false,
      cancelRequested: false,
      error: null,
      onCancelCallback: onCancel ?? null,
    }),

  updateOp: (patch) =>
    set((state) => (state.isOpen ? { ...patch } : state)),

  recordItem: (entry) =>
    set((state) => {
      if (!state.isOpen) return state;
      const next = [entry, ...state.recentItems];
      if (next.length > MAX_RECENT_ITEMS) next.length = MAX_RECENT_ITEMS;
      return { recentItems: next };
    }),

  toggleMore: () => set((state) => ({ moreOpen: !state.moreOpen })),

  requestCancel: () => {
    const state = get();
    if (
      state.cancelRequested ||
      state.status === 'done' ||
      state.status === 'cancelled' ||
      state.status === 'error'
    ) {
      return;
    }
    set({ cancelRequested: true, status: 'cancelling' });
    state.onCancelCallback?.();
  },

  finishOp: (status, error = null) =>
    set((state) => {
      if (!state.isOpen) return state;
      return {
        status,
        error,
        currentItem: status === 'done' ? null : state.currentItem,
        onCancelCallback: null,
      };
    }),

  closeOp: () =>
    set((state) => {
      if (
        state.status === 'scanning' ||
        state.status === 'running' ||
        state.status === 'cancelling'
      ) {
        return state;
      }
      return {
        isOpen: false,
        status: 'idle',
        currentItem: null,
        recentItems: [],
        moreOpen: false,
        cancelRequested: false,
        error: null,
        onCancelCallback: null,
      };
    }),
}));
