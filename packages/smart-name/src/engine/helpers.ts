// packages/smart-name/src/engine/helpers.ts
// Small pure result builders for binary and filename-only analyses.

import { clampAtWordBoundary, sanitizeFileName } from '../sanitize/sanitize';
import type { ClassifyResult, PreprocessResult, RankedCandidate, SmartPasteAnalysis } from '../types';
import { THRESHOLDS } from '../weights';

export function emptyPreprocess(text: string): PreprocessResult {
  return {
    pushContent: text,
    analysisSample: text.slice(0, THRESHOLDS.sampleHeadBytes),
    tailSample: text.slice(-THRESHOLDS.sampleTailBytes),
    hasBinaryNull: false,
    wasFenced: false,
    documentShape: 'prose',
    fenceCount: 0,
    fenceLangHint: null,
    fenceFilenameHint: null,
    filenameLineHint: null,
  };
}

export function buildBinaryResult(preprocess: PreprocessResult): SmartPasteAnalysis {
  return {
    classification: { kind: 'content', reason: 'coding-symbol' },
    preprocess,
    pushable: false,
    isBinary: true,
    contentToPush: '',
    language: null,
    topLanguages: [],
    symbols: { primary: null, all: [], repeatedFallback: [], importsExcluded: [] },
    topicTerms: [],
    template: null,
    candidates: [],
    autoFillName: null,
    reasonCodes: [],
  };
}

export function buildFilenameOnlyResult(
  preprocess: PreprocessResult,
  classification: ClassifyResult,
  siblings: string[],
): SmartPasteAnalysis {
  const trimmed = preprocess.pushContent.trim();
  const sanitizedFull = clampAtWordBoundary(sanitizeFileName(trimmed), THRESHOLDS.autoFillHardLength);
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

  const rawAuto = candidates[0]?.exists ? null : candidates[0]?.name ?? null;
  return {
    classification,
    preprocess,
    pushable: false,
    isBinary: false,
    contentToPush: '',
    language: null,
    topLanguages: [],
    symbols: { primary: null, all: [], repeatedFallback: [], importsExcluded: [] },
    topicTerms: [],
    template: null,
    candidates,
    autoFillName: rawAuto ? clampAtWordBoundary(rawAuto, THRESHOLDS.autoFillSoftLength) : null,
    reasonCodes: candidates.length > 0 ? ['filename-input'] : [],
  };
}
