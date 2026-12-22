// src/features/git/core/parse/stash.ts
// Pure parser for `git stash list`.

import type { GitStash } from '../../types';

export function parseStashList(output: string): GitStash[] {
  if (!output || !output.trim()) return [];
  const out: GitStash[] = [];
  for (const line of output.split('\n')) {
    const match = line.match(/^stash@\{(\d+)\}:\s*(.*)$/);
    if (match) {
      out.push({
        index: parseInt(match[1]!, 10),
        description: match[2] ?? '',
      });
    }
  }
  return out;
}
