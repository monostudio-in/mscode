// src/features/explorer/smartPaste/languages/profilesWeb.ts
// Table-driven LanguageProfile definitions for Web, Styling, Data, Markup, and Config formats.

import type { LanguageProfile } from '../types';

export const WEB_AND_DATA_PROFILES: LanguageProfile[] = [
  {
    id: 'tsx',
    defaultExt: '.tsx',
    fallbackBase: 'Component',
    exclusiveWith: ['jsx', 'html', 'vue', 'svelte'],
    strong: [
      [/\b(?:interface|type)\s+[A-Z]\w*[\s\S]{0,400}<[A-Za-z][^>]*>/, 18],
      [/:\s*React\.(?:FC|ReactNode|ReactElement|ComponentType)\b/, 20],
      [/\buse(?:State|Ref|Callback|Memo)<[^>]+>/, 18],
      [/\bclassName\s*=[\s\S]{0,400}:\s*(?:string|number|boolean|React\.)/, 18],
    ],
    weak: [
      [/\b(?:import\s+React\b|\bfrom\s+['"]react['"]|\bclassName\s*=)/, 8],
      [/<[A-Z][A-Za-z0-9]*\b|<\/[A-Za-z][A-Za-z0-9]*>|<\/>/, 6],
      [/:\s*(?:string|number|boolean|void|unknown)\b/, 6],
    ],
    conventions: { defaultStyle: 'camel', classStyle: 'pascal', functionStyle: 'camel' },
    test: {
      detectPattern: /\b(?:describe|it|test)\s*\(\s*['"`]/,
      subjectImportPattern: /import\s+(?:[^'"]+\s+from\s+)?['"]\.\/([^/'"]+)['"]/,
      formatTestName: (s, ext, useSpec) => `${s}.${useSpec ? 'spec' : 'test'}${ext}`,
    },
  },
  {
    id: 'jsx',
    defaultExt: '.jsx',
    fallbackBase: 'Component',
    exclusiveWith: ['tsx', 'html', 'vue', 'svelte'],
    strong: [
      [/(?:\bimport\s+React\b|\bfrom\s+['"]react['"])[\s\S]{0,800}<(?:[A-Z]\w*|[a-z]+)(?:\s|>)/, 18],
      [/\bexport\s+(?:default\s+)?function\s+[A-Z]\w*\s*\([^)]*\)[\s\S]{0,500}return\s*\([\s\S]{0,300}</, 18],
      [/\bclassName\s*=\s*(?:\{|["'])/, 14],
    ],
    weak: [
      [/<[A-Z][A-Za-z0-9]*\b|<\/[A-Za-z][A-Za-z0-9]*>|<\/>/, 6],
      [/\b(?:useState|useEffect|useCallback|useMemo)\s*\(/, 8],
      [/\bconst\s+[A-Z]\w*\s*=\s*\([^)]*\)\s*=>/, 5],
    ],
    negative: [
      [/:\s*(?:string|number|boolean|React\.FC)\b|\binterface\s+[A-Z]/, 14],
    ],
    conventions: { defaultStyle: 'camel', classStyle: 'pascal', functionStyle: 'camel' },
    test: {
      detectPattern: /\b(?:describe|it|test)\s*\(\s*['"`]/,
      subjectImportPattern: /import\s+(?:[^'"]+\s+from\s+)?['"]\.\/([^/'"]+)['"]/,
      formatTestName: (s, ext, useSpec) => `${s}.${useSpec ? 'spec' : 'test'}${ext}`,
    },
  },
  {
    id: 'typescript',
    defaultExt: '.ts',
    fallbackBase: 'index',
    exclusiveWith: ['javascript', 'java', 'csharp', 'dart'],
    strong: [
      [/\b(?:export\s+)?interface\s+[A-Z]\w*\s*(?:<[^>]+>)?\s*\{/, 16],
      [/\b(?:export\s+)?type\s+[A-Z]\w*\s*(?:<[^>]+>)?\s*=/, 15],
      [/\bimport\s+type\s+/, 16],
      [/:\s*(?:string|number|boolean|void|unknown|never|any|Record<|Promise<)\b/, 12],
      [/\bas\s+const\b|\benum\s+[A-Z]\w*\s*\{/, 12],
    ],
    weak: [
      [/\b(?:export\s+(?:default|const|function|class|async)|import\s+.+\s+from\s+['"])/, 5],
      [/\b(?:const|let)\s+\w+\s*:/, 6],
    ],
    conventions: { defaultStyle: 'camel', classStyle: 'pascal', functionStyle: 'camel' },
    entry: {
      pattern: /\b(?:app|server)\.listen\s*\(/,
      fileName: 'server.ts',
    },
    test: {
      detectPattern: /\b(?:describe|it|test)\s*\(\s*['"`]/,
      subjectImportPattern: /import\s+(?:[^'"]+\s+from\s+)?['"]\.\/([^/'"]+)['"]/,
      formatTestName: (s, ext, useSpec) => `${s}.${useSpec ? 'spec' : 'test'}${ext}`,
    },
  },
  {
    id: 'javascript',
    defaultExt: '.js',
    fallbackBase: 'index',
    exclusiveWith: ['typescript', 'python'],
    shebang: [/^#!.*\bnode\b/i],
    strong: [
      [/\b(?:module\.exports|exports\.\w+\s*=|require\s*\(\s*['"])/, 16],
      [/\bexport\s+(?:default\s+|const\s+|function\s+|class\s+)/, 10],
      [/\bconsole\.(?:log|error|warn)\s*\(/, 9],
      [/\b(?:document|window)\.(?:querySelector|getElementById|addEventListener)/, 12],
    ],
    weak: [
      [/\b(?:const|let|var)\s+[a-zA-Z_$]\w*\s*=/, 7],
      [/\bfunction\s+[a-zA-Z_$]\w*\s*\(/, 7],
      [/=>\s*\{/, 6],
    ],
    negative: [
      [/\binterface\s+[A-Z]\w*|\bimport\s+type\b|:\s*(?:string|number|boolean)\b/, 14],
    ],
    conventions: { defaultStyle: 'camel', classStyle: 'pascal', functionStyle: 'camel' },
    entry: {
      pattern: /\b(?:app|server|http)\.createServer|\b(?:app|server)\.listen\s*\(/,
      fileName: 'server.js',
    },
    test: {
      detectPattern: /\b(?:describe|it|test)\s*\(\s*['"`][\s\S]{0,600}\bexpect\s*\(/,
      subjectImportPattern: /(?:require\s*\(\s*['"]\.\/([^/'"]+)['"]|from\s+['"]\.\/([^/'"]+)['"])/,
      formatTestName: (s, ext, useSpec) => `${s}.${useSpec ? 'spec' : 'test'}${ext}`,
    },
  },
  {
    id: 'html',
    defaultExt: '.html',
    fallbackBase: 'index',
    exclusiveWith: ['tsx', 'jsx', 'xml', 'vue', 'svelte'],
    strong: [
      [/<!DOCTYPE\s+html/i, 26],
      [/<html\b[\s\S]*<\/html>/i, 22],
      [/<(?:head|body|title|meta|link|script|style)\b[^>]*>/i, 12],
    ],
    weak: [
      [/<\/(?:div|span|p|h[1-6]|ul|li|section|header|footer|main|button|form|a)\s*>/i, 8],
    ],
    negative: [
      [/\bclassName\s*=|\bfrom\s+['"]react['"]/, 18],
      [/^<template(?:\s|>)/im, 14],
    ],
    conventions: { defaultStyle: 'kebab' },
  },
  {
    id: 'vue',
    defaultExt: '.vue',
    fallbackBase: 'Component',
    exclusiveWith: ['html', 'svelte'],
    strong: [
      [/<template(?:\s|>)/i, 16],
      [/<script(?:\s+setup|\s+lang=["']ts["'])?\s*>/i, 14],
    ],
    weak: [
      [/\b(?:defineProps|defineEmits|ref\s*\(|computed\s*\()/, 10],
    ],
    conventions: { defaultStyle: 'pascal', classStyle: 'pascal' },
  },
  {
    id: 'svelte',
    defaultExt: '.svelte',
    fallbackBase: 'Component',
    exclusiveWith: ['html', 'vue'],
    strong: [
      [/\{#(?:if|each|await|key)\b/, 18],
      [/^\s*\$:\s+/m, 14],
    ],
    weak: [
      [/<script\b[^>]*>[\s\S]*<\/script>[\s\S]*<style\b/i, 8],
    ],
    conventions: { defaultStyle: 'pascal', classStyle: 'pascal' },
  },
  {
    id: 'xml',
    defaultExt: '.xml',
    fallbackBase: 'layout',
    exclusiveWith: ['html'],
    modelines: [/^<\?xml\b/im],
    strong: [
      [/^<\?xml\b/im, 20],
      [/xmlns:android=["']http:\/\/schemas\.android\.com/, 24],
      [/<(?:manifest|application|LinearLayout|ConstraintLayout|RelativeLayout|FrameLayout|ScrollView|androidx\.\w+)\b/, 20],
      [/^<svg\b[^>]*xmlns=/im, 18],
    ],
    weak: [
      [/android:(?:layout_width|layout_height|id|text)=/, 12],
    ],
    conventions: { defaultStyle: 'snake' },
  },
  {
    id: 'scss',
    defaultExt: '.scss',
    fallbackBase: 'styles',
    exclusiveWith: ['css'],
    strong: [
      [/\$[a-zA-Z_-][\w-]*\s*:/, 16],
      [/@(?:mixin|include|extend|use|forward)\b/, 18],
      [/&\s*[:.[\w-]/, 14],
    ],
    weak: [
      [/(?:display|color|margin|padding|font-size|background)\s*:\s*[^;]+;/, 6],
    ],
    conventions: { defaultStyle: 'kebab' },
  },
  {
    id: 'css',
    defaultExt: '.css',
    fallbackBase: 'styles',
    exclusiveWith: ['scss'],
    strong: [
      [/(?:^|\n)\s*(?::root|[.#@a-zA-Z][\w\-*, >:()[\].]*)\s*\{[^}]*(?:display|color|margin|padding|font-size|background|flex|grid|border|position)\s*:[^;]+;/m, 18],
      [/@media\s*\([^)]+\)\s*\{/, 16],
    ],
    weak: [
      [/--[a-zA-Z0-9_-]+\s*:\s*[^;]+;/, 10],
    ],
    negative: [
      [/\$[a-zA-Z_-][\w-]*\s*:|@mixin\b|@include\b/, 15],
    ],
    conventions: { defaultStyle: 'kebab' },
  },
  {
    id: 'json',
    defaultExt: '.json',
    fallbackBase: 'data',
    customValidator: (trimmed) => {
      if (
        (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
        (trimmed.startsWith('[') && trimmed.endsWith(']'))
      ) {
        try {
          JSON.parse(trimmed);
          return 40;
        } catch {
          return 0;
        }
      }
      return 0;
    },
    strong: [
      [/^\s*\{[\s\S]*"[^"]+"\s*:/, 14],
      [/^\s*\[\s*\{[\s\S]*"[^"]+"\s*:/, 14],
    ],
    weak: [],
    negative: [
      [/\/\/|\/\*|\bexport\b|\bfunction\b|;\s*$/m, 18],
    ],
    conventions: { defaultStyle: 'kebab' },
  },
  {
    id: 'yaml',
    defaultExt: '.yml',
    fallbackBase: 'config',
    strong: [
      [/^(?:services|version|dependencies|dev_dependencies|on|jobs|workflows)\s*:/m, 14],
      [/^[a-zA-Z_][\w-]*:\s*(?:\n[ \t]+-?\s*\w+:|\S+)/m, 9],
    ],
    weak: [
      [/^[ \t]*-\s+\w+:/m, 7],
    ],
    negative: [
      [/[;{}]|\b(?:def|function|const|class|import|FROM)\b/, 18],
    ],
    conventions: { defaultStyle: 'kebab' },
  },
  {
    id: 'toml',
    defaultExt: '.toml',
    fallbackBase: 'config',
    strong: [
      [/^\s*\[(?:package|dependencies|tool\.[\w.-]+|build-system)\]\s*$/m, 20],
      [/^\s*[a-zA-Z_][\w-]*\s*=\s*(?:"[^"]*"|\[[^\]]*\])\s*$/m, 10],
    ],
    weak: [],
    negative: [
      [/[;{}]|\bdef\b|\bimport\b/, 16],
    ],
    conventions: { defaultStyle: 'kebab' },
  },
  {
    id: 'markdown',
    defaultExt: '.md',
    fallbackBase: 'README',
    strong: [
      [/^#{1,6}\s+\S+[\s\S]{0,600}(?:\[[^\]]+\]\([^)]+\)|^```|^[-*]\s+\[[ xX]\])/m, 16],
      [/^\|[^|\n]+\|[^|\n]+\|\s*\n\|[-:|\s]+\|/m, 16],
    ],
    weak: [
      [/^#{1,3}\s+\S+/m, 8],
      [/^[-*]\s+\S+/m, 4],
    ],
    negative: [
      [/#\s*(?:include|define|ifdef|pragma)\b|^\s*(?:FROM|import|const|def|class)\b/m, 16],
    ],
    conventions: { defaultStyle: 'kebab' },
  },
];
