// Secret and API key redaction utility for logs, URLs, and tool outputs.

const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[a-zA-Z0-9_-]{16,}\b/g,
  /\bsk-ant-[a-zA-Z0-9_-]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\btvly-[a-zA-Z0-9_-]{12,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi,
  /((?:[?&]|\b)(?:api_?key|key|token|access_token|secret)=)[^&#\s]+/gi,
];

export function redactSecrets(input: string, enabled = true): string {
  if (!enabled || !input) return input;
  let out = input;
  for (const pat of SECRET_PATTERNS) {
    out = out.replace(pat, (match, ...args) => {
      const prefix = typeof args[0] === 'string' ? args[0] : undefined;
      if (prefix) return `${prefix}[REDACTED]`;
      if (/^bearer\s+/i.test(match)) return 'Bearer [REDACTED]';
      return '[REDACTED]';
    });
  }
  return out;
}
