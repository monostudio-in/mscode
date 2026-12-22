// src/features/git/core/modules/gitBlame.ts
// Converted to M2 argv API (`git([...])`) + pure parser (`core/parse/blame.ts`).

import { validateRepoPath } from '../exec/env';
import { git } from '../exec/gitCommand';
import {
  formatBlameRelativeTime,
  parseBlameLinePorcelain,
  type GitBlameLine,
} from '../parse/blame';

export type { GitBlameLine };
export { formatBlameRelativeTime };

/**
 * Runs a single `git blame --line-porcelain -- <path>` query via safe argv builder
 * and parses per-line commit attribution cleanly.
 */
export async function getFileBlame(
  cwd: string,
  relOrAbsPath: string,
): Promise<Map<number, GitBlameLine>> {
  try {
    const rel = validateRepoPath(cwd, relOrAbsPath);
    if (!rel) return new Map();
    const { stdout } = await git(['blame', '--line-porcelain', '--', rel], {
      cwd,
      readonly: true,
      priority: 'background',
    });
    return parseBlameLinePorcelain(stdout);
  } catch {
    return new Map();
  }
}
