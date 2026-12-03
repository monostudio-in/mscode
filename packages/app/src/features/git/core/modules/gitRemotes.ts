// src/features/git/core/modules/gitRemotes.ts
//
// All remote operations attempt authenticated requests first.
// On auth error the error is re-thrown so callers can surface it.
// On other errors (e.g. no network, fetch first) we fallback to non-auth
// but if that fails too, we throw the ORIGINAL error to the UI!

import { run, runVisible, getAuthPrefix, shellQuote, getGitAbortEpoch, isGitAbortedError } from './gitRunner';

/** Returns the list of configured remote names (silent, for polling). */
export async function getRemotes(cwd: string): Promise<string[]> {
  try {
    const out = await run('remote', cwd, true);
    return out.split('\n').map(r => r.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

export async function fetch(cwd: string): Promise<void> {
  await runVisible('fetch', cwd);
}

export async function fetchPrune(cwd: string): Promise<void> {
  await runVisible('fetch --prune', cwd);
}

export async function fetchAll(cwd: string): Promise<void> {
  await runVisible('fetch --all', cwd);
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

export async function pull(cwd: string): Promise<void> {
  const epoch = getGitAbortEpoch();
  try {
    const authPrefix = await getAuthPrefix();
    if (getGitAbortEpoch() !== epoch) throw new Error('Git operation stopped by user.');
    await runVisible(`${authPrefix} pull`, cwd);
  } catch (e: any) {
    if (shouldSkipUnauthFallback(e, epoch)) throw e;
    try { await runVisible('pull', cwd); } catch { throw e; }
  }
}

export async function pullRebase(cwd: string): Promise<void> {
  const epoch = getGitAbortEpoch();
  try {
    const authPrefix = await getAuthPrefix();
    if (getGitAbortEpoch() !== epoch) throw new Error('Git operation stopped by user.');
    await runVisible(`${authPrefix} pull --rebase`, cwd);
  } catch (e: any) {
    if (shouldSkipUnauthFallback(e, epoch)) throw e;
    try { await runVisible('pull --rebase', cwd); } catch { throw e; }
  }
}

export async function pullFrom(cwd: string, remote: string, branch: string): Promise<void> {
  const qRemote = shellQuote(remote);
  const qBranch = shellQuote(branch);
  const epoch = getGitAbortEpoch();
  try {
    const authPrefix = await getAuthPrefix();
    if (getGitAbortEpoch() !== epoch) throw new Error('Git operation stopped by user.');
    await runVisible(`${authPrefix} pull ${qRemote} ${qBranch}`, cwd);
  } catch (e: any) {
    if (shouldSkipUnauthFallback(e, epoch)) throw e;
    try { await runVisible(`pull ${qRemote} ${qBranch}`, cwd); } catch { throw e; }
  }
}

export async function push(cwd: string): Promise<void> {
  const epoch = getGitAbortEpoch();
  try {
    const authPrefix = await getAuthPrefix();
    if (getGitAbortEpoch() !== epoch) throw new Error('Git operation stopped by user.');
    await runVisible(`${authPrefix} push`, cwd);
  } catch (e: any) {
    if (shouldSkipUnauthFallback(e, epoch)) throw e;
    try { await runVisible('push', cwd); } catch { throw e; /* Throw Original Error */ }
  }
}

export async function pushTo(cwd: string, remote: string, branch: string): Promise<void> {
  const qRemote = shellQuote(remote);
  const qBranch = shellQuote(branch);
  const epoch = getGitAbortEpoch();
  try {
    const authPrefix = await getAuthPrefix();
    if (getGitAbortEpoch() !== epoch) throw new Error('Git operation stopped by user.');
    await runVisible(`${authPrefix} push ${qRemote} ${qBranch}`, cwd);
  } catch (e: any) {
    if (shouldSkipUnauthFallback(e, epoch)) throw e;
    try { await runVisible(`push ${qRemote} ${qBranch}`, cwd); } catch { throw e; }
  }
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

  const qRemote = shellQuote(remoteName);

  try {
    const authPrefix = await getAuthPrefix();
    if (getGitAbortEpoch() !== epoch) throw new Error('Git operation stopped by user.');
    await runVisible(`${authPrefix} push -u ${qRemote} HEAD`, cwd);
  } catch (e: any) {
    if (shouldSkipUnauthFallback(e, epoch)) throw e;
    try { await runVisible(`push -u ${qRemote} HEAD`, cwd); } catch { throw e; }
  }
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