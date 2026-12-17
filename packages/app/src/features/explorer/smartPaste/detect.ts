// src/features/explorer/smartPaste/detect.ts
// Table-driven, evidence-scored language detector with confidence calculation and zero hardcoded per-language branches.

import type { DetectedLanguage, PreprocessResult } from './types';
import {
  getAllLanguageProfiles,
  getProfileByExtension,
  resolveExtensionForProfile,
  resolveProfileIdFromHint,
} from './languages';

export interface DetectLanguageInput {
  preprocess: PreprocessResult;
  headerExtHint?: string | null;
  projectDominantExt?: string | null;
}

export interface DetectLanguageOutput {
  primary: DetectedLanguage | null;
  topLanguages: DetectedLanguage[];
}

export function detectLanguages(input: DetectLanguageInput): DetectLanguageOutput {
  const { preprocess, headerExtHint, projectDominantExt } = input;
  const sample = preprocess.analysisSample;
  const firstLine = sample.split('\n')[0]?.trim() ?? '';
  const trimmed = sample.trim();

  const headerProfile = getProfileByExtension(headerExtHint);
  const fenceProfileId = resolveProfileIdFromHint(preprocess.fenceLangHint);
  const projectProfile = getProfileByExtension(projectDominantExt);

  const scored: DetectedLanguage[] = [];

  for (const profile of getAllLanguageProfiles()) {
    let score = 0;
    const evidence: string[] = [];

    // 1. Shebang & Modeline checks
    for (const re of profile.shebang ?? []) {
      if (re.test(firstLine)) {
        score += 24;
        evidence.push(`shebang:${re.source.slice(0, 28)}`);
        break;
      }
    }
    for (const re of profile.modelines ?? []) {
      if (re.test(sample)) {
        score += 22;
        evidence.push(`modeline:${re.source.slice(0, 28)}`);
        break;
      }
    }

    // 2. Profile structural validator (e.g. valid JSON parse)
    if (profile.customValidator && trimmed) {
      const bonus = profile.customValidator(trimmed);
      if (bonus > 0) {
        score += bonus;
        evidence.push('structural-validator');
      }
    }

    // 3. Weighted Strong patterns
    for (const [re, pts] of profile.strong) {
      if (re.test(sample)) {
        score += pts;
        evidence.push(`strong:${re.source.slice(0, 32)}`);
      }
    }

    // 4. Weighted Weak patterns
    for (const [re, pts] of profile.weak) {
      if (re.test(sample)) {
        score += pts;
        evidence.push(`weak:${re.source.slice(0, 32)}`);
      }
    }

    // 5. Negative disambiguation patterns
    for (const [re, penalty] of profile.negative ?? []) {
      if (re.test(sample)) {
        score -= penalty;
      }
    }

    // 6. Hint boosts in strict priority order: header ext > fence lang > project ext
    if (headerProfile?.id === profile.id) {
      score += 26;
      evidence.push('header-ext-hint');
    } else if (fenceProfileId === profile.id) {
      score += 24;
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
      };
      return { primary: fallbackDetected, topLanguages: [fallbackDetected] };
    }
    return { primary: null, topLanguages: [] };
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0]!;
  const second = scored[1];

  // Calculate normalized confidence (0..99)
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

  const topTwo = scored.slice(0, 2);
  return {
    primary: top,
    topLanguages: topTwo,
  };
}
