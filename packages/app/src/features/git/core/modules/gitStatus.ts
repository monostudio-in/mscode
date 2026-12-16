// src/features/git/core/modules/gitStatus.ts

import { run, runVisible, runShellOutput, shellQuote, getSafeCwd, withTempPatchFile, resolveVirtualGitDirForRun } from './gitRunner';
import type { GitChangedFile, GitFileStatus } from '../../types';

export interface GitStatusSummary {
  staged: GitChangedFile[];
  unstaged: GitChangedFile[];
  branch: string;
  upstream?: string;
  ahead: number;
  behind: number;
  hasConflicts: boolean;
  isMerging: boolean;
  isRebasing: boolean;
}

function mapPorcelainStatus(ch: string): GitFileStatus {
  if (ch === 'A') return 'added';
  if (ch === 'D') return 'deleted';
  if (ch === 'R' || ch === 'C') return 'renamed';
  if (ch === 'U') return 'conflicted';
  return 'modified';
}

/**
 * Parses `git -c core.quotePath=false status --porcelain=v2 --branch -uall -z`
 * output. Safely handles filenames containing spaces, quotes, or Unicode without escaping corruption.
 */
export function parsePorcelainV2Z(cwd: string, raw: string): {
  staged: GitChangedFile[];
  unstaged: GitChangedFile[];
  branch: string;
  upstream?: string;
  ahead: number;
  behind: number;
  hasConflicts: boolean;
} {
  const staged: GitChangedFile[] = [];
  const unstaged: GitChangedFile[] = [];
  let branch = '';
  let upstream: string | undefined;
  let ahead = 0;
  let behind = 0;
  let hasConflicts = false;

  if (!raw) {
    return { staged, unstaged, branch, upstream, ahead, behind, hasConflicts };
  }

  // Fallback for rare environments where NUL bytes aren't preserved: split on \0 first; if none found, split on \n
  const hasNul = raw.includes('\0');
  const records = hasNul ? raw.split('\0') : raw.split('\n');

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!rec) continue;

    // ── Header lines (# branch.*) ──
    if (rec.startsWith('# branch.head ')) {
      const head = rec.slice('# branch.head '.length).trim();
      branch = head === '(detached)' ? 'HEAD (detached)' : head === '(initial)' ? '' : head;
      continue;
    }
    if (rec.startsWith('# branch.upstream ')) {
      upstream = rec.slice('# branch.upstream '.length).trim() || undefined;
      continue;
    }
    if (rec.startsWith('# branch.ab ')) {
      const m = rec.match(/\+(\d+)\s+-(\d+)/);
      if (m) {
        ahead = parseInt(m[1], 10) || 0;
        behind = parseInt(m[2], 10) || 0;
      }
      continue;
    }
    if (rec.startsWith('# ')) continue;

    // ── Untracked (? <path>) ──
    if (rec.startsWith('? ')) {
      let rel = rec.slice(2);
      const isDirectory = rel.endsWith('/');
      if (isDirectory) rel = rel.replace(/\/+$/, '');
      const absolutePath = `${cwd}/${rel}`;
      const name = rel.split('/').pop() || rel;
      unstaged.push({ path: absolutePath, name, status: 'untracked', isDirectory });
      continue;
    }

    // ── Ignored (! <path>) ──
    if (rec.startsWith('! ')) continue;

    // ── Conflicted / Unmerged (u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>) ──
    if (rec.startsWith('u ')) {
      const parts = rec.split(' ');
      if (parts.length < 11) continue;
      const rel = parts.slice(10).join(' ').replace(/\/+$/, '');
      const absolutePath = `${cwd}/${rel}`;
      const name = rel.split('/').pop() || rel;
      hasConflicts = true;
      unstaged.push({ path: absolutePath, name, status: 'conflicted' });
      continue;
    }

    // ── Ordinary changed entry (1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>) ──
    if (rec.startsWith('1 ')) {
      const parts = rec.split(' ');
      if (parts.length < 9) continue;
      const xy = parts[1];
      const x = xy[0] ?? '.';
      const y = xy[1] ?? '.';
      let rel = parts.slice(8).join(' ');
      const isDirectory = rel.endsWith('/');
      if (isDirectory) rel = rel.replace(/\/+$/, '');
      const absolutePath = `${cwd}/${rel}`;
      const name = rel.split('/').pop() || rel;

      if (x !== '.' && x !== ' ') {
        const status = mapPorcelainStatus(x);
        if (status === 'conflicted') hasConflicts = true;
        staged.push({ path: absolutePath, name, status, isDirectory });
      }
      if (y !== '.' && y !== ' ') {
        const status = mapPorcelainStatus(y);
        if (status === 'conflicted') hasConflicts = true;
        unstaged.push({ path: absolutePath, name, status, isDirectory });
      }
      continue;
    }

    // ── Renamed / Copied entry (2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>) ──
    if (rec.startsWith('2 ')) {
      const parts = rec.split(' ');
      if (parts.length < 10) continue;
      const xy = parts[1];
      const x = xy[0] ?? '.';
      const y = xy[1] ?? '.';
      let rel = parts.slice(9).join(' ');
      const isDirectory = rel.endsWith('/');
      if (isDirectory) rel = rel.replace(/\/+$/, '');
      const origRel = hasNul && i + 1 < records.length ? records[++i] : undefined;
      const oldPath = origRel ? `${cwd}/${origRel}` : undefined;
      const absolutePath = `${cwd}/${rel}`;
      const name = rel.split('/').pop() || rel;

      if (x !== '.' && x !== ' ') {
        staged.push({ path: absolutePath, name, status: mapPorcelainStatus(x), oldPath, isDirectory });
      }
      if (y !== '.' && y !== ' ') {
        unstaged.push({ path: absolutePath, name, status: mapPorcelainStatus(y), oldPath, isDirectory });
      }
    }
  }

  return { staged, unstaged, branch, upstream, ahead, behind, hasConflicts };
}

/**
 * Checks whether merge or rebase is currently in progress using `git rev-parse --git-path`.
 * Works seamlessly for both standard `.git/` folders and `--separate-git-dir` virtual git repos.
 */
export async function getRepoInProgressState(
  cwd: string,
): Promise<{ isMerging: boolean; isRebasing: boolean }> {
  try {
    const out = await run(
      'rev-parse --git-path MERGE_HEAD --git-path rebase-merge --git-path rebase-apply',
      cwd,
      true,
    );
    const lines = out.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length < 3) return { isMerging: false, isRebasing: false };

    const safeCwd = getSafeCwd(cwd);
    const resolveAbs = (p: string) => (p.startsWith('/') ? p : `${safeCwd}/${p}`);
    const mergeHead = resolveAbs(lines[0]);
    const rebaseMerge = resolveAbs(lines[1]);
    const rebaseApply = resolveAbs(lines[2]);

    const { output } = await runShellOutput(
      `([ -e ${shellQuote(mergeHead)} ] && echo "M" || true); ([ -d ${shellQuote(rebaseMerge)} ] || [ -d ${shellQuote(rebaseApply)} ] && echo "R" || true)`,
      cwd,
    );
    return {
      isMerging: output.includes('M'),
      isRebasing: output.includes('R'),
    };
  } catch {
    return { isMerging: false, isRebasing: false };
  }
}

/**
 * Single consolidated repo state check combining `status --porcelain=v2 --branch -uall -z`
 * with virtual-git-safe merge/rebase detection.
 */
export async function getStatusSummary(cwd: string): Promise<GitStatusSummary> {
  const [rawStatus, progress] = await Promise.all([
    run('-c core.quotePath=false status --porcelain=v2 --branch -uall -z', cwd, true),
    getRepoInProgressState(cwd),
  ]);
  const parsed = parsePorcelainV2Z(cwd, rawStatus);
  return {
    ...parsed,
    isMerging: progress.isMerging,
    isRebasing: progress.isRebasing,
  };
}

/**
 * Parses status and returns `{ staged, unstaged }` (compat helper backed by porcelain=v2 -z).
 */
export async function getStatus(
  cwd: string,
): Promise<{ staged: GitChangedFile[]; unstaged: GitChangedFile[] }> {
  const summary = await getStatusSummary(cwd);
  return { staged: summary.staged, unstaged: summary.unstaged };
}

/**
 * Returns true if a rebase is currently in progress in the given repo.
 */
export async function isRebasing(cwd: string): Promise<boolean> {
  const state = await getRepoInProgressState(cwd);
  return state.isRebasing;
}

/** Aborts the in-progress rebase. Opens the Git output panel. */
export async function abortRebase(cwd: string): Promise<void> {
  await runVisible('rebase --abort', cwd);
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
