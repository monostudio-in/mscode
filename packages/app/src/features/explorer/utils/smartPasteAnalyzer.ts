// src/features/explorer/utils/smartPasteAnalyzer.ts
// Offline clipboard filename & language detection engine for Explorer New File.
// Includes an extensible optional provider hook interface for future centralized AI providers.

import { Capacitor } from '@capacitor/core';
import type { ExplorerSuggestionItem } from './explorerInputSuggestions';

export type SmartPasteReason =
  | 'filename'
  | 'header-path'
  | 'html-entry'
  | 'dart-main'
  | 'main-entry'
  | 'title'
  | 'class'
  | 'function'
  | 'repeated'
  | 'language-default';

export interface SmartPasteCandidate {
  name: string;
  reason: SmartPasteReason;
  detail: string;
  score: number;
}

export interface SmartPasteAnalysis {
  /**
   * True ONLY when the pasted text contains newlines or coding symbols/syntax
   * (so it represents file content rather than just a pasted filename/path).
   */
  isPushableContent: boolean;
  detectedLanguage: string | null;
  detectedExtension: string;
  candidates: SmartPasteCandidate[];
  suggestions: ExplorerSuggestionItem[];
}

/**
 * Extensible provider hook for future centralized AI API providers with explicit key labels.
 * Disabled/unused unless an external caller supplies an analyzer provider.
 */
export interface SmartPasteAnalyzerProvider {
  id: string;
  analyze(content: string): Promise<SmartPasteAnalysis | null>;
}

/**
 * Reads plain text from clipboard using native Capacitor Clipboard on Android
 * with `navigator.clipboard.readText()` fallback on Web/Desktop.
 */
export async function readClipboardText(): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { Clipboard } = await import('@capacitor/clipboard');
      const res = await Clipboard.read();
      if (typeof res?.value === 'string') {
        return res.value;
      }
    } catch {
      // Fall back to browser clipboard API
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    return await navigator.clipboard.readText();
  }

  throw new Error('Clipboard read API is unavailable');
}

// ── Coding Content vs. Plain Filename Classification ──────────────────────────

const CODING_SYMBOLS_RE = /[{}();=<>`~!#$%^&*+|\\?"']|=>|->|::|\/\/|\/\*/;
const BRACKET_CODE_RE = /\[[^\]]*[\s,='"`:;][^\]]*\]|^\s*\[/;
const SINGLE_LINE_KEYWORD_STMT_RE =
  /^(?:import|export|from|const|let|var|function|class|interface|type|enum|struct|impl|def|fn|pub|package|using|namespace|return|throw|await|async|public|private|protected|void|int|float|double|bool|boolean|string|select|insert|update|delete|create|echo|print)\b/i;

/**
 * Determines whether trimmed clipboard text should be treated as pushable code/text content.
 * Plain filenames/paths like `title.js`, `src/utils/dbg.ts`, `[id].tsx`, or `index.html`
 * return `false` so they are never pushed as file contents.
 */
export function isPushableCodeContent(rawText: string): boolean {
  if (!rawText) return false;
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const trimmed = normalized.trim();
  if (!trimmed) return false;

  // Multi-line pasted snippets always count as content
  if (trimmed.includes('\n')) {
    return true;
  }

  // Coding operators, brackets, delimiters, comments, HTML tags, quotes, etc.
  if (CODING_SYMBOLS_RE.test(trimmed)) {
    return true;
  }

  // Array literals or indexing with expressions/spaces (unlike Next.js `[id].tsx`)
  if (BRACKET_CODE_RE.test(trimmed)) {
    return true;
  }

  // Colons (YAML/JSON/TS annotations/Python defs) except Windows drive prefix
  if (trimmed.includes(':') && !/^[a-zA-Z]:[\\/]/.test(trimmed)) {
    return true;
  }

  // Single-line statement starting with language keyword + whitespace (e.g. `import React`)
  if (SINGLE_LINE_KEYWORD_STMT_RE.test(trimmed) && /\s/.test(trimmed)) {
    return true;
  }

  return false;
}

// ── Language & Extension Detection ────────────────────────────────────────────

interface LangMatch {
  language: string;
  extension: string;
}

function detectLanguageAndExtension(text: string): LangMatch {
  const sample = text.slice(0, 12000);
  const trimmed = sample.trim();

  // 1. Shebang hints
  const firstLine = trimmed.split('\n')[0]?.trim() ?? '';
  if (/^#!.*\bpython[23]?\b/i.test(firstLine)) return { language: 'python', extension: '.py' };
  if (/^#!.*\b(?:bash|sh|zsh|ash)\b/i.test(firstLine)) return { language: 'shell', extension: '.sh' };
  if (/^#!.*\bnode\b/i.test(firstLine)) return { language: 'javascript', extension: '.js' };
  if (/^#!.*\bdart\b/i.test(firstLine)) return { language: 'dart', extension: '.dart' };

  // 2. PHP
  if (/<\?(?:php|=)/i.test(sample) || (/\$[a-zA-Z_]\w*\s*=/.test(sample) && /->/.test(sample))) {
    return { language: 'php', extension: '.php' };
  }

  // 3. JSON (strict parse check on object/array)
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      JSON.parse(trimmed);
      return { language: 'json', extension: '.json' };
    } catch {
      // Continue heuristic scoring
    }
  }

  const scores = new Map<string, number>();
  const add = (lang: string, pts: number) => scores.set(lang, (scores.get(lang) ?? 0) + pts);

  // Dart
  if (/\bimport\s+['"]package:/.test(sample)) add('dart', 14);
  if (/\bimport\s+['"]dart:/.test(sample)) add('dart', 14);
  if (/\b(?:StatelessWidget|StatefulWidget|BuildContext|Widget\s+build\s*\()/.test(sample)) add('dart', 16);
  if (/\bvoid\s+main\s*\(/.test(sample)) add('dart', 10);
  if (/\bFuture<\w+>\s+main\s*\(/.test(sample)) add('dart', 12);
  if (/@override\b/.test(sample) && /\bWidget\b|\bState</.test(sample)) add('dart', 8);

  // React / TSX / JSX vs HTML
  const hasReactMarkers =
    /\bimport\s+React\b|\bfrom\s+['"]react['"]|\bclassName=|\buseState\s*[<(]|\buseEffect\s*\(|\bReact\.FC\b/.test(sample);
  const hasJsxTag = /<[A-Z][A-Za-z0-9]*\b|<\/[A-Za-z][A-Za-z0-9]*>|<>|<\/>/.test(sample);

  // HTML / SVG / XML
  if (/<!DOCTYPE\s+html/i.test(sample)) add('html', 24);
  if (/<html\b|<head\b|<body\b|<meta\b|<title\b|<script\b|<style\b/i.test(sample)) add('html', 14);
  if (!hasReactMarkers && /<\/(?:div|span|p|h[1-6]|ul|li|section|header|footer|main|button|form|input|table|a)\s*>/i.test(sample)) {
    add('html', 10);
  }
  if (/^<svg\b/i.test(trimmed) && !hasReactMarkers) add('svg', 22);
  if (/^<\?xml\b/i.test(trimmed)) add('xml', 22);

  // TypeScript / TSX / JavaScript / JSX
  const hasTsTypes =
    /\binterface\s+[A-Z]\w*|\btype\s+[A-Z]\w*\s*=|\benum\s+[A-Z]\w*|\bimport\s+type\b|:\s*(?:string|number|boolean|void|unknown|never|any|Record<|Promise<|React\.\w+)/.test(
      sample,
    ) || /\bas\s+const\b/.test(sample);
  const hasJsSyntax =
    /\b(?:const|let|var|function|export\s+default|export\s+(?:const|function|class)|module\.exports|require\s*\(|console\.log\s*\()/.test(
      sample,
    ) || /=>\s*[{(]?/.test(sample);

  if (hasReactMarkers || (hasJsSyntax && hasJsxTag)) {
    if (hasTsTypes) add('tsx', 20);
    else add('jsx', 18);
  } else if (hasTsTypes) {
    add('typescript', 14);
  } else if (hasJsSyntax) {
    add('javascript', 12);
  }

  // Python
  if (/\bdef\s+\w+\s*\([^)]*\)\s*(?:->\s*[\w[\], ]+)?\s*:/.test(sample)) add('python', 14);
  if (/if\s+__name__\s*==\s*['"]__main__['"]\s*:/.test(sample)) add('python', 16);
  if (/\bfrom\s+[\w.]+\s+import\b/.test(sample)) add('python', 10);
  if (/\belif\s+.+:/.test(sample) || /\bself\./.test(sample)) add('python', 8);

  // Java
  if (/\bpublic\s+static\s+void\s+main\s*\(\s*String/.test(sample)) add('java', 18);
  if (/\bSystem\.out\.print(?:ln)?\s*\(/.test(sample)) add('java', 14);
  if (/\bpublic\s+class\s+[A-Z]\w*/.test(sample) && !hasJsSyntax) add('java', 12);
  if (/\bimport\s+java\./.test(sample)) add('java', 14);

  // Kotlin
  if (/\bfun\s+main\s*\(/.test(sample)) add('kotlin', 15);
  if (/\bfun\s+\w+\s*\(/.test(sample) || /\bdata\s+class\b/.test(sample)) add('kotlin', 12);
  if (/\bimport\s+kotlin\./.test(sample)) add('kotlin', 14);

  // Go
  if (/^\s*package\s+[a-z_]\w*/m.test(sample)) add('go', 12);
  if (/\bfunc\s+main\s*\(\s*\)/.test(sample) || /\bfunc\s+(?:\([^)]+\)\s*)?\w+\s*\(/.test(sample)) add('go', 12);
  if (/\bfmt\.Print/.test(sample) || /:=/.test(sample)) add('go', 8);

  // Rust
  if (/\bfn\s+main\s*\(\s*\)/.test(sample) || /\bpub\s+fn\s+\w+/.test(sample)) add('rust', 14);
  if (/\blet\s+mut\b|\bprintln!\s*\(|\buse\s+std::/.test(sample)) add('rust', 14);

  // C / C++
  if (/#include\s*<(?:iostream|vector|string|map|unordered_map|algorithm|memory)>/.test(sample) || /\bstd::/.test(sample) || /\bcout\s*<</.test(sample)) {
    add('cpp', 18);
  } else if (/#include\s*<(?:stdio|stdlib|string|stdint|stdbool|math)\.h>/.test(sample) || /\bprintf\s*\(/.test(sample)) {
    add('c', 16);
  } else if (/\bint\s+main\s*\(/.test(sample) && /#include/.test(sample)) {
    add('c', 12);
  }

  // CSS / SCSS
  const hasCssBlock = /(?:^|\n)\s*(?::root|[.#@a-zA-Z][\w\-*, >:()[\].]*)\s*\{[^}]*:[^{};]+;/m.test(sample);
  if (hasCssBlock) {
    if (/\$[\w-]+\s*:|@mixin\b|@include\b|&:/.test(sample)) add('scss', 16);
    else add('css', 15);
  }

  // SQL
  if (/\b(?:SELECT\s+.+\s+FROM|CREATE\s+TABLE|INSERT\s+INTO|ALTER\s+TABLE|UPDATE\s+\w+\s+SET)\b/is.test(sample)) {
    add('sql', 14);
  }

  // Markdown
  if (/^#{1,6}\s+\S+/m.test(sample) && !/#include|#define/.test(sample)) {
    const mdSignals =
      (/^```/m.test(sample) ? 4 : 0) +
      (/^[-*]\s+\[[ xX]\]/m.test(sample) ? 4 : 0) +
      (/\[[^\]]+\]\([^)]+\)/.test(sample) ? 4 : 0) +
      (/^#{1,3}\s+/m.test(sample) ? 6 : 0);
    if (mdSignals >= 6 && scores.size === 0) {
      add('markdown', mdSignals);
    }
  }

  // YAML
  if (
    scores.size === 0 &&
    /^[a-zA-Z_][\w-]*:\s*(?:\S.*)?$/m.test(sample) &&
    !/[;{}]/.test(sample) &&
    (sample.match(/^[ \t]*[\w-]+:/gm)?.length ?? 0) >= 2
  ) {
    add('yaml', 10);
  }

  // Shell
  if (/\bexport\s+[A-Z_][A-Z0-9_]*=|\bchmod\s+[+0-9]|\bfi\b|\bdone\b/.test(sample) && scores.size === 0) {
    add('shell', 9);
  }

  let bestLang = 'text';
  let bestScore = 0;
  for (const [lang, sc] of scores.entries()) {
    if (sc > bestScore) {
      bestScore = sc;
      bestLang = lang;
    }
  }

  const extMap: Record<string, string> = {
    html: '.html',
    svg: '.svg',
    xml: '.xml',
    css: '.css',
    scss: '.scss',
    dart: '.dart',
    tsx: '.tsx',
    jsx: '.jsx',
    typescript: '.ts',
    javascript: '.js',
    python: '.py',
    java: '.java',
    kotlin: '.kt',
    go: '.go',
    rust: '.rs',
    cpp: '.cpp',
    c: '.c',
    json: '.json',
    sql: '.sql',
    php: '.php',
    markdown: '.md',
    yaml: '.yml',
    shell: '.sh',
    text: '.txt',
  };

  return {
    language: bestLang,
    extension: extMap[bestLang] ?? '.txt',
  };
}

// ── Identifier & Header Extraction Helpers ────────────────────────────────────

const COMMON_STOP_IDENTIFIERS = new Set([
  'const', 'let', 'var', 'function', 'return', 'import', 'export', 'default', 'from',
  'class', 'interface', 'type', 'enum', 'extends', 'implements', 'struct', 'impl',
  'public', 'private', 'protected', 'static', 'final', 'readonly', 'async', 'await',
  'void', 'null', 'undefined', 'true', 'false', 'this', 'super', 'self', 'none',
  'if', 'else', 'elif', 'for', 'while', 'switch', 'case', 'break', 'continue',
  'try', 'catch', 'finally', 'throw', 'new', 'typeof', 'instanceof', 'yield',
  'string', 'number', 'boolean', 'object', 'array', 'promise', 'record', 'unknown',
  'widget', 'buildcontext', 'state', 'props', 'value', 'values', 'item', 'items',
  'index', 'data', 'result', 'results', 'error', 'errors', 'console', 'log',
  'window', 'document', 'math', 'json', 'print', 'println', 'printf', 'cout',
  'fmt', 'std', 'def', 'fun', 'val', 'fn', 'mut', 'pub', 'use', 'mod', 'match',
  'package', 'override', 'required', 'div', 'span', 'html', 'head', 'body',
  'style', 'script', 'meta', 'title', 'button', 'input', 'text', 'view', 'flex',
  'color', 'width', 'height', 'margin', 'padding', 'border', 'display', 'align',
  'length', 'size', 'name', 'path', 'file', 'list', 'map', 'set', 'get', 'push',
]);

function toSlug(raw: string, separator: '-' | '_' = '-'): string {
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, `$1${separator}$2`)
    .replace(/[^a-zA-Z0-9]+/g, separator)
    .replace(new RegExp(`^${separator}+|${separator}+$`, 'g'), '')
    .toLowerCase();
}

function toSnakeCase(raw: string): string {
  return toSlug(raw, '_');
}

function formatNameForLanguage(rawIdent: string, ext: string): string {
  const clean = rawIdent.replace(/[^a-zA-Z0-9_$-]/g, '');
  if (!clean) return '';
  if (ext === '.dart' || ext === '.py' || ext === '.rs' || ext === '.rb' || ext === '.sh') {
    return toSnakeCase(clean) || clean.toLowerCase();
  }
  if (ext === '.html' || ext === '.css' || ext === '.scss' || ext === '.md') {
    return toSlug(clean, '-') || clean.toLowerCase();
  }
  return clean;
}

const VALID_HEADER_PATH_RE =
  /(?:^|[\s:'"`(])((?:[a-zA-Z0-9_.@-]+\/)*[a-zA-Z0-9_.-]+\.(?:tsx?|jsx?|mjs|cjs|dart|html?|css|scss|less|py|java|kt|go|rs|cpp|cc|cxx|hpp|h|c|json|ya?ml|md|sh|sql|php|rb|xml|svg|txt|vue|svelte))(?=$|[\s*'")\]`])/i;

function extractHeaderFilePaths(text: string): Array<{ fullPath: string; fileName: string; ext: string }> {
  const lines = text.split('\n').slice(0, 6);
  const found: Array<{ fullPath: string; fileName: string; ext: string }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Only treat top-of-file comment lines as file path headers (never import/include statements)
    const isCommentLine =
      line.startsWith('//') ||
      line.startsWith('/*') ||
      line.startsWith('*') ||
      line.startsWith('<!--') ||
      line.startsWith('--') ||
      (line.startsWith('#') && !/^#(?:!|include\b|define\b|ifdef\b|ifndef\b|pragma\b)/i.test(line));

    if (!isCommentLine) continue;

    // Strip comment markers at start/end
    const uncommented = line
      .replace(/^(?:\/\/+|\/\*+|\*+|#+|<!--+|--+)\s*/, '')
      .replace(/\s*(?:\*\/|-->)$/, '')
      .replace(/^(?:file(?:path|name)?|path)\s*:\s*/i, '')
      .trim();

    if (!uncommented || /^https?:\/\//i.test(uncommented) || /^copyright\b/i.test(uncommented)) {
      continue;
    }

    const match = VALID_HEADER_PATH_RE.exec(uncommented);
    if (match?.[1]) {
      const fullPath = match[1].replace(/^\.\//, '');
      const fileName = fullPath.split('/').filter(Boolean).pop() || fullPath;
      const dot = fileName.lastIndexOf('.');
      const ext = dot >= 0 ? fileName.slice(dot).toLowerCase() : '';
      found.push({ fullPath, fileName, ext });
    }
  }

  return found;
}

function extractHtmlTitles(text: string): string[] {
  const results: string[] = [];
  const titleMatch = /<title[^>]*>([^<]{2,80})<\/title>/i.exec(text);
  if (titleMatch?.[1]) {
    results.push(titleMatch[1].trim());
  }
  const h1Match = /<h1[^>]*>([^<]{2,80})<\/h1>/i.exec(text);
  if (h1Match?.[1]) {
    results.push(h1Match[1].trim());
  }
  return results;
}

function extractMarkdownTitles(text: string): string[] {
  const results: string[] = [];
  const lines = text.split('\n').slice(0, 12);
  for (const line of lines) {
    const m = /^#\s+(.{2,80})$/.exec(line.trim());
    if (m?.[1]) {
      results.push(m[1].replace(/[`*_~]/g, '').trim());
    }
  }
  return results;
}

function extractDeclaredClassesAndTypes(text: string): string[] {
  const names: string[] = [];
  const patterns = [
    /\b(?:export\s+default\s+)?(?:abstract\s+)?class\s+([A-Z][A-Za-z0-9_]*)/g,
    /\b(?:export\s+)?interface\s+([A-Z][A-Za-z0-9_]*)/g,
    /\b(?:export\s+)?type\s+([A-Z][A-Za-z0-9_]*)\s*=/g,
    /\b(?:export\s+)?enum\s+([A-Z][A-Za-z0-9_]*)/g,
    /\b(?:pub\s+)?struct\s+([A-Z][A-Za-z0-9_]*)/g,
    /\bdata\s+class\s+([A-Z][A-Za-z0-9_]*)/g,
    /\bclass\s+([a-zA-Z_][A-Za-z0-9_]*)\s*(?:\(|:|extends|implements|\{)/g,
  ];

  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[1]) names.push(m[1]);
      if (names.length >= 16) break;
    }
  }
  return names;
}

function extractDeclaredFunctions(text: string): { hasMain: boolean; names: string[] } {
  const names: string[] = [];
  let hasMain =
    /\b(?:void|int|Future<[^>]+>)\s+main\s*\(/.test(text) ||
    /\bfunc\s+main\s*\(/.test(text) ||
    /\bfn\s+main\s*\(/.test(text) ||
    /\bfun\s+main\s*\(/.test(text) ||
    /\bdef\s+main\s*\(/.test(text) ||
    /if\s+__name__\s*==\s*['"]__main__['"]/.test(text) ||
    /\b(?:async\s+)?function\s+main\s*\(/.test(text);

  const patterns = [
    /\bexport\s+default\s+(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)/g,
    /\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g,
    /\b(?:export\s+)?(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*(?:\([^)]*\)|[A-Za-z_]\w*)\s*=>/g,
    /\b(?:export\s+)?const\s+([a-z][A-Za-z0-9_]{2,})\s*(?::[^=]+)?=\s*(?:async\s*)?\([^)]*\)\s*=>/g,
    /\bdef\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g,
    /\bfun\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g,
    /\bfunc\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/g,
    /\b(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g,
  ];

  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const ident = m[1];
      if (!ident) continue;
      if (ident.toLowerCase() === 'main') {
        hasMain = true;
        continue;
      }
      if (!COMMON_STOP_IDENTIFIERS.has(ident.toLowerCase())) {
        names.push(ident);
      }
      if (names.length >= 16) break;
    }
  }

  return { hasMain, names };
}

function extractRepeatedIdentifiers(text: string): Array<{ name: string; count: number }> {
  const counts = new Map<string, { raw: string; count: number }>();
  const tokens = text.slice(0, 14000).match(/\b[A-Za-z_][A-Za-z0-9_]{2,32}\b/g) ?? [];

  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    if (COMMON_STOP_IDENTIFIERS.has(lower)) continue;
    if (/^[A-Z0-9_]+$/.test(tok) && tok.length <= 3) continue;
    const prev = counts.get(lower);
    if (prev) {
      prev.count += 1;
      // Prefer PascalCase/camelCase over lowercase if repeated
      if (/[A-Z]/.test(tok) && !/[A-Z]/.test(prev.raw)) {
        prev.raw = tok;
      }
    } else {
      counts.set(lower, { raw: tok, count: 1 });
    }
  }

  return Array.from(counts.values())
    .filter((item) => item.count >= 2)
    .sort((a, b) => {
      const aPascal = /^[A-Z]/.test(a.raw) ? 1 : 0;
      const bPascal = /^[A-Z]/.test(b.raw) ? 1 : 0;
      if (b.count !== a.count) return b.count - a.count;
      return bPascal - aPascal;
    })
    .slice(0, 8)
    .map((item) => ({ name: item.raw, count: item.count }));
}

function buildSuggestionsList(candidates: SmartPasteCandidate[]): ExplorerSuggestionItem[] {
  return candidates.map((c) => ({
    insertText: c.name,
    label: c.name,
    isDirectory: false,
    detail: c.detail,
    matchIndices: [],
    score: c.score,
  }));
}

/**
 * Analyzes clipboard text offline to classify whether it is a plain filename/path
 * vs. code/file content, and computes prioritized filename suggestions sorted best-first.
 */
export function analyzePastedTextForNewFile(rawText: string): SmartPasteAnalysis {
  const normalized = (rawText ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const trimmed = normalized.trim();
  if (!trimmed) {
    return {
      isPushableContent: false,
      detectedLanguage: null,
      detectedExtension: '.txt',
      candidates: [],
      suggestions: [],
    };
  }

  // Case 1: Plain filename or relative path (no `\n`, no coding symbols) -> NEVER push as content!
  if (!isPushableCodeContent(normalized)) {
    const cleanRel = trimmed.replace(/^\/+/, '');
    const leaf = cleanRel.split('/').filter(Boolean).pop() || cleanRel;
    const dot = leaf.lastIndexOf('.');
    const ext = dot > 0 ? leaf.slice(dot).toLowerCase() : '.txt';

    const candidates: SmartPasteCandidate[] = [
      {
        name: cleanRel,
        reason: 'filename',
        detail: 'pasted filename',
        score: 1000,
      },
    ];
    if (leaf !== cleanRel) {
      candidates.push({
        name: leaf,
        reason: 'filename',
        detail: 'filename',
        score: 950,
      });
    }

    return {
      isPushableContent: false,
      detectedLanguage: null,
      detectedExtension: ext,
      candidates,
      suggestions: buildSuggestionsList(candidates),
    };
  }

  // Case 2: Pasted code/content -> Detect language, extension, and rank best filenames
  const headerPaths = extractHeaderFilePaths(normalized);
  let { language, extension } = detectLanguageAndExtension(normalized);

  // If a top header comment explicitly names a file extension (e.g. `// src/Foo.tsx` even without
  // inline TS annotations), refine compatible subset/ambiguous extensions so all candidates align.
  const headerExt = headerPaths[0]?.ext;
  if (headerExt) {
    if (language === 'text') {
      extension = headerExt;
    } else if (headerExt === '.tsx' && extension === '.jsx') {
      language = 'tsx';
      extension = '.tsx';
    } else if (headerExt === '.ts' && extension === '.js') {
      language = 'typescript';
      extension = '.ts';
    } else if ((headerExt === '.scss' || headerExt === '.less') && extension === '.css') {
      language = headerExt.slice(1);
      extension = headerExt;
    } else if ((headerExt === '.cpp' || headerExt === '.cc' || headerExt === '.hpp' || headerExt === '.h') && extension === '.c') {
      language = headerExt === '.h' ? 'c' : 'cpp';
      extension = headerExt;
    }
  }

  const candidateMap = new Map<string, SmartPasteCandidate>();
  const addCandidate = (
    name: string,
    reason: SmartPasteReason,
    detail: string,
    score: number,
  ) => {
    const clean = name.trim().replace(/^\/+/, '');
    if (!clean) return;
    const key = clean.toLowerCase();
    const prev = candidateMap.get(key);
    if (!prev || score > prev.score) {
      candidateMap.set(key, { name: clean, reason, detail, score });
    }
  };

  // A. Top-comment included file path / filename (highest priority!)
  headerPaths.forEach((hp, i) => {
    addCandidate(hp.fileName, 'header-path', 'from header', 980 - i * 20);
    if (hp.fullPath !== hp.fileName) {
      addCandidate(hp.fullPath, 'header-path', 'header path', 960 - i * 20);
    }
  });

  // B. HTML rules -> `index.html` at top + slug from `<title>` / `<h1>`
  if (language === 'html') {
    addCandidate('index.html', 'html-entry', 'HTML entry', 940);
    const htmlTitles = extractHtmlTitles(normalized);
    htmlTitles.forEach((title, idx) => {
      const slug = toSlug(title, '-');
      if (slug && slug.length >= 2) {
        addCandidate(`${slug}.html`, 'title', 'from title', 850 - idx * 20);
      }
    });
  }

  // C. Declared classes, interfaces, types, structs, and functions
  const { hasMain, names: fnNames } = extractDeclaredFunctions(normalized);
  const classNames = extractDeclaredClassesAndTypes(normalized);

  // Dart rules -> `main.dart` at top when main() exists, plus snake_case class names
  if (language === 'dart') {
    if (hasMain) {
      addCandidate('main.dart', 'dart-main', 'Dart entry', 945);
    }
    classNames.forEach((cls, idx) => {
      const snake = formatNameForLanguage(cls, '.dart');
      if (snake) {
        addCandidate(
          `${snake}.dart`,
          'class',
          'Dart class',
          (hasMain ? 880 : 920) - idx * 15,
        );
      }
    });
    if (!hasMain) {
      addCandidate('main.dart', 'dart-main', 'Dart file', 760);
    }
  } else {
    // Java requires public class matching filename
    if (language === 'java' && classNames[0]) {
      addCandidate(`${classNames[0]}.java`, 'class', 'public class', 935);
    }

    if (hasMain && language !== 'html') {
      addCandidate(
        `main${extension}`,
        'main-entry',
        'main entry',
        language === 'java' ? 840 : 925,
      );
    }

    classNames.forEach((cls, idx) => {
      const formatted = formatNameForLanguage(cls, extension);
      if (formatted) {
        addCandidate(`${formatted}${extension}`, 'class', 'class / type', 895 - idx * 15);
      }
    });

    fnNames.forEach((fn, idx) => {
      const formatted = formatNameForLanguage(fn, extension);
      if (formatted) {
        addCandidate(`${formatted}${extension}`, 'function', 'function', 860 - idx * 12);
      }
    });
  }

  // D. Markdown title / JSON manifest hints
  if (language === 'markdown') {
    const mdTitles = extractMarkdownTitles(normalized);
    if (mdTitles[0]) {
      const slug = toSlug(mdTitles[0], '-');
      if (slug) addCandidate(`${slug}.md`, 'title', 'from heading', 905);
    }
    addCandidate('README.md', 'language-default', 'Markdown', 840);
  } else if (language === 'json') {
    if (/"compilerOptions"\s*:/.test(normalized)) {
      addCandidate('tsconfig.json', 'language-default', 'TypeScript config', 930);
    } else if (/"dependencies"\s*:|"devDependencies"\s*:|"scripts"\s*:/.test(normalized)) {
      addCandidate('package.json', 'language-default', 'npm manifest', 930);
    } else if (/"manifest_version"\s*:/.test(normalized)) {
      addCandidate('manifest.json', 'language-default', 'manifest', 920);
    } else {
      addCandidate('data.json', 'language-default', 'JSON file', 810);
    }
  } else if (language === 'css' || language === 'scss') {
    addCandidate(`styles${extension}`, 'language-default', language.toUpperCase(), 830);
  }

  // E. Repeated prominent identifiers from the code body
  const repeated = extractRepeatedIdentifiers(normalized);
  repeated.forEach((item, idx) => {
    const formatted = formatNameForLanguage(item.name, extension);
    if (formatted) {
      addCandidate(
        `${formatted}${extension}`,
        'repeated',
        `repeated (${item.count}x)`,
        800 - idx * 10 + Math.min(30, item.count * 2),
      );
    }
  });

  // F. Sensible fallback name for the detected extension
  const fallbackBase =
    language === 'typescript' || language === 'javascript'
      ? 'index'
      : language === 'tsx' || language === 'jsx'
        ? 'App'
        : language === 'dart'
          ? 'main'
          : language === 'html'
            ? 'index'
            : language === 'css' || language === 'scss'
              ? 'styles'
              : language === 'sql'
                ? 'schema'
                : language === 'shell'
                  ? 'script'
                  : 'untitled';

  addCandidate(
    `${fallbackBase}${extension}`,
    'language-default',
    language === 'text' ? 'text file' : `${language} file`,
    700,
  );

  const sorted = Array.from(candidateMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  return {
    isPushableContent: true,
    detectedLanguage: language === 'text' ? null : language,
    detectedExtension: extension,
    candidates: sorted,
    suggestions: buildSuggestionsList(sorted),
  };
}
