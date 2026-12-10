// src/features/extensions/store/selectors.ts

import type { Extension, ExtensionFilter, ExtensionRecord } from '../types';

/**
 * Transforms dense integer values into legible, short-hand human notation strings.
 * (e.g., 125000000 → '125M', 4500 → '5K')
 *
 * @param n Raw metric tally integer.
 */
export const formatDownloads = (n: number): string => {
  const val = typeof n === 'number' && Number.isFinite(n) ? n : 0;
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(0)}M`;
  if (val >= 1_000)     return `${(val / 1_000).toFixed(0)}K`;
  return `${val}`;
};

/**
 * Maps fractional rating scalars directly onto regular 5-star character blocks.
 * (e.g., 4.2 → '★★★★☆')
 *
 * @param r Floating-point precision rating metric.
 */
export const formatRating = (r: number): string => {
  const val = typeof r === 'number' && Number.isFinite(r) ? Math.max(0, Math.min(5, r)) : 0;
  const rounded = Math.round(val);
  return '★'.repeat(rounded) + '☆'.repeat(5 - rounded);
};

/**
 * Iterates across the collection index to filter target records matching criteria
 * and sub-string intersections over names, descriptions, tags, and activation hooks.
 *
 * @param all Master list array of present extension configurations.
 * @param filter Structural filter parameters state snapshot.
 */
const isHiddenBuiltinLangPack = (ext: Extension): boolean =>
  Boolean(
    ext.isBuiltIn &&
    Array.isArray(ext.contributes?.localizations) &&
    ext.contributes.localizations.length > 0
  );

export function applyFilter(all: Extension[], filter: ExtensionFilter): Extension[] {
  const q = typeof filter?.query === 'string' ? filter.query.toLowerCase().trim() : '';
  const category = filter?.category ?? 'All';

  return (Array.isArray(all) ? all : []).filter(ext => {
    if (!ext) {
      return false;
    }
    if (isHiddenBuiltinLangPack(ext)) {
      return false;
    }
    if (category !== 'All' && ext.category !== category) {
      return false;
    }
    if (!q) {
      return true;
    }

    const name = typeof ext.name === 'string' ? ext.name.toLowerCase() : '';
    const id = typeof ext.id === 'string' ? ext.id.toLowerCase() : '';
    const publisher = typeof ext.publisher === 'string' ? ext.publisher.toLowerCase() : '';
    const description = typeof ext.description === 'string' ? ext.description.toLowerCase() : '';
    const tags = Array.isArray(ext.tags) ? ext.tags : [];
    const activates = Array.isArray(ext.activates) ? ext.activates : [];

    return (
      name.includes(q) ||
      id.includes(q) ||
      publisher.includes(q) ||
      description.includes(q) ||
      tags.some(t => typeof t === 'string' && t.toLowerCase().includes(q)) ||
      activates.some(a => typeof a === 'string' && a.toLowerCase().includes(q))
    );
  });
}

/**
 * Splits a unified filtered catalog view into two discrete operational groups
 * based on whether or not a matching local storage record mapping exists.
 *
 * @param all Master list array of present extension configurations.
 * @param states State record dictionary of currently local extension metadata files.
 * @param filter Structural filter parameters state snapshot.
 */
export function getSections(
  all: Extension[],
  states: Record<string, ExtensionRecord>,
  filter: ExtensionFilter
) {
  const filtered = applyFilter(all, filter);
  const safeStates = states || {};

  return {
    marketplace: filtered.filter(e => !safeStates[e.id]),
    installed:   filtered.filter(e => !!safeStates[e.id])
  };
}
