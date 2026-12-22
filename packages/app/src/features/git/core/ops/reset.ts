// src/features/git/core/ops/reset.ts
// Typed argv-based reset operations with explicit backup refs (`refs/mscode/backup/<ts>`)
// for hard resets, plus stale `.git/index.lock` inspection and removal helpers.

import { getSafeCwd, validateGitRef } from '../exec/env';
import { git } from '../exec/gitCommand';
import { inspectIndexLock, removeIndexLockFile, type StaleIndexLockInfo } from '../exec/queue';
import { runShellOutput } from '../exec/shell';

export type GitResetMode = 'soft' | 'mixed' | 'hard';

/** Creates an explicit backup ref at current HEAD so hard resets can always be undone even after gc. */
export async function createBackupRef(cwd: string, prefix = 'backup'): Promise<string | null> {
  try {
    const stamp = Date.now();
    const refName = `refs/mscode/${prefix}/${stamp}`;
    await git(['update-ref', refName, 'HEAD'], { cwd, visible: false });
    return refName;
  } catch {
    return null;
  }
}

/** Resets HEAD to `ref` in `soft`, `mixed`, or `hard` mode. For `hard`, saves a backup ref first. */
export async function resetToRef(
  cwd: string,
  ref: string,
  mode: GitResetMode,
  opts?: { skipBackup?: boolean },
): Promise<{ backupRef: string | null }> {
  const safeRef = validateGitRef(ref);
  let backupRef: string | null = null;
  if (mode === 'hard' && !opts?.skipBackup) {
    backupRef = await createBackupRef(cwd, 'backup');
  }
  const flag = mode === 'soft' ? '--soft' : mode === 'hard' ? '--hard' : '--mixed';
  await git(['reset', flag, safeRef], { cwd, visible: true });
  return { backupRef };
}

/** Counts how many commits would be dropped moving from HEAD back to `targetRef`. */
export async function countCommitsDroppedByReset(cwd: string, targetRef: string): Promise<number> {
  try {
    const safeRef = validateGitRef(targetRef);
    const { stdout } = await git(['rev-list', '--count', `${safeRef}..HEAD`], {
      cwd,
      readonly: true,
      allowNonZero: true,
    });
    const n = parseInt(stdout.trim(), 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** Resolves `.git/index.lock` via `git rev-parse --git-path` (virtual git safe) and inspects staleness. */
export async function checkRepoIndexLock(cwd: string): Promise<StaleIndexLockInfo> {
  try {
    const { stdout } = await git(['rev-parse', '--git-path', 'index.lock'], {
      cwd,
      readonly: true,
      allowNonZero: true,
    });
    const relOrAbs = stdout.trim().split('\n')[0]?.trim() || '';
    if (!relOrAbs) {
      return { exists: false, lockPath: '', ageSeconds: 0, isStale: false, hasRunningGitProcess: false };
    }
    const safeCwd = getSafeCwd(cwd);
    const lockPath = relOrAbs.startsWith('/') ? relOrAbs : `${safeCwd}/${relOrAbs}`;
    return inspectIndexLock(lockPath, (cmd) => runShellOutput(cmd, cwd));
  } catch {
    return { exists: false, lockPath: '', ageSeconds: 0, isStale: false, hasRunningGitProcess: false };
  }
}

export async function removeRepoIndexLock(cwd: string): Promise<boolean> {
  const info = await checkRepoIndexLock(cwd);
  if (!info.exists || !info.lockPath) return false;
  return removeIndexLockFile(info.lockPath, (cmd) => runShellOutput(cmd, cwd));
}
