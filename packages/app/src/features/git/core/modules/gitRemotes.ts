// src/features/git/core/modules/gitRemotes.ts
//
// All remote operations attempt authenticated requests first.
// On auth error the error is re-thrown so callers can surface it.
// On other errors (e.g. no network, fetch first) we fallback to non-auth
// but if that fails too, we throw the ORIGINAL error to the UI!

import { run, runVisible, getAuthPrefix, shellQuote, getGitAbortEpoch, isGitAbortedError } from './gitRunner';
import { getExistingAuthPrefix, isGitAuthErrorMessage } from '../ops/auth';
import { gitAccess } from '../../gitAccess';

/** Returns the list of configured remote names (silent, for polling). */
export async function getRemotes(cwd: string): Promise<string[]> {
  try {
    const out = await run('remote', cwd, true);
    return out.split('\n').map(r => r.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

async function runFetchWithOptionalAuth(cwd: string, args: string): Promise<void> {
  const authPrefix = getExistingAuthPrefix();
  if (authPrefix) {
    try {
      await runVisible(`${authPrefix} ${args}`, cwd);
      return;
    } catch (e: any) {
      if (isGitAbortedError(e) || isGitAuthErrorMessage(e?.message || '')) throw e;
      try {
        await runVisible(args, cwd);
        return;
      } catch {
        throw e;
      }
    }
  }
  await runVisible(args, cwd);
}

export async function fetch(cwd: string): Promise<void> {
  await runFetchWithOptionalAuth(cwd, 'fetch');
}

export async function fetchPrune(cwd: string): Promise<void> {
  await runFetchWithOptionalAuth(cwd, 'fetch --prune');
}

export async function fetchAll(cwd: string): Promise<void> {
  await runFetchWithOptionalAuth(cwd, 'fetch --all');
}

function shouldSkipUnauthFallback(err: any, startEpoch: number): boolean {
  if (getGitAbortEpoch() !== startEpoch || isGitAbortedError(err)) {
    return true;
  }
  const msg = String(err?.message || '').toLowerCase();
  return (
    msg.includes('authentication required') ||
    msg.includes('cannot exec') ||
    msg.includes('cannot spawn') ||
    msg.includes('permission denied')
  );
}

async function runRemoteWithAuth(cwd: string, subCommand: string): Promise<void> {
  const epoch = getGitAbortEpoch();
  const cachedAuth = getExistingAuthPrefix();
  if (cachedAuth) {
    try {
      if (getGitAbortEpoch() !== epoch) throw new Error('Git operation stopped by user.');
      await runVisible(`${cachedAuth} ${subCommand}`, cwd);
      return;
    } catch (e: any) {
      if (shouldSkipUnauthFallback(e, epoch) || isGitAuthErrorMessage(e?.message || '')) throw e;
      try {
        await runVisible(subCommand, cwd);
        return;
      } catch {
        throw e;
      }
    }
  }

  // Try without prompting first so public repos work smoothly without unnecessary auth dialogs.
  try {
    await runVisible(subCommand, cwd);
  } catch (e: any) {
    if (getGitAbortEpoch() !== epoch || isGitAbortedError(e)) throw e;
    if (!isGitAuthErrorMessage(e?.message || '') || !gitAccess.isGloballyAuthenticated()) {
      throw e;
    }
    const authPrefix = await getAuthPrefix();
    if (getGitAbortEpoch() !== epoch) throw new Error('Git operation stopped by user.');
    await runVisible(`${authPrefix} ${subCommand}`, cwd);
  }
}

export async function pull(cwd: string): Promise<void> {
  await runRemoteWithAuth(cwd, 'pull');
}

export async function pullRebase(cwd: string): Promise<void> {
  await runRemoteWithAuth(cwd, 'pull --rebase');
}

export async function pullFrom(cwd: string, remote: string, branch: string): Promise<void> {
  await runRemoteWithAuth(cwd, `pull ${shellQuote(remote)} ${shellQuote(branch)}`);
}

export async function push(cwd: string): Promise<void> {
  await runRemoteWithAuth(cwd, 'push');
}

export async function pushTo(cwd: string, remote: string, branch: string): Promise<void> {
  await runRemoteWithAuth(cwd, `push ${shellQuote(remote)} ${shellQuote(branch)}`);
}

export async function pushSetUpstream(
  cwd: string,
  _branch: string,
  remoteName = 'origin',
): Promise<void> {
  const epoch = getGitAbortEpoch();
  try {
    await run('rev-parse --verify HEAD', cwd, true);
  } catch {
    throw new Error('No commits on the current branch yet. Stage and commit your changes before publishing.');
  }

  try {
    const liveBranch = (await run('symbolic-ref --short HEAD', cwd, true)).trim();
    if (!liveBranch) {
      throw new Error('Cannot publish in detached HEAD state. Please checkout or create a branch first.');
    }
  } catch {
    throw new Error('Cannot publish in detached HEAD state. Please checkout or create a branch first.');
  }

  if (getGitAbortEpoch() !== epoch) {
    throw new Error('Git operation stopped by user.');
  }

  await runRemoteWithAuth(cwd, `push -u ${shellQuote(remoteName)} HEAD`);
}

export async function addRemote(cwd: string, url: string, remoteName = 'origin'): Promise<void> {
  const existing = await getRemotes(cwd);
  if (existing.includes(remoteName)) {
    await runVisible(`remote set-url ${shellQuote(remoteName)} ${shellQuote(url)}`, cwd);
    return;
  }
  await runVisible(`remote add ${shellQuote(remoteName)} ${shellQuote(url)}`, cwd);
}

export async function removeRemote(cwd: string, remoteName: string): Promise<void> {
  await runVisible(`remote remove ${shellQuote(remoteName)}`, cwd);
}