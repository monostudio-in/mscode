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
  const qPath = shellQuote(gitFilePath);
  const script = [
    `if [ -d ${qPath} ]; then echo "__DIR__";`,
    `elif [ -f ${qPath} ]; then`,
    `  line="$(grep -m1 '^gitdir:' ${qPath} 2>/dev/null || true)";`,
    `  target="\${line#gitdir:}";`,
    `  target="$(printf '%s' "$target" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')";`,
    `  if [ -z "$target" ]; then echo "__EMPTY__";`,
    `  elif [ -d "$target" ]; then printf '__OK__%s\\n' "$target";`,
    `  else printf '__MISSING__%s\\n' "$target"; fi;`,
    `else echo "__NONE__"; fi`,
  ].join(' ');

  const { exitCode, output } = await runShellOutput(script);
  if (exitCode !== 0) return null;

  const trimmed = output.trim();
  if (trimmed === '__DIR__' || trimmed === '__NONE__' || !trimmed) return null;
  if (trimmed === '__EMPTY__') return { isFile: true, targetPath: '', targetExists: false };
  if (trimmed.startsWith('__OK__')) {
    return { isFile: true, targetPath: trimmed.slice('__OK__'.length).trim(), targetExists: true };
  }
  if (trimmed.startsWith('__MISSING__')) {
    return { isFile: true, targetPath: trimmed.slice('__MISSING__'.length).trim(), targetExists: false };
  }
  return null;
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
        const setRes = await runShellOutput(
          `git -c safe.directory="*" --git-dir=${shellQuote(targetGitDir)} config core.worktree ${shellQuote(cleanWorktree)}`,
          '/',
        );
        if (setRes.exitCode !== 0) {
          syncedWorktreePromises.delete(pairKey);
        }
      }
      await ensureVirtualExclude(targetGitDir);
    } catch {
      syncedWorktreePromises.delete(pairKey);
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
