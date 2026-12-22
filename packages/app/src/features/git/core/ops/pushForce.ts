// src/features/git/core/ops/pushForce.ts
// Safe force push using `--force-with-lease` by default, with argv-based auth handling.

import { getGitAbortEpoch, isGitAbortedError } from '../exec/abort';
import { git } from '../exec/gitCommand';
import { getAuthArgs } from './auth';

export async function pushForce(
  cwd: string,
  opts: { withLease?: boolean } = {},
): Promise<void> {
  const flag = opts.withLease === false ? '--force' : '--force-with-lease';
  const epoch = getGitAbortEpoch();
  try {
    const authArgs = await getAuthArgs();
    if (getGitAbortEpoch() !== epoch) {
      throw new Error('Git operation stopped by user.');
    }
    await git([...authArgs, 'push', flag], { cwd, visible: true });
  } catch (e: any) {
    const msg = String(e?.message || '').toLowerCase();
    if (
      getGitAbortEpoch() !== epoch ||
      isGitAbortedError(e) ||
      msg.includes('authentication required') ||
      msg.includes('cannot exec') ||
      msg.includes('permission denied')
    ) {
      throw e;
    }
    try {
      await git(['push', flag], { cwd, visible: true });
    } catch {
      throw e;
    }
  }
}
