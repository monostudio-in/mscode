// src/features/git/core/ops/discardSafe.ts
// P1 helpers: Stage All Tracked, Stage All Untracked, and safe trash backup for discarded untracked files.

import { getSafeCwd, shellQuote, validateRepoPath } from '../exec/env';
import { git } from '../exec/gitCommand';
import { runShellOutput } from '../exec/shell';

/** Stages only already-tracked modified/deleted files (`git add -u`). */
export async function stageAllTracked(cwd: string): Promise<void> {
  await git(['add', '-u'], { cwd, visible: true });
}

/** Stages the specified untracked files via argv (`git add -- <paths...>`). */
export async function stageAllUntracked(cwd: string, filePaths: readonly string[]): Promise<void> {
  const rels = filePaths.map((p) => validateRepoPath(cwd, p)).filter(Boolean);
  if (rels.length === 0) return;
  await git(['add', '--', ...rels], { cwd, visible: true });
}

/**
 * Moves an untracked file into `<cwd>/.mscode/trash/<timestamp>/` so discarded untracked
 * files on mobile (no OS trash bin) can be recovered manually or via Undo.
 */
export async function moveUntrackedToTrash(cwd: string, filePath: string): Promise<string | null> {
  const safeCwd = getSafeCwd(cwd);
  const rel = validateRepoPath(cwd, filePath);
  if (!rel || rel === '.') return null;

  const srcAbs = `${safeCwd}/${rel}`;
  const stamp = Date.now();
  const destAbs = `${safeCwd}/.mscode/trash/${stamp}/${rel}`;
  const destDir = destAbs.slice(0, destAbs.lastIndexOf('/'));

  const script = [
    `if [ -e ${shellQuote(srcAbs)} ]; then`,
    `  mkdir -p ${shellQuote(destDir)} && mv ${shellQuote(srcAbs)} ${shellQuote(destAbs)}`,
    `  echo "MOVED"`,
    `else`,
    `  echo "MISSING"`,
    `fi`,
  ].join('\n');

  const { exitCode, output } = await runShellOutput(script, safeCwd);
  if (exitCode !== 0) {
    throw new Error(`Could not move untracked file to trash: ${output || 'move failed'}`);
  }
  return output.includes('MOVED') ? destAbs : null;
}

/** Batch stage helper using argv. */
export async function stageMany(cwd: string, filePaths: readonly string[]): Promise<void> {
  const rels = filePaths.map((p) => validateRepoPath(cwd, p)).filter(Boolean);
  if (rels.length === 0) return;
  await git(['add', '--', ...rels], { cwd, visible: true });
}

/** Batch unstage helper using argv with fallback for unborn HEAD. */
export async function unstageMany(cwd: string, filePaths: readonly string[]): Promise<void> {
  const rels = filePaths.map((p) => validateRepoPath(cwd, p)).filter(Boolean);
  if (rels.length === 0) return;
  try {
    await git(['reset', 'HEAD', '--', ...rels], { cwd, visible: true });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e ?? '');
    if (msg.includes("ambiguous argument 'HEAD'") || msg.includes('unknown revision')) {
      await git(['rm', '--cached', '--', ...rels], { cwd, visible: true });
    } else {
      throw e;
    }
  }
}
