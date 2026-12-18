import type { CompletionItem, CompletionProvider } from '../../common/languages/providers/types';
import type { TextModel } from '../../common/model/TextModel';

export const SUGGEST_CACHE_ITEM_CAP = 2000;

export interface SuggestCacheKey {
  docVersionAnchor: number;
  languageId: string;
  wordStartPos: { lineNumber: number; column: number };
  providerId: string;
}

export interface CachedCompletionEntry {
  key: SuggestCacheKey;
  lastValidVersion: number;
  linePrefixBeforeWord: string;
  items: CompletionItem[];
  providers: Map<CompletionItem, CompletionProvider>;
  providerIds: Map<CompletionItem, string>;
  isIncomplete: boolean;
}

export interface SuggestCacheLookupInput {
  model: TextModel;
  languageId: string;
  pos: { lineNumber: number; column: number };
  prefix: string;
  triggerCharacter?: string;
  manual: boolean;
}

const SEPARATOR_OR_SPACE_RE = /[\s.,;(){}[\]<>=!?:*/+`'"\\]/;

/**
 * Bounded per-document client cache (1 entry per TextModel) for `isIncomplete: false` lists.
 */
export class SuggestCache {
  private readonly byModel = new Map<TextModel, CachedCompletionEntry>();

  clear(model?: TextModel): void {
    if (model) {
      this.byModel.delete(model);
    } else {
      this.byModel.clear();
    }
  }

  getEntry(model: TextModel): CachedCompletionEntry | undefined {
    return this.byModel.get(model);
  }

  set(
    model: TextModel,
    params: {
      languageId: string;
      wordStartPos: { lineNumber: number; column: number };
      providerId: string;
      items: readonly CompletionItem[];
      itemProviders: WeakMap<CompletionItem, CompletionProvider>;
      itemProviderIds: WeakMap<CompletionItem, string>;
      isIncomplete: boolean;
    },
  ): void {
    if (params.isIncomplete || params.items.length === 0) {
      this.byModel.delete(model);
      return;
    }

    const line = model.getLineContent(params.wordStartPos.lineNumber);
    const linePrefixBeforeWord = line.slice(0, Math.max(0, params.wordStartPos.column - 1));
    const capped =
      params.items.length > SUGGEST_CACHE_ITEM_CAP
        ? params.items.slice(0, SUGGEST_CACHE_ITEM_CAP)
        : [...params.items];

    const providers = new Map<CompletionItem, CompletionProvider>();
    const providerIds = new Map<CompletionItem, string>();
    for (const it of capped) {
      const p = params.itemProviders.get(it);
      if (p) providers.set(it, p);
      const id = params.itemProviderIds.get(it);
      if (id) providerIds.set(it, id);
    }

    const version = model.getVersionId();
    this.byModel.set(model, {
      key: {
        docVersionAnchor: version,
        languageId: params.languageId,
        wordStartPos: { ...params.wordStartPos },
        providerId: params.providerId,
      },
      lastValidVersion: version,
      linePrefixBeforeWord,
      items: capped,
      providers,
      providerIds,
      isIncomplete: false,
    });
  }

  tryLookup(input: SuggestCacheLookupInput): CachedCompletionEntry | null {
    const entry = this.byModel.get(input.model);
    if (!entry) return null;

    if (input.manual || input.triggerCharacter !== undefined || entry.isIncomplete) {
      return null;
    }
    if (entry.key.languageId !== input.languageId) {
      this.byModel.delete(input.model);
      return null;
    }

    const version = input.model.getVersionId();
    // Version decrements or undo-jumps invalidate the anchor
    if (version < entry.lastValidVersion) {
      this.byModel.delete(input.model);
      return null;
    }

    const { lineNumber, column } = entry.key.wordStartPos;
    // Different line or backspace/caret moved before wordStart -> cache miss & invalidate
    if (input.pos.lineNumber !== lineNumber || input.pos.column < column) {
      this.byModel.delete(input.model);
      return null;
    }

    const line = input.model.getLineContent(lineNumber);
    const beforeWord = line.slice(0, Math.max(0, column - 1));
    if (beforeWord !== entry.linePrefixBeforeWord) {
      // Edit occurred before wordStart on the same line
      this.byModel.delete(input.model);
      return null;
    }

    const typedSpan = line.slice(Math.max(0, column - 1), Math.max(0, input.pos.column - 1));
    if (SEPARATOR_OR_SPACE_RE.test(typedSpan)) {
      this.byModel.delete(input.model);
      return null;
    }

    // Check if there are trailing characters or cursor moved after a separator into a different token
    if (input.prefix !== typedSpan && !typedSpan.endsWith(input.prefix)) {
      this.byModel.delete(input.model);
      return null;
    }

    entry.lastValidVersion = version;
    return entry;
  }

  invalidateIfUndoOrOutOfWord(model: TextModel, isUndoOrRedo: boolean, caret?: { lineNumber: number; column: number }): void {
    const entry = this.byModel.get(model);
    if (!entry) return;
    if (isUndoOrRedo) {
      this.byModel.delete(model);
      return;
    }
    if (caret) {
      if (caret.lineNumber !== entry.key.wordStartPos.lineNumber || caret.column < entry.key.wordStartPos.column) {
        this.byModel.delete(model);
      }
    }
  }
}
