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
 * Unsets a git config key safely using POSIX shell quoting.
 */
export async function unsetConfig(
  cwd: string,
  key: string,
  scope: GitConfigScope = 'local',
): Promise<void> {
  try {
    await run(`config --${scope} --unset ${shellQuote(key)}`, cwd, true);
  } catch {
    // key may not exist in scope
  }
}

export interface DetailedGitIdentity {
  name: string;
  email: string;
  scope: 'local' | 'global' | 'none';
  hasLocalOverride: boolean;
  localName: string;
  localEmail: string;
  globalName: string;
  globalEmail: string;
}

/**
 * Resolves `user.name` and `user.email`, checking repo-local config first,
 * then falling back to global git config.
 */
export async function getUserIdentity(
  cwd: string,
): Promise<{ name: string; email: string }> {
  const details = await getDetailedUserIdentity(cwd);
  return { name: details.name, email: details.email };
}

/**
 * Returns full scope breakdown so UI can display whether the active repo
 * inherits global identity or uses a local override.
 */
export async function getDetailedUserIdentity(
  cwd: string,
): Promise<DetailedGitIdentity> {
  const localName = await getConfig(cwd, 'user.name', 'local');
  const localEmail = await getConfig(cwd, 'user.email', 'local');
  const globalName = await getConfig(cwd, 'user.name', 'global');
  const globalEmail = await getConfig(cwd, 'user.email', 'global');
  const hasLocalOverride = Boolean(localName || localEmail);
  const name = localName || globalName || (await getConfig(cwd, 'user.name'));
  const email = localEmail || globalEmail || (await getConfig(cwd, 'user.email'));
  const scope: DetailedGitIdentity['scope'] = hasLocalOverride
    ? 'local'
    : (globalName || globalEmail || name || email)
      ? 'global'
      : 'none';
  return {
    name,
    email,
    scope,
    hasLocalOverride,
    localName,
    localEmail,
    globalName,
    globalEmail,
  };
}
