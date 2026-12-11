// src/features/git/store/_helpers.ts
// ─── Private utilities shared across all git slices ───────────────────────────

import { Capacitor }            from '@capacitor/core';
import { useDecorationStore }   from '@/features/explorer/store/decorationStore';
import { useExplorerStore }     from '@/features/explorer/store/exploreStore';
import { useNotificationStore } from '@/store/notificationStore';
import { GIT_STATUS_META }      from '../types';
import type { GitChangedFile }  from '../types';
import { t }                    from '@/core/l10n';

// ─── Workspace / Active Repository Root ──────────────────────────────────────

let activeRepoCwd: string | null = null;

export const normalizeGitPath = (p: string): string =>
  p.replace(/^\/sdcard(\/|$)/, '/storage/emulated/0$1').replace(/\/+$/, '') || '/';

export const getWorkspaceCwd = (): string | null =>
  useExplorerStore.getState().workspacePath;

export const setActiveRepoCwd = (repoPath: string | null): void => {
  activeRepoCwd = repoPath;
};

export const getCwd = (): string | null => {
  const workspace = useExplorerStore.getState().workspacePath;
  if (!workspace) return null;
  return activeRepoCwd || workspace;
};

// ─── Notifications ────────────────────────────────────────────────────────────

export const notifyError = (title: string, message: string) =>
  useNotificationStore.getState().addNotification({
    type: 'error', title, source: t('Git'), message,
  });

export const notifySuccess = (message: string) =>
  useNotificationStore.getState().addNotification({
    type: 'success', title: t('Git'), source: t('Git'), message,
  });

// ─── Decorations ──────────────────────────────────────────────────────────────

let lastGitDecoratedPaths = new Set<string>();
let lastIgnoredDecoratedPaths = new Set<string>();

export function syncDecorations(staged: GitChangedFile[], unstaged: GitChangedFile[]) {
  const store = useDecorationStore.getState();
  const nextPaths = new Set<string>();
  const entries: Record<string, { badge: string; color: string; tooltip: string; propagate: boolean; dimmed?: boolean }> = {};

  [...staged, ...unstaged].forEach(f => {
    const meta = GIT_STATUS_META[f.status];
    nextPaths.add(f.path);
    entries[f.path] = { badge: meta.badge, color: meta.color, tooltip: meta.label, propagate: true, dimmed: false };
  });

  // Remove stale git decorations for files that returned to clean state (preserve dimmed markers if still ignored)
  for (const prevPath of lastGitDecoratedPaths) {
    if (!nextPaths.has(prevPath) && !lastIgnoredDecoratedPaths.has(prevPath)) {
      store.setDecoration(prevPath, null);
    }
  }
  lastGitDecoratedPaths = nextPaths;
  store.setDecorations(entries);
}

export function clearIgnoredDecorations() {
  if (lastIgnoredDecoratedPaths.size === 0) return;
  const store = useDecorationStore.getState();
  const cur = store.decorations;
  for (const p of lastIgnoredDecoratedPaths) {
    if (cur[p]?.dimmed && !lastGitDecoratedPaths.has(p)) {
      store.setDecoration(p, null);
    }
  }
  lastIgnoredDecoratedPaths = new Set<string>();
}

export function syncIgnoredDecorations(ignoredAbsPaths: Set<string>) {
  const store = useDecorationStore.getState();
  const cur = store.decorations;
  const nextEntries: Record<string, { badge: string; color: string; tooltip: string; propagate: boolean; dimmed: boolean }> = {};

  for (const prev of lastIgnoredDecoratedPaths) {
    if (!ignoredAbsPaths.has(prev) && cur[prev]?.dimmed && !lastGitDecoratedPaths.has(prev)) {
      store.setDecoration(prev, null);
    }
  }

  const nextSet = new Set<string>();
  for (const p of ignoredAbsPaths) {
    nextSet.add(p);
    if (!lastGitDecoratedPaths.has(p)) {
      nextEntries[p] = {
        badge: '',
        color: 'var(--ms-text-faded)',
        tooltip: t('Ignored (.gitignore)'),
        propagate: false,
        dimmed: true,
      };
    }
  }
  lastIgnoredDecoratedPaths = nextSet;
  if (Object.keys(nextEntries).length > 0) {
    store.setDecorations(nextEntries);
  }
}

// ─── Platform guard ───────────────────────────────────────────────────────────

export function assertNative(action: string): boolean {
  if (!Capacitor.isNativePlatform()) {
    console.warn(`[gitStore] "${action}" skipped — not on a native platform.`);
    return false;
  }
  return true;
}
