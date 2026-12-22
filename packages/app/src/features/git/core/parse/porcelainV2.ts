// src/features/git/core/parse/porcelainV2.ts
// Pure parser for `git -c core.quotePath=false status --porcelain=v2 --branch -uall -z`.

import type { GitChangedFile, GitConflictKind, GitFileStatus } from '../../types';

export interface ParsedPorcelainV2 {
  mergeChanges: GitChangedFile[];
  staged: GitChangedFile[];
  unstaged: GitChangedFile[];
  branch: string;
  upstream?: string;
  ahead: number;
  behind: number;
  hasConflicts: boolean;
}

const CONFLICT_KIND_LABELS: Record<string, string> = {
  UU: 'both modified',
  AA: 'both added',
  DD: 'both deleted',
  AU: 'added by us',
  UA: 'added by them',
  DU: 'deleted by us',
  UD: 'deleted by them',
};

export function getConflictKindLabel(kind?: string): string {
  if (!kind) return 'conflict';
  return CONFLICT_KIND_LABELS[kind] ?? 'conflict';
}

function mapPorcelainStatus(ch: string): GitFileStatus {
  if (ch === 'A') return 'added';
  if (ch === 'D') return 'deleted';
  if (ch === 'R' || ch === 'C') return 'renamed';
  if (ch === 'U') return 'conflicted';
  return 'modified';
}

export function parsePorcelainV2Z(cwd: string, raw: string): ParsedPorcelainV2 {
  const mergeChanges: GitChangedFile[] = [];
  const staged: GitChangedFile[] = [];
  const unstaged: GitChangedFile[] = [];
  let branch = '';
  let upstream: string | undefined;
  let ahead = 0;
  let behind = 0;
  let hasConflicts = false;

  if (!raw) {
    return { mergeChanges, staged, unstaged, branch, upstream, ahead, behind, hasConflicts };
  }

  const hasNul = raw.includes('\0');
  const records = hasNul ? raw.split('\0') : raw.split('\n');

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!rec) continue;

    if (rec.startsWith('# branch.head ')) {
      const head = rec.slice('# branch.head '.length).trim();
      branch = head === '(detached)' ? 'HEAD (detached)' : head === '(initial)' ? '' : head;
      continue;
    }
    if (rec.startsWith('# branch.upstream ')) {
      upstream = rec.slice('# branch.upstream '.length).trim() || undefined;
      continue;
    }
    if (rec.startsWith('# branch.ab ')) {
      const m = rec.match(/\+(\d+)\s+-(\d+)/);
      if (m) {
        ahead = parseInt(m[1]!, 10) || 0;
        behind = parseInt(m[2]!, 10) || 0;
      }
      continue;
    }
    if (rec.startsWith('# ')) continue;

    if (rec.startsWith('? ')) {
      let rel = rec.slice(2);
      const isDirectory = rel.endsWith('/');
      if (isDirectory) rel = rel.replace(/\/+$/, '');
      const absolutePath = `${cwd}/${rel}`;
      const name = rel.split('/').pop() || rel;
      unstaged.push({ path: absolutePath, name, status: 'untracked', isDirectory });
      continue;
    }

    if (rec.startsWith('! ')) continue;

    // Unmerged / conflict record: u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
    if (rec.startsWith('u ')) {
      const parts = rec.split(' ');
      if (parts.length < 11) continue;
      const xy = (parts[1] || 'UU').toUpperCase() as GitConflictKind;
      const rel = parts.slice(10).join(' ').replace(/\/+$/, '');
      const absolutePath = `${cwd}/${rel}`;
      const name = rel.split('/').pop() || rel;
      hasConflicts = true;
      mergeChanges.push({
        path: absolutePath,
        name,
        status: 'conflicted',
        conflictKind: xy,
      });
      continue;
    }

    if (rec.startsWith('1 ')) {
      const parts = rec.split(' ');
      if (parts.length < 9) continue;
      const xy = parts[1]!;
      const x = xy[0] ?? '.';
      const y = xy[1] ?? '.';
      let rel = parts.slice(8).join(' ');
      const isDirectory = rel.endsWith('/');
      if (isDirectory) rel = rel.replace(/\/+$/, '');
      const absolutePath = `${cwd}/${rel}`;
      const name = rel.split('/').pop() || rel;

      if (x !== '.' && x !== ' ') {
        const status = mapPorcelainStatus(x);
        if (status === 'conflicted') {
          hasConflicts = true;
          mergeChanges.push({ path: absolutePath, name, status, isDirectory });
        } else {
          staged.push({ path: absolutePath, name, status, isDirectory });
        }
      }
      if (y !== '.' && y !== ' ') {
        const status = mapPorcelainStatus(y);
        if (status === 'conflicted') {
          hasConflicts = true;
          if (!mergeChanges.some((c) => c.path === absolutePath)) {
            mergeChanges.push({ path: absolutePath, name, status, isDirectory });
          }
        } else {
          unstaged.push({ path: absolutePath, name, status, isDirectory });
        }
      }
      continue;
    }

    if (rec.startsWith('2 ')) {
      const parts = rec.split(' ');
      if (parts.length < 10) continue;
      const xy = parts[1]!;
      const x = xy[0] ?? '.';
      const y = xy[1] ?? '.';
      let rel = parts.slice(9).join(' ');
      const isDirectory = rel.endsWith('/');
      if (isDirectory) rel = rel.replace(/\/+$/, '');
      const origRel = hasNul && i + 1 < records.length ? records[++i] : undefined;
      const oldPath = origRel ? `${cwd}/${origRel}` : undefined;
      const absolutePath = `${cwd}/${rel}`;
      const name = rel.split('/').pop() || rel;

      if (x !== '.' && x !== ' ') {
        staged.push({ path: absolutePath, name, status: mapPorcelainStatus(x), oldPath, isDirectory });
      }
      if (y !== '.' && y !== ' ') {
        unstaged.push({ path: absolutePath, name, status: mapPorcelainStatus(y), oldPath, isDirectory });
      }
    }
  }

  return { mergeChanges, staged, unstaged, branch, upstream, ahead, behind, hasConflicts };
}
