// src/features/git/core/parse/branches.ts
// Pure parser for `git -c color.ui=never -c color.branch=never branch -vv --all`.

import type { GitBranch } from '../../types';

export function parseBranchListVerbose(output: string): GitBranch[] {
  if (!output) return [];

  return output
    .split('\n')
    .filter((l) => l.trim())
    .map((line) => {
      const isCurrent = line.startsWith('*');
      const trimmed = line.slice(2).trim();
      const isRemote = trimmed.startsWith('remotes/');
      const namePart = trimmed.split(/\s+/)[0] || '';
      const name = isRemote ? namePart.replace('remotes/', '') : namePart;

      if (!name || name.endsWith('/HEAD') || name === 'HEAD' || name.startsWith('(HEAD')) {
        return null;
      }

      let upstream: string | undefined;
      let ahead = 0;
      let behind = 0;

      const trackMatch = trimmed.match(/\[([^\]]+)\]/);
      if (trackMatch) {
        const info = trackMatch[1]!;
        upstream = info.split(':')[0]!.trim();
        const aM = info.match(/ahead (\d+)/);
        const bM = info.match(/behind (\d+)/);
        if (aM) ahead = parseInt(aM[1]!, 10);
        if (bM) behind = parseInt(bM[1]!, 10);
      }

      return { name, isRemote, isCurrent, upstream, ahead, behind } as GitBranch;
    })
    .filter(Boolean) as GitBranch[];
}
