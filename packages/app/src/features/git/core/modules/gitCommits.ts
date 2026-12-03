// src/features/git/core/modules/gitCommits.ts

import { run, runVisible, shellQuote } from './gitRunner';
import type { GitCommit } from '../../types';

export interface GitCommitChangedFile {
  path: string;
  name: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  oldPath?: string;
}

/** Creates a new commit with the given message. Supports --signoff. */
export async function commit(
  cwd: string,
  message: string,
  opts: { signoff?: boolean } = {},
): Promise<void> {
  const sFlag = opts.signoff ? '-s ' : '';
  await runVisible(`commit ${sFlag}-m ${shellQuote(message)}`, cwd);
}

/**
 * Amends the most recent commit.
 * If `message` is provided, replaces the commit message; otherwise uses --no-edit.
 */
export async function commitAmend(
  cwd: string,
  message?: string,
  opts: { signoff?: boolean } = {},
): Promise<void> {
  const sFlag = opts.signoff ? '-s ' : '';
  if (message?.trim()) {
    await runVisible(`commit --amend ${sFlag}-m ${shellQuote(message)}`, cwd);
  } else {
    await runVisible(`commit --amend ${sFlag}--no-edit`, cwd);
  }
}

/** Soft-resets to HEAD~1, leaving all changes staged. */
export async function undoLastCommit(cwd: string): Promise<void> {
  await runVisible('reset --soft HEAD~1', cwd);
}

/**
 * Returns the 20 most recent commits as structured objects (silent polling).
 * Uses ASCII Unit Separator (`%x1f`) so pipe (`|`) characters in commit subjects never split fields.
 */
export async function getRecentCommits(cwd: string): Promise<GitCommit[]> {
  try {
    const output = await run('log -n 20 --pretty=format:"%H%x1f%h%x1f%s%x1f%an%x1f%cr"', cwd, true);
    if (!output) return [];
    return output
      .split('\n')
      .filter(Boolean)
      .map(line => {
        const [hash = '', shortHash = '', message = '', author = '', date = ''] = line.split('\x1f');
        return { hash, shortHash, message, author, date };
      })
      .filter(c => Boolean(c.hash));
  } catch {
    return [];
  }
}

/**
 * Lists files changed in a single commit (P1 Commit Details).
 * Uses `git show --first-parent -m --name-status -M -z` so root commits, regular commits,
 * and paths with spaces/Unicode all parse cleanly.
 */
export async function getCommitFiles(cwd: string, hash: string): Promise<GitCommitChangedFile[]> {
  const raw = await run(
    `-c core.quotePath=false show --first-parent -m --name-status --format="" -M -z ${shellQuote(hash)}`,
    cwd,
    true,
  );
  if (!raw) return [];

  const out: GitCommitChangedFile[] = [];
  const hasNul = raw.includes('\0');
  if (!hasNul) {
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split('\t');
      const code = (parts[0] || 'M')[0];
      if ((code === 'R' || code === 'C') && parts.length >= 3) {
        const rel = parts[2];
        out.push({ path: rel, name: rel.split('/').pop() || rel, status: 'renamed', oldPath: parts[1] });
      } else if (parts.length >= 2) {
        const rel = parts[1];
        const status = code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified';
        out.push({ path: rel, name: rel.split('/').pop() || rel, status });
      }
    }
    return out;
  }

  const tokens = raw.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const statusTok = tokens[i]?.trim();
    if (!statusTok) continue;
    const code = statusTok[0];
    if (code === 'R' || code === 'C') {
      const oldRel = tokens[++i];
      const newRel = tokens[++i];
      if (!newRel) continue;
      out.push({
        path: newRel,
        name: newRel.split('/').pop() || newRel,
        status: 'renamed',
        oldPath: oldRel,
      });
    } else {
      const rel = tokens[++i];
      if (!rel) continue;
      const status = code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified';
      out.push({
        path: rel,
        name: rel.split('/').pop() || rel,
        status,
      });
    }
  }
  return out;
}

/**
 * Resolves the first parent commit hash (`hash^`), or `null` for an initial root commit.
 */
export async function getCommitParentHash(cwd: string, hash: string): Promise<string | null> {
  try {
    const parent = await run(`rev-parse --verify ${shellQuote(`${hash}^`)}`, cwd, true);
    return parent.trim() || null;
  } catch {
    return null;
  }
}

export interface GitGraphCommit extends GitCommit {
  parents: string[];
  refs: string[];
}

/**
 * Fetches multi-branch commit history with parent hashes and ref labels for the Commit Graph tab.
 */
export async function getCommitGraph(cwd: string, limit = 150): Promise<GitGraphCommit[]> {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  const output = await run(
    `log --all --topo-order -n ${safeLimit} --pretty=format:"%H%x1f%h%x1f%P%x1f%D%x1f%s%x1f%an%x1f%cr"`,
    cwd,
    true,
  );
  if (!output) return [];
  return output
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const [hash = '', shortHash = '', parentStr = '', refStr = '', message = '', author = '', date = ''] =
        line.split('\x1f');
      const parents = parentStr.trim() ? parentStr.trim().split(/\s+/).filter(Boolean) : [];
      const refs = refStr.trim()
        ? refStr
            .split(',')
            .map(r => r.trim())
            .filter(Boolean)
        : [];
      return { hash, shortHash, parents, refs, message, author, date };
    })
    .filter(c => Boolean(c.hash));
}

/** Cherry-picks a specific commit onto HEAD. */
export async function cherryPick(cwd: string, hash: string): Promise<void> {
  await runVisible(`cherry-pick ${shellQuote(hash)}`, cwd);
}

/** Creates a new commit reverting the changes introduced by `hash`. */
export async function revertCommit(cwd: string, hash: string): Promise<void> {
  await runVisible(`revert --no-edit ${shellQuote(hash)}`, cwd);
}

/**
 * Fetches rename-aware commit history for a single file (P1 Timeline / File History).
 */
export async function getFileHistory(
  cwd: string,
  relOrAbsPath: string,
  limit = 50,
): Promise<GitCommit[]> {
  const rel = relOrAbsPath.startsWith(`${cwd}/`) ? relOrAbsPath.slice(cwd.length + 1) : relOrAbsPath;
  const output = await run(
    `log --follow -n ${Math.max(1, limit)} --pretty=format:"%H%x1f%h%x1f%s%x1f%an%x1f%cr" -- ${shellQuote(rel)}`,
    cwd,
    true,
  );
  if (!output) return [];
  return output
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const [hash = '', shortHash = '', message = '', author = '', date = ''] = line.split('\x1f');
      return { hash, shortHash, message, author, date };
    })
    .filter(c => Boolean(c.hash));
}

/** Returns true if HEAD resolves to an existing commit (false on an unborn/empty branch). */
export async function hasHeadCommit(cwd: string): Promise<boolean> {
  try {
    const sha = (await run('rev-parse --verify HEAD', cwd, true)).trim();
    return Boolean(sha);
  } catch {
    return false;
  }
}
