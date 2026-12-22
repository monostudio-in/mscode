// src/features/git/ui/scm/viewModeStorage.ts
// Per-workspace Tree / List view mode persistence for SCM Changes.

import type { GitViewMode } from '../../types';

const VIEW_MODE_KEY = 'mscode.git.viewMode:';

export function readWorkspaceViewMode(workspacePath: string, fallback: GitViewMode): GitViewMode {
  if (!workspacePath) return fallback;
  try {
    const v = localStorage.getItem(`${VIEW_MODE_KEY}${workspacePath.replace(/\\/g, '/').replace(/\/+$/, '')}`);
    if (v === 'tree' || v === 'list') return v;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function writeWorkspaceViewMode(workspacePath: string, mode: GitViewMode): void {
  if (!workspacePath) return;
  try {
    localStorage.setItem(`${VIEW_MODE_KEY}${workspacePath.replace(/\\/g, '/').replace(/\/+$/, '')}`, mode);
  } catch {
    // ignore storage errors
  }
}
