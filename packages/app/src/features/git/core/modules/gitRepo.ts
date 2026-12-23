// src/features/git/core/modules/gitRepo.ts
//
// Repository lifecycle: prefer normal .git on disk.
// On shared-storage permission failure → ask user → optional virtual gitdir.

import {
  getAuthPrefix,
  getExistingAuthPrefix,
  isGitAuthErrorMessage,
  isGithubHttpsUrl,
} from '../ops/auth';
import { gitAccess } from '../../gitAccess';
import {
  run,
  runVisible,
  runShellOutput,
  shellQuote,
  getSafeCwd,
  isSharedStorage,
  clearVirtualDeclined,
  askVirtualGitConsent,
  enableVirtualGit,
  migrateRootVirtualPointerToMscode,
  GIT_REPOS_BASE,
} from './gitRunner';

async function applyCoreConfig(cwd: string): Promise<void> {
  await run('config core.fileMode false', cwd, true);
  await run('config core.symlinks false', cwd, true);
  await run('config core.ignorecase true', cwd, true);
}

function isPermissionError(msg: string): boolean {
  if (isGitAuthErrorMessage(msg)) return false;
  const m = (msg || '').toLowerCase();
  if (m.includes('publickey') || m.includes('permission to ')) return false;
  return (
    m.includes('permission denied') ||
    m.includes('operation not permitted') ||
    m.includes('read-only file system') ||
    m.includes('unable to create') ||
    m.includes('could not lock config file') ||
    m.includes('invalid path') ||
    m.includes('failed to create')
  );
}

/**
 * git init — always try a normal repo first.
 * If sdcard rejects .git, clean up any partial .git left behind, then prompt
 * for virtual separate-git-dir in `.mscode/.git`.
 */
export async function init(cwd: string, defaultBranch = 'main'): Promise<void> {
  const safeCwd = getSafeCwd(cwd).replace(/\/+$/, '');
  const rootGitPath = `${safeCwd}/.git`;
  const onShared = isSharedStorage(cwd);
  let hadGitDirBeforeInit = false;

  if (onShared) {
    clearVirtualDeclined(cwd);
    const checkRes = await runShellOutput(
      `[ -e ${shellQuote(rootGitPath)} ] && echo "yes" || echo "no"`,
      '/',
    ).catch(() => ({ exitCode: 1, output: 'no' }));
    hadGitDirBeforeInit = checkRes.exitCode === 0 && checkRes.output.trim() === 'yes';
  }

  try {
    await runVisible(`init -b ${shellQuote(defaultBranch)}`, cwd, false);
    await applyCoreConfig(cwd);
    return;
  } catch (e: any) {
    const msg = e?.message || String(e);
    if (!onShared || !isPermissionError(msg)) {
      throw e;
    }

    // Remove half-initialized .git directory so enableVirtualGit creates a clean virtual repo
    if (!hadGitDirBeforeInit) {
      await runShellOutput(`rm -rf ${shellQuote(rootGitPath)}`, '/').catch(() => {});
    }

    const ok = await askVirtualGitConsent(
      cwd,
      'Cannot create .git on this shared folder. Use a virtual git directory inside app storage?',
    );
    if (!ok) throw e;

    await enableVirtualGit(cwd, { initBranch: defaultBranch });
    await applyCoreConfig(cwd);
  }
}

/**
 * git clone — attaches GitHub auth when available, retries with Gatekeeper consent
 * only if a private GitHub repo requires authentication, and falls back to virtual gitdir
 * on shared-storage permission failure.
 */
export async function clone(url: string, parentDir: string): Promise<void> {
  const cleanUrl = url.trim().replace(/\/+$/, '');
  const targetName = cleanUrl.split('/').pop()?.replace(/\.git$/i, '') || 'repo';
  const repoCwd = `${parentDir}/${targetName}`;

  if (isSharedStorage(parentDir)) {
    clearVirtualDeclined(parentDir);
  }

  const runCloneCommand = async (authPrefix: string | null) => {
    const prefix = authPrefix ? `${authPrefix} ` : '';
    try {
      await runVisible(`${prefix}clone ${shellQuote(cleanUrl)} ${shellQuote(targetName)}`, parentDir, false);
    } catch (e: any) {
      const msg = e?.message || String(e);
      if (!isSharedStorage(parentDir) || !isPermissionError(msg)) {
        throw e;
      }

      const ok = await askVirtualGitConsent(
        parentDir,
        'Clone failed writing .git on shared storage. Retry with a virtual git directory?',
      );
      if (!ok) throw e;

      await runShellOutput(`mkdir -p ${shellQuote(GIT_REPOS_BASE)}`);
      const uniqueHash = `repo_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
      const internalGitDir = `${GIT_REPOS_BASE}/${uniqueHash}`;

      await runVisible(
        `${prefix}clone --separate-git-dir=${shellQuote(internalGitDir)} ${shellQuote(cleanUrl)} ${shellQuote(targetName)}`,
        parentDir,
        false,
      );
      await migrateRootVirtualPointerToMscode(repoCwd);
    }
  };

  const initialAuth = getExistingAuthPrefix(cleanUrl);
  try {
    await runCloneCommand(initialAuth);
  } catch (err: any) {
    const msg = err?.message || String(err);
    const shouldPromptAndRetry =
      !initialAuth &&
      isGithubHttpsUrl(cleanUrl) &&
      isGitAuthErrorMessage(msg) &&
      gitAccess.isGloballyAuthenticated();

    if (!shouldPromptAndRetry) {
      throw err;
    }

    const grantedAuth = await getAuthPrefix(cleanUrl);
    await runCloneCommand(grantedAuth);
  }

  await applyCoreConfig(repoCwd);
}

export async function createGithubRepo(name: string, isPrivate: boolean, token: string): Promise<string> {
  const res = await fetch('https://api.github.com/user/repos', {
    method: 'POST',
    headers: {
      Authorization: `token ${token}`,
      Accept: 'application/vnd.github.v3+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name, private: isPrivate, auto_init: false }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.message || 'Failed to create GitHub repository');
  }

  const data = await res.json();
  return data.clone_url;
}
