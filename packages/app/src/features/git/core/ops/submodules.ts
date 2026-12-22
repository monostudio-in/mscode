// src/features/git/core/ops/submodules.ts
// P3: Submodule status, init/update, and sync helpers (argv-based).

import { git } from '../exec/gitCommand';
import { parseSubmoduleStatus, type GitSubmoduleEntry } from '../parse/p3Parsers';

export type { GitSubmoduleEntry };

export async function listSubmodules(cwd: string): Promise<GitSubmoduleEntry[]> {
  const { stdout } = await git(['submodule', 'status'], {
    cwd,
    readonly: true,
    allowNonZero: true,
  });
  return parseSubmoduleStatus(stdout);
}

export async function updateSubmodules(cwd: string, path?: string): Promise<void> {
  const args: (string | false)[] = ['submodule', 'update', '--init', '--recursive', Boolean(path) && '--', path || false];
  await git(args, { cwd, visible: true });
}

export async function syncSubmodules(cwd: string): Promise<void> {
  await git(['submodule', 'sync', '--recursive'], { cwd, visible: true });
}
