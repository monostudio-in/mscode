// src/features/explorer/smartPaste/conventions.ts
// Naming style formatters and project-aware case/extension/test convention detectors.

import type { CaseStyle, LanguageProfile, SmartPasteContext } from './types';
import { THRESHOLDS } from './weights';

function splitWords(raw: string): string[] {
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function formatByCaseStyle(rawName: string, style: CaseStyle): string {
  const clean = rawName.trim();
  if (!clean || style === 'raw') return clean;

  const words = splitWords(clean);
  if (words.length === 0) return clean;

  switch (style) {
    case 'pascal':
      return words
        .map((w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase())
        .join('');
    case 'camel':
      return words
        .map((w, idx) =>
          idx === 0
            ? w.toLowerCase()
            : w[0]!.toUpperCase() + w.slice(1).toLowerCase(),
        )
        .join('');
    case 'snake':
      return words.map((w) => w.toLowerCase()).join('_');
    case 'kebab':
      return words.map((w) => w.toLowerCase()).join('-');
    case 'lower':
      return words.map((w) => w.toLowerCase()).join('');
    default:
      return clean;
  }
}

export function classifyFileNameCase(stem: string): CaseStyle | null {
  if (!stem || stem.startsWith('.')) return null;
  if (stem.includes('-')) return 'kebab';
  if (stem.includes('_')) return 'snake';
  if (/^[A-Z][A-Za-z0-9]*$/.test(stem)) return 'pascal';
  if (/^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/.test(stem)) return 'camel';
  if (/^[a-z0-9]+$/.test(stem)) return 'lower';
  return null;
}

function collectSampleNames(ctx?: SmartPasteContext): string[] {
  const names: string[] = [];
  if (ctx?.siblings) {
    for (const s of ctx.siblings) {
      const leaf = s.split('/').filter(Boolean).pop();
      if (leaf) names.push(leaf);
    }
  }
  if (ctx?.loadedDirEntries) {
    for (const entries of Object.values(ctx.loadedDirEntries)) {
      for (const entry of entries) {
        if (entry.isDirectory) continue;
        const leaf = entry.path.split('/').filter(Boolean).pop();
        if (leaf) names.push(leaf);
        if (names.length >= 180) return names;
      }
    }
  }
  return names;
}

/**
 * Inspects nearby sibling/project filenames for the same extension (or overall)
 * and returns the dominant case style if >= 60% of sampled files agree.
 */
export function detectProjectDominantCaseStyle(
  ctx: SmartPasteContext | undefined,
  targetExt: string,
): CaseStyle | null {
  const names = collectSampleNames(ctx);
  if (names.length === 0) return null;

  const sameExtCounts = new Map<CaseStyle, number>();
  let sameExtTotal = 0;

  for (const name of names) {
    const dot = name.lastIndexOf('.');
    if (dot <= 0) continue;
    const ext = name.slice(dot).toLowerCase();
    if (targetExt && ext !== targetExt.toLowerCase()) continue;
    const stem = name.slice(0, dot);
    const style = classifyFileNameCase(stem);
    if (!style || style === 'lower') continue;
    sameExtCounts.set(style, (sameExtCounts.get(style) ?? 0) + 1);
    sameExtTotal += 1;
  }

  if (sameExtTotal < THRESHOLDS.conventionMinFiles) return null;

  for (const [style, count] of sameExtCounts.entries()) {
    if (count / sameExtTotal >= THRESHOLDS.conventionMinRatio) {
      return style;
    }
  }
  return null;
}

/**
 * Returns the dominant code file extension in target siblings (e.g. `.ts` vs `.js`).
 */
export function detectProjectDominantExtension(ctx: SmartPasteContext | undefined): string | null {
  const names = collectSampleNames(ctx);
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
  const names = collectSampleNames(ctx);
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
  // Never override strict PascalCase component/mandatory-class conventions (React JSX/TSX, Java, C#)
  if (symbolKind === 'component') return 'pascal';
  if (profile.mandatoryClassFilename) return profile.conventions.classStyle ?? 'pascal';
  if (projectDominant && (symbolKind === 'function' || profile.conventions.defaultStyle === 'camel' || profile.conventions.defaultStyle === 'kebab')) {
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
