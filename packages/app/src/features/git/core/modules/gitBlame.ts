// src/features/git/core/modules/gitBlame.ts

import { run, shellQuote } from './gitRunner';

export interface GitBlameLine {
  line: number;
  hash: string;
  shortHash: string;
  author: string;
  authorTime: number;
  summary: string;
  isUncommitted: boolean;
}

const HEADER_RE = /^([0-9a-f]{40})\s+\d+\s+(\d+)(?:\s+\d+)?$/;
const ZERO_HASH = '0000000000000000000000000000000000000000';

/**
 * Formats a Unix epoch timestamp (seconds) into a compact relative age string.
 */
export function formatBlameRelativeTime(epochSeconds: number): string {
  if (!epochSeconds) return '';
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - epochSeconds);
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(days / 365);
  return `${years}y ago`;
}

/**
 * Runs a single `git blame --line-porcelain` query for a file and parses
 * per-line commit attribution cleanly. Fails safely with an empty Map for
 * untracked files or initial commits.
 */
export async function getFileBlame(
  cwd: string,
  relOrAbsPath: string,
): Promise<Map<number, GitBlameLine>> {
  const cleanCwd = cwd.replace(/\/+$/, '');
  const rel = relOrAbsPath.startsWith(`${cleanCwd}/`)
    ? relOrAbsPath.slice(cleanCwd.length + 1)
    : relOrAbsPath.replace(/^\/+/, '');

  const out = new Map<number, GitBlameLine>();
  if (!rel) return out;

  try {
    const raw = await run(`blame --line-porcelain -- ${shellQuote(rel)}`, cwd, true);
    if (!raw) return out;

    const commitCache = new Map<string, { author: string; authorTime: number; summary: string }>();
    let curHash = '';
    let curLine = 0;
    let curAuthor = '';
    let curTime = 0;
    let curSummary = '';

    const lines = raw.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';

      // Content line always starts with a tab
      if (line.startsWith('\t')) {
        if (curHash && curLine > 0) {
          const isUncommitted = curHash === ZERO_HASH;
          const cached = commitCache.get(curHash);
          const author = isUncommitted ? 'You' : (curAuthor || cached?.author || 'Unknown');
          const authorTime = curTime || cached?.authorTime || 0;
          const summary = isUncommitted
            ? 'Uncommitted changes'
            : (curSummary || cached?.summary || '');

          if (!isUncommitted) {
            commitCache.set(curHash, { author, authorTime, summary });
          }

          out.set(curLine, {
            line: curLine,
            hash: curHash,
            shortHash: curHash.slice(0, 7),
            author,
            authorTime,
            summary,
            isUncommitted,
          });
        }
        curHash = '';
        curLine = 0;
        curAuthor = '';
        curTime = 0;
        curSummary = '';
        continue;
      }

      if (!curHash) {
        const m = HEADER_RE.exec(line);
        if (m) {
          curHash = m[1]!;
          curLine = parseInt(m[2]!, 10) || 0;
        }
        continue;
      }

      if (line.startsWith('author ')) {
        curAuthor = line.slice(7).trim();
      } else if (line.startsWith('author-time ')) {
        curTime = parseInt(line.slice(12).trim(), 10) || 0;
      } else if (line.startsWith('summary ')) {
        curSummary = line.slice(8).trim();
      }
    }
  } catch {
    // Untracked file or empty repo — gracefully return empty map
  }

  return out;
}
