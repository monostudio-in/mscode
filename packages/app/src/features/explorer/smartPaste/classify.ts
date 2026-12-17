// src/features/explorer/smartPaste/classify.ts
// Positive filename-first classifier respecting user `\n` + coding-symbol rules
// while properly allowing Next.js `[id].tsx`, `(auth)/login.tsx`, `Bob's notes.md`, etc.

import type { ClassifyResult } from './types';
import { THRESHOLDS } from './weights';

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

// Characters/operators that unequivocally mark code rather than a filename
const HARD_CODE_CHARS_RE = /[;{}<>|=]|=>|->|::|\/\/|\/\*/;

// `[1, 2]`, `arr[0] = 1`, `[ "a" ]` — array syntax with interior spaces/commas/quotes/colons (excluding `[id].tsx`, `[...slug].tsx`)
const CODE_BRACKET_RE = /\[[^\]]*[\s,='"`:;][^\]]*\]/;

// Colon followed by whitespace or EOL (`key: value`, `def f():`) excluding Windows `C:\...`
const COLON_SYNTAX_RE = /:(?:\s|$)/;

// Statements starting with language keywords followed by whitespace (e.g., `import React`, `export default`, `x = 1`)
const KEYWORD_STATEMENT_RE =
  /^(?:import|export|from|const|let|var|function|class|interface|type|enum|struct|impl|def|fn|pub|package|using|namespace|return|throw|await|async|public|private|protected|void|select|insert|update|delete|create|echo|print)\b\s+/i;

// Function call pattern like `foo()` or `foo.bar()` at end
const CALL_EXPR_RE = /\w\([^)]*\)\s*$/;

// Positive filename / relative path pattern: letters/digits/spaces/route brackets/parens/common punctuation ending in `.ext`
const POSITIVE_FILE_EXT_PATH_RE =
  /^(?:[a-zA-Z0-9_.\-@[\]()'$+&#!~ ]+[\\/])*[a-zA-Z0-9_.\-@[\]()'$+&#!~ ]+\.[a-zA-Z0-9]{1,10}$/;

export function isKnownExtensionlessName(candidate: string): boolean {
  const leaf = candidate.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? candidate;
  const lower = leaf.toLowerCase();
  if (KNOWN_EXTENSIONLESS_FILENAMES.has(lower)) return true;
  if (lower.startsWith('.env.') && lower.length > 5 && !/\s/.test(lower)) return true;
  return false;
}

/**
 * Classifies preprocessed clipboard text into `filename` (never push) vs `content` (pushable).
 */
export function classifyClipboardText(
  normalizedText: string,
  wasFenced = false,
): ClassifyResult {
  const trimmed = (normalizedText ?? '').trim();
  if (!trimmed) {
    return { kind: 'filename', reason: 'empty' };
  }

  // Anything extracted from a code fence is unambiguously content
  if (wasFenced) {
    return { kind: 'content', reason: 'newline' };
  }

  // 1. Multi-line text always counts as content
  if (trimmed.includes('\n')) {
    return { kind: 'content', reason: 'newline' };
  }

  // 2. Hard coding symbols or array-expression / key-colon / statement / call syntax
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

  // 3. Positive filename check (handles `[id].tsx`, `[...slug].tsx`, `(auth)/login.tsx`, `Bob's notes.md`, `my file (1).txt`, `a+b.js`, `$id.php`)
  if (trimmed.length <= THRESHOLDS.maxFilenameLength) {
    if (isKnownExtensionlessName(trimmed)) {
      return { kind: 'filename', reason: 'known-filename' };
    }
    // Reject trailing dots like `foo.` or pure ellipses `...` unless real `.ext`
    if (POSITIVE_FILE_EXT_PATH_RE.test(trimmed) && !/\.\.\.\s*$/.test(trimmed)) {
      return { kind: 'filename', reason: 'filename-pattern' };
    }
  }

  // 4. Ambiguous single-line fallback checks (`"a":1` quotes, backticks, etc.)
  if (/[`"()?]/.test(trimmed)) {
    return { kind: 'content', reason: 'coding-symbol' };
  }

  return { kind: 'filename', reason: 'filename-pattern' };
}
