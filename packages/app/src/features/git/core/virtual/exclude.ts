// src/features/git/core/virtual/exclude.ts
// Ensures `.mscode/` is excluded inside a virtual git directory's info/exclude.

import { shellQuote } from '../exec/env';
import { runShellOutput } from '../exec/shell';

export function buildVirtualExcludeShellScript(gitDirPath: string): string {
  const infoDir = shellQuote(`${gitDirPath}/info`);
  const excludeFile = shellQuote(`${gitDirPath}/info/exclude`);
  return [
    `mkdir -p ${infoDir}`,
    `touch ${excludeFile}`,
    `(grep -qxF '.mscode/' ${excludeFile} || printf '\\n.mscode/\\n' >> ${excludeFile})`,
  ].join(' && ');
}

export async function ensureVirtualExclude(gitDirPath: string): Promise<void> {
  await runShellOutput(buildVirtualExcludeShellScript(gitDirPath)).catch(() => {});
}
