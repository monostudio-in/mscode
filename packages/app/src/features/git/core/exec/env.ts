// src/features/git/core/exec/env.ts
// Safe POSIX shell quoting, non-interactive Git env defaults, secret redaction,
// and repo path / ref validation helpers.

export const NON_INTERACTIVE_GIT_ENV: Readonly<Record<string, string>> = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_EDITOR: 'true',
  GIT_SEQUENCE_EDITOR: 'true',
  LC_ALL: 'C',
  GCM_INTERACTIVE: 'never',
};

export const READ_ONLY_GIT_ENV: Readonly<Record<string, string>> = {
  ...NON_INTERACTIVE_GIT_ENV,
  GIT_OPTIONAL_LOCKS: '0',
};

/**
 * Single-quote wraps an argument safely for POSIX shells (`sh -c`).
 * Prevents command substitution (`$(...)`), backtick expansion, globbing, and word splitting.
 */
export function shellQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** Normalizes `/sdcard` aliases to Android canonical `/storage/emulated/0`. */
export function getSafeCwd(cwd: string): string {
  if (!cwd) return '/';
  return cwd.startsWith('/storage/emulated/0')
    ? cwd
    : cwd.replace('/sdcard', '/storage/emulated/0');
}

/** Computes a repo-relative path from an absolute path inside `cwd`. */
export function getRelativePath(cwd: string, fullPath: string): string {
  const cleanCwd = cwd.replace(/\/+$/, '');
  const cleanFull = fullPath.replace(/\\/g, '/');
  if (cleanFull.startsWith(`${cleanCwd}/`)) {
    return cleanFull.slice(cleanCwd.length + 1);
  }
  if (cleanFull === cleanCwd) return '.';
  return cleanFull;
}

/**
 * Validates that a relative or absolute path stays strictly within the repo root
 * (blocks `..` traversal escapes and NUL bytes).
 */
export function validateRepoPath(cwd: string, rawPath: string): string {
  if (!rawPath || rawPath.includes('\0')) {
    throw new Error('Invalid path: empty or contains NUL byte.');
  }
  const normalized = rawPath.replace(/\\/g, '/');
  const rel = getRelativePath(cwd, normalized).replace(/^\/+/, '');
  const segments = rel.split('/');
  let depth = 0;
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      depth -= 1;
      if (depth < 0) {
        throw new Error(`Invalid path outside repository root: ${rawPath}`);
      }
    } else {
      depth += 1;
    }
  }
  return rel;
}

const INVALID_REF_CHARS_RE = /[\s~^:?*[\\]/;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates a git ref / branch / tag / commit-ish name before passing as an argv item.
 * Rejects leading `-` (option injection), `..` / `@{` syntax, and control characters.
 */
export function validateGitRef(ref: string): string {
  const trimmed = String(ref ?? '').trim();
  if (!trimmed) throw new Error('Invalid git ref: empty.');
  if (trimmed.startsWith('-')) {
    throw new Error(`Invalid git ref: cannot start with '-' (${trimmed}).`);
  }
  if (
    trimmed.includes('..') ||
    trimmed.includes('@{') ||
    trimmed.endsWith('.') ||
    trimmed.endsWith('.lock') ||
    trimmed.includes('//') ||
    INVALID_REF_CHARS_RE.test(trimmed) ||
    hasControlChar(trimmed)
  ) {
    throw new Error(`Invalid git ref: ${trimmed}`);
  }
  return trimmed;
}

/** Redacts HTTP Authorization headers, Basic tokens, GitHub PATs, and URL passwords. */
export function redactSecrets(input: string): string {
  if (!input) return input;
  return input
    .replace(/Authorization:\s*Basic\s+[A-Za-z0-9+/=_-]+/gi, 'Authorization: Basic [REDACTED]')
    .replace(/Authorization:\s*Bearer\s+[A-Za-z0-9._-]+/gi, 'Authorization: Bearer [REDACTED]')
    .replace(/\b(ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]+\b/g, '$1_[REDACTED]')
    .replace(/(https?:\/\/[^/\s:@]+:)[^@\s/]+(@)/gi, '$1[REDACTED]$2');
}

/** Builds a POSIX shell env prefix string (`GIT_EDITOR='true' ...`). */
export function buildEnvPrefix(env: Record<string, string>): string {
  const entries = Object.entries(env);
  if (entries.length === 0) return '';
  return entries.map(([k, v]) => `${k}=${shellQuote(v)}`).join(' ') + ' ';
}
