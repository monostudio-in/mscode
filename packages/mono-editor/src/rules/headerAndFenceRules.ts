// packages/smart-name/src/rules/headerAndFenceRules.ts
// Naming rules for top-of-file comment path headers and Markdown fence filename hints.
// Uses injected knownExtensions set (zero @mono/editor imports).

import { createDefaultLanguageCatalog } from '../host';
import type { NamingRule, RawCandidate, RuleContext } from '../types';
import { WEIGHTS } from '../weights';

const HEADER_COMMENT_PATH_RE =
  /(?:^|[\s:'"`(])((?:[a-zA-Z0-9_.@[\]-]+\/)*[a-zA-Z0-9_.@[\]-]+\.[a-zA-Z0-9]{1,10})(?=$|[\s*'")\]`])/;
const DEFAULT_KNOWN_EXTS = createDefaultLanguageCatalog().knownExtensions();

export interface ExtractedHeaderPath {
  fullPath: string;
  leafName: string;
  ext: string;
}

export function extractHeaderCommentPaths(
  sample: string,
  knownExtensions: ReadonlySet<string> = DEFAULT_KNOWN_EXTS,
): ExtractedHeaderPath[] {
  const lines = sample.split('\n').slice(0, 12);
  const results: ExtractedHeaderPath[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const isCommentLine =
      line.startsWith('//') ||
      line.startsWith('/*') ||
      line.startsWith('*') ||
      line.startsWith('<!--') ||
      line.startsWith('--') ||
      (line.startsWith('#') && !/^#(?:!|include\b|define\b|ifdef\b|ifndef\b|pragma\b)/i.test(line));

    if (!isCommentLine) continue;

    const uncommented = line
      .replace(/^(?:\/\/+|\/\*+|\*+|#+|<!--+|--+)\s*/, '')
      .replace(/\s*(?:\*\/|-->)$/, '')
      .replace(/^(?:file(?:path|name)?|path)\s*:\s*/i, '')
      .trim();

    if (
      !uncommented ||
      /^https?:\/\//i.test(uncommented) ||
      /^(?:copyright|eslint-|prettier-|@ts-|nosec|nolint)/i.test(uncommented)
    ) {
      continue;
    }

    const match = HEADER_COMMENT_PATH_RE.exec(uncommented);
    if (!match?.[1]) continue;

    const fullPath = match[1].replace(/^\.\//, '');
    const leafName = fullPath.split('/').filter(Boolean).pop() || fullPath;
    const dot = leafName.lastIndexOf('.');
    const ext = dot > 0 ? leafName.slice(dot).toLowerCase() : '';
    if (!ext) continue;

    if (
      knownExtensions.has(ext) ||
      DEFAULT_KNOWN_EXTS.has(ext) ||
      /^\.(?:tsx|jsx|mjs|cjs|gradle|vue|svelte|astro|mdx|proto|prisma)$/.test(ext)
    ) {
      results.push({ fullPath, leafName, ext });
    }
  }

  return results;
}

export const headerPathRule: NamingRule = {
  id: 'header-path',
  applies: (ctx: RuleContext) =>
    extractHeaderCommentPaths(ctx.preprocess.analysisSample, ctx.knownExtensions).length > 0,
  produce: (ctx: RuleContext): RawCandidate[] => {
    const paths = extractHeaderCommentPaths(ctx.preprocess.analysisSample, ctx.knownExtensions);
    const out: RawCandidate[] = [];

    paths.slice(0, 2).forEach((item, idx) => {
      const leafWeight = WEIGHTS.headerPath - idx * 6;
      out.push({
        fileName: item.leafName,
        explicitName: true,
        reasonCode: 'header-path-leaf',
        weight: leafWeight,
        fromHeaderOrFence: true,
        skipTemplateAffix: true,
        evidence: [{ reasonCode: 'header-path-leaf', weight: leafWeight, detail: item.leafName }],
      });

      if (item.fullPath !== item.leafName) {
        const pathWeight = leafWeight - 2;
        out.push({
          fileName: item.fullPath,
          explicitName: true,
          reasonCode: 'header-path',
          weight: pathWeight,
          fromHeaderOrFence: true,
          skipTemplateAffix: true,
          evidence: [{ reasonCode: 'header-path', weight: pathWeight, detail: item.fullPath }],
        });
      }
    });

    return out;
  },
};

export const fenceTitleRule: NamingRule = {
  id: 'fence-title',
  applies: (ctx: RuleContext) =>
    Boolean(ctx.preprocess.fenceFilenameHint || ctx.preprocess.filenameLineHint),
  produce: (ctx: RuleContext): RawCandidate[] => {
    const out: RawCandidate[] = [];
    const hints = [
      { raw: ctx.preprocess.fenceFilenameHint, reason: 'fence-title' as const, weight: WEIGHTS.fenceTitle },
      { raw: ctx.preprocess.filenameLineHint, reason: 'filename-line' as const, weight: WEIGHTS.fenceTitle },
    ];

    for (const h of hints) {
      if (!h.raw) continue;
      const cleanPath = h.raw.trim().replace(/^\.\//, '');
      const leaf = cleanPath.split('/').filter(Boolean).pop() || cleanPath;

      out.push({
        fileName: leaf,
        explicitName: true,
        reasonCode: h.reason,
        weight: h.weight,
        fromHeaderOrFence: true,
        skipTemplateAffix: true,
        evidence: [{ reasonCode: h.reason, weight: h.weight, detail: leaf }],
      });

      if (cleanPath !== leaf) {
        out.push({
          fileName: cleanPath,
          explicitName: true,
          reasonCode: h.reason,
          weight: h.weight - 2,
          fromHeaderOrFence: true,
          skipTemplateAffix: true,
          evidence: [{ reasonCode: h.reason, weight: h.weight - 2, detail: cleanPath }],
        });
      }
    }

    return out;
  },
};
