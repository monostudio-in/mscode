// src/core/extensionAPI/modules/languages/linkedEditingAPI.ts
// Registers LinkedEditingRangeProvider instances on mscode.languages, supporting both
// Mono 1-based ranges and VS Code 0-based ranges.

import * as monaco from '@/core/mono';
import type { DocumentSelector } from './formattersAPI';

export interface ExtensionLinkedEditingRange {
  startLineNumber?: number;
  startColumn?: number;
  endLineNumber?: number;
  endColumn?: number;
  start?: { line: number; character: number };
  end?: { line: number; character: number };
}

export interface ExtensionLinkedEditingRanges {
  ranges: ExtensionLinkedEditingRange[];
  wordPattern?: RegExp;
}

export interface LinkedEditingRangeProvider {
  provideLinkedEditingRanges(
    model: monaco.editor.ITextModel,
    position: monaco.IPosition,
    token: monaco.CancellationToken,
  ):
    | ExtensionLinkedEditingRanges
    | Promise<ExtensionLinkedEditingRanges | null | undefined>
    | null
    | undefined;
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__GLOBSTAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/__GLOBSTAR__/g, '.*');
  return new RegExp(`(^|/)${escaped}$`, 'i');
}

interface NormalizedTarget {
  language: string;
  patternRe?: RegExp;
}

function normalizeSelector(selector: DocumentSelector): NormalizedTarget[] {
  const items = Array.isArray(selector) ? selector : [selector];
  const out: NormalizedTarget[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      out.push({ language: item.trim() || '*' });
    } else if (item && typeof item === 'object') {
      out.push({
        language: item.language?.trim() || '*',
        patternRe: item.pattern ? globToRegExp(item.pattern) : undefined,
      });
    }
  }
  return out.length > 0 ? out : [{ language: '*' }];
}

function matchesPattern(model: monaco.editor.ITextModel, patternRe?: RegExp): boolean {
  if (!patternRe) return true;
  const rawUri = model?.uri;
  const uriStr = typeof rawUri === 'string' ? rawUri : rawUri?.path || rawUri?.toString?.() || '';
  if (!uriStr) return true;
  return patternRe.test(uriStr);
}

function normalizeRange(r: ExtensionLinkedEditingRange | null | undefined): monaco.IRange | null {
  if (!r || typeof r !== 'object') return null;
  if (
    typeof r.startLineNumber === 'number' &&
    typeof r.startColumn === 'number' &&
    typeof r.endLineNumber === 'number' &&
    typeof r.endColumn === 'number'
  ) {
    return {
      startLineNumber: r.startLineNumber,
      startColumn: r.startColumn,
      endLineNumber: r.endLineNumber,
      endColumn: r.endColumn,
    };
  }
  if (r.start && r.end) {
    return {
      startLineNumber: (r.start.line ?? 0) + 1,
      startColumn: (r.start.character ?? 0) + 1,
      endLineNumber: (r.end.line ?? 0) + 1,
      endColumn: (r.end.character ?? 0) + 1,
    };
  }
  return null;
}

export const createLinkedEditingAPI = (extId: string) => ({
  /**
   * Registers a linked editing range provider (e.g., auto-rename matching tags or symbols).
   */
  registerLinkedEditingRangeProvider: (
    selector: DocumentSelector,
    provider: LinkedEditingRangeProvider,
  ) => {
    const targets = normalizeSelector(selector);
    const disposables = targets.map(({ language, patternRe }) =>
      monaco.languages.registerLinkedEditingRangeProvider(language, {
        provideLinkedEditingRanges: async (model: any, position: any, token: any) => {
          if (!matchesPattern(model, patternRe)) return null;
          try {
            const raw = await provider.provideLinkedEditingRanges(model, position, token);
            if (!raw || !Array.isArray(raw.ranges)) return null;
            const ranges = raw.ranges
              .map(normalizeRange)
              .filter((item): item is monaco.IRange => item !== null);
            if (ranges.length === 0) return null;
            return raw.wordPattern ? { ranges, wordPattern: raw.wordPattern } : { ranges };
          } catch (error) {
            console.error(`[LinkedEditing Error] (${extId}) for ${language}:`, error);
            return null;
          }
        },
      }),
    );

    return {
      dispose: () => {
        for (const d of disposables) d.dispose();
      },
    };
  },
});
