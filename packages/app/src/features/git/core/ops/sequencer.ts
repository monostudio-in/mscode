// src/features/git/core/ops/sequencer.ts
// Typed argv-based sequencer operations: detect merge/rebase/cherry-pick/revert progress,
// continue/skip/abort without interactive editors, whole-file conflict resolution, and marker guard.

import type { GitSequencerState } from '../../types';
import { getSafeCwd, shellQuote, validateRepoPath } from '../exec/env';
import { git } from '../exec/gitCommand';
import { runShellOutput } from '../exec/shell';
import { createIdleSequencerState, parseSequencerProbeOutput } from '../parse/sequencer';

const SEQUENCER_GIT_PATHS = [
  'MERGE_HEAD',
  'rebase-merge',
  'rebase-apply',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
] as const;

/**
 * Detects active merge / rebase / cherry-pick / revert state using `git rev-parse --git-path`
 * (safe for both standard `.git/` and virtual `--separate-git-dir` repositories).
 */
export async function getSequencerState(cwd: string, conflictCount = 0): Promise<GitSequencerState> {
  try {
    const args: string[] = ['rev-parse'];
    for (const p of SEQUENCER_GIT_PATHS) args.push('--git-path', p);
    const { stdout } = await git(args, { cwd, readonly: true, priority: 'background' });
    const lines = stdout.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 5) return createIdleSequencerState();

    const safeCwd = getSafeCwd(cwd);
    const abs = (p: string) => (p.startsWith('/') ? p : `${safeCwd}/${p}`);
    const mergeHead = abs(lines[0]!);
    const rebaseMerge = abs(lines[1]!);
    const rebaseApply = abs(lines[2]!);
    const cherryPickHead = abs(lines[3]!);
    const revertHead = abs(lines[4]!);

    const script = [
      `[ -e ${shellQuote(mergeHead)} ] && echo "MERGE=1" || echo "MERGE=0"`,
      `[ -d ${shellQuote(rebaseMerge)} ] && echo "REBASE_MERGE=1" || echo "REBASE_MERGE=0"`,
      `[ -d ${shellQuote(rebaseApply)} ] && echo "REBASE_APPLY=1" || echo "REBASE_APPLY=0"`,
      `[ -e ${shellQuote(cherryPickHead)} ] && echo "CHERRY_PICK=1" || echo "CHERRY_PICK=0"`,
      `[ -e ${shellQuote(revertHead)} ] && echo "REVERT=1" || echo "REVERT=0"`,
      `if [ -d ${shellQuote(rebaseMerge)} ]; then`,
      `  echo "HEAD_NAME=$(cat ${shellQuote(`${rebaseMerge}/head-name`)} 2>/dev/null)"`,
      `  echo "ONTO=$(cat ${shellQuote(`${rebaseMerge}/onto`)} 2>/dev/null)"`,
      `  echo "STEP=$(cat ${shellQuote(`${rebaseMerge}/msgnum`)} 2>/dev/null)"`,
      `  echo "TOTAL=$(cat ${shellQuote(`${rebaseMerge}/end`)} 2>/dev/null)"`,
      `elif [ -d ${shellQuote(rebaseApply)} ]; then`,
      `  echo "HEAD_NAME=$(cat ${shellQuote(`${rebaseApply}/head-name`)} 2>/dev/null)"`,
      `  echo "ONTO=$(cat ${shellQuote(`${rebaseApply}/onto`)} 2>/dev/null)"`,
      `  echo "STEP=$(cat ${shellQuote(`${rebaseApply}/next`)} 2>/dev/null)"`,
      `  echo "TOTAL=$(cat ${shellQuote(`${rebaseApply}/last`)} 2>/dev/null)"`,
      `fi`,
    ].join('\n');

    const { output } = await runShellOutput(script, cwd);
    return parseSequencerProbeOutput(output, conflictCount);
  } catch {
    return createIdleSequencerState();
  }
}

export async function mergeAbort(cwd: string): Promise<void> {
  await git(['merge', '--abort'], { cwd, visible: true });
}

export async function mergeContinue(cwd: string): Promise<void> {
  await git(['commit', '--no-edit'], {
    cwd,
    visible: true,
    env: { GIT_EDITOR: 'true' },
  });
}

export async function rebaseContinue(cwd: string): Promise<void> {
  await git(['-c', 'core.editor=true', 'rebase', '--continue'], {
    cwd,
    visible: true,
    env: { GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true' },
  });
}

export async function rebaseSkip(cwd: string): Promise<void> {
  await git(['rebase', '--skip'], {
    cwd,
    visible: true,
    env: { GIT_EDITOR: 'true' },
  });
}

export async function rebaseAbort(cwd: string): Promise<void> {
  await git(['rebase', '--abort'], { cwd, visible: true });
}

export async function cherryPickContinue(cwd: string): Promise<void> {
  await git(['-c', 'core.editor=true', 'cherry-pick', '--continue'], {
    cwd,
    visible: true,
    env: { GIT_EDITOR: 'true' },
  });
}

export async function cherryPickAbort(cwd: string): Promise<void> {
  await git(['cherry-pick', '--abort'], { cwd, visible: true });
}

export async function revertContinue(cwd: string): Promise<void> {
  await git(['-c', 'core.editor=true', 'revert', '--continue'], {
    cwd,
    visible: true,
    env: { GIT_EDITOR: 'true' },
  });
}

export async function revertAbort(cwd: string): Promise<void> {
  await git(['revert', '--abort'], { cwd, visible: true });
}

/** Resolves a conflicted file by accepting `--ours` (current) or `--theirs` (incoming), then staging it. */
export async function acceptConflictSide(
  cwd: string,
  filePath: string,
  side: 'ours' | 'theirs',
): Promise<void> {
  const rel = validateRepoPath(cwd, filePath);
  await git(['checkout', side === 'ours' ? '--ours' : '--theirs', '--', rel], {
    cwd,
    visible: true,
  });
  await git(['add', '--', rel], { cwd, visible: true });
}

/** Returns true if a file on disk still contains Git conflict markers (`<<<<<<<`). */
export async function hasConflictMarkers(cwd: string, filePath: string): Promise<boolean> {
  try {
    const safeCwd = getSafeCwd(cwd);
    const rel = validateRepoPath(cwd, filePath);
    const absPath = rel.startsWith('/') ? rel : `${safeCwd}/${rel}`;
    const { output } = await runShellOutput(
      `grep -Eq '^(<{7}|={7}|>{7})' ${shellQuote(absPath)} && echo "MARKED" || echo "CLEAN"`,
      cwd,
    );
    return output.includes('MARKED');
  } catch {
    return false;
  }
}
