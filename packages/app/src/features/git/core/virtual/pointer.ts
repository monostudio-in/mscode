// src/features/git/core/virtual/pointer.ts
// Reads, validates, and migrates `.mscode/.git` (and legacy root `.git`) virtual pointers.

import { getSafeCwd, shellQuote } from '../exec/env';
import { runShellOutput } from '../exec/shell';
import { logGit } from '../modules/gitLogger';
import { ensureVirtualExclude } from './exclude';
import {
  getMscodePointerPath,
  isSharedStorage,
  syncedWorktreePromises,
  virtualApproved,
} from './state';

/**
 * Reads an existing gitdir pointer file (`.mscode/.git` or legacy `.git`).
 */
export async function readValidVirtualGitDir(
  gitFilePath: string,
): Promise<{ isFile: boolean; targetPath: string; targetExists: boolean } | null> {
  const { exitCode: fileCheckExit, output: typeOut } = await runShellOutput(
    `if [ -d ${shellQuote(gitFilePath)} ]; then echo "dir"; elif [ -f ${shellQuote(gitFilePath)} ]; then echo "file"; else echo "none"; fi`,
  );
  if (fileCheckExit !== 0) return null;

  if (typeOut.trim() !== 'file') return null;

  const { exitCode: catExit, output: contentOut } = await runShellOutput(`cat ${shellQuote(gitFilePath)}`);
  if (catExit !== 0) return null;

  const line = contentOut
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.startsWith('gitdir:'));
  if (!line) return { isFile: true, targetPath: '', targetExists: false };

  const targetPath = line.slice('gitdir:'.length).trim();
  if (!targetPath) return { isFile: true, targetPath: '', targetExists: false };

  const { exitCode: targetExit, output: targetExistsOut } = await runShellOutput(
    `[ -d ${shellQuote(targetPath)} ] && echo "yes" || echo "no"`,
  );
  if (targetExit !== 0) {
    return { isFile: true, targetPath, targetExists: true };
  }

  return {
    isFile: true,
    targetPath,
    targetExists: targetExistsOut.trim() === 'yes',
  };
}

export async function ensureRepoCoreWorktreeSynced(
  targetGitDir: string,
  safeWorktree: string,
): Promise<void> {
  const cleanWorktree = safeWorktree.replace(/\/+$/, '');
  const pairKey = `${targetGitDir}::${cleanWorktree}`;
  const existing = syncedWorktreePromises.get(pairKey);
  if (existing) return existing;

  const syncPromise = (async () => {
    try {
      const curRes = await runShellOutput(
        `git -c safe.directory="*" --git-dir=${shellQuote(targetGitDir)} config --local --get core.worktree 2>/dev/null`,
        '/',
      );
      const currentWorktree = curRes.exitCode === 0 ? curRes.output.trim().replace(/\/+$/, '') : '';
      if (currentWorktree !== cleanWorktree) {
        await runShellOutput(
          `git -c safe.directory="*" --git-dir=${shellQuote(targetGitDir)} config core.worktree ${shellQuote(cleanWorktree)}`,
          '/',
        ).catch(() => {});
      }
      await ensureVirtualExclude(targetGitDir);
    } catch {
      /* non-fatal */
    }
  })();

  syncedWorktreePromises.set(pairKey, syncPromise);
  return syncPromise;
}

/**
 * Ensures `.mscode/.git` holds any legacy root `.git` virtual pointer file on shared storage,
 * removes broken links cleanly, and returns the active virtual `targetPath` if present.
 */
export async function migrateRootVirtualPointerToMscode(cwd: string): Promise<string | null> {
  const safeCwd = getSafeCwd(cwd);
  if (!isSharedStorage(safeCwd)) return null;

  const mscodeDir = `${safeCwd.replace(/\/+$/, '')}/.mscode`;
  const mscodePointerPath = getMscodePointerPath(safeCwd);
  const legacyRootFilePath = `${safeCwd.replace(/\/+$/, '')}/.git`;

  const mscodeVirtual = await readValidVirtualGitDir(mscodePointerPath);
  if (mscodeVirtual) {
    if (mscodeVirtual.targetPath && mscodeVirtual.targetExists) {
      virtualApproved.add(cwd);
      await ensureRepoCoreWorktreeSynced(mscodeVirtual.targetPath, safeCwd);
      return mscodeVirtual.targetPath;
    }
    if (mscodeVirtual.targetPath && !mscodeVirtual.targetExists) {
      await runShellOutput(`rm -f ${shellQuote(mscodePointerPath)}`);
      logGit('Virtual Git', `Removed broken virtual link → ${mscodeVirtual.targetPath}`);
      virtualApproved.delete(cwd);
    }
  }

  const legacyVirtual = await readValidVirtualGitDir(legacyRootFilePath);
  if (legacyVirtual && legacyVirtual.targetPath) {
    if (!legacyVirtual.targetExists) {
      await runShellOutput(`rm -f ${shellQuote(legacyRootFilePath)}`);
      logGit('Virtual Git', `Removed broken legacy virtual link → ${legacyVirtual.targetPath}`);
      virtualApproved.delete(cwd);
      return null;
    }
    await runShellOutput(
      `mkdir -p ${shellQuote(mscodeDir)} && printf 'gitdir: %s\n' ${shellQuote(legacyVirtual.targetPath)} > ${shellQuote(mscodePointerPath)} && rm -f ${shellQuote(legacyRootFilePath)}`,
    );
    await ensureRepoCoreWorktreeSynced(legacyVirtual.targetPath, safeCwd);
    virtualApproved.add(cwd);
    logGit('Virtual Git', `Migrated virtual pointer .git → .mscode/.git`);
    return legacyVirtual.targetPath;
  }

  return null;
}

export async function resolveVirtualGitDirForRun(
  safeCwd: string,
  command: string,
): Promise<string | null> {
  if (!safeCwd || safeCwd === '/' || !isSharedStorage(safeCwd)) return null;
  if (/^\s*(?:-c\s+\S+\s+)*(?:init|clone)\b/.test(command)) return null;
  return migrateRootVirtualPointerToMscode(safeCwd);
}

export async function validateVirtualGitLinks(cwd: string): Promise<string | null> {
  return migrateRootVirtualPointerToMscode(cwd);
}
