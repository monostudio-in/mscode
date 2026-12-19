// packages/smart-name/src/engine/pipeline.ts
// Independent Smart Name engine pipeline with per-stage error isolation, stage flags,
// AbortSignal cancellation, and optional async FileListing enrichment.

import { classifyClipboardText } from '../classify/classify';
import { detectLanguages } from '../detect/detect';
import {
  createDefaultLanguageCatalog,
  type AnalyzeInput,
  type EngineOptions,
} from '../host';
import { getLanguageProfileById, mergeKnownExtensions } from '../langs';
import {
  detectPrefersSpecTests,
  detectProjectDominantExtension,
} from '../naming/conventions';
import { rankCandidates } from '../naming/rank';
import { collectSiblingSampleNames, induceProjectTemplate } from '../naming/template';
import { extractTopicTerms } from '../naming/topicTerms';
import { preprocessClipboardText } from '../preprocess/preprocess';
import { mergeProviderCandidates, resolveProviderCandidates } from '../providers/providers';
import { collectRuleCandidates } from '../rules';
import { extractHeaderCommentPaths } from '../rules/headerAndFenceRules';
import { extractTopLevelSymbols } from '../symbols/extractSymbols';
import type {
  ClassifyResult,
  RankedCandidate,
  ReasonCode,
  RuleContext,
  SmartPasteAnalysis,
  SmartPasteContext,
} from '../types';
import { THRESHOLDS } from '../weights';
import {
  buildBinaryResult,
  buildFilenameOnlyResult,
  emptyPreprocess,
} from './helpers';

export interface SmartNameEngine {
  analyzeSync(input: AnalyzeInput): SmartPasteAnalysis;
  analyze(input: AnalyzeInput, signal?: AbortSignal): Promise<SmartPasteAnalysis>;
}

function toLegacyContext(input: AnalyzeInput): SmartPasteContext {
  return {
    targetDir: input.targetDir,
    workspacePath: input.workspaceRoot,
    siblings: input.siblings,
    loadedDirEntries: input.loadedDirEntries,
  };
}

export function createEngine(opts?: EngineOptions): SmartNameEngine {
  const catalog = opts?.catalog ?? createDefaultLanguageCatalog();
  const knownExtensions = mergeKnownExtensions(catalog);
  const stageEnabled = (id: keyof NonNullable<EngineOptions['stages']>) =>
    opts?.stages?.[id] !== false;

  const analyzeSync = (input: AnalyzeInput): SmartPasteAnalysis => {
    const rawText = input?.text ?? '';
    const ctx = toLegacyContext(input);

    let preprocess = emptyPreprocess(rawText);
    if (stageEnabled('preprocess')) {
      try {
        preprocess = preprocessClipboardText(rawText);
      } catch {
        preprocess = emptyPreprocess(rawText);
      }
    }

    if (preprocess.hasBinaryNull) {
      return buildBinaryResult(preprocess);
    }

    let classification: ClassifyResult = { kind: 'content', reason: 'coding-symbol' };
    if (stageEnabled('classify')) {
      try {
        classification = classifyClipboardText(preprocess.pushContent, preprocess.wasFenced);
      } catch {
        // Fallback keeps content pushable
      }
    }

    const siblings = collectSiblingSampleNames(ctx);

    if (classification.kind === 'filename') {
      return buildFilenameOnlyResult(preprocess, classification, siblings);
    }

    let headerPaths: ReturnType<typeof extractHeaderCommentPaths> = [];
    try {
      headerPaths = extractHeaderCommentPaths(preprocess.analysisSample, knownExtensions);
    } catch {
      headerPaths = [];
    }

    const hintExtFromLineOrFence = (() => {
      const hint = preprocess.fenceFilenameHint || preprocess.filenameLineHint || headerPaths[0]?.ext;
      if (!hint) return null;
      const dot = hint.lastIndexOf('.');
      return dot >= 0 ? hint.slice(dot).toLowerCase() : null;
    })();

    const projectDominantExt = detectProjectDominantExtension(ctx);
    let primaryLang = null;
    let topLanguages = [] as SmartPasteAnalysis['topLanguages'];
    if (stageEnabled('detect')) {
      try {
        const det = detectLanguages({
          preprocess,
          headerExtHint: hintExtFromLineOrFence,
          projectDominantExt,
          catalog,
        });
        primaryLang = det.primary;
        topLanguages = det.topLanguages;
      } catch {
        primaryLang = null;
        topLanguages = [];
      }
    }

    const primaryProfile = getLanguageProfileById(primaryLang?.id, catalog);
    let symbols: SmartPasteAnalysis['symbols'] = {
      primary: null,
      all: [],
      repeatedFallback: [],
      importsExcluded: [],
    };
    if (stageEnabled('symbols')) {
      try {
        symbols = extractTopLevelSymbols(preprocess.analysisSample, {
          isSfc: Boolean(primaryProfile?.isSfc),
        });
      } catch {
        // Keep empty symbols
      }
    }

    let topicTerms: SmartPasteAnalysis['topicTerms'] = [];
    if (stageEnabled('topic')) {
      try {
        topicTerms = extractTopicTerms(preprocess.analysisSample, symbols, {
          isDocument: Boolean(primaryProfile?.isDocument) || preprocess.documentShape === 'mixed',
        });
      } catch {
        topicTerms = [];
      }
    }

    const targetExt = primaryLang?.ext ?? '.txt';
    let template: SmartPasteAnalysis['template'] = null;
    if (stageEnabled('template')) {
      try {
        template = induceProjectTemplate(siblings, targetExt);
      } catch {
        template = null;
      }
    }

    const dominantCaseStyle = template?.caseStyle ?? null;
    const prefersSpecTests = detectPrefersSpecTests(ctx);

    const ruleContext: RuleContext = {
      preprocess,
      language: primaryLang,
      topLanguages,
      symbols,
      topicTerms,
      siblings,
      loadedDirEntries: ctx.loadedDirEntries,
      targetDir: ctx.targetDir,
      workspacePath: ctx.workspacePath,
      dominantCaseStyle,
      template,
      prefersSpecTests,
      knownExtensions,
    };

    const rawCandidates = stageEnabled('rules') ? collectRuleCandidates(ruleContext) : [];
    const hasExplicitHint = Boolean(
      headerPaths.length > 0 || preprocess.fenceFilenameHint || preprocess.filenameLineHint,
    );

    let candidates: RankedCandidate[] = [];
    let autoFillName: string | null = null;
    if (stageEnabled('rank')) {
      try {
        const ranked = rankCandidates({
          rawCandidates,
          siblings,
          primaryLanguage: primaryLang,
          topLanguages,
          dominantCaseStyle,
          template,
          hasExplicitHint,
          contentSample: preprocess.analysisSample,
        });
        candidates = ranked.candidates;
        autoFillName = ranked.autoFillName;
      } catch {
        candidates = [];
        autoFillName = null;
      }
    }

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
      topicTerms,
      template,
      candidates,
      autoFillName,
      reasonCodes: Array.from(reasonSet),
    };
  };

  const analyze = async (
    input: AnalyzeInput,
    signal?: AbortSignal,
  ): Promise<SmartPasteAnalysis> => {
    let siblings = input.siblings ?? [];
    if (opts?.listing && input.targetDir && siblings.length === 0 && !signal?.aborted) {
      try {
        const listed = await opts.listing.listNames(input.targetDir, {
          signal,
          limit: THRESHOLDS.maxSiblingSample,
        });
        if (Array.isArray(listed) && listed.length > 0) {
          siblings = listed;
        }
      } catch {
        // Ignore listing failures cleanly
      }
    }

    const base = analyzeSync({ ...input, siblings });
    if (!base.pushable || base.isBinary || signal?.aborted) return base;

    try {
      const extra = await resolveProviderCandidates(
        base.contentToPush,
        base.language?.id,
        siblings,
      );
      if (extra.length === 0 || signal?.aborted) return base;
      return {
        ...base,
        candidates: mergeProviderCandidates(base.candidates, extra),
      };
    } catch {
      return base;
    }
  };

  return { analyzeSync, analyze };
}
