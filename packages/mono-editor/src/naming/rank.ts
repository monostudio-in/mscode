// packages/smart-name/src/naming/rank.ts
// Combines evidence weights, convention & project-template rules, collision variants,
// word-boundary length clamping, and auto-fill gating.

import { clampAtWordBoundary, sanitizeFileName } from '../sanitize/sanitize';
import { classifyFileNameCase } from '../text/case';
import type {
  CaseStyle,
  DetectedLanguage,
  ProjectTemplate,
  RankedCandidate,
  RawCandidate,
} from '../types';
import { THRESHOLDS, WEIGHTS } from '../weights';
import { applyProjectTemplate } from './template';

function makeCollisionVariant(fileName: string, siblingsLower: Set<string>): string | null {
  const slash = fileName.lastIndexOf('/');
  const dir = slash >= 0 ? fileName.slice(0, slash + 1) : '';
  const leaf = slash >= 0 ? fileName.slice(slash + 1) : fileName;
  const dot = leaf.lastIndexOf('.');
  const stem = dot > 0 ? leaf.slice(0, dot) : leaf;
  const ext = dot > 0 ? leaf.slice(dot) : '';

  for (let n = 2; n <= 9; n++) {
    const candidateLeaf = `${stem}_${n}${ext}`;
    if (!siblingsLower.has(candidateLeaf.toLowerCase())) {
      return `${dir}${candidateLeaf}`;
    }
  }
  return null;
}

export interface RankCandidatesInput {
  rawCandidates: RawCandidate[];
  siblings: string[];
  primaryLanguage: DetectedLanguage | null;
  topLanguages: DetectedLanguage[];
  dominantCaseStyle: CaseStyle | null;
  template: ProjectTemplate | null;
  hasExplicitHint: boolean;
  contentSample?: string;
}

export interface RankCandidatesOutput {
  candidates: RankedCandidate[];
  autoFillName: string | null;
}

export function rankCandidates(input: RankCandidatesInput): RankCandidatesOutput {
  const {
    rawCandidates,
    siblings,
    primaryLanguage,
    topLanguages,
    dominantCaseStyle,
    template,
    hasExplicitHint,
    contentSample = '',
  } = input;

  const siblingsLower = new Set(
    siblings.map((s) => (s.split('/').filter(Boolean).pop() || s).toLowerCase()),
  );

  const confidenceFactor = primaryLanguage
    ? Math.max(0.55, Math.min(1.05, primaryLanguage.confidence / 100 + 0.12))
    : 0.72;

  const deduped = new Map<string, RankedCandidate>();
  const register = (cand: RankedCandidate) => {
    const key = cand.name.toLowerCase();
    const prev = deduped.get(key);
    if (!prev || cand.score > prev.score) {
      deduped.set(key, cand);
    }
  };

  for (const raw of rawCandidates) {
    const sanitized = clampAtWordBoundary(sanitizeFileName(raw.fileName), THRESHOLDS.autoFillHardLength);
    if (!sanitized) continue;

    const leaf = sanitized.split('/').filter(Boolean).pop() || sanitized;
    const exists = siblingsLower.has(leaf.toLowerCase());

    const dot = leaf.lastIndexOf('.');
    const stem = dot > 0 ? leaf.slice(0, dot) : leaf;
    const detectedCase = classifyFileNameCase(stem);

    let scoreRaw = raw.weight;
    const evidence = [...raw.evidence];

    if (dominantCaseStyle && detectedCase === dominantCaseStyle && raw.reasonCode !== 'fallback') {
      scoreRaw += WEIGHTS.conventionMatch;
      evidence.push({ reasonCode: 'convention-match', weight: WEIGHTS.conventionMatch, detail: dominantCaseStyle });
    }

    const multiplier =
      raw.fromHeaderOrFence ||
      raw.reasonCode === 'special-file' ||
      raw.reasonCode === 'document-profile' ||
      raw.reasonCode === 'markup-title'
        ? 1
        : confidenceFactor;
    const finalScore = Math.max(1, Math.min(100, Math.round(scoreRaw * multiplier)));

    // §C: Apply learned project template cleanly if not gated
    let appliedTemplate: { name: string; detail: string } | null = null;
    if (
      template &&
      !raw.skipTemplateAffix &&
      !raw.fromHeaderOrFence &&
      raw.reasonCode !== 'special-file' &&
      raw.reasonCode !== 'entry-point' &&
      raw.reasonCode !== 'fallback'
    ) {
      appliedTemplate = applyProjectTemplate(sanitized, template, contentSample);
    }

    if (appliedTemplate) {
      const templatedLeaf = appliedTemplate.name.split('/').filter(Boolean).pop() || appliedTemplate.name;
      const templatedExists = siblingsLower.has(templatedLeaf.toLowerCase());
      register({
        name: clampAtWordBoundary(appliedTemplate.name, THRESHOLDS.autoFillHardLength),
        reasonCode: 'project-template',
        score: Math.min(100, finalScore + WEIGHTS.projectTemplateBonus),
        exists: templatedExists,
        evidence: [
          ...evidence,
          {
            reasonCode: 'project-template',
            weight: WEIGHTS.projectTemplateBonus,
            detail: appliedTemplate.detail,
          },
        ],
      });

      // Keep default language-style variant as secondary option
      register({
        name: sanitized,
        reasonCode: raw.reasonCode,
        score: Math.max(1, finalScore - 2),
        exists,
        evidence,
      });
    } else {
      register({
        name: sanitized,
        reasonCode: raw.reasonCode,
        score: finalScore,
        exists,
        evidence,
      });
    }

    if (exists && raw.weight >= 55 && raw.reasonCode !== 'entry-point' && raw.reasonCode !== 'fallback') {
      const variant = makeCollisionVariant(sanitized, siblingsLower);
      if (variant) {
        register({
          name: variant,
          reasonCode: 'collision-variant',
          score: Math.max(1, finalScore + WEIGHTS.collisionVariantDelta),
          exists: false,
          evidence: [
            ...evidence,
            { reasonCode: 'collision-variant', weight: WEIGHTS.collisionVariantDelta, detail: variant },
          ],
        });
      }
    }
  }

  const sorted = Array.from(deduped.values())
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.exists !== b.exists) return a.exists ? 1 : -1;
      return a.name.localeCompare(b.name);
    })
    .slice(0, THRESHOLDS.maxCandidates);

  const top = sorted[0];
  let autoFillName: string | null = null;

  if (top && !top.exists) {
    const langConf = primaryLanguage?.confidence ?? 0;
    const runnerConf = topLanguages[1]?.confidence ?? 0;
    const margin = topLanguages.length > 1 ? langConf - runnerConf : langConf;

    if (
      hasExplicitHint ||
      top.reasonCode === 'special-file' ||
      top.reasonCode === 'document-profile' ||
      top.reasonCode === 'sfc-rule' ||
      (top.reasonCode === 'markup-title' && top.score >= 58)
    ) {
      autoFillName = top.name;
    } else if (
      langConf >= THRESHOLDS.autoFillMinConfidence &&
      margin >= THRESHOLDS.autoFillMinMargin &&
      top.reasonCode !== 'fallback'
    ) {
      autoFillName = top.name;
    }
  }

  if (autoFillName && autoFillName.length > THRESHOLDS.autoFillSoftLength) {
    autoFillName = clampAtWordBoundary(autoFillName, THRESHOLDS.autoFillSoftLength);
  }

  return { candidates: sorted, autoFillName };
}
