// src/features/git/core/ops/safeDiscard.ts
// P2: Snapshot tracked changes before discard (`git stash create` → `refs/mscode/discard/<ts>`).

import { validateGitRef } from '../exec/env';
import { git } from '../exec/gitCommand';

export async function createDiscardSnapshot(cwd: string): Promise<string | null> {
  const { stdout, exitCode } = await git(['stash', 'create', 'mscode-safe-discard'], {
    cwd,
    allowNonZero: true,
  });
  const oid = stdout.trim();
  if (exitCode !== 0 || !oid) return null;
  const ref = `refs/mscode/discard/${Date.now()}`;
  await git(['update-ref', ref, oid], { cwd });
  return ref;
}

export async function restoreDiscardSnapshot(cwd: string, snapshotRef: string): Promise<void> {
  const safe = validateGitRef(snapshotRef);
  await git(['stash', 'apply', safe], { cwd, visible: true });
}
