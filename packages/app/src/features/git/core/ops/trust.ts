// src/features/git/core/ops/trust.ts
// Global safe.directory trust helper for Android shared storage / dubious ownership errors.

import { getSafeCwd } from '../exec/env';
import { git } from '../exec/gitCommand';

export async function trustRepository(cwd: string): Promise<string> {
  const safePath = getSafeCwd(cwd).replace(/\/+$/, '') || '/';
  await git(['config', '--global', '--add', 'safe.directory', safePath], {
    cwd: safePath,
    visible: true,
  });
  return safePath;
}
