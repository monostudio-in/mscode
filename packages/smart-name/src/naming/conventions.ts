// packages/smart-name/src/naming/conventions.ts
// Re-exports Unicode-safe case helpers and provides project-aware extension/style/test detectors.

import type { CaseStyle, LanguageProfile, SmartPasteContext } from '../types';
import {
  collectSiblingSampleNames,
  induceProjectTemplate,
} from './template';

export { classifyFileNameCase, formatByCaseStyle } from '../text/case';

/**
 * Inspects nearby sibling/project filenames for the same extension family
 * and returns the dominant case style if >= 60% of sampled files agree.
 */
export function detectProjectDominantCaseStyle(
  ctx: SmartPasteContext | undefined,
  targetExt: string,
): CaseStyle | null {
  const names = collectSiblingSampleNames(ctx);
  return induceProjectTemplate(names, targetExt)?.caseStyle ?? null;
}

/**
 * Returns the dominant code file extension in target siblings (e.g. `.ts` vs `.js`).
 */
export function detectProjectDominantExtension(ctx: SmartPasteContext | undefined): string | null {
  const names = collectSiblingSampleNames(ctx);
  const extCounts = new Map<string, number>();

  for (const name of names) {
    const dot = name.lastIndexOf('.');
    if (dot <= 0 || dot === name.length - 1) continue;
    const ext = name.slice(dot).toLowerCase();
    extCounts.set(ext, (extCounts.get(ext) ?? 0) + 1);
  }

  let bestExt: string | null = null;
  let bestCount = 0;
  for (const [ext, count] of extCounts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      bestExt = ext;
    }
  }
  return bestCount >= 2 ? bestExt : null;
}

/**
 * Checks whether the project prefers `.spec.*` over `.test.*`.
 */
export function detectPrefersSpecTests(ctx: SmartPasteContext | undefined): boolean {
  const names = collectSiblingSampleNames(ctx);
  let specCount = 0;
  let testCount = 0;
  for (const name of names) {
    const lower = name.toLowerCase();
    if (/\.spec\.[a-z0-9]+$/.test(lower)) specCount += 1;
    else if (/\.test\.[a-z0-9]+$/.test(lower)) testCount += 1;
  }
  return specCount > testCount;
}

/**
 * Resolves final case style for a symbol candidate using profile defaults + project override.
 */
export function resolveCaseStyleForSymbol(
  profile: LanguageProfile | undefined,
  symbolKind: string,
  projectDominant: CaseStyle | null,
): CaseStyle {
  if (!profile) return projectDominant ?? 'raw';
  if (symbolKind === 'component') {
    if (profile.isSfc && projectDominant === 'kebab') return 'kebab';
    return 'pascal';
  }
  if (profile.mandatoryClassFilename) return profile.conventions.classStyle ?? 'pascal';
  if (
    projectDominant &&
    (symbolKind === 'function' ||
      profile.conventions.defaultStyle === 'camel' ||
      profile.conventions.defaultStyle === 'kebab')
  ) {
    return projectDominant;
  }
  if (symbolKind === 'class' && profile.conventions.classStyle) {
    return profile.conventions.classStyle;
  }
  if (symbolKind === 'function' && profile.conventions.functionStyle) {
    return profile.conventions.functionStyle;
  }
  return profile.conventions.defaultStyle;
}
