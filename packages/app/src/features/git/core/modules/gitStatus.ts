// src/features/git/core/modules/gitStatus.ts
// Reuses pure `core/parse/porcelainV2.ts` and argv-based `core/ops/sequencer.ts`.

import { run, runVisible, runShellOutput, shellQuote, getSafeCwd, withTempPatchFile, resolveVirtualGitDirForRun } from './gitRunner';
import { parsePorcelainV2Z } from '../parse/porcelainV2';
import { getSequencerState, rebaseAbort } from '../ops/sequencer';
import type { GitChangedFile, GitSequencerState } from '../../types';

export { parsePorcelainV2Z };

export interface GitStatusSummary {
  mergeChanges: GitChangedFile[];
  staged: GitChangedFile[];
  unstaged: GitChangedFile[];
  branch: string;
  upstream?: string;
  ahead: number;
  behind: number;
  hasConflicts: boolean;
  isMerging: boolean;
  isRebasing: boolean;
  sequencer: GitSequencerState;
}

/**
 * Checks whether merge or rebase is currently in progress using `git rev-parse --git-path`.
 * Works seamlessly for both standard `.git/` folders and `--separate-git-dir` virtual git repos.
 */
export async function getRepoInProgressState(
  cwd: string,
): Promise<{ isMerging: boolean; isRebasing: boolean; sequencer: GitSequencerState }> {
  const sequencer = await getSequencerState(cwd, 0);
  return {
    isMerging: sequencer.kind === 'merge',
    isRebasing: sequencer.kind === 'rebase',
    sequencer,
  };
}

/**
 * Single consolidated repo state check combining `status --porcelain=v2 --branch -uall -z`
 * with virtual-git-safe sequencer detection (`merge`, `rebase`, `cherry-pick`, `revert`).
 */
export async function getStatusSummary(cwd: string): Promise<GitStatusSummary> {
  const [rawStatus, seq] = await Promise.all([
    run('-c core.quotePath=false status --porcelain=v2 --branch -uall -z', cwd, true),
    getSequencerState(cwd, 0),
  ]);
  const parsed = parsePorcelainV2Z(cwd, rawStatus);
  const sequencer: GitSequencerState = {
    ...seq,
    conflicts: parsed.mergeChanges.length,
  };
  return {
    ...parsed,
    isMerging: sequencer.kind === 'merge',
    isRebasing: sequencer.kind === 'rebase',
    sequencer,
  };
}

/**
 * Parses status and returns `{ staged, unstaged }` (compat helper backed by porcelain=v2 -z).
 */
export async function getStatus(
  cwd: string,
): Promise<{ staged: GitChangedFile[]; unstaged: GitChangedFile[]; mergeChanges: GitChangedFile[] }> {
  const summary = await getStatusSummary(cwd);
  return {
    staged: summary.staged,
    unstaged: summary.unstaged,
    mergeChanges: summary.mergeChanges,
  };
}

export async function isRebasing(cwd: string): Promise<boolean> {
  const state = await getRepoInProgressState(cwd);
  return state.isRebasing;
}

export async function abortRebase(cwd: string): Promise<void> {
  await rebaseAbort(cwd);
}

/**
 * Checks a list of candidate workspace paths against `.gitignore` using a single
 * batched `git check-ignore -z --stdin` process (exit 1 simply means none ignored).
 */
export async function getIgnoredPaths(
  cwd: string,
  candidateAbsPaths: readonly string[],
): Promise<Set<string>> {
  const result = new Set<string>();
  const cleanCwd = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!cleanCwd || candidateAbsPaths.length === 0) return result;

  const relToAbs = new Map<string, string>();
  for (const rawPath of candidateAbsPaths) {
    const clean = rawPath.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!clean.startsWith(`${cleanCwd}/`)) continue;
    const rel = clean.slice(cleanCwd.length + 1);
    if (!rel || rel === '.git' || rel.startsWith('.git/')) continue;
    relToAbs.set(rel, clean);
  }

  const relList = Array.from(relToAbs.keys());
  if (relList.length === 0) return result;

  try {
    const payload = `${relList.join('\0')}\0`;
    const safeCwd = getSafeCwd(cwd);
    const virtualGitDir = await resolveVirtualGitDirForRun(safeCwd, 'check-ignore');
    const gitPrefix = virtualGitDir
      ? `git --git-dir=${shellQuote(virtualGitDir)} --work-tree=${shellQuote(safeCwd)} -c safe.directory="*" -c core.quotePath=false`
      : `git -c safe.directory="*" -c core.quotePath=false`;
    await withTempPatchFile(payload, async (tmpPath) => {
      const { exitCode, output } = await runShellOutput(
        `${gitPrefix} check-ignore -z --stdin < ${shellQuote(tmpPath)}`,
        safeCwd,
      );
      if (exitCode !== 0 && exitCode !== 1) return;
      const tokens = output.split('\0');
      for (const tok of tokens) {
        const cleanTok = tok.trim().replace(/\/+$/, '');
        if (!cleanTok) continue;
        const abs = relToAbs.get(cleanTok);
        if (abs) result.add(abs);
      }
    });
  } catch {
    // Non-fatal UI enhancement
  }

  return result;
}
