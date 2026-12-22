// src/features/git/core/ops/commitTemplate.ts
// Loads commit message template from `git.commitTemplate` setting override or `git config commit.template`.

import { getSafeCwd, shellQuote } from '../exec/env';
import { git } from '../exec/gitCommand';
import { runShellOutput } from '../exec/shell';

export async function readCommitTemplate(cwd: string, overridePath?: string): Promise<string> {
  let templatePath = (overridePath ?? '').trim();
  if (!templatePath) {
    try {
      const { stdout, exitCode } = await git(['config', '--get', 'commit.template'], {
        cwd,
        readonly: true,
        allowNonZero: true,
      });
      if (exitCode === 0) templatePath = stdout.trim();
    } catch {
      return '';
    }
  }
  if (!templatePath) return '';

  const safeCwd = getSafeCwd(cwd);
  const absPath = templatePath.startsWith('/')
    ? templatePath
    : templatePath.startsWith('~/')
      ? templatePath
      : `${safeCwd}/${templatePath}`;

  try {
    const { exitCode, output } = await runShellOutput(
      `if [ -f ${shellQuote(absPath)} ]; then cat ${shellQuote(absPath)}; fi`,
      safeCwd,
    );
    if (exitCode !== 0 || !output) return '';
    // Strip comment lines (matching git commit behavior)
    return output
      .split(/\r?\n/)
      .filter((line) => !line.startsWith('#'))
      .join('\n')
      .trim();
  } catch {
    return '';
  }
}
