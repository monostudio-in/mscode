// src/core/processes/secretMasker.ts
// Masks sensitive environment variable values & token patterns in logs, UI, and restart records.

const SECRET_KEY_PATTERN =
  /(?:_TOKEN|_KEY|_SECRET|_PASSWORD|_PASS|_AUTH|^TOKEN$|^SECRET$|^PASSWORD$|^AUTHORIZATION$|^BEARER$|^NPM_TOKEN$|^GH_TOKEN$|^GITHUB_TOKEN$|^API_KEY$)/i;

const SECRET_VALUE_INLINE_PATTERNS: RegExp[] = [
  // Bearer tokens
  /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
  // GitHub / GitLab / OpenAI / Anthropic / npm / AWS prefixes
  /\b(gh[pousr]_[A-Za-z0-9]{10,})/g,
  /\b(glpat-[A-Za-z0-9\-_]{10,})/g,
  /\b(sk-[A-Za-z0-9\-_]{16,})/g,
  /\b(npm_[A-Za-z0-9]{10,})/g,
  /\b(AKIA[0-9A-Z]{16})/g,
];

const ENV_ASSIGNMENT_PATTERN = /\b([A-Za-z_][A-Za-z0-9_]*)=([^\s"']+|"[^"]*"|'[^']*')/g;

export function isSecretEnvKey(key: string): boolean {
  return SECRET_KEY_PATTERN.test(key.trim());
}

/**
 * Filter an env object so only non-secret keys remain stored in restart-store & UI payloads.
 */
export function filterNonSecretEnv(
  env?: Record<string, string> | null,
): Record<string, string> {
  if (!env || typeof env !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (!k || isSecretEnvKey(k)) continue;
    out[k] = typeof v === 'string' ? v : String(v ?? '');
  }
  return out;
}

/**
 * Mask secret values inside env maps (e.g. for display or sanitized inspection).
 */
export function maskEnvRecord(
  env?: Record<string, string> | null,
): Record<string, string> {
  if (!env || typeof env !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    out[k] = isSecretEnvKey(k) ? '••••••' : maskSecretsInText(String(v ?? ''));
  }
  return out;
}

/**
 * Redacts secret tokens & sensitive ENV=value assignments inside arbitrary log text or commands.
 */
export function maskSecretsInText(
  text: string,
  knownSecretValues?: Iterable<string>,
): string {
  if (!text) return '';
  let masked = text;

  // Mask ENV_KEY=secret occurrences
  masked = masked.replace(ENV_ASSIGNMENT_PATTERN, (full, key: string) => {
    if (isSecretEnvKey(key)) {
      return `${key}=••••••`;
    }
    return full;
  });

  // Mask Bearer prefix tokens separately to preserve "Bearer "
  masked = masked.replace(SECRET_VALUE_INLINE_PATTERNS[0]!, '$1••••••');

  // Mask known token formats
  for (let i = 1; i < SECRET_VALUE_INLINE_PATTERNS.length; i++) {
    masked = masked.replace(SECRET_VALUE_INLINE_PATTERNS[i]!, '••••••');
  }

  // Mask explicit non-empty secret values passed from spawn env
  if (knownSecretValues) {
    for (const secret of knownSecretValues) {
      if (secret && secret.length >= 6) {
        masked = masked.split(secret).join('••••••');
      }
    }
  }

  return masked;
}
