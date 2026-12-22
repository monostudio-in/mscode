// src/features/git/core/ops/reflog.ts
// P3: Reflog listing and safe restore-to-point helper (argv-based).

import { validateGitRef } from '../exec/env';
import { git } from '../exec/gitCommand';
import { parseReflogOutput, type GitReflogEntry } from '../parse/p3Parsers';
import { createBackupRef } from './reset';

export type { GitReflogEntry };

export async function getReflog(cwd: string, limit = 50): Promise<GitReflogEntry[]> {
  const count = Math.max(10, Math.min(200, Math.floor(limit)));
  const { stdout } = await git(
    ['reflog', `-n`, String(count), '--format=%H%x1f%gd%x1f%gs%x1f%cr'],
    { cwd, readonly: true, allowNonZero: true },
  );
  return parseReflogOutput(stdout);
}

export async function restoreReflogEntry(
  cwd: string,
  ref: string,
): Promise<{ backupRef: string | null }> {
  const safeRef = validateGitRef(ref);
  const backupRef = await createBackupRef(cwd);
  await git(['reset', '--keep', safeRef], { cwd, visible: true });
  return { backupRef };
}
