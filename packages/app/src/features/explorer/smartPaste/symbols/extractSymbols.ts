// src/features/explorer/smartPaste/symbols/extractSymbols.ts
// ReDoS-safe, top-level symbol extractor that excludes imported/included identifiers
// and avoids polluting suggestions with library names like React, node, os, etc.

import type { ExtractedSymbol, ExtractedSymbolsResult } from '../types';
import { THRESHOLDS } from '../weights';

const KEYWORDS_AND_BUILTINS = new Set([
  'abstract', 'as', 'async', 'await', 'base', 'bool', 'boolean', 'break', 'byte',
  'case', 'catch', 'char', 'class', 'const', 'continue', 'data', 'default', 'def',
  'deferred', 'delegate', 'do', 'double', 'dynamic', 'elif', 'else', 'enum', 'export',
  'extends', 'extension', 'extern', 'factory', 'false', 'final', 'finally', 'float',
  'for', 'foreach', 'from', 'fun', 'func', 'function', 'get', 'global', 'go', 'goto',
  'guard', 'hide', 'if', 'impl', 'implements', 'implicit', 'import', 'in', 'init',
  'int', 'interface', 'internal', 'is', 'late', 'let', 'library', 'lock', 'long',
  'main', 'match', 'mixin', 'mod', 'namespace', 'new', 'nil', 'none', 'notnull',
  'null', 'object', 'of', 'on', 'operator', 'out', 'override', 'package', 'params',
  'part', 'partial', 'private', 'protected', 'pub', 'public', 'readonly', 'record',
  'ref', 'required', 'rethrow', 'return', 'sbyte', 'sealed', 'select', 'self', 'set',
  'short', 'show', 'sizeof', 'stackalloc', 'static', 'string', 'struct', 'super',
  'switch', 'sync', 'this', 'throw', 'true', 'try', 'typedef', 'typeof', 'uint',
  'ulong', 'undefined', 'unless', 'unsafe', 'ushort', 'using', 'val', 'var',
  'virtual', 'void', 'volatile', 'when', 'where', 'while', 'with', 'yield',
  'console', 'log', 'print', 'println', 'printf', 'fmt', 'std', 'window', 'document',
  'math', 'json', 'array', 'list', 'map', 'promise', 'error', 'result', 'item',
  'items', 'value', 'values', 'index', 'props', 'state', 'widget', 'buildcontext',
  'build', 'runapp', 'expect', 'describe', 'test', 'it', 'div', 'span', 'body',
  'head', 'html', 'title', 'meta', 'script', 'style', 'from', 'node', 'react',
  'component', 'app', 'module', 'exports', 'require', 'args', 'argv', 'env',
]);

function collectImportedNames(lines: string[]): { importNames: Set<string>; bodyLines: string[] } {
  const importNames = new Set<string>();
  const bodyLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const isImportLine =
      /^(?:import|from\s+[\w.]+\s+import|using|#include)\b/.test(trimmed) ||
      /\brequire\s*\(\s*['"][^'"]+['"]\s*\)/.test(trimmed);

    if (isImportLine) {
      const tokens = trimmed.match(/\b[A-Za-z_][A-Za-z0-9_]{1,40}\b/g) ?? [];
      for (const tok of tokens) {
        importNames.add(tok);
      }
      continue;
    }

    bodyLines.push(line);
  }

  return { importNames, bodyLines };
}

function isUsableSymbolName(name: string, imported: Set<string>): boolean {
  if (!name || name.length < 3) return false;
  if (KEYWORDS_AND_BUILTINS.has(name.toLowerCase())) return false;
  if (imported.has(name)) return false;
  if (/^[A-Z0-9_]+$/.test(name)) return false; // ALL_CAPS constants excluded
  return true;
}

function countIdentifierRefs(name: string, bodyText: string): number {
  let count = 0;
  const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
  while (re.exec(bodyText) !== null) {
    count += 1;
    if (count >= 50) break;
  }
  return count;
}

function computeTopLevelLines(lines: string[]): Array<{ line: string; lineNum: number; isTopLevel: boolean }> {
  let braceDepth = 0;
  const result: Array<{ line: string; lineNum: number; isTopLevel: boolean }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();
    // Skip pure comments when matching declarations
    const startsWithComment =
      trimmed.startsWith('//') ||
      trimmed.startsWith('/*') ||
      trimmed.startsWith('*') ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('--');

    // Consider top-level if brace depth is 0 AND not indented deeply (or directly inside C#/Java/Dart namespace/class at depth <= 1 for Java/C# public class)
    const indent = line.length - line.trimStart().length;
    const isTopLevel = !startsWithComment && (braceDepth === 0 || (braceDepth <= 1 && indent <= 4));

    result.push({ line, lineNum: i + 1, isTopLevel });

    // Update brace depth cleanly (linear char pass)
    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      if (ch === '{') braceDepth += 1;
      else if (ch === '}' && braceDepth > 0) braceDepth -= 1;
    }
  }

  return result;
}

/**
 * Extracts top-level symbols from code sample safely in linear time.
 */
export function extractTopLevelSymbols(rawCode: string): ExtractedSymbolsResult {
  if (!rawCode || rawCode.length > THRESHOLDS.maxSymbolExtractBytes) {
    return { primary: null, all: [], repeatedFallback: [], importsExcluded: [] };
  }

  const lines = rawCode.split('\n');
  const { importNames, bodyLines } = collectImportedNames(lines);
  const bodyText = bodyLines.join('\n');
  const trackedLines = computeTopLevelLines(lines);

  const symbolsByName = new Map<string, ExtractedSymbol>();

  const registerSymbol = (
    kind: ExtractedSymbol['kind'],
    name: string,
    exported: boolean,
    lineNum: number,
  ) => {
    if (!isUsableSymbolName(name, importNames)) return;
    if (name.toLowerCase() === 'main') return;
    const key = name.toLowerCase();
    const prev = symbolsByName.get(key);
    const kindWeight = (k: ExtractedSymbol['kind']) =>
      k === 'default-export' ? 4 : k === 'component' ? 3 : k === 'class' ? 2 : 1;

    if (!prev || kindWeight(kind) > kindWeight(prev.kind) || (exported && !prev.exported)) {
      symbolsByName.set(key, {
        kind,
        name,
        exported,
        line: lineNum,
        refCount: countIdentifierRefs(name, bodyText),
      });
    }
  };

  for (const { line, lineNum, isTopLevel } of trackedLines) {
    if (!isTopLevel) continue;
    const trimmed = line.trim();

    // 1. Default exports (highest precedence)
    let m =
      /^\s*export\s+default\s+(?:async\s+)?(?:function|class|abstract\s+class)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(
        trimmed,
      );
    if (m?.[1]) {
      registerSymbol('default-export', m[1], true, lineNum);
      continue;
    }

    // 2. React / UI Component declaration (PascalCase function or const arrow)
    m =
      /^\s*(export\s+)?(?:async\s+)?function\s+([A-Z][A-Za-z0-9_]*)\s*\(/.exec(trimmed) ||
      /^\s*(export\s+)?(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_]\w*)\s*=>/.exec(
        trimmed,
      );
    if (m?.[2]) {
      registerSymbol('component', m[2], Boolean(m[1]), lineNum);
      continue;
    }

    // 3. Classes / Interfaces / Types / Structs / Enums / Records
    m =
      /^\s*(export\s+|public\s+|internal\s+|private\s+)?(?:abstract\s+|sealed\s+|final\s+|data\s+|pub\s+)?(?:class|interface|struct|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(
        trimmed,
      ) ||
      /^\s*(export\s+)?type\s+([A-Z][A-Za-z0-9_]*)\s*(?:<[^>]+>)?\s*=/.exec(trimmed);
    if (m?.[2]) {
      registerSymbol('class', m[2], Boolean(m[1]), lineNum);
      continue;
    }

    // 4. Top-level functions across languages (TS/JS/Py/Dart/Go/Rust/Kotlin/Swift/PHP)
    m =
      /^\s*(export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(trimmed) ||
      /^\s*(export\s+)?(?:const|let)\s+([a-z][A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\([^)]*\)\s*=>/.exec(
        trimmed,
      ) ||
      /^\s*def\s+([a-zA-Z_][A-Za-z0-9_]*)\s*\(/.exec(trimmed) ||
      /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([a-zA-Z_][A-Za-z0-9_]*)\s*\(/.exec(trimmed) ||
      /^\s*fun\s+([a-zA-Z_][A-Za-z0-9_]*)\s*\(/.exec(trimmed) ||
      /^\s*func\s+(?:\([^)]+\)\s*)?([a-zA-Z_][A-Za-z0-9_]*)\s*\(/.exec(trimmed);

    if (m) {
      const fnName = m[2] || m[1];
      if (fnName) {
        registerSymbol('function', fnName, Boolean(m[1] && m[2]), lineNum);
      }
      continue;
    }

    // 5. SQL CREATE TABLE
    m = /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?/i.exec(
      trimmed,
    );
    if (m?.[1]) {
      registerSymbol('table', m[1], true, lineNum);
    }
  }

  const all = Array.from(symbolsByName.values()).sort((a, b) => {
    const scoreOf = (s: ExtractedSymbol) => {
      const base =
        s.kind === 'default-export'
          ? 400
          : s.kind === 'component'
            ? 300
            : s.kind === 'class'
              ? 240
              : s.kind === 'table'
                ? 220
                : 160;
      return base + (s.exported ? 60 : 0) + Math.min(40, s.refCount * 4) - s.line * 0.1;
    };
    return scoreOf(b) - scoreOf(a);
  });

  // Fallback repeated identifiers ONLY when no top-level declaration symbol exists
  let repeatedFallback: Array<{ name: string; count: number }> = [];
  if (all.length === 0) {
    const counts = new Map<string, { raw: string; count: number }>();
    const tokens = bodyText.slice(0, 16000).match(/\b[A-Za-z_][A-Za-z0-9_]{2,32}\b/g) ?? [];
    for (const tok of tokens) {
      if (!isUsableSymbolName(tok, importNames)) continue;
      const key = tok.toLowerCase();
      const prev = counts.get(key);
      if (prev) {
        prev.count += 1;
        if (/[A-Z]/.test(tok) && !/[A-Z]/.test(prev.raw)) {
          prev.raw = tok;
        }
      } else {
        counts.set(key, { raw: tok, count: 1 });
      }
    }
    repeatedFallback = Array.from(counts.values())
      .filter((entry) => entry.count >= 3)
      .sort((a, b) => b.count - a.count)
      .slice(0, 4)
      .map((entry) => ({ name: entry.raw, count: entry.count }));
  }

  return {
    primary: all[0] ?? null,
    all,
    repeatedFallback,
    importsExcluded: Array.from(importNames),
  };
}
