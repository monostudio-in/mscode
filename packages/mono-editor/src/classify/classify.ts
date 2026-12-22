// packages/smart-name/src/classify/classify.ts
// Positive filename-first classifier that rejects prose sentences (B3)
// while preserving valid filenames like `[id].tsx`, `(auth)/login.tsx`, `Bob's notes.md`, `my file (1).txt`.

import type { ClassifyResult } from '../types';
import { THRESHOLDS } from '../weights';

const KNOWN_EXTENSIONLESS_FILENAMES = new Set([
  'dockerfile',
  'makefile',
  'gnumakefile',
  'cmakelists.txt',
  'license',
  'licence',
  'readme',
  'changelog',
  'procfile',
  'gemfile',
  'rakefile',
  'podfile',
  'fastfile',
  'vagrantfile',
  'brewfile',
  '.gitignore',
  '.gitattributes',
  '.gitmodules',
  '.dockerignore',
  '.npmignore',
  '.eslintignore',
  '.prettierignore',
  '.editorconfig',
  '.npmrc',
  '.yarnrc',
  '.babelrc',
  '.eslintrc',
  '.prettierrc',
  '.env',
  '.env.local',
  '.env.example',
  '.env.development',
  '.env.production',
]);

const HARD_CODE_CHARS_RE = /[;{}<>|=]|=>|->|::|\/\/|\/\*/;
const CODE_BRACKET_RE = /\[[^\]]*[\s,='"`:;][^\]]*\]/;
const COLON_SYNTAX_RE = /:(?:\s|$)/;
const KEYWORD_STATEMENT_RE =
  /^(?:import|export|from|const|let|var|function|class|interface|type|enum|struct|impl|def|fn|pub|package|using|namespace|return|throw|await|async|public|private|protected|void|select|insert|update|delete|create|echo|print)\b\s+/i;
const CALL_EXPR_RE = /\w\([^)]*\)\s*$/;
const INTERNAL_SENTENCE_PUNCT_RE = /[.,?!]\s+\S/;
const POSITIVE_FILE_EXT_PATH_RE =
  /^(?:[a-zA-Z0-9_.\-@[\]()'$+&#!~ ]+[\\/])*[a-zA-Z0-9_.\-@[\]()'$+&#!~ ]+\.[a-zA-Z0-9]{1,10}$/;

export function isKnownExtensionlessName(candidate: string): boolean {
  const leaf = candidate.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? candidate;
  const lower = leaf.toLowerCase();
  if (KNOWN_EXTENSIONLESS_FILENAMES.has(lower)) return true;
  if (lower.startsWith('.env.') && lower.length > 5 && !/\s/.test(lower)) return true;
  return false;
}

function looksLikeProseSentence(trimmed: string, hasValidExt: boolean): boolean {
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length >= THRESHOLDS.proseRejectMinTokens && INTERNAL_SENTENCE_PUNCT_RE.test(trimmed)) {
    return true;
  }
  if (!hasValidExt && tokens.length >= THRESHOLDS.proseRejectSentenceWords) {
    return true;
  }
  if (trimmed.length > THRESHOLDS.proseRejectMaxLength && (tokens.length >= 2 || INTERNAL_SENTENCE_PUNCT_RE.test(trimmed))) {
    return true;
  }
  return false;
}

/**
 * Classifies preprocessed clipboard text into `filename` (never push) vs `content` (pushable).
 */
export function classifyClipboardText(
  normalizedText: string,
  wasFenced = false,
): ClassifyResult {
  if (!normalizedText) {
    return { kind: 'filename', reason: 'empty' };
  }

  if (wasFenced) {
    return { kind: 'content', reason: 'newline' };
  }

  // Fast path: avoid copying multi-megabyte strings via .trim() when a newline exists
  if (normalizedText.length > THRESHOLDS.maxFilenameLength && normalizedText.includes('\n')) {
    return { kind: 'content', reason: 'newline' };
  }

  const trimmed = normalizedText.trim();
  if (!trimmed) {
    return { kind: 'filename', reason: 'empty' };
  }

  if (trimmed.includes('\n')) {
    return { kind: 'content', reason: 'newline' };
  }

  if (
    HARD_CODE_CHARS_RE.test(trimmed) ||
    CODE_BRACKET_RE.test(trimmed) ||
    (COLON_SYNTAX_RE.test(trimmed) && !/^[a-zA-Z]:[\\/]/.test(trimmed)) ||
    CALL_EXPR_RE.test(trimmed) ||
    KEYWORD_STATEMENT_RE.test(trimmed)
  ) {
    return {
      kind: 'content',
      reason: KEYWORD_STATEMENT_RE.test(trimmed) ? 'keyword-statement' : 'coding-symbol',
    };
  }

  const hasValidExt =
    trimmed.length <= THRESHOLDS.maxFilenameLength &&
    POSITIVE_FILE_EXT_PATH_RE.test(trimmed) &&
    !/\.\.\.\s*$/.test(trimmed);

  // Reject single-line natural-language sentences (B3)
  if (looksLikeProseSentence(trimmed, hasValidExt)) {
    return { kind: 'content', reason: 'prose-sentence' };
  }

  if (trimmed.length <= THRESHOLDS.maxFilenameLength) {
    if (isKnownExtensionlessName(trimmed)) {
      return { kind: 'filename', reason: 'known-filename' };
    }
    if (hasValidExt) {
      return { kind: 'filename', reason: 'filename-pattern' };
    }
  }

  if (/[`"()?]/.test(trimmed)) {
    return { kind: 'content', reason: 'coding-symbol' };
  }

  return { kind: 'filename', reason: 'filename-pattern' };
}
