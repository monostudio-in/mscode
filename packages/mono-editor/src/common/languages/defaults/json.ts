import { createRegexTokensProvider } from '../tokenization/createRegexTokensProvider';
import type { MonoTokensProvider } from '../tokenization/TokensProvider';

/**
 * JSON / JSONC tokenizer.
 * Comments are included because both languages share a config that allows
 * `//` and block comments (settings, launch.json, tsconfig, .jsonc).
 * Comment rules run first; string rules still win on `"` so `//` inside
 * a string is not treated as a comment. Block comments use state 1 so they
 * survive line breaks.
 */
export function createJsonTokensProvider(languageId = 'json'): MonoTokensProvider {
  return createRegexTokensProvider({
    languageId,
    keywords: ['true', 'false', 'null'],
    keywordType: 'constant',
    rules: [
      // Unclosed block comment continued from the previous line
      { pattern: /[\s\S]*?\*\//, type: 'comment', whenState: 1, nextState: 0 },
      { pattern: /[\s\S]+/, type: 'comment', whenState: 1, nextState: 1 },
      { pattern: /\/\/.*/, type: 'comment' },
      { pattern: /\/\*[\s\S]*?\*\//, type: 'comment' },
      { pattern: /\/\*[\s\S]*/, type: 'comment', nextState: 1 },
      { pattern: /"(?:\\.|[^"\\])*"(?=\s*:)/, type: 'property' },
      { pattern: /"(?:\\.|[^"\\])*"/, type: 'string' },
      { pattern: /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/, type: 'number' },
      { pattern: /[{}\[\]:,]/, type: 'punctuation' },
    ],
  });
}
