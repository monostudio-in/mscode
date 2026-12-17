// src/features/explorer/smartPaste/languages/profilesSystems.ts
// Table-driven LanguageProfile definitions for Backend, Mobile, Systems, DevOps, and Build formats.

import type { LanguageProfile } from '../types';

export const SYSTEMS_AND_BACKEND_PROFILES: LanguageProfile[] = [
  {
    id: 'go',
    defaultExt: '.go',
    fallbackBase: 'main',
    exclusiveWith: ['java', 'csharp', 'kotlin', 'rust'],
    strong: [
      [/^\s*package\s+[a-z_]\w*\s*(?:\/\/.*)?$/m, 18],
      [/\bfunc\s+main\s*\(\s*\)\s*\{/, 22],
      [/\bfmt\.Print(?:ln|f)?\s*\(/, 20],
      [/\bfunc\s+(?:\([^)]+\)\s*)?[A-Za-z_]\w*\s*\([^)]*\)/, 14],
    ],
    weak: [
      [/:=/, 8],
      [/\bimport\s*\(\s*\n\s*"[^"]+"/, 14],
    ],
    negative: [
      [/^\s*package\s+[a-z_][\w.]*\s*;/m, 24],
      [/\bpublic\s+class\b|\bSystem\.out\.|\busing\s+System\b/, 22],
    ],
    conventions: { defaultStyle: 'snake', classStyle: 'snake', functionStyle: 'snake' },
    entry: {
      pattern: /^\s*package\s+main\b[\s\S]*\bfunc\s+main\s*\(/m,
      fileName: 'main.go',
    },
    test: {
      detectPattern: /\bfunc\s+Test[A-Z]\w*\s*\(\s*t\s+\*testing\.T\s*\)/,
      formatTestName: (s, ext) => `${s}_test${ext}`,
    },
  },
  {
    id: 'rust',
    defaultExt: '.rs',
    fallbackBase: 'main',
    exclusiveWith: ['go', 'c', 'cpp'],
    strong: [
      [/\bfn\s+main\s*\(\s*\)/, 20],
      [/\blet\s+mut\s+\w+/, 18],
      [/\bprintln!\s*\(/, 18],
      [/\buse\s+std::/, 18],
      [/\bimpl(?:<[^>]+>)?\s+[A-Z]\w*/, 16],
    ],
    weak: [
      [/\b(?:pub\s+)?fn\s+[a-z_]\w*\s*\(/, 12],
      [/\b(?:pub\s+)?struct\s+[A-Z]\w*/, 10],
      [/\bmatch\s+\w+\s*\{/, 9],
    ],
    conventions: { defaultStyle: 'snake', classStyle: 'snake', functionStyle: 'snake' },
    entry: {
      pattern: /\bfn\s+main\s*\(\s*\)/,
      fileName: 'main.rs',
    },
  },
  {
    id: 'python',
    defaultExt: '.py',
    fallbackBase: 'main',
    exclusiveWith: ['javascript', 'typescript', 'ruby', 'shell'],
    shebang: [/^#!.*\bpython[23]?\b/i],
    strong: [
      [/\bdef\s+[a-zA-Z_]\w*\s*\([^)]*\)\s*(?:->\s*[\w[\], ]+)?\s*:/, 18],
      [/if\s+__name__\s*==\s*['"]__main__['"]\s*:/, 22],
      [/^\s*from\s+[a-zA-Z_][\w.]*\s+import\s+/m, 16],
      [/^\s*import\s+(?:os|sys|json|re|math|time|datetime|pathlib|typing|collections|asyncio|pytest|unittest|requests|numpy|pandas)(?:\s*,|\s+as\b|\s*$)/m, 18],
    ],
    weak: [
      [/^\s*import\s+[a-zA-Z_]\w*(?:\s+as\s+\w+)?\s*(?:#.*)?$/m, 11],
      [/\bprint\s*\(/, 8],
      [/\b(?:os|sys|json|pathlib|re)\.\w+\s*\(/, 10],
      [/\belif\s+.+:|@\w+(?:\([^)]*\))?\s*\n\s*def\b/, 12],
    ],
    negative: [
      [/^\s*(?:const|let|var|package|using)\s+/m, 14],
      [/;\s*$/m, 10],
    ],
    conventions: { defaultStyle: 'snake', classStyle: 'snake', functionStyle: 'snake' },
    entry: {
      pattern: /if\s+__name__\s*==\s*['"]__main__['"]\s*:/,
      fileName: 'main.py',
      altFileNames: ['app.py'],
    },
    test: {
      detectPattern: /(?:^\s*import\s+pytest\b|\bdef\s+test_[a-zA-Z0-9_]+\s*\()/m,
      subjectImportPattern: /^\s*from\s+\.?([a-zA-Z0-9_]+)\s+import\b/m,
      formatTestName: (s, ext) => (s.startsWith('test_') ? `${s}${ext}` : `test_${s}${ext}`),
    },
  },
  {
    id: 'cpp',
    defaultExt: '.cpp',
    fallbackBase: 'main',
    exclusiveWith: ['c', 'java', 'csharp', 'rust'],
    strong: [
      [/#include\s*<(?:iostream|vector|string|map|unordered_map|algorithm|memory|sstream)>/, 24],
      [/\bstd::(?:cout|cin|string|vector|unique_ptr|shared_ptr)/, 22],
      [/\busing\s+namespace\s+std\s*;/, 20],
    ],
    weak: [
      [/\btemplate\s*<[^>]+>/, 10],
      [/\bint\s+main\s*\(/, 6],
    ],
    conventions: { defaultStyle: 'snake', classStyle: 'snake', functionStyle: 'snake' },
    entry: {
      pattern: /\bint\s+main\s*\(/,
      fileName: 'main.cpp',
    },
  },
  {
    id: 'c',
    defaultExt: '.c',
    fallbackBase: 'main',
    exclusiveWith: ['cpp', 'rust'],
    strong: [
      [/#include\s*<(?:stdio|stdlib|string|stdint|stdbool|math|unistd)\.h>/, 22],
      [/\b(?:printf|scanf|fprintf|malloc|calloc|free)\s*\(/, 16],
    ],
    weak: [
      [/\bint\s+main\s*\(/, 8],
    ],
    negative: [
      [/\bstd::|<(?:iostream|vector)>/, 20],
    ],
    conventions: { defaultStyle: 'snake', classStyle: 'snake', functionStyle: 'snake' },
    entry: {
      pattern: /\bint\s+main\s*\(/,
      fileName: 'main.c',
    },
  },
  {
    id: 'php',
    defaultExt: '.php',
    fallbackBase: 'index',
    modelines: [/<\?(?:php|=)/i],
    strong: [
      [/<\?(?:php|=)/i, 24],
      [/\$this->\w+/, 16],
    ],
    weak: [
      [/\$[a-zA-Z_]\w*\s*=/, 10],
    ],
    conventions: { defaultStyle: 'pascal', classStyle: 'pascal', functionStyle: 'camel' },
  },
  {
    id: 'ruby',
    defaultExt: '.rb',
    fallbackBase: 'main',
    shebang: [/^#!.*\bruby\b/i],
    strong: [
      [/\bdef\s+[a-z_]\w*(?:\([^)]*\))?\s*\n[\s\S]{0,600}\bend\b/, 16],
      [/\bclass\s+[A-Z]\w*(?:\s*<\s*[A-Z]\w*)?\s*\n[\s\S]{0,800}\bend\b/, 16],
      [/\battr_(?:accessor|reader|writer)\b/, 18],
    ],
    weak: [
      [/\bputs\s+/, 8],
      [/\brequire(?:_relative)?\s+['"]/, 8],
    ],
    conventions: { defaultStyle: 'snake', classStyle: 'snake', functionStyle: 'snake' },
  },
  {
    id: 'sql',
    defaultExt: '.sql',
    fallbackBase: 'schema',
    strong: [
      [/\b(?:CREATE\s+(?:OR\s+REPLACE\s+)?TABLE|ALTER\s+TABLE|SELECT\s+[\s\S]{1,120}\bFROM|INSERT\s+INTO)\b/i, 20],
      [/\b(?:PRIMARY\s+KEY|FOREIGN\s+KEY|NOT\s+NULL|VARCHAR|AUTOINCREMENT)\b/i, 12],
    ],
    weak: [],
    conventions: { defaultStyle: 'snake' },
  },
  {
    id: 'shell',
    defaultExt: '.sh',
    fallbackBase: 'script',
    shebang: [/^#!.*\b(?:bash|sh|zsh|ash)\b/i],
    strong: [
      [/^#!.*\b(?:bash|sh|zsh|ash)\b/im, 24],
      [/\b(?:if\s+\[|fi\b|done\b|esac\b|\becho\s+["'$])/, 14],
    ],
    weak: [
      [/\bexport\s+[A-Z_][A-Z0-9_]*=/, 10],
      [/\bchmod\s+/, 8],
    ],
    negative: [
      [/^\s*FROM\s+[a-zA-Z0-9._/-]+/m, 14],
    ],
    conventions: { defaultStyle: 'snake' },
  },
  {
    id: 'dockerfile',
    defaultExt: '',
    fallbackBase: 'Dockerfile',
    strong: [
      [/^\s*FROM\s+(?:--platform=\S+\s+)?[a-zA-Z0-9._/${}:-]+(?:\s+AS\s+\w+)?\s*$/im, 26],
      [/^\s*(?:WORKDIR|ENTRYPOINT|CMD|EXPOSE|COPY|ADD|ENV|ARG)\s+/m, 16],
    ],
    weak: [
      [/^\s*RUN\s+/m, 8],
    ],
    conventions: { defaultStyle: 'raw' },
  },
  {
    id: 'groovy',
    defaultExt: '.gradle',
    fallbackBase: 'build',
    strong: [
      [/\bplugins\s*\{[\s\S]*\bid\s*(?:\(|['"])/, 20],
      [/\b(?:implementation|testImplementation|compileOnly)\s*(?:\(|['"])/, 18],
    ],
    weak: [
      [/\bdependencies\s*\{/, 10],
    ],
    conventions: { defaultStyle: 'camel' },
  },
];
