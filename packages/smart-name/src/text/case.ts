// packages/smart-name/src/text/case.ts
// Unicode-safe word splitting, case style formatting, and filename case classification.

import type { CaseStyle } from '../types';

const NON_WORD_UNICODE_RE = /[^\p{L}\p{M}\p{N}]+/gu;
const HAS_NON_ASCII_LETTER_RE = /[^\x00-\x7F]/;

export function splitWords(raw: string): string[] {
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(NON_WORD_UNICODE_RE, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function formatByCaseStyle(rawName: string, style: CaseStyle): string {
  const clean = rawName.trim();
  if (!clean || style === 'raw') return clean;

  const words = splitWords(clean);
  if (words.length === 0) return clean;

  const hasUnicode = HAS_NON_ASCII_LETTER_RE.test(clean);

  switch (style) {
    case 'pascal':
      if (hasUnicode) return words.join('');
      return words
        .map((w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase())
        .join('');
    case 'camel':
      if (hasUnicode) return words.join('');
      return words
        .map((w, idx) =>
          idx === 0
            ? w.toLowerCase()
            : w[0]!.toUpperCase() + w.slice(1).toLowerCase(),
        )
        .join('');
    case 'snake':
      return words.map((w) => (hasUnicode ? w : w.toLowerCase())).join('_');
    case 'kebab':
      return words.map((w) => (hasUnicode ? w : w.toLowerCase())).join('-');
    case 'lower':
      return words.map((w) => (hasUnicode ? w : w.toLowerCase())).join('');
    default:
      return clean;
  }
}

export function classifyFileNameCase(stem: string): CaseStyle | null {
  if (!stem || stem.startsWith('.')) return null;
  if (stem.includes('-')) return 'kebab';
  if (stem.includes('_')) return 'snake';
  if (/^[A-Z][A-Za-z0-9]*$/.test(stem)) return 'pascal';
  if (/^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/.test(stem)) return 'camel';
  if (/^[a-z0-9]+$/.test(stem)) return 'lower';
  return null;
}

export function isNonLatinToken(token: string): boolean {
  return /[^\x00-\x7F]/.test(token);
}
