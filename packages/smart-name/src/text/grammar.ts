// packages/smart-name/src/text/grammar.ts
// Lightweight grammar rules, stopword filtering, light stemming/inflection, and prose keyphrase builder.
// Unicode-safe: never mangles or spell-corrects non-Latin scripts (e.g. Bengali) or code identifiers.

import { formatByCaseStyle, isNonLatinToken, splitWords } from './case';

export const ENGLISH_STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with', 'from',
  'as', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can', 'could', 'may',
  'might', 'must', 'my', 'your', 'our', 'their', 'his', 'her', 'its', 'some',
  'any', 'all', 'this', 'that', 'these', 'those', 'it', 'we', 'you', 'they',
  'he', 'she', 'i', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'where',
  'while', 'about', 'into', 'over', 'after', 'before', 'between', 'under', 'also',
  'just', 'only', 'very', 'more', 'most', 'need', 'needs', 'want', 'please',
  'here', 'there', 'such', 'each', 'every', 'other', 'both', 'no', 'not', 'so',
  'up', 'out', 'down', 'off', 'than', 'too', 'via', 'using', 'used', 'make',
]);

export const TECH_ACRONYMS = new Set([
  'api', 'app', 'auth', 'aws', 'cdn', 'ci', 'cd', 'cli', 'cpu', 'css', 'csv',
  'db', 'dns', 'dom', 'dto', 'env', 'eof', 'erp', 'faq', 'ftp', 'gcp', 'git',
  'gpu', 'gui', 'hcl', 'html', 'http', 'https', 'id', 'ide', 'io', 'ip', 'js',
  'json', 'jwt', 'k8s', 'lan', 'llm', 'lsp', 'md', 'mvc', 'npm', 'oauth', 'orm',
  'os', 'pdf', 'php', 'png', 'pr', 'qa', 'ram', 'rest', 'rpc', 'sdk', 'seo',
  'sql', 'ssh', 'ssl', 'sso', 'svg', 'tcp', 'tls', 'ts', 'tsx', 'jsx', 'ui',
  'uri', 'url', 'utf', 'ux', 'vm', 'vpn', 'vue', 'ws', 'xml', 'yaml', 'yml',
]);

const LEADING_VERBS = new Set([
  'create', 'add', 'build', 'write', 'implement', 'fix', 'update', 'refactor',
  'handle', 'setup', 'configure', 'generate', 'draft', 'prepare', 'explain',
]);

const IRREGULAR_SINGULAR: Record<string, string> = {
  people: 'person',
  children: 'child',
  men: 'man',
  women: 'woman',
  mice: 'mouse',
  indices: 'index',
  matrices: 'matrix',
  entries: 'entry',
  queries: 'query',
  categories: 'category',
  companies: 'company',
  stories: 'story',
  replies: 'reply',
  tasks: 'task',
  users: 'user',
  items: 'item',
  orders: 'order',
  todos: 'todo',
  notes: 'note',
};

const IRREGULAR_PLURAL: Record<string, string> = {
  person: 'people',
  child: 'children',
  man: 'men',
  woman: 'women',
  index: 'indices',
  entry: 'entries',
  category: 'categories',
  company: 'companies',
  story: 'stories',
  query: 'queries',
};

export interface GrammarTransformRow {
  id: string;
  pattern: RegExp;
  transform: (match: RegExpExecArray) => string;
}

const GRAMMAR_RULES: readonly GrammarTransformRow[] = [
  {
    id: 'how-to-guide',
    pattern: /^how\s+to\s+(.{2,60})$/i,
    transform: (m) => `${m[1]!} guide`,
  },
  {
    id: 'doctype-about-phrase',
    pattern: /^(notes?|guide|plan|spec|docs?|summary|report|checklist|draft|proposal|rfc|adr|overview|memo|faq)\s+(?:about|on|for|of|regarding)\s+(.{2,80})$/i,
    transform: (m) => `${m[2]!} ${m[1]!}`,
  },
  {
    id: 'todo-list',
    pattern: /^(?:todo|to-do)\s+(?:list|items?|for)\s+(.{2,60})$/i,
    transform: (m) => `${m[1]!} todo`,
  },
  {
    id: 'meeting-notes',
    pattern: /^meeting\s+notes?\s+(?:for|on|about|with)?\s*(.{2,60})$/i,
    transform: (m) => `${m[1]!} meeting notes`,
  },
];

export function lightStem(word: string): string {
  const lower = word.toLowerCase();
  if (isNonLatinToken(lower) || lower.length <= 3) return lower;
  if (IRREGULAR_SINGULAR[lower]) return IRREGULAR_SINGULAR[lower]!;
  if (lower.endsWith('ies') && lower.length > 4) return `${lower.slice(0, -3)}y`;
  if (lower.endsWith('ing') && lower.length > 5) return lower.slice(0, -3);
  if (lower.endsWith('ed') && lower.length > 4) return lower.slice(0, -2);
  if (lower.endsWith('es') && lower.length > 4 && /(?:sh|ch|x|z|s)es$/.test(lower)) {
    return lower.slice(0, -2);
  }
  if (lower.endsWith('s') && !lower.endsWith('ss') && lower.length > 3) {
    return lower.slice(0, -1);
  }
  return lower;
}

export function singularize(word: string): string {
  const lower = word.toLowerCase();
  if (isNonLatinToken(lower)) return word;
  if (IRREGULAR_SINGULAR[lower]) return IRREGULAR_SINGULAR[lower]!;
  if (lower.endsWith('ies') && lower.length > 4) return `${lower.slice(0, -3)}y`;
  if (lower.endsWith('s') && !lower.endsWith('ss') && lower.length > 3) {
    return lower.slice(0, -1);
  }
  return lower;
}

export function pluralize(word: string): string {
  const lower = word.toLowerCase();
  if (isNonLatinToken(lower)) return word;
  if (IRREGULAR_PLURAL[lower]) return IRREGULAR_PLURAL[lower]!;
  if (lower.endsWith('s') || lower.endsWith('x') || lower.endsWith('z') || lower.endsWith('ch') || lower.endsWith('sh')) {
    return lower.endsWith('s') ? lower : `${lower}es`;
  }
  if (/[bcdfghjklmnpqrstvwxyz]y$/.test(lower)) {
    return `${lower.slice(0, -1)}ies`;
  }
  return `${lower}s`;
}

export function collapseDuplicateWords(words: string[]): string[] {
  const out: string[] = [];
  for (const w of words) {
    const prev = out[out.length - 1];
    if (prev && prev.toLowerCase() === w.toLowerCase()) continue;
    out.push(w);
  }
  return out;
}

/**
 * Extracts a concise, grammar-normalized slug (max 4 words soft cap) from a prose sentence or heading.
 */
export function buildProseSlug(rawInput: string, maxWords = 4): string {
  const firstClause = rawInput
    .replace(/[`*_~#]+/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .split(/[.!?;:\n]/)[0]
    ?.trim() ?? '';

  if (!firstClause) return '';

  let rewritten = firstClause;
  let preservedSuffix: string | null = null;

  for (const rule of GRAMMAR_RULES) {
    const match = rule.pattern.exec(rewritten);
    if (match) {
      rewritten = rule.transform(match).trim();
      const tailWords = rewritten.split(/\s+/);
      if (tailWords.length >= 2) {
        preservedSuffix = tailWords[tailWords.length - 1]!.toLowerCase();
      }
      break;
    }
  }

  const rawWords = splitWords(rewritten);
  const filtered: string[] = [];

  for (let i = 0; i < rawWords.length; i++) {
    const w = rawWords[i]!;
    const lower = w.toLowerCase();
    const isUnicode = isNonLatinToken(w);
    if (!isUnicode && i === 0 && LEADING_VERBS.has(lower) && rawWords.length > 2) {
      continue;
    }
    if (!isUnicode && ENGLISH_STOPWORDS.has(lower)) {
      continue;
    }
    if (!isUnicode && w.length < 2 && !/^\d+$/.test(w)) {
      continue;
    }
    filtered.push(isUnicode ? w : lower);
  }

  const collapsed = collapseDuplicateWords(filtered.length > 0 ? filtered : rawWords.slice(0, maxWords));
  let chosen = collapsed;

  if (collapsed.length > maxWords) {
    if (preservedSuffix && collapsed[collapsed.length - 1]?.toLowerCase() === preservedSuffix) {
      chosen = [...collapsed.slice(0, maxWords - 1), collapsed[collapsed.length - 1]!];
    } else {
      chosen = collapsed.slice(0, maxWords);
    }
  }

  return formatByCaseStyle(chosen.join(' '), 'kebab');
}

/**
 * Simple heading slug keeping Unicode letters intact and collapsing duplicates.
 */
export function buildHeadingSlug(rawHeading: string, maxWords = 6): string {
  const cleaned = rawHeading.replace(/[`*_~]+/g, '').trim();
  if (!cleaned) return '';
  const words = collapseDuplicateWords(splitWords(cleaned)).slice(0, maxWords);
  return formatByCaseStyle(words.join(' '), 'kebab');
}
