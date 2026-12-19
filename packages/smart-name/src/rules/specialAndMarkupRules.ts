// packages/smart-name/src/rules/specialAndMarkupRules.ts
// Table-driven rules for special project files (package.json, Dockerfile, pubspec.yaml, etc.)
// and markup/document naming (B2 gated README/CHANGELOG/CONTRIBUTING, HTML, Markdown, MDX, XML, prose).

import { formatByCaseStyle } from '../text/case';
import { buildHeadingSlug, buildProseSlug } from '../text/grammar';
import type { NamingRule, RawCandidate, RuleContext } from '../types';
import { WEIGHTS } from '../weights';

// Special file patterns moved to ./specialFiles.ts

function isAtWorkspaceRoot(ctx: RuleContext): boolean {
  if (!ctx.targetDir || !ctx.workspacePath) return true;
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  return norm(ctx.targetDir) === norm(ctx.workspacePath);
}

function countReadmeSections(sample: string): number {
  const sections = sample.match(/^#{1,3}\s+(?:install(?:ation)?|usage|getting\s+started|license|contributing|features|quick\s*start|api|configuration)\b/gim);
  return sections ? new Set(sections.map((s) => s.toLowerCase())).size : 0;
}

function matchesProjectName(heading: string, workspacePath?: string | null): boolean {
  if (!workspacePath) return false;
  const folder = workspacePath.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() ?? '';
  if (!folder) return false;
  const hSlug = formatByCaseStyle(heading, 'kebab');
  const fSlug = formatByCaseStyle(folder, 'kebab');
  return Boolean(hSlug && fSlug && (hSlug === fSlug || hSlug.includes(fSlug) || fSlug.includes(hSlug)));
}

function extractTitleMatches(sample: string, regexes: RegExp[]): string[] {
  const titles: string[] = [];
  for (const re of regexes) {
    const m = re.exec(sample);
    if (m?.[1]) titles.push(m[1].replace(/[`*_~]/g, '').trim());
  }
  return titles;
}

export const markupRule: NamingRule = {
  id: 'markup-and-layout',
  applies: (ctx: RuleContext) =>
    ctx.language?.id === 'html' ||
    ctx.language?.id === 'markdown' ||
    ctx.language?.id === 'mdx' ||
    ctx.language?.id === 'xml' ||
    ctx.preprocess.documentShape === 'mixed' ||
    !ctx.language,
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
      const indexWeight = indexExists ? WEIGHTS.entryPoint + WEIGHTS.entryExistsDelta : WEIGHTS.entryPoint;

      out.push({
        fileName: 'index.html',
        explicitName: true,
        reasonCode: 'entry-point',
        weight: indexWeight,
        skipTemplateAffix: true,
        evidence: [
          { reasonCode: 'entry-point', weight: WEIGHTS.entryPoint, detail: 'index.html' },
          ...(indexExists ? [{ reasonCode: 'collision-variant' as const, weight: WEIGHTS.entryExistsDelta }] : []),
        ],
      });

      titles.forEach((title, idx) => {
        const slug = buildHeadingSlug(title);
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
    } else if (langId === 'markdown' || langId === 'mdx' || ctx.preprocess.documentShape === 'mixed') {
      const ext = langId === 'mdx' ? '.mdx' : '.md';
      const titles = extractTitleMatches(sample, [
        /^#\s+(.{2,100})$/m,
        /^(.{2,80})\n={3,}\s*$/m,
      ]);
      const primaryHeading = titles[0] ?? '';

      titles.forEach((title, idx) => {
        const slug = buildHeadingSlug(title);
        if (slug && slug.length >= 2) {
          const w = WEIGHTS.markupTitle + 8 - idx * 6;
          out.push({
            fileName: `${slug}${ext}`,
            explicitName: true,
            reasonCode: 'markup-title',
            weight: w,
            evidence: [{ reasonCode: 'markup-title', weight: w, detail: title }],
          });
        }
      });

      // B2: Gate README.md / CHANGELOG.md / CONTRIBUTING.md strictly to root + absent + shape match
      if (ext === '.md' && isAtWorkspaceRoot(ctx)) {
        const hasReadme = Array.from(lowerSiblings).some((s) => /^readme(?:\.md)?$/.test(s));
        const looksLikeReadme =
          countReadmeSections(sample) >= 2 ||
          matchesProjectName(primaryHeading, ctx.workspacePath);
        if (!hasReadme && looksLikeReadme) {
          out.push({
            fileName: 'README.md',
            explicitName: true,
            reasonCode: 'special-file',
            weight: WEIGHTS.specialFile,
            skipTemplateAffix: true,
            evidence: [{ reasonCode: 'special-file', weight: WEIGHTS.specialFile, detail: 'README.md' }],
          });
        }
        if (!lowerSiblings.has('changelog.md') && /^#\s*changelog\b/im.test(sample) && /^##\s+\[?\d+\.\d+/m.test(sample)) {
          out.push({
            fileName: 'CHANGELOG.md',
            explicitName: true,
            reasonCode: 'special-file',
            weight: WEIGHTS.specialFile,
            skipTemplateAffix: true,
            evidence: [{ reasonCode: 'special-file', weight: WEIGHTS.specialFile, detail: 'CHANGELOG.md' }],
          });
        }
        if (!lowerSiblings.has('contributing.md') && /^#\s*contributing\b/im.test(sample)) {
          out.push({
            fileName: 'CONTRIBUTING.md',
            explicitName: true,
            reasonCode: 'special-file',
            weight: WEIGHTS.specialFile,
            skipTemplateAffix: true,
            evidence: [{ reasonCode: 'special-file', weight: WEIGHTS.specialFile, detail: 'CONTRIBUTING.md' }],
          });
        }
      }

      // First-sentence / prose fallback for markdown with no heading
      if (titles.length === 0) {
        const proseSlug = buildProseSlug(sample);
        if (proseSlug && proseSlug.length >= 2) {
          out.push({
            fileName: `${proseSlug}${ext}`,
            explicitName: true,
            reasonCode: 'markup-title',
            weight: WEIGHTS.topicTerm,
            evidence: [{ reasonCode: 'markup-title', weight: WEIGHTS.topicTerm, detail: proseSlug }],
          });
        }
      }
    } else if (langId === 'xml') {
      if (/<manifest\b/i.test(sample)) {
        out.push({
          fileName: 'AndroidManifest.xml',
          explicitName: true,
          reasonCode: 'special-file',
          weight: WEIGHTS.specialFile,
          skipTemplateAffix: true,
          evidence: [{ reasonCode: 'special-file', weight: WEIGHTS.specialFile }],
        });
      } else if (/^<svg\b/im.test(sample)) {
        const svgTitle = extractTitleMatches(sample, [/<title[^>]*>([^<]{2,60})<\/title>/i])[0];
        const slug = svgTitle ? buildHeadingSlug(svgTitle) : 'icon';
        out.push({
          fileName: `${slug || 'icon'}.svg`,
          explicitName: true,
          reasonCode: 'markup-title',
          weight: WEIGHTS.markupTitle,
          evidence: [{ reasonCode: 'markup-title', weight: WEIGHTS.markupTitle, detail: svgTitle || 'svg' }],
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
          skipTemplateAffix: true,
          evidence: [{ reasonCode: 'special-file', weight: WEIGHTS.entryPoint, detail: layoutName }],
        });
      }
    } else if (!langId) {
      // B3: Single-line or multi-line plain prose with no detected language
      const proseSlug = buildProseSlug(sample);
      if (proseSlug && proseSlug.length >= 2) {
        const ext = '.md';
        out.push({
          fileName: `${proseSlug}${ext}`,
          explicitName: true,
          reasonCode: 'markup-title',
          weight: WEIGHTS.topicTerm,
          evidence: [{ reasonCode: 'markup-title', weight: WEIGHTS.topicTerm, detail: proseSlug }],
        });
      }
    }

    return out;
  },
};
