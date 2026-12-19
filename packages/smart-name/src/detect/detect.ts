// packages/smart-name/src/detect/detect.ts
// Table-driven, evidence-scored language detector with structural SFC detection (B1)
// and minimum-score / weak-evidence gating (B5).

import { createDefaultLanguageCatalog, type LanguageCatalog } from '../host';
import {
  getAllLanguageProfiles,
  getProfileByExtension,
  resolveExtensionForProfile,
  resolveProfileIdFromHint,
} from '../langs';
import type { DetectedLanguage, PreprocessResult } from '../types';
import { WEIGHTS } from '../weights';
import { detectStructuralMatches } from './structure';

export interface DetectLanguageInput {
  preprocess: PreprocessResult;
  headerExtHint?: string | null;
  projectDominantExt?: string | null;
  catalog?: LanguageCatalog;
}

export interface DetectLanguageOutput {
  primary: DetectedLanguage | null;
  topLanguages: DetectedLanguage[];
}

export function detectLanguages(input: DetectLanguageInput): DetectLanguageOutput {
  const { preprocess, headerExtHint, projectDominantExt } = input;
  const catalog = input.catalog ?? createDefaultLanguageCatalog();
  const sample = preprocess.analysisSample;
  const firstLine = sample.split('\n')[0]?.trim() ?? '';
  const trimmed = sample.trim();

  const headerProfile = getProfileByExtension(headerExtHint, catalog);
  const fenceProfileId = resolveProfileIdFromHint(preprocess.fenceLangHint, catalog);
  const projectProfile = getProfileByExtension(projectDominantExt, catalog);

  // B1: Structural detection runs once per sample (bounded 64 KB)
  const structureMatches = preprocess.documentShape === 'mixed'
    ? []
    : detectStructuralMatches(sample);
  const structureBoostByLang = new Map<string, { boost: number; detail: string }>();
  const structurePenaltyByLang = new Map<string, number>();

  for (const sm of structureMatches) {
    structureBoostByLang.set(sm.langId, { boost: sm.boost, detail: sm.detail });
    for (const target of sm.suppress ?? []) {
      structurePenaltyByLang.set(
        target,
        (structurePenaltyByLang.get(target) ?? 0) + WEIGHTS.structureSuppressPenalty,
      );
    }
  }

  const scored: DetectedLanguage[] = [];

  for (const profile of getAllLanguageProfiles()) {
    let score = 0;
    let hasStrongEvidence = false;
    const evidence: string[] = [];

    // 1. Structural SFC / frontmatter boost
    const sm = structureBoostByLang.get(profile.id);
    if (sm) {
      score += sm.boost;
      hasStrongEvidence = true;
      evidence.push(`structure:${sm.detail}`);
    }

    // 2. Shebang & Modeline checks
    for (const re of profile.shebang ?? []) {
      if (re.test(firstLine)) {
        score += 24;
        hasStrongEvidence = true;
        evidence.push(`shebang:${re.source.slice(0, 28)}`);
        break;
      }
    }
    for (const re of profile.modelines ?? []) {
      if (re.test(sample)) {
        score += 22;
        hasStrongEvidence = true;
        evidence.push(`modeline:${re.source.slice(0, 28)}`);
        break;
      }
    }

    // 3. Profile structural validator (e.g. valid JSON / CSV parse)
    if (profile.customValidator && trimmed) {
      const bonus = profile.customValidator(trimmed);
      if (bonus > 0) {
        score += bonus;
        hasStrongEvidence = true;
        evidence.push('structural-validator');
      }
    }

    // 4. Weighted Strong patterns
    for (const [re, pts] of profile.strong) {
      if (re.test(sample)) {
        score += pts;
        hasStrongEvidence = true;
        evidence.push(`strong:${re.source.slice(0, 32)}`);
      }
    }

    // 5. Weighted Weak patterns
    for (const [re, pts] of profile.weak) {
      if (re.test(sample)) {
        score += pts;
        evidence.push(`weak:${re.source.slice(0, 32)}`);
      }
    }

    // 6. Negative disambiguation & structural suppression penalties
    for (const [re, penalty] of profile.negative ?? []) {
      if (re.test(sample)) {
        score -= penalty;
      }
    }
    const structPenalty = structurePenaltyByLang.get(profile.id) ?? 0;
    if (structPenalty > 0) {
      score -= structPenalty;
    }

    // B2: Mixed markdown documents with fenced code blocks must strongly favor markdown over the embedded code lang
    if (preprocess.documentShape === 'mixed') {
      if (profile.id === 'markdown') {
        score += 36;
        hasStrongEvidence = true;
        evidence.push('document-shape:mixed');
      } else if (!profile.isDocument) {
        score -= 30;
      }
    }

    // 7. Hint boosts: header ext > fence lang > project ext
    if (headerProfile?.id === profile.id) {
      score += 26;
      hasStrongEvidence = true;
      evidence.push('header-ext-hint');
    } else if (fenceProfileId === profile.id) {
      score += 24;
      hasStrongEvidence = true;
      evidence.push('fence-lang-hint');
    } else if (projectProfile?.id === profile.id && score > 0) {
      score += 5;
      evidence.push('project-ext-hint');
    }

    if (score > 0) {
      scored.push({
        id: profile.id,
        ext: resolveExtensionForProfile(profile),
        score,
        confidence: 0,
        evidence,
        hasStrongEvidence,
      });
    }
  }

  if (scored.length === 0) {
    if (headerProfile) {
      const fallbackDetected: DetectedLanguage = {
        id: headerProfile.id,
        ext: resolveExtensionForProfile(headerProfile),
        score: 20,
        confidence: 72,
        evidence: ['header-ext-hint'],
        hasStrongEvidence: true,
      };
      return { primary: fallbackDetected, topLanguages: [fallbackDetected] };
    }
    return { primary: null, topLanguages: [] };
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0]!;
  const second = scored[1];

  const calcConfidence = (target: DetectedLanguage, runnerUp?: DetectedLanguage): number => {
    const rival = runnerUp ? runnerUp.score : 0;
    const dominance = target.score / (target.score + rival);
    const strengthCap = Math.min(98, 52 + target.score * 1.4);
    if (rival === 0) {
      return Math.min(98, Math.round(strengthCap));
    }
    return Math.max(15, Math.min(98, Math.round(dominance * strengthCap)));
  };

  top.confidence = calcConfidence(top, second);
  if (second) {
    second.confidence = Math.max(5, Math.min(90, 100 - top.confidence));
  }

  // B5: Minimum score gate — refuse noisy weak-only matches below threshold
  if (top.score < WEIGHTS.minDetectScore && !top.hasStrongEvidence) {
    return { primary: null, topLanguages: scored.slice(0, 2) };
  }

  return {
    primary: top,
    topLanguages: scored.slice(0, 2),
  };
}
