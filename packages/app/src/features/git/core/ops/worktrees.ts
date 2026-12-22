// src/features/git/core/ops/worktrees.ts
// P3: Git worktree listing, creation, and removal (argv-based).

import { validateGitRef } from '../exec/env';
import { git } from '../exec/gitCommand';
import { parseWorktreeListPorcelain, type GitWorktreeEntry } from '../parse/p3Parsers';

export type { GitWorktreeEntry };

export async function listWorktrees(cwd: string): Promise<GitWorktreeEntry[]> {
  const { stdout } = await git(['worktree', 'list', '--porcelain'], {
    cwd,
    readonly: true,
    allowNonZero: true,
  });
  return parseWorktreeListPorcelain(stdout);
}

export async function addWorktree(
  cwd: string,
  targetPath: string,
  branchName: string,
  opts?: { createBranch?: boolean },
): Promise<void> {
  const safePath = targetPath.trim();
  if (!safePath || safePath.startsWith('-')) throw new Error('Invalid worktree path.');
  const safeBranch = validateGitRef(branchName);
  const args = opts?.createBranch
    ? ['worktree', 'add', '-b', safeBranch, safePath]
    : ['worktree', 'add', safePath, safeBranch];
  await git(args, { cwd, visible: true });
}

export async function removeWorktree(cwd: string, targetPath: string, force = false): Promise<void> {
  const safePath = targetPath.trim();
  if (!safePath || safePath.startsWith('-')) throw new Error('Invalid worktree path.');
  await git(['worktree', 'remove', force && '--force', safePath], { cwd, visible: true });
}
