// packages/smart-name/src/naming/template.ts
// Statistical project-style template induction (§C / B6).
// Learns leading affixes, numeric/date prefixes, trailing words, dot suffixes, and case style
// from sibling names, and applies them safely with entry/special/double-suffix gates.

import { classifyFileNameCase, splitWords } from '../text/case';
import type { CaseStyle, ProjectTemplate, SmartPasteContext } from '../types';
import { THRESHOLDS } from '../weights';

const SKIP_DIRS = /(?:^|\/)(?:node_modules|\.git|dist|build)(?:\/|$)/i;
const LEADING_AFFIX_RE = /^(__|_|[$@+(\[])(?=[a-zA-Z0-9])/;
const NUMERIC_PREFIX_RE = /^(\d+)([-_.])(.+)$/;
const DATE_PREFIX_RE = /^(\d{4}-\d{2}-\d{2})([-_])(.+)$/;
const KNOWN_DOT_SUFFIXES = [
  '.service', '.module', '.controller', '.repository', '.resolver', '.guard',
  '.interceptor', '.filter', '.pipe', '.middleware', '.test', '.spec',
  '.stories', '.config', '.d',
];
const KNOWN_TRAILING_WORDS = new Set([
  'test', 'spec', 'controller', 'service', 'repository', 'repo', 'screen',
  'page', 'view', 'bloc', 'provider', 'props', 'widget', 'card', 'list',
  'form', 'modal', 'dialog', 'hook', 'store', 'handler', 'manager', 'client',
]);
const SPECIAL_STEMS = new Set([
  'main', 'index', 'app', 'readme', 'changelog', 'contributing', 'license',
  'package', 'tsconfig', 'dockerfile', 'makefile', 'pubspec',
]);

interface DecomposedName {
  ext: string;
  dotSuffix: string | null;
  leadingAffix: string | null;
  numericPrefix: { num: number; padWidth: number; sep: string } | null;
  datePrefix: { sep: string } | null;
  coreStem: string;
  trailingWord: string | null;
  caseStyle: CaseStyle | null;
}

export function decomposeFileName(leaf: string): DecomposedName | null {
  if (!leaf || leaf.startsWith('.env') || leaf.toLowerCase() === '.gitignore') return null;
  const dot = leaf.lastIndexOf('.');
  if (dot <= 0 || dot === leaf.length - 1) return null;

  const ext = leaf.slice(dot).toLowerCase();
  let stem = leaf.slice(0, dot);
  let dotSuffix: string | null = null;

  const lowerStem = stem.toLowerCase();
  for (const suffix of KNOWN_DOT_SUFFIXES) {
    if (lowerStem.endsWith(suffix) && lowerStem.length > suffix.length + 1) {
      dotSuffix = suffix;
      stem = stem.slice(0, stem.length - suffix.length);
      break;
    }
  }

  let leadingAffix: string | null = null;
  const affixMatch = LEADING_AFFIX_RE.exec(stem);
  if (affixMatch?.[1]) {
    leadingAffix = affixMatch[1];
    stem = stem.slice(affixMatch[1].length);
  }

  let numericPrefix: DecomposedName['numericPrefix'] = null;
  let datePrefix: DecomposedName['datePrefix'] = null;

  const dateMatch = DATE_PREFIX_RE.exec(stem);
  if (dateMatch) {
    datePrefix = { sep: dateMatch[2]! };
    stem = dateMatch[3]!;
  } else {
    const numMatch = NUMERIC_PREFIX_RE.exec(stem);
    if (numMatch) {
      numericPrefix = {
        num: Number.parseInt(numMatch[1]!, 10),
        padWidth: numMatch[1]!.length,
        sep: numMatch[2]!,
      };
      stem = numMatch[3]!;
    }
  }

  const words = splitWords(stem);
  const lastWord = words.length >= 2 ? words[words.length - 1]!.toLowerCase() : null;
  const trailingWord = lastWord && KNOWN_TRAILING_WORDS.has(lastWord) ? lastWord : lastWord;
  const caseStyle = classifyFileNameCase(stem);

  return {
    ext,
    dotSuffix,
    leadingAffix,
    numericPrefix,
    datePrefix,
    coreStem: stem,
    trailingWord,
    caseStyle,
  };
}

function getExtFamily(ext: string): Set<string> {
  const clean = ext.toLowerCase();
  if (['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'].includes(clean)) {
    return new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']);
  }
  if (['.css', '.scss', '.sass', '.less'].includes(clean)) {
    return new Set(['.css', '.scss', '.sass', '.less']);
  }
  return new Set([clean]);
}

export function collectSiblingSampleNames(ctx?: SmartPasteContext): string[] {
  const names: string[] = [];
  const seen = new Set<string>();

  const pushName = (raw: string) => {
    if (names.length >= THRESHOLDS.maxSiblingSample) return;
    if (SKIP_DIRS.test(raw)) return;
    const leaf = raw.split('/').filter(Boolean).pop() ?? raw;
    if (!leaf) return;
    const key = leaf.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    names.push(leaf);
  };

  if (ctx?.siblings) {
    for (const s of ctx.siblings) pushName(s);
  }
  if (ctx?.loadedDirEntries) {
    const cleanTarget = ctx.targetDir?.replace(/\\/g, '/').replace(/\/+$/, '') || '';
    const direct = cleanTarget ? ctx.loadedDirEntries[cleanTarget] || ctx.loadedDirEntries[`${cleanTarget}/`] : undefined;
    if (direct) {
      for (const e of direct) {
        if (!e.isDirectory) pushName(e.path);
      }
    }
    if (names.length < THRESHOLDS.templateMinFiles) {
      for (const entries of Object.values(ctx.loadedDirEntries)) {
        for (const e of entries) {
          if (!e.isDirectory) pushName(e.path);
        }
      }
    }
  }
  return names;
}

function pickMajority(
  counts: Map<string, number>,
  total: number,
  minRatio: number,
): { value: string; support: number; total: number } | null {
  if (total < THRESHOLDS.templateMinFiles) return null;
  let bestVal = '';
  let bestCount = 0;
  for (const [val, count] of counts.entries()) {
    if (count > bestCount) {
      bestVal = val;
      bestCount = count;
    }
  }
  if (bestVal && bestCount / total >= minRatio) {
    return { value: bestVal, support: bestCount, total };
  }
  return null;
}

/**
 * Induces statistical naming template for `targetExt` from sibling filenames.
 */
export function induceProjectTemplate(
  siblings: string[],
  targetExt: string,
): ProjectTemplate | null {
  if (!siblings.length || !targetExt) return null;
  const family = getExtFamily(targetExt);

  const decomposed = siblings
    .map((s) => decomposeFileName(s.split('/').filter(Boolean).pop() ?? s))
    .filter((d): d is DecomposedName => Boolean(d && family.has(d.ext)));

  const total = decomposed.length;
  if (total < THRESHOLDS.templateMinFiles) return null;

  const affixCounts = new Map<string, number>();
  const dotSuffixCounts = new Map<string, number>();
  const trailingCounts = new Map<string, number>();
  const caseCounts = new Map<CaseStyle, number>();
  let numCount = 0;
  let maxNum = 0;
  let padWidth = 2;
  let numSep = '-';
  let dateCount = 0;
  let dateSep = '-';
  let caseTotal = 0;

  for (const d of decomposed) {
    if (d.leadingAffix) {
      affixCounts.set(d.leadingAffix, (affixCounts.get(d.leadingAffix) ?? 0) + 1);
    }
    if (d.dotSuffix) {
      dotSuffixCounts.set(d.dotSuffix, (dotSuffixCounts.get(d.dotSuffix) ?? 0) + 1);
    }
    if (d.trailingWord) {
      trailingCounts.set(d.trailingWord, (trailingCounts.get(d.trailingWord) ?? 0) + 1);
    }
    if (d.numericPrefix) {
      numCount += 1;
      if (d.numericPrefix.num > maxNum) maxNum = d.numericPrefix.num;
      padWidth = d.numericPrefix.padWidth;
      numSep = d.numericPrefix.sep;
    }
    if (d.datePrefix) {
      dateCount += 1;
      dateSep = d.datePrefix.sep;
    }
    if (d.caseStyle && d.caseStyle !== 'lower') {
      caseCounts.set(d.caseStyle, (caseCounts.get(d.caseStyle) ?? 0) + 1);
      caseTotal += 1;
    }
  }

  let caseStyle: CaseStyle | null = null;
  if (caseTotal >= THRESHOLDS.conventionMinFiles) {
    for (const [style, count] of caseCounts.entries()) {
      if (count / caseTotal >= THRESHOLDS.conventionMinRatio) {
        caseStyle = style;
        break;
      }
    }
  }

  const leadingAffix = pickMajority(affixCounts, total, THRESHOLDS.templateMinRatio);
  const dotSuffix = pickMajority(dotSuffixCounts, total, THRESHOLDS.templateMinRatio);
  const trailingCandidate = pickMajority(trailingCounts, total, THRESHOLDS.templateTrailingWordRatio);

  const numericPrefix =
    numCount >= THRESHOLDS.templateMinFiles && numCount / total >= THRESHOLDS.templateMinRatio
      ? { padWidth, sep: numSep, nextNumber: maxNum + 1, support: numCount, total }
      : null;

  const datePrefix =
    dateCount >= THRESHOLDS.templateMinFiles && dateCount / total >= THRESHOLDS.templateMinRatio
      ? { sep: dateSep, support: dateCount, total }
      : null;

  if (!leadingAffix && !numericPrefix && !datePrefix && !dotSuffix && !trailingCandidate && !caseStyle) {
    return null;
  }

  return {
    sampleSize: total,
    leadingAffix,
    numericPrefix,
    datePrefix,
    trailingWord: trailingCandidate,
    dotSuffix,
    caseStyle,
  };
}

export { applyProjectTemplate } from './templateApply';
