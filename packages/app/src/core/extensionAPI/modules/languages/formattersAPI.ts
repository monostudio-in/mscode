// src/core/extensionAPI/modules/languages/formattersAPI.ts
// Full formatter registration API supporting document, range, and on-type formatters
// (compatible with Prettier-style and VS Code-style formatter extensions).

import * as monaco from '@/core/mono';

export interface DocumentFilter {
  language?: string;
  scheme?: string;
  pattern?: string;
}

export type DocumentSelector =
  | string
  | DocumentFilter
  | ReadonlyArray<string | DocumentFilter>;

export interface FormatterTextEdit {
  range:
    | {
        startLineNumber: number;
        startColumn: number;
        endLineNumber: number;
        endColumn: number;
      }
    | {
        start: { line: number; character: number };
        end: { line: number; character: number };
      };
  text?: string;
  newText?: string;
}

/**
 * Interface representing a provider that supplies formatting edits for a full document.
 */
export interface DocumentFormattingEditProvider {
  id?: string;
  extensionId?: string;
  displayName?: string;
  provideDocumentFormattingEdits(
    model: monaco.editor.ITextModel,
    options: monaco.languages.FormattingOptions,
    token: monaco.CancellationToken,
  ): FormatterTextEdit[] | Promise<FormatterTextEdit[] | null | undefined> | null | undefined;
}

/**
 * Interface representing a provider that supplies formatting edits for a range (selection / modified lines).
 */
export interface DocumentRangeFormattingEditProvider {
  id?: string;
  extensionId?: string;
  displayName?: string;
  provideDocumentRangeFormattingEdits(
    model: monaco.editor.ITextModel,
    range: monaco.IRange,
    options: monaco.languages.FormattingOptions,
    token: monaco.CancellationToken,
  ): FormatterTextEdit[] | Promise<FormatterTextEdit[] | null | undefined> | null | undefined;
}

/**
 * Interface representing a provider that supplies formatting edits while typing trigger characters.
 */
export interface OnTypeFormattingEditProvider {
  id?: string;
  extensionId?: string;
  displayName?: string;
  autoFormatTriggerCharacters?: string[];
  provideOnTypeFormattingEdits(
    model: monaco.editor.ITextModel,
    position: monaco.IPosition,
    ch: string,
    options: monaco.languages.FormattingOptions,
    token: monaco.CancellationToken,
  ): FormatterTextEdit[] | Promise<FormatterTextEdit[] | null | undefined> | null | undefined;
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
      const lang = item.trim() || '*';
      out.push({ language: lang });
    } else if (item && typeof item === 'object') {
      const lang = item.language?.trim() || '*';
      const patternRe = item.pattern ? globToRegExp(item.pattern) : undefined;
      out.push({ language: lang, patternRe });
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

function normalizeEdits(
  edits: FormatterTextEdit[] | null | undefined,
): Array<{
  range: {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
  };
  text: string;
}> {
  if (!Array.isArray(edits) || edits.length === 0) return [];
  const out: Array<{
    range: {
      startLineNumber: number;
      startColumn: number;
      endLineNumber: number;
      endColumn: number;
    };
    text: string;
  }> = [];

  for (const edit of edits) {
    if (!edit || !edit.range) continue;
    const text = typeof edit.text === 'string'
      ? edit.text
      : typeof edit.newText === 'string'
        ? edit.newText
        : '';
    const r = edit.range as any;
    if (typeof r.startLineNumber === 'number' && typeof r.startColumn === 'number') {
      out.push({
        range: {
          startLineNumber: r.startLineNumber,
          startColumn: r.startColumn,
          endLineNumber: r.endLineNumber,
          endColumn: r.endColumn,
        },
        text,
      });
    } else if (r.start && r.end) {
      // VS Code 0-based Range -> Mono 1-based IRange
      out.push({
        range: {
          startLineNumber: (r.start.line ?? 0) + 1,
          startColumn: (r.start.character ?? 0) + 1,
          endLineNumber: (r.end.line ?? 0) + 1,
          endColumn: (r.end.character ?? 0) + 1,
        },
        text,
      });
    }
  }
  return out;
}

/**
 * Factory function to create the Formatters API for an extension.
 * Tags every provider with the extension ID so `editor.defaultFormatter` can prioritize it.
 */
export const createFormattersAPI = (extId: string) => ({
  /**
   * Registers a full-document formatting provider (e.g., Prettier, Clang-Format, Black).
   */
  registerDocumentFormattingEditProvider: (
    selector: DocumentSelector,
    provider: DocumentFormattingEditProvider,
  ) => {
    const targets = normalizeSelector(selector);
    const disposables = targets.map(({ language, patternRe }) =>
      monaco.languages.registerDocumentFormattingEditProvider(language, {
        id: provider.id ?? extId,
        extensionId: provider.extensionId ?? extId,
        displayName: provider.displayName ?? extId,
        provideDocumentFormattingEdits: async (model: any, options: any, token: any) => {
          if (!matchesPattern(model, patternRe)) return [];
          try {
            const raw = await provider.provideDocumentFormattingEdits(model, options, token);
            return normalizeEdits(raw);
          } catch (error) {
            console.error(`[Formatter Error] (${extId}) for ${language}:`, error);
            return [];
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

  /**
   * Registers a range/selection formatting provider (used by Format Selection and Format On Save modifications mode).
   */
  registerDocumentRangeFormattingEditProvider: (
    selector: DocumentSelector,
    provider: DocumentRangeFormattingEditProvider,
  ) => {
    const targets = normalizeSelector(selector);
    const disposables = targets.map(({ language, patternRe }) =>
      monaco.languages.registerDocumentRangeFormattingEditProvider(language, {
        id: provider.id ?? extId,
        extensionId: provider.extensionId ?? extId,
        displayName: provider.displayName ?? extId,
        provideDocumentRangeFormattingEdits: async (
          model: any,
          range: any,
          options: any,
          token: any,
        ) => {
          if (!matchesPattern(model, patternRe)) return [];
          try {
            const raw = await provider.provideDocumentRangeFormattingEdits(
              model,
              range,
              options,
              token,
            );
            return normalizeEdits(raw);
          } catch (error) {
            console.error(`[Range Formatter Error] (${extId}) for ${language}:`, error);
            return [];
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

  /**
   * Registers an on-type formatting provider (used when `editor.formatOnType` is enabled).
   * Accepts trigger characters either via `provider.autoFormatTriggerCharacters` or as trailing arguments (VS Code style).
   */
  registerOnTypeFormattingEditProvider: (
    selector: DocumentSelector,
    provider: OnTypeFormattingEditProvider,
    firstTriggerCharacter?: string,
    ...moreTriggerCharacters: string[]
  ) => {
    const triggers = [
      ...(provider.autoFormatTriggerCharacters ?? []),
      ...(firstTriggerCharacter ? [firstTriggerCharacter] : []),
      ...moreTriggerCharacters,
    ].filter((c, i, arr) => typeof c === 'string' && c.length > 0 && arr.indexOf(c) === i);

    const targets = normalizeSelector(selector);
    const disposables = targets.map(({ language, patternRe }) =>
      monaco.languages.registerOnTypeFormattingEditProvider(language, {
        id: provider.id ?? extId,
        extensionId: provider.extensionId ?? extId,
        displayName: provider.displayName ?? extId,
        autoFormatTriggerCharacters: triggers.length > 0 ? triggers : [';', '}', '\n'],
        provideOnTypeFormattingEdits: async (
          model: any,
          position: any,
          ch: string,
          options: any,
          token: any,
        ) => {
          if (!matchesPattern(model, patternRe)) return [];
          try {
            const raw = await provider.provideOnTypeFormattingEdits(
              model,
              position,
              ch,
              options,
              token,
            );
            return normalizeEdits(raw);
          } catch (error) {
            console.error(`[On-Type Formatter Error] (${extId}) for ${language}:`, error);
            return [];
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
