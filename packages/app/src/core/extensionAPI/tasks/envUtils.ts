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
