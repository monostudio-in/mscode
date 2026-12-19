// packages/smart-name/src/naming/topicTerms.ts
// Pure TypeScript weighted topic-term & bigram extractor (§D).
// Token weights: heading x4, declared symbol x3, comment x2, prose/string x1, import x0.

import { splitWords } from '../text/case';
import { ENGLISH_STOPWORDS, lightStem, TECH_ACRONYMS } from '../text/grammar';
import type { ExtractedSymbolsResult, TopicTerm } from '../types';
import { THRESHOLDS } from '../weights';

const GENERIC_CODE_WORDS = new Set([
  'get', 'set', 'data', 'value', 'values', 'item', 'items', 'list', 'result',
  'results', 'error', 'errors', 'index', 'temp', 'tmp', 'util', 'utils',
  'helper', 'helpers', 'main', 'test', 'tests', 'const', 'let', 'var',
  'function', 'class', 'interface', 'type', 'enum', 'return', 'export',
  'import', 'default', 'async', 'await', 'void', 'string', 'number', 'bool',
  'boolean', 'null', 'undefined', 'true', 'false', 'public', 'private',
  'protected', 'static', 'final', 'abstract', 'extends', 'implements',
  'override', 'props', 'state', 'self', 'this', 'super', 'new', 'for',
  'while', 'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally',
  'throw', 'def', 'func', 'pub', 'impl', 'struct', 'record', 'package',
  'using', 'namespace', 'print', 'println', 'console', 'log', 'div', 'span',
  'button', 'input', 'form', 'header', 'footer', 'section', 'label', 'text',
  'title', 'name', 'key', 'val', 'arg', 'args', 'param', 'params', 'obj',
  'map', 'array', 'set', 'count', 'size', 'len', 'length', 'code', 'todo',
  'note', 'notes', 'file', 'path', 'line', 'lines', 'example', 'demo',
]);

const IMPORT_LINE_RE = /^\s*(?:import|from\s+[\w.]+\s+import|using|#include)\b/;
const HEADING_LINE_RE = /^\s*#{1,6}\s+(.+)$/;
const COMMENT_LINE_RE = /^\s*(?:\/\/+|\/\*+|\*+|#+|--+)\s*(.+)$/;
const CAMEL_IDENT_RE = /\b([A-Z][a-z]+[A-Z][A-Za-z0-9]*)\b/g;

function isKeepableWord(word: string): boolean {
  const lower = word.toLowerCase();
  if (lower.length < 3 && !TECH_ACRONYMS.has(lower)) return false;
  if (ENGLISH_STOPWORDS.has(lower)) return false;
  if (GENERIC_CODE_WORDS.has(lower)) return false;
  if (/^\d+$/.test(lower)) return false;
  return true;
}

/**
 * Extracts dominant topic terms (including repeated CamelCase identifiers in comments)
 * within a bounded 16 KB sample.
 */
export function extractTopicTerms(
  rawSample: string,
  symbols: ExtractedSymbolsResult,
  options?: { isDocument?: boolean },
): TopicTerm[] {
  if (!rawSample) return [];
  const sample = rawSample.slice(0, THRESHOLDS.maxTopicSampleBytes);
  const lines = sample.split('\n');

  const unigramStats = new Map<string, { score: number; count: number; display: string }>();
  const bigramStats = new Map<string, { score: number; count: number; display: string }>();
  const phraseStats = new Map<string, { score: number; count: number; display: string }>();
  let totalWeight = 0;

  const addWord = (raw: string, weight: number) => {
    const stem = lightStem(raw);
    if (!isKeepableWord(stem) && !isKeepableWord(raw)) return;
    totalWeight += weight;
    const prev = unigramStats.get(stem);
    if (prev) {
      prev.score += weight;
      prev.count += 1;
    } else {
      unigramStats.set(stem, { score: weight, count: 1, display: raw.toLowerCase() });
    }
  };

  const addPhrase = (raw: string, weight: number) => {
    const key = raw.toLowerCase();
    const prev = phraseStats.get(key);
    if (prev) {
      prev.score += weight;
      prev.count += 1;
    } else {
      phraseStats.set(key, { score: weight, count: 1, display: raw });
    }
  };

  for (const sym of symbols.all.slice(0, 6)) {
    const words = splitWords(sym.name).filter(isKeepableWord);
    for (const w of words) addWord(w, 3);
    if (words.length >= 2) addPhrase(sym.name, 3);
  }

  for (const line of lines) {
    if (IMPORT_LINE_RE.test(line)) continue;

    let weight = 1;
    let text = line;
    const headingMatch = HEADING_LINE_RE.exec(line);
    if (headingMatch?.[1]) {
      weight = 4;
      text = headingMatch[1];
    } else {
      const commentMatch = COMMENT_LINE_RE.exec(line);
      if (commentMatch?.[1]) {
        weight = 2;
        text = commentMatch[1];
      }
    }

    // Track repeated CamelCase compound identifiers (e.g. `TokenStore` x5 in comments)
    CAMEL_IDENT_RE.lastIndex = 0;
    let cm: RegExpExecArray | null;
    while ((cm = CAMEL_IDENT_RE.exec(text)) !== null) {
      const ident = cm[1]!;
      const parts = splitWords(ident).filter(isKeepableWord);
      if (parts.length >= 2) {
        addPhrase(ident, weight);
      }
    }

    const words = splitWords(text).filter(isKeepableWord);
    for (let i = 0; i < words.length; i++) {
      addWord(words[i]!, weight);
      if (i + 1 < words.length) {
        const a = lightStem(words[i]!);
        const b = lightStem(words[i + 1]!);
        if (a !== b) {
          const key = `${a} ${b}`;
          const prev = bigramStats.get(key);
          if (prev) {
            prev.score += weight;
            prev.count += 1;
          } else {
            bigramStats.set(key, {
              score: weight,
              count: 1,
              display: `${words[i]!.toLowerCase()}-${words[i + 1]!.toLowerCase()}`,
            });
          }
        }
      }
    }
  }

  const results: TopicTerm[] = [];

  // Repeated CamelCase compound identifiers (e.g. `TokenStore` x5)
  for (const [key, st] of phraseStats.entries()) {
    if (st.count >= THRESHOLDS.topicMinCount) {
      const share = totalWeight > 0 ? st.score / totalWeight : 0;
      results.push({
        term: key,
        display: st.display,
        count: st.count,
        score: st.score,
        share,
        isBigram: true,
      });
    }
  }

  // Repeated meaningful bigrams (e.g. `token store`)
  for (const [key, st] of bigramStats.entries()) {
    if (st.count >= THRESHOLDS.topicBigramMinCount) {
      const share = totalWeight > 0 ? st.score / totalWeight : 0;
      results.push({
        term: key,
        display: st.display,
        count: st.count,
        score: st.score,
        share,
        isBigram: true,
      });
    }
  }

  const sortedUni = Array.from(unigramStats.entries()).sort((a, b) => b[1].score - a[1].score);
  if (sortedUni.length > 0) {
    const [topKey, top] = sortedUni[0]!;
    const secondScore = sortedUni[1]?.[1].score ?? 0;
    const share = totalWeight > 0 ? top.score / totalWeight : 0;
    const dominantEnough =
      top.count >= THRESHOLDS.topicMinCount &&
      (share >= THRESHOLDS.topicMinShare || Boolean(options?.isDocument)) &&
      (secondScore === 0 || top.score / secondScore >= THRESHOLDS.topicMinDominanceRatio);

    if (dominantEnough) {
      results.push({
        term: topKey,
        display: top.display,
        count: top.count,
        score: top.score,
        share,
        isBigram: false,
      });
    }
  }

  return results
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.count - a.count;
    })
    .slice(0, 4);
}
