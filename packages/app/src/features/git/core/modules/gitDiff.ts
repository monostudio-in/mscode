// src/features/git/core/gitDiff.ts

import { run, getRelativePath, shellQuote } from './gitRunner';

/**
 * Returns the content of a file at a specific git ref.
 *
 * @param ref
 *   - `'INDEX'`  → the staged version (`:path` in git show)
 *   - `'HEAD'`   → the last committed version (`HEAD:path`)
 *   - any string → an arbitrary ref, e.g. `stash@{0}` or a commit hash
 *
 * Returns an empty string for newly added files that don't exist in the ref yet.
 */
export async function getFileContent(
  cwd: string,
  ref: 'HEAD' | 'INDEX' | string,
  path: string,
): Promise<string> {
  try {
    const rel = getRelativePath(cwd, path);

    let target: string;
    if (ref === 'INDEX') target = `:${rel}`;
    else if (ref === 'HEAD') target = `HEAD:${rel}`;
    else target = `${ref}:${rel}`;

    return await run(`show ${shellQuote(target)}`, cwd, true);
  } catch (e: any) {
    const msg = e?.message ?? String(e);
    // New files / empty repo (no commits yet) — treat as empty original
    if (msg.includes('exists on disk, but not in')) return '';
    if (msg.includes('does not exist in')) return '';
    if (msg.includes("invalid object name 'HEAD'")) return '';
    if (msg.includes('ambiguous argument') && msg.includes('HEAD')) return '';
    if (msg.includes('bad revision') && msg.includes('HEAD')) return '';
    throw e;
  }
}
