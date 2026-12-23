// src/features/git/core/ops/pushForce.ts
// Safe force push using `--force-with-lease` by default, with argv-based auth handling.

import { getGitAbortEpoch, isGitAbortedError } from '../exec/abort';
import { git } from '../exec/gitCommand';
import { getAuthArgs, getExistingAuthArgs, isGitAuthErrorMessage } from './auth';
import { gitAccess } from '../../gitAccess';

export async function pushForce(
  cwd: string,
  opts: { withLease?: boolean } = {},
): Promise<void> {
  const flag = opts.withLease === false ? '--force' : '--force-with-lease';
  const epoch = getGitAbortEpoch();
  const cachedAuth = getExistingAuthArgs();
  if (cachedAuth) {
    try {
      if (getGitAbortEpoch() !== epoch) {
        throw new Error('Git operation stopped by user.');
      }
      await git([...cachedAuth, 'push', flag], { cwd, visible: true });
      return;
    } catch (e: any) {
      if (
        getGitAbortEpoch() !== epoch ||
        isGitAbortedError(e) ||
        isGitAuthErrorMessage(e?.message || '')
      ) {
        throw e;
      }
      try {
        await git(['push', flag], { cwd, visible: true });
        return;
      } catch {
        throw e;
      }
    }
  }
  try {
    await git(['push', flag], { cwd, visible: true });
  } catch (e: any) {
    if (
      getGitAbortEpoch() !== epoch ||
      isGitAbortedError(e) ||
      !isGitAuthErrorMessage(e?.message || '') ||
      !gitAccess.isGloballyAuthenticated()
    ) {
      throw e;
    }
    const authArgs = await getAuthArgs();
    if (getGitAbortEpoch() !== epoch) {
      throw new Error('Git operation stopped by user.');
    }
    await git([...authArgs, 'push', flag], { cwd, visible: true });
  }
}
