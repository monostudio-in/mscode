// packages/smart-name/src/langs/profilesExtra.ts
// Additional compact table-driven profiles (CSV, Log, GraphQL, Protobuf, Prisma, HCL, LaTeX).

import type { LanguageProfile } from '../types';

export const EXTRA_PROFILES: LanguageProfile[] = [
  {
    id: 'csv',
    defaultExt: '.csv',
    fallbackBase: 'data',
    isDocument: true,
    customValidator: (trimmed) => {
      const lines = trimmed.split('\n').filter((l) => l.trim().length > 0).slice(0, 6);
      if (lines.length < 2) return 0;
      const firstCols = lines[0]!.split(',').length;
      if (firstCols < 2 || firstCols > 40) return 0;
      const consistent = lines.every((l) => l.split(',').length === firstCols);
      if (!consistent) return 0;
      const looksLikeCode = /[;{}]/.test(lines[0]!);
      return looksLikeCode ? 0 : 18;
    },
    strong: [],
    weak: [],
    negative: [[/[;{}]|\b(?:const|let|var|def|function|import)\b/, 20]],
    conventions: { defaultStyle: 'snake' },
  },
  {
    id: 'log',
    defaultExt: '.log',
    fallbackBase: 'app',
    isDocument: true,
    strong: [
      [/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[\d.,Z+-]*\s+(?:ERROR|WARN|INFO|DEBUG|TRACE|FATAL)\b/m, 22],
      [/^\[(?:ERROR|WARN|INFO|DEBUG|TRACE|FATAL)\]\s+/m, 16],
    ],
    weak: [[/\b(?:Exception|Traceback|at\s+[A-Za-z0-9_.]+\([^)]+:\d+:\d+\))\b/, 8]],
    conventions: { defaultStyle: 'kebab' },
  },
  {
    id: 'graphql',
    defaultExt: '.graphql',
    fallbackBase: 'schema',
    strong: [
      [/^\s*(?:type|input|interface|enum|scalar)\s+[A-Z]\w*\s*(?:implements\s+[A-Z]\w*\s*)?\{/m, 18],
      [/^\s*(?:query|mutation|subscription)\s+[A-Z]\w*\s*[({]/m, 20],
    ],
    weak: [[/\b[a-z]\w*\s*:\s*(?:ID|String|Int|Float|Boolean|\[[^\]]+\])!?/, 8]],
    conventions: { defaultStyle: 'camel' },
  },
  {
    id: 'protobuf',
    defaultExt: '.proto',
    fallbackBase: 'schema',
    strong: [
      [/^\s*syntax\s*=\s*["']proto[23]["']\s*;/m, 26],
      [/^\s*(?:message|service)\s+[A-Z]\w*\s*\{/m, 18],
    ],
    weak: [[/\b(?:rpc\s+\w+\s*\(|repeated\s+\w+\s+\w+\s*=\s*\d+;)/, 12]],
    conventions: { defaultStyle: 'snake' },
  },
  {
    id: 'prisma',
    defaultExt: '.prisma',
    fallbackBase: 'schema',
    strong: [
      [/^\s*(?:generator\s+client|datasource\s+db)\s*\{/m, 26],
      [/^\s*model\s+[A-Z]\w*\s*\{[\s\S]{0,600}@id\b/m, 22],
    ],
    weak: [[/@(?:default|unique|relation|map)\(/, 10]],
    conventions: { defaultStyle: 'camel' },
  },
  {
    id: 'hcl',
    defaultExt: '.tf',
    fallbackBase: 'main',
    strong: [
      [/^\s*(?:resource|data|variable|output|provider|terraform|module)\s+(?:"[^"]+"\s*)?\{/m, 22],
    ],
    weak: [[/^\s*[a-z_]\w*\s*=\s*(?:"[^"]*"|var\.\w+)/m, 8]],
    conventions: { defaultStyle: 'snake' },
  },
  {
    id: 'latex',
    defaultExt: '.tex',
    fallbackBase: 'document',
    isDocument: true,
    strong: [
      [/\\documentclass(?:\[[^\]]*\])?\{/, 26],
      [/\\begin\{document\}|\\end\{document\}/, 24],
    ],
    weak: [[/\\(?:section|subsection|usepackage|title|author)\{/, 10]],
    conventions: { defaultStyle: 'kebab' },
  },
];
