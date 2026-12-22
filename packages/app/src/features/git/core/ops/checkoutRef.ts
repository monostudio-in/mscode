// src/features/git/core/ops/checkoutRef.ts
// Argv-based detached HEAD checkout helper.

import { validateGitRef } from '../exec/env';
import { git } from '../exec/gitCommand';

export async function checkoutDetached(cwd: string, ref: string): Promise<void> {
  const safeRef = validateGitRef(ref);
  await git(['checkout', '--detach', safeRef], { cwd, visible: true });
}
