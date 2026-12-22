// src/features/git/core/ops/branchTools.ts
// P2/P3: Random branch name generator, branch protection matcher, merged-branch pruning, branch compare.

import { validateGitRef } from '../exec/env';
import { git } from '../exec/gitCommand';
import type { GitCommitChangedFile } from '../../types';

const DEFAULT_ADJECTIVES = [
  'swift', 'bright', 'calm', 'clever', 'crisp', 'eager', 'gentle', 'happy',
  'nimble', 'quiet', 'sharp', 'steady', 'sunny', 'vivid', 'warm', 'bold',
];

const DEFAULT_NOUNS = [
  'falcon', 'river', 'cedar', 'spark', 'harbor', 'meadow', 'comet', 'maple',
  'ridge', 'breeze', 'coral', 'lantern', 'otter', 'pine', 'summit', 'willow',
];

export function generateRandomBranchName(dictionary?: string[]): string {
  const words = (dictionary ?? []).map((w) => w.trim().toLowerCase().replace(/[^a-z0-9-]/g, '')).filter(Boolean);
  const adjPool = words.length >= 4 ? words : DEFAULT_ADJECTIVES;
  const nounPool = words.length >= 4 ? words : DEFAULT_NOUNS;
  const a = adjPool[Math.floor(Math.random() * adjPool.length)] || 'swift';
  const b = nounPool[Math.floor(Math.random() * nounPool.length)] || 'falcon';
  const suffix = Math.floor(100 + Math.random() * 899);
  return `${a}-${b}-${suffix}`;
}

export function isProtectedBranch(branchName: string, patterns: readonly string[]): boolean {
  const clean = (branchName || '').trim();
  if (!clean || !patterns.length) return false;
  return patterns.some((raw) => {
    const p = raw.trim();
    if (!p) return false;
    if (p === clean) return true;
    const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    try {
      return new RegExp(`^${escaped}$`).test(clean);
    } catch {
      return false;
    }
  });
}

export async function listMergedBranches(cwd: string, baseBranch = 'HEAD'): Promise<string[]> {
  const safeBase = validateGitRef(baseBranch);
  const { stdout } = await git(['branch', '--merged', safeBase], { cwd, readonly: true, allowNonZero: true });
  return stdout
    .split(/\r?\n/)
    .map((l) => l.replace(/^\*?\s+/, '').trim())
    .filter((b) => Boolean(b) && b !== 'main' && b !== 'master' && !b.startsWith('('));
}

export async function pruneMergedBranches(cwd: string, branchNames: readonly string[]): Promise<void> {
  for (const name of branchNames) {
    const safe = validateGitRef(name);
    await git(['branch', '-d', safe], { cwd, visible: true });
  }
}

export async function compareRefs(cwd: string, fromRef: string, toRef: string): Promise<GitCommitChangedFile[]> {
  const a = validateGitRef(fromRef);
  const b = validateGitRef(toRef);
  const { stdout } = await git(
    ['-c', 'core.quotePath=false', 'diff', '--name-status', `${a}..${b}`],
    { cwd, readonly: true, allowNonZero: true },
  );
  const out: GitCommitChangedFile[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const code = parts[0] ?? 'M';
    if (code.startsWith('R') && parts.length >= 3) {
      const path = parts[2]!;
      out.push({ path, oldPath: parts[1], name: path.split('/').pop() || path, status: 'renamed' });
      continue;
    }
    const path = parts[1];
    if (!path) continue;
    const status: GitCommitChangedFile['status'] =
      code.startsWith('A') ? 'added' : code.startsWith('D') ? 'deleted' : 'modified';
    out.push({ path, name: path.split('/').pop() || path, status });
  }
  return out;
}
