// src/features/git/core/ops/remotesMgmt.ts
// P2: Detailed remote listing, rename, and set-url helpers (argv-based).

import { validateGitRef } from '../exec/env';
import { git } from '../exec/gitCommand';

export interface GitRemoteInfo {
  name: string;
  fetchUrl: string;
  pushUrl: string;
}

export async function listRemotesDetailed(cwd: string): Promise<GitRemoteInfo[]> {
  const { stdout } = await git(['remote', '-v'], { cwd, readonly: true, allowNonZero: true });
  const map = new Map<string, GitRemoteInfo>();
  for (const line of stdout.split(/\r?\n/)) {
    const m = line.match(/^(\S+)\s+(\S+)\s+\((fetch|push)\)$/);
    if (!m) continue;
    const [, name, url, kind] = m;
    if (!name || !url) continue;
    const cur = map.get(name) ?? { name, fetchUrl: url, pushUrl: url };
    if (kind === 'fetch') cur.fetchUrl = url;
    else cur.pushUrl = url;
    map.set(name, cur);
  }
  return Array.from(map.values());
}

export async function renameRemote(cwd: string, oldName: string, newName: string): Promise<void> {
  const from = validateGitRef(oldName);
  const to = validateGitRef(newName);
  await git(['remote', 'rename', from, to], { cwd, visible: true });
}

export async function setRemoteUrl(cwd: string, name: string, url: string): Promise<void> {
  const safeName = validateGitRef(name);
  const cleanUrl = url.trim();
  if (!cleanUrl || cleanUrl.startsWith('-')) {
    throw new Error('Invalid remote URL.');
  }
  await git(['remote', 'set-url', safeName, cleanUrl], { cwd, visible: true });
}
