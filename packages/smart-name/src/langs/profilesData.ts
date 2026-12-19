// packages/smart-name/src/langs/profilesData.ts
// Table-driven LanguageProfile definitions for JSON, YAML, TOML, Markdown, and MDX.

import type { LanguageProfile } from '../types';

export const DATA_AND_DOC_PROFILES: LanguageProfile[] = [
  {
    id: 'mdx',
    defaultExt: '.mdx',
    fallbackBase: 'document',
    isDocument: true,
    exclusiveWith: ['markdown', 'tsx', 'jsx'],
    customValidator: (trimmed) =>
      /^(?:import|export)\s+\S/m.test(trimmed) &&
      /^#{1,6}\s+\S+/m.test(trimmed)
        ? 22
        : 0,
    strong: [],
    weak: [
      [/^#{1,6}\s+\S+/m, 8],
      [/<[A-Z][A-Za-z0-9]*[\s/>]/, 8],
    ],
    conventions: { defaultStyle: 'kebab' },
  },
  {
    id: 'json',
    defaultExt: '.json',
    fallbackBase: 'data',
    isDocument: true,
    customValidator: (trimmed) => {
      if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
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
    negative: [[/\/\/|\/\*|\bexport\b|\bfunction\b|;\s*$/m, 18]],
    conventions: { defaultStyle: 'kebab' },
  },
  {
    id: 'yaml',
    defaultExt: '.yml',
    fallbackBase: 'config',
    isDocument: true,
    strong: [
      [/^(?:services|version|dependencies|dev_dependencies|on|jobs|workflows|apiVersion|kind|openapi|swagger)\s*:/m, 14],
      [/^[a-zA-Z_][\w-]*:\s*(?:\n[ \t]+-?\s*\w+:|\S+)/m, 9],
    ],
    weak: [[/^[ \t]*-\s+\w+:/m, 7]],
    negative: [[/[;{}]|\b(?:def|function|const|class|import|FROM)\b/, 18]],
    conventions: { defaultStyle: 'kebab' },
  },
  {
    id: 'toml',
    defaultExt: '.toml',
    fallbackBase: 'config',
    isDocument: true,
    strong: [
      [/^\s*\[(?:package|dependencies|tool\.[\w.-]+|build-system)\]\s*$/m, 20],
      [/^\s*[a-zA-Z_][\w-]*\s*=\s*(?:"[^"]*"|\[[^\]]*\])\s*$/m, 10],
    ],
    weak: [],
    negative: [[/[;{}]|\bdef\b|\bimport\b/, 16]],
    conventions: { defaultStyle: 'kebab' },
  },
  {
    id: 'markdown',
    defaultExt: '.md',
    fallbackBase: 'notes',
    isDocument: true,
    strong: [
      [/^#{1,6}\s+\S+[\s\S]{0,1200}(?:\[[^\]]+\]\([^)]+\)|^```|^[-*]\s+\[[ xX]\])/m, 18],
      [/^\|[^|\n]+\|[^|\n]+\|\s*\n\|[-:|\s]+\|/m, 16],
      [/^#{1,3}\s+\S+[\s\S]{0,600}\n[ \t]*\n\S+/m, 14],
    ],
    weak: [
      [/^#{1,3}\s+\S+/m, 8],
      [/^[-*]\s+\S+/m, 4],
    ],
    negative: [[/#\s*(?:include|define|ifdef|pragma)\b|^\s*(?:FROM|import|const|def|class)\b/m, 16]],
    conventions: { defaultStyle: 'kebab' },
  },
];
