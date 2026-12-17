// src/features/explorer/smartPaste/index.ts
// Pure TypeScript entry point orchestrating the Smart Paste analysis pipeline.

import { classifyClipboardText } from './classify';
import {
  detectPrefersSpecTests,
  detectProjectDominantCaseStyle,
  detectProjectDominantExtension,
} from './conventions';
import { detectLanguages } from './detect';
import { preprocessClipboardText } from './preprocess';
import { mergeProviderCandidates, resolveProviderCandidates } from './providers';
import { rankCandidates } from './rank';
import { collectRuleCandidates } from './rules';
import { extractHeaderCommentPaths } from './rules/headerAndFenceRules';
import { sanitizeFileName } from './sanitize';
import { extractTopLevelSymbols } from './symbols/extractSymbols';
import type { RankedCandidate, ReasonCode, RuleContext, SmartPasteAnalysis, SmartPasteContext } from './types';

export * from './types';
export * from './weights';
export { sanitizeFileName } from './sanitize';
export { classifyClipboardText } from './classify';
export { preprocessClipboardText } from './preprocess';
export { detectLanguages } from './detect';
export { extractTopLevelSymbols } from './symbols/extractSymbols';
export {
  registerNameSuggestionProvider,
  unregisterNameSuggestionProvider,
  getRegisteredNameSuggestionProviders,
  clearNameSuggestionProviders,
} from './providers';

function deriveSiblingsFromContext(ctx?: SmartPasteContext): string[] {
  if (ctx?.siblings && ctx.siblings.length > 0) {
    return ctx.siblings;
  }
  if (ctx?.loadedDirEntries && ctx.targetDir) {
    const cleanDir = ctx.targetDir.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
    const entries = ctx.loadedDirEntries[cleanDir] || ctx.loadedDirEntries[`${cleanDir}/`] || [];
    return entries.map((e) => e.path.split('/').filter(Boolean).pop() || e.path).filter(Boolean);
  }
  return [];
}

/**
 * Synchronously analyzes raw clipboard text into structured Smart Paste results.
 */
export function analyzeClipboard(rawText: string, ctx?: SmartPasteContext): SmartPasteAnalysis {
  const preprocess = preprocessClipboardText(rawText);
  const siblings = deriveSiblingsFromContext(ctx);

  // Refuse binary clipboard data containing NUL bytes
  if (preprocess.hasBinaryNull) {
    return {
      classification: { kind: 'content', reason: 'coding-symbol' },
      preprocess,
      pushable: false,
      isBinary: true,
      contentToPush: '',
      language: null,
      topLanguages: [],
      symbols: { primary: null, all: [], repeatedFallback: [], importsExcluded: [] },
      candidates: [],
      autoFillName: null,
      reasonCodes: [],
    };
  }

  const classification = classifyClipboardText(preprocess.pushContent, preprocess.wasFenced);

  // Filename-only paste -> sanitize & offer as filename suggestion, NEVER pushable
  if (classification.kind === 'filename') {
    const trimmed = preprocess.pushContent.trim();
    const sanitizedFull = sanitizeFileName(trimmed);
    const leaf = sanitizedFull.split('/').filter(Boolean).pop() || sanitizedFull;
    const siblingsLower = new Set(siblings.map((s) => s.toLowerCase()));

    const candidates: RankedCandidate[] = [];
    if (sanitizedFull) {
      candidates.push({
        name: sanitizedFull,
        reasonCode: 'filename-input',
        score: 100,
        exists: siblingsLower.has(leaf.toLowerCase()),
        evidence: [{ reasonCode: 'filename-input', weight: 100, detail: sanitizedFull }],
      });
      if (leaf && leaf !== sanitizedFull) {
        candidates.push({
          name: leaf,
          reasonCode: 'filename-input',
          score: 95,
          exists: siblingsLower.has(leaf.toLowerCase()),
          evidence: [{ reasonCode: 'filename-input', weight: 95, detail: leaf }],
        });
      }
    }

    return {
      classification,
      preprocess,
      pushable: false,
      isBinary: false,
      contentToPush: '',
      language: null,
      topLanguages: [],
      symbols: { primary: null, all: [], repeatedFallback: [], importsExcluded: [] },
      candidates,
      autoFillName: candidates[0]?.exists ? null : candidates[0]?.name ?? null,
      reasonCodes: candidates.length > 0 ? ['filename-input'] : [],
    };
  }

  // Content pipeline: hints -> detect -> symbols -> conventions -> rules -> rank
  const headerPaths = extractHeaderCommentPaths(preprocess.analysisSample);
  const hintExtFromLineOrFence = (() => {
    const hint = preprocess.fenceFilenameHint || preprocess.filenameLineHint || headerPaths[0]?.ext;
    if (!hint) return null;
    const dot = hint.lastIndexOf('.');
    return dot >= 0 ? hint.slice(dot).toLowerCase() : null;
  })();

  const projectDominantExt = detectProjectDominantExtension(ctx);
  const { primary: primaryLang, topLanguages } = detectLanguages({
    preprocess,
    headerExtHint: hintExtFromLineOrFence,
    projectDominantExt,
  });

  const symbols = extractTopLevelSymbols(preprocess.analysisSample);
  const targetExt = primaryLang?.ext ?? '.txt';
  const dominantCaseStyle = detectProjectDominantCaseStyle(ctx, targetExt);
  const prefersSpecTests = detectPrefersSpecTests(ctx);

  const ruleContext: RuleContext = {
    preprocess,
    language: primaryLang,
    topLanguages,
    symbols,
    siblings,
    loadedDirEntries: ctx?.loadedDirEntries,
    targetDir: ctx?.targetDir,
    dominantCaseStyle,
    prefersSpecTests,
  };

  const rawCandidates = collectRuleCandidates(ruleContext);
  const hasExplicitHint = Boolean(
    headerPaths.length > 0 || preprocess.fenceFilenameHint || preprocess.filenameLineHint,
  );

  const { candidates, autoFillName } = rankCandidates({
    rawCandidates,
    siblings,
    primaryLanguage: primaryLang,
    topLanguages,
    dominantCaseStyle,
    hasExplicitHint,
  });

  const reasonSet = new Set<ReasonCode>();
  for (const c of candidates) {
    reasonSet.add(c.reasonCode);
    for (const ev of c.evidence) reasonSet.add(ev.reasonCode);
  }

  return {
    classification,
    preprocess,
    pushable: true,
    isBinary: false,
    contentToPush: preprocess.pushContent,
    language: primaryLang,
    topLanguages,
    symbols,
    candidates,
    autoFillName,
    reasonCodes: Array.from(reasonSet),
  };
}

/**
 * Runs offline analysis first, then merges any registered async NameSuggestionProviders
 * without discarding or blocking the instant offline result.
 */
export async function analyzeClipboardWithProviders(
  rawText: string,
  ctx?: SmartPasteContext,
): Promise<SmartPasteAnalysis> {
  const base = analyzeClipboard(rawText, ctx);
  if (!base.pushable || base.isBinary) return base;

  const siblings = deriveSiblingsFromContext(ctx);
  const extra = await resolveProviderCandidates(
    base.contentToPush,
    base.language?.id,
    siblings,
  );
  if (extra.length === 0) return base;

  return {
    ...base,
    candidates: mergeProviderCandidates(base.candidates, extra),
  };
}
