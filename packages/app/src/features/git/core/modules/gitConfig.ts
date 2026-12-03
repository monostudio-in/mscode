// src/features/git/core/modules/gitConfig.ts

import { run, shellQuote } from './gitRunner';

export type GitConfigScope = 'local' | 'global';

/**
 * Reads a git config value (`local`, `global`, or effective resolved order when scope is omitted).
 * Returns an empty string if the key is not set.
 */
export async function getConfig(
  cwd: string,
  key: string,
  scope?: GitConfigScope,
): Promise<string> {
  const scopeFlag = scope ? `--${scope} ` : '';
  try {
    const out = await run(`config ${scopeFlag}--get ${shellQuote(key)}`, cwd, true);
    return out.trim();
  } catch {
    return '';
  }
}

/**
 * Writes a git config key safely using POSIX shell quoting.
 */
export async function setConfig(
  cwd: string,
  key: string,
  value: string,
  scope: GitConfigScope = 'global',
): Promise<void> {
  await run(`config --${scope} ${shellQuote(key)} ${shellQuote(value)}`, cwd, true);
}

/**
 * Resolves `user.name` and `user.email`, checking repo-local config first,
 * then falling back to global git config.
 */
export async function getUserIdentity(
  cwd: string,
): Promise<{ name: string; email: string }> {
  const localName = await getConfig(cwd, 'user.name', 'local');
  const localEmail = await getConfig(cwd, 'user.email', 'local');
  const name = localName || (await getConfig(cwd, 'user.name', 'global')) || (await getConfig(cwd, 'user.name'));
  const email = localEmail || (await getConfig(cwd, 'user.email', 'global')) || (await getConfig(cwd, 'user.email'));
  return { name, email };
}
