// src/features/git/core/parse/blame.ts
// Pure parser for `git blame --line-porcelain`.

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

export function parseBlameLinePorcelain(raw: string): Map<number, GitBlameLine> {
  const out = new Map<number, GitBlameLine>();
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

  return out;
}
