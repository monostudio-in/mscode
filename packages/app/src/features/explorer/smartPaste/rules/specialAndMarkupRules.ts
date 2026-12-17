// src/features/explorer/smartPaste/rules/specialAndMarkupRules.ts
// Table-driven rules for special project files (package.json, Dockerfile, pubspec.yaml, etc.)
// and markup/layout naming (HTML titles & collision check, Android XML, Markdown, Vue/Svelte).

import { formatByCaseStyle } from '../conventions';
import type { NamingRule, RawCandidate, RuleContext } from '../types';
import { WEIGHTS } from '../weights';

interface SpecialFilePattern {
  fileName: string;
  test: (sample: string) => boolean;
}

const SPECIAL_FILE_TABLE: SpecialFilePattern[] = [
  {
    fileName: 'package.json',
    test: (s) =>
      /^\s*\{/.test(s) &&
      /"(?:scripts|dependencies|devDependencies|peerDependencies)"\s*:/.test(s),
  },
  {
    fileName: 'tsconfig.json',
    test: (s) => /^\s*\{/.test(s) && /"compilerOptions"\s*:/.test(s),
  },
  {
    fileName: 'pubspec.yaml',
    test: (s) =>
      /^\s*name\s*:\s*[a-z_]\w*/m.test(s) &&
      /^\s*(?:flutter|dependencies|environment|dev_dependencies)\s*:/m.test(s),
  },
  {
    fileName: 'Dockerfile',
    test: (s) =>
      /^\s*FROM\s+(?:--platform=\S+\s+)?[a-zA-Z0-9._/${}:-]+/im.test(s) &&
      /^\s*(?:WORKDIR|RUN|COPY|CMD|ENTRYPOINT|EXPOSE)\s+/im.test(s),
  },
  {
    fileName: 'docker-compose.yml',
    test: (s) =>
      /^\s*services\s*:/m.test(s) && /^\s*(?:image|build|ports|volumes)\s*:/m.test(s),
  },
  {
    fileName: 'AndroidManifest.xml',
    test: (s) => /<manifest\b[\s\S]*xmlns:android=/i.test(s),
  },
  {
    fileName: 'CMakeLists.txt',
    test: (s) => /\bcmake_minimum_required\s*\(|\badd_executable\s*\(/i.test(s),
  },
  {
    fileName: 'build.gradle.kts',
    test: (s) =>
      /\bplugins\s*\{[\s\S]*\bid\s*\(/.test(s) || /\bimplementation\s*\(/.test(s),
  },
  {
    fileName: 'build.gradle',
    test: (s) =>
      (/\bplugins\s*\{[\s\S]*\bid\s+['"]/.test(s) || /\bimplementation\s+['"]/.test(s)) &&
      !/\bid\s*\(/.test(s),
  },
  {
    fileName: 'vite.config.ts',
    test: (s) => /\bdefineConfig\s*\(/.test(s) && /\bfrom\s+['"]vite['"]/.test(s),
  },
  {
    fileName: 'tailwind.config.js',
    test: (s) => /\bcontent\s*:\s*\[[\s\S]*\btheme\s*:/.test(s),
  },
  {
    fileName: '.eslintrc.json',
    test: (s) => /^\s*\{/.test(s) && /"(?:extends|rules|env|parserOptions)"\s*:/.test(s),
  },
  {
    fileName: 'Makefile',
    test: (s) =>
      /^[a-zA-Z0-9_.-]+\s*:[^\n=]*\n\t/m.test(s) || /^\.PHONY\s*:/m.test(s),
  },
  {
    fileName: 'requirements.txt',
    test: (s) => {
      const lines = s.trim().split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
      return (
        lines.length >= 2 &&
        lines.every((l) => /^[a-zA-Z0-9_.-]+(?:\[[^\]]+\])?(?:[=<>!~]=?[0-9a-zA-Z.*+-]+)?$/.test(l.trim()))
      );
    },
  },
  {
    fileName: '.gitignore',
    test: (s) => {
      const lines = s.trim().split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
      return (
        lines.length >= 2 &&
        lines.some((l) => /^(?:node_modules\/?|\.env|dist\/?|build\/?|\*\.log|\.DS_Store)$/.test(l.trim()))
      );
    },
  },
];

export const specialFileRule: NamingRule = {
  id: 'special-file',
  applies: () => true,
  produce: (ctx: RuleContext): RawCandidate[] => {
    const sample = ctx.preprocess.analysisSample;
    const out: RawCandidate[] = [];

    for (const spec of SPECIAL_FILE_TABLE) {
      if (spec.test(sample)) {
        out.push({
          fileName: spec.fileName,
          explicitName: true,
          reasonCode: 'special-file',
          weight: WEIGHTS.specialFile,
          evidence: [{ reasonCode: 'special-file', weight: WEIGHTS.specialFile, detail: spec.fileName }],
        });
      }
    }

    return out;
  },
};

function extractTitleMatches(sample: string, regexes: RegExp[]): string[] {
  const titles: string[] = [];
  for (const re of regexes) {
    const m = re.exec(sample);
    if (m?.[1]) {
      titles.push(m[1].replace(/[`*_~]/g, '').trim());
    }
  }
  return titles;
}

export const markupRule: NamingRule = {
  id: 'markup-and-layout',
  applies: (ctx: RuleContext) =>
    ctx.language?.id === 'html' ||
    ctx.language?.id === 'markdown' ||
    ctx.language?.id === 'xml' ||
    ctx.language?.id === 'vue' ||
    ctx.language?.id === 'svelte',
  produce: (ctx: RuleContext): RawCandidate[] => {
    const sample = ctx.preprocess.analysisSample;
    const langId = ctx.language?.id;
    const out: RawCandidate[] = [];
    const lowerSiblings = new Set(ctx.siblings.map((s) => s.toLowerCase()));

    if (langId === 'html') {
      const titles = extractTitleMatches(sample, [
        /<title[^>]*>([^<]{2,80})<\/title>/i,
        /<h1[^>]*>([^<]{2,80})<\/h1>/i,
      ]);

      const indexExists = lowerSiblings.has('index.html');
      const indexWeight = indexExists
        ? WEIGHTS.entryPoint + WEIGHTS.entryExistsDelta
        : WEIGHTS.entryPoint;

      out.push({
        fileName: 'index.html',
        explicitName: true,
        reasonCode: 'entry-point',
        weight: indexWeight,
        evidence: [
          { reasonCode: 'entry-point', weight: WEIGHTS.entryPoint, detail: 'index.html' },
          ...(indexExists
            ? [{ reasonCode: 'collision-variant' as const, weight: WEIGHTS.entryExistsDelta }]
            : []),
        ],
      });

      titles.forEach((title, idx) => {
        const slug = formatByCaseStyle(title, 'kebab');
        if (slug && slug.length >= 2) {
          const w = WEIGHTS.markupTitle + (indexExists ? 12 : 0) - idx * 6;
          out.push({
            fileName: `${slug}.html`,
            explicitName: true,
            reasonCode: 'markup-title',
            weight: w,
            evidence: [{ reasonCode: 'markup-title', weight: w, detail: title }],
          });
        }
      });
    } else if (langId === 'markdown') {
      const titles = extractTitleMatches(sample, [/^#\s+(.{2,80})$/m]);
      titles.forEach((title, idx) => {
        const slug = formatByCaseStyle(title, 'kebab');
        if (slug && slug.length >= 2) {
          const w = WEIGHTS.markupTitle + 10 - idx * 6;
          out.push({
            fileName: `${slug}.md`,
            explicitName: true,
            reasonCode: 'markup-title',
            weight: w,
            evidence: [{ reasonCode: 'markup-title', weight: w, detail: title }],
          });
        }
      });

      if (!lowerSiblings.has('readme.md')) {
        out.push({
          fileName: 'README.md',
          explicitName: true,
          reasonCode: 'special-file',
          weight: WEIGHTS.markupTitle,
          evidence: [{ reasonCode: 'special-file', weight: WEIGHTS.markupTitle, detail: 'README.md' }],
        });
      }
    } else if (langId === 'xml') {
      if (/<manifest\b/i.test(sample)) {
        out.push({
          fileName: 'AndroidManifest.xml',
          explicitName: true,
          reasonCode: 'special-file',
          weight: WEIGHTS.specialFile,
          evidence: [{ reasonCode: 'special-file', weight: WEIGHTS.specialFile }],
        });
      } else if (/xmlns:android=["']http:\/\/schemas\.android\.com/.test(sample)) {
        const toolsCtx = /tools:context=["']\.?([A-Za-z0-9_]+)["']/.exec(sample);
        const hintName = toolsCtx?.[1]
          ? formatByCaseStyle(toolsCtx[1].replace(/Activity$|Fragment$/, ''), 'snake')
          : 'main';
        const prefix = /Fragment/i.test(toolsCtx?.[1] ?? '') ? 'fragment' : 'activity';
        const layoutName = `${prefix}_${hintName || 'main'}.xml`;
        out.push({
          fileName: layoutName,
          explicitName: true,
          reasonCode: 'special-file',
          weight: WEIGHTS.entryPoint,
          evidence: [{ reasonCode: 'special-file', weight: WEIGHTS.entryPoint, detail: layoutName }],
        });
      }
    } else if ((langId === 'vue' || langId === 'svelte') && ctx.symbols.primary) {
      const compName = formatByCaseStyle(ctx.symbols.primary.name, 'pascal');
      out.push({
        fileName: `${compName}.${langId}`,
        explicitName: true,
        reasonCode: 'primary-symbol',
        weight: WEIGHTS.primarySymbol,
        evidence: [{ reasonCode: 'primary-symbol', weight: WEIGHTS.primarySymbol, detail: compName }],
      });
    }

    return out;
  },
};
