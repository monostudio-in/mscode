// src/features/git/core/ops/revertMerge.ts
// P2: Parent inspection & merge-commit revert (`git revert -m <mainline>`).

import { validateGitRef } from '../exec/env';
import { git } from '../exec/gitCommand';

export async function getCommitParents(cwd: string, hash: string): Promise<string[]> {
  const safe = validateGitRef(hash);
  const { stdout } = await git(['show', '-s', '--format=%P', safe], { cwd, readonly: true, allowNonZero: true });
  return stdout.trim().split(/\s+/).filter(Boolean);
}

export async function revertMergeCommit(cwd: string, hash: string, mainlineParent = 1): Promise<void> {
  const safe = validateGitRef(hash);
  const idx = Math.max(1, Math.floor(mainlineParent));
  await git(['revert', '-m', String(idx), '--no-edit', safe], { cwd, visible: true });
}
