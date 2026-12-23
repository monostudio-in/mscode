// src/features/git/core/gitBranches.ts

import { run, runVisible, getAuthPrefix, shellQuote } from './gitRunner';
import { getExistingAuthPrefix, isGitAuthErrorMessage } from '../ops/auth';
import { gitAccess } from '../../gitAccess';
import { parseBranchListVerbose } from '../parse/branches';
import type { GitBranch } from '../../types';

/** Returns the name of the currently checked-out branch (silent, for polling). Returns empty string on detached HEAD. */
export async function getCurrentBranch(cwd: string): Promise<string> {
  try {
    const branch = (await run('symbolic-ref --short HEAD', cwd, true)).trim();
    if (branch) return branch;
  } catch {
    // Detached HEAD or non-symbolic ref; try branch --show-current below
  }
  try {
    return (await run('branch --show-current', cwd, true)).trim();
  } catch {
    return '';
  }
}

/**
 * Lists all local and remote branches with tracking metadata.
 * Parses `git -c color.ui=never branch -vv --all` output into structured objects.
 */
export async function listBranches(cwd: string): Promise<GitBranch[]> {
  try {
    const output = await run('-c color.ui=never -c color.branch=never branch -vv --all', cwd, true);
    return parseBranchListVerbose(output);
  } catch {
    return [];
  }
}

// ─── Branch Operations (user-initiated → visible) ─────────────────────────────

/** Checks out an existing branch. */
export async function checkout(cwd: string, branch: string): Promise<void> {
  await runVisible(`checkout ${shellQuote(branch)}`, cwd);
}

/**
 * Creates and checks out a new branch.
 * If `fromBranch` is provided the new branch is based on it.
 */
export async function createBranch(cwd: string, name: string, fromBranch?: string): Promise<void> {
  if (fromBranch) {
    await runVisible(`checkout -b ${shellQuote(name)} ${shellQuote(fromBranch)}`, cwd);
  } else {
    await runVisible(`checkout -b ${shellQuote(name)}`, cwd);
  }
}

/** Force-deletes a local branch (mirrors VS Code's -D behaviour). */
export async function deleteBranch(cwd: string, name: string): Promise<void> {
  await runVisible(`branch -D ${shellQuote(name)}`, cwd);
}

/** Deletes a branch from the remote, using OAuth auth when available. */
export async function deleteRemoteBranch(cwd: string, remote: string, branch: string): Promise<void> {
  const cmd = `push ${shellQuote(remote)} --delete ${shellQuote(branch)}`;
  const cachedAuth = getExistingAuthPrefix();
  if (cachedAuth) {
    try {
      await runVisible(`${cachedAuth} ${cmd}`, cwd);
      return;
    } catch (e: any) {
      if (isGitAuthErrorMessage(e?.message || '')) throw e;
      try {
        await runVisible(cmd, cwd);
        return;
      } catch {
        throw e;
      }
    }
  }
  try {
    await runVisible(cmd, cwd);
  } catch (e: any) {
    if (!isGitAuthErrorMessage(e?.message || '') || !gitAccess.isGloballyAuthenticated()) {
      throw e;
    }
    const authPrefix = await getAuthPrefix();
    await runVisible(`${authPrefix} ${cmd}`, cwd);
  }
}

/** Renames a branch. */
export async function renameBranch(cwd: string, oldName: string, newName: string): Promise<void> {
  await runVisible(`branch -m ${shellQuote(oldName)} ${shellQuote(newName)}`, cwd);
}

/** Merges the given branch into the current branch. */
export async function merge(cwd: string, branch: string): Promise<void> {
  await runVisible(`merge ${shellQuote(branch)}`, cwd);
}

/** Rebases the current branch onto the given branch. */
export async function rebase(cwd: string, branch: string): Promise<void> {
  await runVisible(`rebase ${shellQuote(branch)}`, cwd);
}
