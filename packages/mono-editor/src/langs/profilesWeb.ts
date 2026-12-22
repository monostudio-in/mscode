// packages/smart-name/src/langs/profilesWeb.ts
// Table-driven LanguageProfile definitions for Web, SFC, Styling, Data, Markup, and Config formats.

import type { LanguageProfile } from '../types';

const JSX_GENERIC_PENALTY_RE = /\b[A-Za-z_]\w*<[A-Z]\w*\s*(?:,\s*[A-Za-z_]\w*\s*)*>/;

export const WEB_AND_DATA_PROFILES: LanguageProfile[] = [
  {
    id: 'tsx',
    defaultExt: '.tsx',
    fallbackBase: 'Component',
    exclusiveWith: ['jsx', 'html', 'vue', 'svelte', 'astro'],
    strong: [
      [/:\s*React\.(?:FC|ReactNode|ReactElement|ComponentType)\b/, 20],
      [/\buse(?:State|Ref|Callback|Memo)<[^>]+>/, 18],
      [/\bclassName\s*=[\s\S]{0,400}:\s*(?:string|number|boolean|React\.)/, 18],
      [/\b(?:return\s*\(|=>\s*\()\s*<[A-Za-z][A-Za-z0-9.]*(?:\s|>|\/>)/, 16],
    ],
    weak: [
      [/\b(?:import\s+React\b|\bfrom\s+['"]react['"]|\bclassName\s*=)/, 8],
      [/<\/[A-Za-z][A-Za-z0-9.]*>|<\/>/, 7],
      [/:\s*(?:string|number|boolean|void|unknown)\b/, 6],
    ],
    negative: [
      [JSX_GENERIC_PENALTY_RE, 10],
      [/\b(?:final|late|required\s+this\.|StatelessWidget|StatefulWidget)\b/, 16],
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
    exclusiveWith: ['tsx', 'html', 'vue', 'svelte', 'astro'],
    strong: [
      [/(?:\bimport\s+React\b|\bfrom\s+['"]react['"])[\s\S]{0,800}<(?:[A-Z]\w*|[a-z]+)(?:\s|>|\/>)/, 18],
      [/\bexport\s+(?:default\s+)?function\s+[A-Z]\w*\s*\([^)]*\)[\s\S]{0,500}return\s*\([\s\S]{0,300}</, 18],
      [/\bclassName\s*=\s*(?:\{|["'])/, 14],
    ],
    weak: [
      [/<\/[A-Za-z][A-Za-z0-9.]*>|<\/>/, 7],
      [/\b(?:useState|useEffect|useCallback|useMemo)\s*\(/, 8],
      [/\bconst\s+[A-Z]\w*\s*=\s*\([^)]*\)\s*=>/, 5],
    ],
    negative: [
      [/:\s*(?:string|number|boolean|React\.FC)\b|\binterface\s+[A-Z]/, 14],
      [JSX_GENERIC_PENALTY_RE, 10],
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
    exclusiveWith: ['javascript', 'java', 'csharp', 'dart', 'vue', 'svelte', 'astro'],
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
    negative: [
      [/\b(?:final|late)\s+[A-Z][\w<>, ]*\s+\w+\s*=|\brequired\s+this\./, 16],
    ],
    conventions: { defaultStyle: 'camel', classStyle: 'pascal', functionStyle: 'camel' },
    entry: { pattern: /\b(?:app|server)\.listen\s*\(/, fileName: 'server.ts' },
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
    exclusiveWith: ['typescript', 'python', 'vue', 'svelte', 'astro'],
    shebang: [/^#!.*\bnode\b/i],
    strong: [
      [/\b(?:module\.exports|exports\.\w+\s*=|require\s*\(\s*['"])/, 16],
      [/\bexport\s+(?:default\s+|const\s+|function\s+|class\s+)/, 10],
      [/\bconsole\.(?:log|error|warn)\s*\(/, 9],
      [/\b(?:document|window)\.(?:querySelector|getElementById|addEventListener)/, 12],
      [/\b(?:describe|it|test)\s*\(\s*['"`][\s\S]{0,400}\bexpect\s*\(/, 16],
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
    id: 'vue',
    defaultExt: '.vue',
    fallbackBase: 'AppView',
    isSfc: true,
    exclusiveWith: ['html', 'svelte', 'astro'],
    strong: [
      [/<template\b[^>]*>/i, 18],
      [/<script\b[^>]*>/i, 14],
      [/\b(?:defineProps|defineEmits|defineOptions|defineExpose)\b/, 18],
    ],
    weak: [
      [/\b(?:ref|computed|reactive|watch)\s*\(/, 8],
      [/\bv-(?:for|if|else|model|show|bind|on)\b/, 10],
      [/<style\b[^>]*scoped[^>]*>/i, 12],
    ],
    conventions: { defaultStyle: 'pascal', classStyle: 'pascal' },
  },
  {
    id: 'svelte',
    defaultExt: '.svelte',
    fallbackBase: 'AppView',
    isSfc: true,
    exclusiveWith: ['html', 'vue', 'astro'],
    strong: [
      [/\{#(?:if|each|await|key)\b/, 20],
      [/\{@html\b|\$state\s*\(/, 18],
      [/^\s*\$:\s+/m, 14],
    ],
    weak: [
      [/\b(?:on:[a-z]+|bind:[a-z]+)=/, 10],
      [/<script\b[^>]*>[\s\S]*<\/script>[\s\S]*<style\b/i, 8],
    ],
    conventions: { defaultStyle: 'pascal', classStyle: 'pascal' },
  },
  {
    id: 'astro',
    defaultExt: '.astro',
    fallbackBase: 'PageView',
    isSfc: true,
    exclusiveWith: ['html', 'vue', 'svelte', 'markdown'],
    strong: [
      [/^---\s*\r?\n[\s\S]{1,3000}?\b(?:const|let|import|export|interface|type)\b[\s\S]{0,3000}?\r?\n---\s*\r?\n[\s\S]*<[a-zA-Z]/, 26],
      [/\bAstro\.(?:props|glob|params|url|redirect)\b/, 22],
    ],
    weak: [
      [/<style\s+is:global\b|<script\s+is:inline\b/i, 12],
    ],
    conventions: { defaultStyle: 'pascal', classStyle: 'pascal' },
  },
  {
    id: 'html',
    defaultExt: '.html',
    fallbackBase: 'index',
    isDocument: true,
    exclusiveWith: ['tsx', 'jsx', 'xml', 'vue', 'svelte', 'astro'],
    strong: [
      [/<!DOCTYPE\s+html/i, 26],
      [/<html\b[\s\S]*<\/html>/i, 22],
      [/<(?:head|body|title|meta|link)\b[^>]*>/i, 12],
    ],
    weak: [
      [/<\/(?:div|span|p|h[1-6]|ul|li|section|header|footer|main|button|form|a)\s*>/i, 8],
    ],
    negative: [
      [/\bclassName\s*=|\bfrom\s+['"]react['"]/, 18],
      [/^<template(?:\s|>)/im, 16],
      [/\{#(?:if|each|await)\b/, 16],
    ],
    conventions: { defaultStyle: 'kebab' },
  },
  {
    id: 'xml',
    defaultExt: '.xml',
    fallbackBase: 'layout',
    isDocument: true,
    exclusiveWith: ['html'],
    modelines: [/^<\?xml\b/im],
    strong: [
      [/^<\?xml\b/im, 20],
      [/xmlns:android=["']http:\/\/schemas\.android\.com/, 24],
      [/<(?:manifest|application|LinearLayout|ConstraintLayout|RelativeLayout|FrameLayout|ScrollView|androidx\.\w+)\b/, 20],
      [/^<svg\b[^>]*xmlns=/im, 18],
    ],
    weak: [[/android:(?:layout_width|layout_height|id|text)=/, 12]],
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
    weak: [[/(?:display|color|margin|padding|font-size|background)\s*:\s*[^;]+;/, 6]],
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
    weak: [[/--[a-zA-Z0-9_-]+\s*:\s*[^;]+;/, 10]],
    negative: [[/\$[a-zA-Z_-][\w-]*\s*:|@mixin\b|@include\b/, 15]],
    conventions: { defaultStyle: 'kebab' },
  },
];
