// src/features/git/core/parse/p3Parsers.ts
// Pure parsers for P3 features (worktrees, submodules, reflog) — zero runtime dependencies.

export interface GitWorktreeEntry {
  path: string;
  head: string;
  branch: string;
  isDetached: boolean;
  isBare: boolean;
}

export interface GitSubmoduleEntry {
  name: string;
  path: string;
  commit: string;
  state: 'clean' | 'uninitialized' | 'modified' | 'conflict';
  describe?: string;
}

export interface GitReflogEntry {
  hash: string;
  shortHash: string;
  selector: string;
  action: string;
  message: string;
  date: string;
}

export function parseWorktreeListPorcelain(raw: string): GitWorktreeEntry[] {
  const entries: GitWorktreeEntry[] = [];
  let cur: Partial<GitWorktreeEntry> | null = null;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) {
      if (cur?.path) {
        entries.push({
          path: cur.path,
          head: cur.head || '',
          branch: cur.branch || '',
          isDetached: Boolean(cur.isDetached),
          isBare: Boolean(cur.isBare),
        });
      }
      cur = null;
      continue;
    }
    if (line.startsWith('worktree ')) {
      cur = { path: line.slice('worktree '.length).trim() };
    } else if (cur && line.startsWith('HEAD ')) {
      cur.head = line.slice('HEAD '.length).trim();
    } else if (cur && line.startsWith('branch ')) {
      cur.branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
    } else if (cur && line === 'detached') {
      cur.isDetached = true;
    } else if (cur && line === 'bare') {
      cur.isBare = true;
    }
  }
  if (cur?.path) {
    entries.push({
      path: cur.path,
      head: cur.head || '',
      branch: cur.branch || '',
      isDetached: Boolean(cur.isDetached),
      isBare: Boolean(cur.isBare),
    });
  }
  return entries;
}

export function parseSubmoduleStatus(raw: string): GitSubmoduleEntry[] {
  const out: GitSubmoduleEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const prefix = line[0] ?? ' ';
    const rest = line.slice(1).trim();
    const m = rest.match(/^([0-9a-f]+)\s+(\S+)(?:\s+\((.+)\))?$/i);
    if (!m) continue;
    const [, commit = '', path = '', describe] = m;
    const state: GitSubmoduleEntry['state'] =
      prefix === '-' ? 'uninitialized'
      : prefix === '+' ? 'modified'
      : prefix === 'U' ? 'conflict'
      : 'clean';
    out.push({
      name: path.split('/').pop() || path,
      path,
      commit: commit.slice(0, 7),
      state,
      describe,
    });
  }
  return out;
}

export function parseReflogOutput(raw: string): GitReflogEntry[] {
  const out: GitReflogEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\x1f');
    if (parts.length < 4) continue;
    const [hash = '', selector = '', subject = '', date = ''] = parts;
    const colonIdx = subject.indexOf(':');
    const action = colonIdx > 0 ? subject.slice(0, colonIdx).trim() : 'update';
    const message = colonIdx > 0 ? subject.slice(colonIdx + 1).trim() : subject.trim();
    out.push({
      hash,
      shortHash: hash.slice(0, 7),
      selector,
      action,
      message,
      date,
    });
  }
  return out;
}
