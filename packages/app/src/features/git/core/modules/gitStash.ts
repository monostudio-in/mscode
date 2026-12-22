// src/features/git/core/modules/gitStash.ts
// Converted to M2 argv API (`git([...])`) + pure parser (`core/parse/stash.ts`).

import { git } from '../exec/gitCommand';
import { parseStashList } from '../parse/stash';

/** Returns all stash entries as structured objects (silent, for polling). */
export async function getStashes(
  cwd: string,
): Promise<{ index: number; description: string }[]> {
  try {
    const { stdout } = await git(['stash', 'list'], { cwd, readonly: true, priority: 'background' });
    return parseStashList(stdout);
  } catch {
    return [];
  }
}

/** Returns the list of file paths affected by the given stash entry (silent). */
export async function getStashFiles(cwd: string, index: number): Promise<string[]> {
  try {
    const safeIdx = Math.max(0, Math.floor(index));
    const { stdout } = await git(['stash', 'show', '--name-only', `stash@{${safeIdx}}`], {
      cwd,
      readonly: true,
      priority: 'background',
    });
    if (!stdout.trim()) return [];
    return stdout.split('\n').map((l) => l.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Stashes current changes with optional message, untracked inclusion, and staged-only mode.
 */
export async function stash(
  cwd: string,
  message?: string,
  includeUntracked = false,
  onlyStaged = false,
): Promise<void> {
  await git(
    [
      'stash',
      'push',
      includeUntracked && '--include-untracked',
      onlyStaged && '--staged',
      message?.trim() ? '-m' : false,
      message?.trim() ? message : false,
    ],
    { cwd, visible: true },
  );
}

/** Applies a stash entry without removing it from the stash list. */
export async function stashApply(cwd: string, index?: number): Promise<void> {
  const target = index !== undefined ? `stash@{${Math.max(0, Math.floor(index))}}` : false;
  await git(['stash', 'apply', target], { cwd, visible: true });
}

/** Applies a stash entry and removes it from the stash list. */
export async function stashPop(cwd: string, index?: number): Promise<void> {
  const target = index !== undefined ? `stash@{${Math.max(0, Math.floor(index))}}` : false;
  await git(['stash', 'pop', target], { cwd, visible: true });
}

/** Removes a specific stash entry. */
export async function stashDrop(cwd: string, index: number): Promise<void> {
  const safeIdx = Math.max(0, Math.floor(index));
  await git(['stash', 'drop', `stash@{${safeIdx}}`], { cwd, visible: true });
}

/** Removes all stash entries. */
export async function stashClear(cwd: string): Promise<void> {
  await git(['stash', 'clear'], { cwd, visible: true });
}
