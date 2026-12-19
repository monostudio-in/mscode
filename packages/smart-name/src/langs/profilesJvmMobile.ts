// packages/smart-name/src/langs/profilesJvmMobile.ts
// Table-driven LanguageProfile definitions for Dart/Flutter, JVM (.NET, Java, Kotlin), and Swift.
// Strengthened with non-import signals (B5).

import type { LanguageProfile } from '../types';

export const JVM_AND_MOBILE_PROFILES: LanguageProfile[] = [
  {
    id: 'dart',
    defaultExt: '.dart',
    fallbackBase: 'main',
    exclusiveWith: ['java', 'csharp', 'kotlin', 'typescript', 'javascript', 'tsx', 'jsx'],
    shebang: [/^#!.*\bdart\b/i],
    prefersHeaderLeafFirst: true,
    strong: [
      [/\bimport\s+['"]package:[^'"]+\.dart['"]\s*;/, 22],
      [/\bimport\s+['"]dart:[^'"]+['"]\s*;/, 22],
      [/\b(?:StatelessWidget|StatefulWidget|BuildContext|Widget\s+build\s*\()/, 22],
      [/\bFuture<[^>]+>\s+\w+\s*\(/, 18],
      [/\brequired\s+this\./, 18],
      [/\bextends\s+State<[^>]+>/, 20],
      [/\bclass\s+[A-Z]\w*\s+extends\s+[A-Z]\w*\s+with\s+[A-Z]\w*/, 18],
      [/\b(?:final|var|const)\s+(?:Map|List|Set|Future|Stream|Iterable)<[^>]+>\s+_?[a-zA-Z]\w*\s*=/, 18],
    ],
    weak: [
      [/\bvoid\s+main\s*\(/, 11],
      [/\bvoid\s+[a-z_]\w*\s*\([^)]*\)\s*(?:async\s*)?\{/, 7],
      [/\b(?:final|var|const)\s+[A-Z][A-Za-z0-9_?<>]*\s+_?[a-zA-Z]\w*\s*=/, 10],
      [/\blate\s+(?:final\s+)?[A-Z]\w*/, 10],
      [/@override\b/, 8],
      [/\brunApp\s*\(/, 14],
    ],
    negative: [
      [/\bconsole\.log\b|\bfunction\s+\w+|\bexport\s+(?:default|const|function|class)\b/, 14],
    ],
    conventions: { defaultStyle: 'snake', classStyle: 'snake', functionStyle: 'snake' },
    entry: {
      pattern: /\b(?:void|Future<[^>]+>)\s+main\s*\(/,
      fileName: 'main.dart',
    },
  },
  {
    id: 'csharp',
    defaultExt: '.cs',
    fallbackBase: 'Program',
    exclusiveWith: ['java', 'kotlin', 'go', 'dart'],
    strong: [
      [/\busing\s+System(?:\.[A-Za-z_]\w*)*\s*;/, 22],
      [/\bnamespace\s+[A-Z][\w.]*\s*(?:\{|;)/, 20],
      [/\bConsole\.Write(?:Line)?\s*\(/, 18],
      [/\b(?:async\s+Task(?:<[^>]+>)?|IActionResult|IEnumerable<|var\s+\w+\s*=\s*new\s+)/, 14],
      [/\bpublic\s+\w+\s+[A-Z]\w*\s*\{\s*get;\s*(?:private\s+|init\s+|set\s*;)/, 18],
    ],
    weak: [
      [/\busing\s+[A-Z][\w.]*\s*;/, 10],
      [/\b(?:string|bool)\[\]\s+args\b/, 12],
      [/\bpublic\s+(?:static\s+)?class\s+[A-Z]\w*/, 7],
    ],
    negative: [
      [/\bimport\s+java\.|\bSystem\.out\.print|\bpackage\s+[a-z][\w.]*\s*;/, 18],
    ],
    conventions: { defaultStyle: 'pascal', classStyle: 'pascal', functionStyle: 'pascal' },
    entry: {
      pattern: /\bstatic\s+(?:async\s+)?(?:void|Task|int)\s+Main\s*\(/,
      fileName: 'Program.cs',
    },
  },
  {
    id: 'java',
    defaultExt: '.java',
    fallbackBase: 'Main',
    exclusiveWith: ['csharp', 'kotlin', 'go', 'dart'],
    mandatoryClassFilename: true,
    strong: [
      [/^\s*package\s+[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)*\s*;/m, 22],
      [/\bpublic\s+static\s+void\s+main\s*\(\s*String/, 24],
      [/\bSystem\.out\.print(?:ln)?\s*\(/, 20],
      [/\bimport\s+(?:java|javax|jakarta|org\.junit)\./, 20],
    ],
    weak: [
      [/\bpublic\s+class\s+[A-Z]\w*/, 8],
      [/@Override\b|@Test\b/, 7],
    ],
    negative: [
      [/\busing\s+System\b|\bnamespace\s+[A-Z]|\bfunc\s+\w+\s*\(/, 20],
    ],
    conventions: { defaultStyle: 'pascal', classStyle: 'pascal', functionStyle: 'camel' },
    entry: {
      pattern: /\bpublic\s+static\s+void\s+main\s*\(/,
      fileName: 'Main.java',
    },
    test: {
      detectPattern: /@Test\b/,
      formatTestName: (s, ext) => (s.endsWith('Test') ? `${s}${ext}` : `${s}Test${ext}`),
    },
  },
  {
    id: 'kotlin',
    defaultExt: '.kt',
    fallbackBase: 'Main',
    exclusiveWith: ['java', 'csharp', 'go', 'swift'],
    strong: [
      [/\bfun\s+main\s*\(/, 18],
      [/\bdata\s+class\s+[A-Z]\w*/, 20],
      [/\bimport\s+(?:kotlin|kotlinx|androidx)\./, 18],
      [/\bfun\s+\w+\s*\([^)]*\)\s*(?::\s*[A-Z][\w<>?]*)?\s*(?:\{|=)/, 14],
    ],
    weak: [
      [/\bval\s+[a-zA-Z_]\w*\s*(?::|\s*=)/, 6],
      [/\bprintln\s*\(/, 6],
    ],
    negative: [[/;\s*$/m, 6]],
    conventions: { defaultStyle: 'pascal', classStyle: 'pascal', functionStyle: 'camel' },
    entry: {
      pattern: /\bfun\s+main\s*\(/,
      fileName: 'Main.kt',
    },
  },
  {
    id: 'swift',
    defaultExt: '.swift',
    fallbackBase: 'main',
    exclusiveWith: ['kotlin'],
    strong: [
      [/\bimport\s+(?:SwiftUI|UIKit|Foundation)\b/, 22],
      [/\bvar\s+body\s*:\s*some\s+View\b/, 22],
      [/\bguard\s+let\b|\bstruct\s+[A-Z]\w*\s*:\s*View\b/, 18],
      [/\bfunc\s+[a-z_]\w*\s*\([^)]*\)\s*->\s*[A-Z][\w<>?[\]]*\s*\{/, 16],
    ],
    weak: [
      [/\bfunc\s+[a-z_]\w*\s*\([^)]*\)\s*(?:->\s*[A-Z]\w*)?/, 10],
      [/\blet\s+\w+\s*:/, 6],
    ],
    conventions: { defaultStyle: 'pascal', classStyle: 'pascal', functionStyle: 'camel' },
  },
];
