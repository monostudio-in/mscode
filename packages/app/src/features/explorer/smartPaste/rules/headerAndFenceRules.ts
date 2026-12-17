// src/features/explorer/smartPaste/rules/headerAndFenceRules.ts
// Naming rules for top-of-file comment path headers and Markdown fence filename hints.

import { isKnownRegisteredExtension } from '../languages/monoCatalog';
import type { NamingRule, RawCandidate, RuleContext } from '../types';
import { WEIGHTS } from '../weights';

const HEADER_COMMENT_PATH_RE =
  /(?:^|[\s:'"`(])((?:[a-zA-Z0-9_.@[\]-]+\/)*[a-zA-Z0-9_.@[\]-]+\.[a-zA-Z0-9]{1,10})(?=$|[\s*'")\]`])/;

export interface ExtractedHeaderPath {
  fullPath: string;
  leafName: string;
  ext: string;
}

/**
 * Extracts explicit path/filename comments from the first 10 non-empty comment lines.
 * Ignores import/include lines, URLs, copyright notices, and linter directives.
 */
export function extractHeaderCommentPaths(sample: string): ExtractedHeaderPath[] {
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

    // Validate against registered language extensions or known config extensions
    if (isKnownRegisteredExtension(ext) || /^\.(?:tsx|jsx|mjs|cjs|gradle|vue|svelte|astro|proto|prisma)$/.test(ext)) {
      results.push({ fullPath, leafName, ext });
    }
  }

  return results;
}

export const headerPathRule: NamingRule = {
  id: 'header-path',
  applies: (ctx: RuleContext) => extractHeaderCommentPaths(ctx.preprocess.analysisSample).length > 0,
  produce: (ctx: RuleContext): RawCandidate[] => {
    const paths = extractHeaderCommentPaths(ctx.preprocess.analysisSample);
    const out: RawCandidate[] = [];

    paths.slice(0, 2).forEach((item, idx) => {
      const leafWeight = WEIGHTS.headerPath - idx * 6;
      out.push({
        fileName: item.leafName,
        explicitName: true,
        reasonCode: 'header-path-leaf',
        weight: leafWeight,
        fromHeaderOrFence: true,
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
      {
        raw: ctx.preprocess.fenceFilenameHint,
        reason: 'fence-title' as const,
        weight: WEIGHTS.fenceTitle,
      },
      {
        raw: ctx.preprocess.filenameLineHint,
        reason: 'filename-line' as const,
        weight: WEIGHTS.fenceTitle,
      },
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
        evidence: [{ reasonCode: h.reason, weight: h.weight, detail: leaf }],
      });

      if (cleanPath !== leaf) {
        out.push({
          fileName: cleanPath,
          explicitName: true,
          reasonCode: h.reason,
          weight: h.weight - 2,
          fromHeaderOrFence: true,
          evidence: [{ reasonCode: h.reason, weight: h.weight - 2, detail: cleanPath }],
        });
      }
    }

    return out;
  },
};
