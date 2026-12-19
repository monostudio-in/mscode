// src/core/extensionAPI/tasks/envUtils.ts

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * POSIX single-quote escaping: wraps value in single quotes and escapes internal single quotes.
 * Strips NUL bytes to avoid truncation attacks.
 */
export function posixShellQuote(value: string): string {
  const safe = String(value).replace(/\0/g, '');
  return `'${safe.replace(/'/g, `'\\''`)}'`;
}

/**
 * Validates environment variable names and serializes them into safe POSIX `export KEY='VALUE'; `
 * statements prepended to shell task commands. Throws if any variable name is unsafe.
 */
export function buildEnvExportPrefix(env?: Record<string, string>): string {
  if (!env || typeof env !== 'object') return '';
  const parts: string[] = [];
  for (const [key, val] of Object.entries(env)) {
    if (!ENV_KEY_PATTERN.test(key)) {
      throw new Error(`Invalid environment variable name: "${key}"`);
    }
    if (val === undefined || val === null) continue;
    parts.push(`export ${key}=${posixShellQuote(String(val))};`);
  }
  return parts.length > 0 ? `${parts.join(' ')} ` : '';
}

const ANDROID_SHARED_STORAGE_RE = /^\/(?:storage(?:\/|$)|sdcard(?:\/|$)|mnt\/(?:user|runtime|media_rw)(?:\/|$))/;
const EXPLICIT_BIN_LINKS_RE = /(?:--no-bin-links|--bin-links|npm_config_bin_links)/i;

/**
 * Android shared storage (`/storage/emulated/<n>` / `/sdcard`) uses FUSE/FAT semantics
 * that forbid POSIX symlinks, causing `npm install` to fail with `EACCES: symlink`.
 */
export function isAndroidSharedStoragePath(cwd: string): boolean {
  const normalized = String(cwd || '').trim().replace(/\\/g, '/');
  return ANDROID_SHARED_STORAGE_RE.test(normalized);
}

/**
 * Merges `npm_config_bin_links=false` when running under Android shared storage,
 * unless the caller already specified it in `env` or the command string.
 */
export function withAndroidSharedStorageNpmEnv(
  cwd: string,
  cmd: string,
  env?: Record<string, string>,
): Record<string, string> | undefined {
  if (!isAndroidSharedStoragePath(cwd)) return env;
  if (env && Object.prototype.hasOwnProperty.call(env, 'npm_config_bin_links')) return env;
  if (EXPLICIT_BIN_LINKS_RE.test(String(cmd || ''))) return env;
  return { ...(env || {}), npm_config_bin_links: 'false' };
}

