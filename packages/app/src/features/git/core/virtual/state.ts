// src/features/git/core/virtual/state.ts
// Shared virtual-git paths, approval/decline caches, and storage predicates.

import { isSharedStoragePath } from '../modules/virtualGitBridge';

/**
 * App-private store for --separate-git-dir (fallback when sdcard blocks .git).
 * NOT /root — missing on unrooted Android.
 */
export const GIT_REPOS_BASE = '/data/data/com.editor.monostudio/files/.mscode_git_repos';

/** Workspaces where the user already approved virtual-git. */
export const virtualApproved = new Set<string>();

/** Workspaces where the user declined virtual-git (don't spam). */
export const virtualDeclined = new Set<string>();

/** Workspaces where core.worktree + virtual exclude sync has started/completed this session. */
export const syncedWorktreePromises = new Map<string, Promise<void>>();

export function isSharedStorage(path: string): boolean {
  return isSharedStoragePath(path);
}

export function getMscodePointerPath(safeCwd: string): string {
  const clean = safeCwd.replace(/\/+$/, '');
  return `${clean}/.mscode/.git`;
}

export function clearVirtualDeclined(cwd: string): void {
  if (!cwd) return;
  virtualDeclined.delete(cwd);
  const clean = cwd.replace(/\/+$/, '');
  virtualDeclined.delete(clean);
  const canonical = clean.startsWith('/storage/emulated/0')
    ? clean
    : clean.replace('/sdcard', '/storage/emulated/0');
  virtualDeclined.delete(canonical);
}
