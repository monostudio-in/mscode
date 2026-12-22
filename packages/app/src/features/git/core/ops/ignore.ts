// src/features/git/core/ops/ignore.ts
// Helpers for building `.gitignore` patterns (file / extension / folder),
// appending them safely, and optionally untracking via `git rm --cached`.

import { getSafeCwd, shellQuote, validateRepoPath } from '../exec/env';
import { git } from '../exec/gitCommand';
import { runShellOutput } from '../exec/shell';

export type IgnoreMode = 'file' | 'extension' | 'folder';

export function buildIgnorePattern(cwd: string, filePath: string, mode: IgnoreMode): string {
  const rel = validateRepoPath(cwd, filePath).replace(/^\/+/, '').replace(/\/+$/, '');
  if (!rel || rel === '.') return '';

  if (mode === 'file') {
    return rel;
  }

  if (mode === 'folder') {
    const idx = rel.lastIndexOf('/');
    const dir = idx > 0 ? rel.slice(0, idx) : rel;
    return `${dir}/`;
  }

  // extension mode
  const base = rel.split('/').pop() || rel;
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) {
    return rel;
  }
  const ext = base.slice(dotIdx + 1);
  return `*.${ext}`;
}

/** Appends `pattern` to `<cwd>/.gitignore` if not already present (idempotent). */
export async function appendToGitignore(cwd: string, pattern: string): Promise<{ added: boolean; pattern: string }> {
  const cleanPattern = pattern.trim();
  if (!cleanPattern || cleanPattern.includes('\n') || cleanPattern.includes('\r')) {
    throw new Error('Invalid .gitignore pattern.');
  }

  const safeCwd = getSafeCwd(cwd);
  const ignoreFile = `${safeCwd}/.gitignore`;
  const qFile = shellQuote(ignoreFile);
  const qPat = shellQuote(cleanPattern);

  const script = [
    `if [ -f ${qFile} ] && grep -Fxq ${qPat} ${qFile}; then`,
    `  echo "EXISTS"`,
    `else`,
    `  if [ -f ${qFile} ] && [ -s ${qFile} ] && [ "$(tail -c1 ${qFile} | wc -l)" -eq 0 ]; then`,
    `    printf '\\n' >> ${qFile}`,
    `  fi`,
    `  printf '%s\\n' ${qPat} >> ${qFile}`,
    `  echo "ADDED"`,
    `fi`,
  ].join('\n');

  const { exitCode, output } = await runShellOutput(script, safeCwd);
  if (exitCode !== 0) {
    throw new Error(`Could not update .gitignore: ${output || 'write failed'}`);
  }
  return { added: output.includes('ADDED'), pattern: cleanPattern };
}

/** Untracks a file from the index without deleting it from disk (`git rm --cached`). */
export async function untrackCached(cwd: string, filePath: string): Promise<void> {
  const rel = validateRepoPath(cwd, filePath);
  await git(['rm', '--cached', '--', rel], { cwd, visible: true });
}
