import type { CancellationToken } from '../../common/languages/providers/baseTypes';
import { completionOptions, languageFeatures } from '../../common/languages/languageFeaturesService';
import {
  CompletionItemKind,
  type CompletionContext,
  type CompletionItem,
  type CompletionProvider,
  type ModelLike,
} from '../../common/languages/providers/types';
import type { WordBasedSuggestionsMode } from '../../common/config/editorOptions';
import type { TextModel } from '../../common/model/TextModel';
import {
  dedupeCompletionItems,
  isBuiltinCompletionProvider,
  isMemberAccessContext,
  orderCompletionProviders,
} from './suggestFilter';
import {
  attachProviderToItems,
  readProviderTraceMeta,
  resolveProviderId,
  type ProviderTraceEntry,
} from './suggestTrace';
import { collectWordCompletionsForModel } from './suggestWordCollector';

export class SuggestCancellationTokenSource {
  private cancelled = false;
  private readonly listeners = new Set<() => void>();

  readonly token: CancellationToken = {
    get isCancellationRequested(): boolean {
      return this.ownerCancelled();
    },
    onCancellationRequested: (listener: () => void) => {
      if (this.cancelled) {
        try {
          listener();
        } catch {
          /* ignore */
        }
        return { dispose() {} };
      }
      this.listeners.add(listener);
      return {
        dispose: () => {
          this.listeners.delete(listener);
        },
      };
    },
    // Internal helper avoided outside; assign method on token safely
    ownerCancelled: () => this.cancelled,
  } as CancellationToken & { ownerCancelled: () => boolean };

  get isCancellationRequested(): boolean {
    return this.cancelled;
  }

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    const copy = [...this.listeners];
    this.listeners.clear();
    for (const fn of copy) {
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
  }
}

export interface SessionSnapshot {
  items: CompletionItem[];
  pending: number;
  isIncomplete: boolean;
  providers: ProviderTraceEntry[];
  gotExternalItems: boolean;
}

export interface CompletionSession {
  onUpdate(cb: (snapshot: SessionSnapshot) => void): { dispose(): void };
  cancel(): void;
  done: Promise<void>;
  readonly traceEntries: ProviderTraceEntry[];
  readonly isIncomplete: boolean;
}

export interface StartSessionInput {
  model: TextModel;
  modelLike: ModelLike;
  lang: string;
  pos: { lineNumber: number; column: number };
  prefix: string;
  triggerCharacter?: string;
  getTokenTypeAt?: (lineNumber: number, column: number) => string | null;
  wordBasedSuggestions: WordBasedSuggestionsMode;
  kindVisibility: Partial<Record<number, boolean>>;
  itemProviders: WeakMap<CompletionItem, CompletionProvider>;
  itemProviderIds: WeakMap<CompletionItem, string>;
}

const EMIT_THROTTLE_MS = 16;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function startCompletionSession(input: StartSessionInput): CompletionSession {
  const {
    model,
    modelLike,
    lang,
    pos,
    prefix,
    triggerCharacter,
    getTokenTypeAt,
    wordBasedSuggestions,
    kindVisibility,
    itemProviders,
    itemProviderIds,
  } = input;

  const providers = orderCompletionProviders(languageFeatures.getCompletionProviders(lang));
  const context: CompletionContext = { triggerKind: triggerCharacter ? 1 : 0, triggerCharacter };
  const cts = new SuggestCancellationTokenSource();
  const langLower = lang.toLowerCase();
  const isMarkupOrStyle = [
    'html', 'handlebars', 'razor', 'css', 'scss', 'less', 'xml', 'svg',
  ].includes(langLower);
  const memberAccess =
    !isMarkupOrStyle &&
    isMemberAccessContext(model.getLineContent(pos.lineNumber), pos.column, triggerCharacter);
  const inString = (getTokenTypeAt?.(pos.lineNumber, Math.max(1, pos.column - 1)) ?? null) === 'string';

  const listeners = new Set<(snap: SessionSnapshot) => void>();
  const externalRaw: CompletionItem[] = [];
  const builtinRaw: CompletionItem[] = [];
  const traceEntries: ProviderTraceEntry[] = [];

  let anyIncomplete = false;
  let externalTotal = 0;
  let externalRemaining = 0;
  let totalRemaining = providers.length;
  let scheduledEmit: ReturnType<typeof setTimeout> | number | null = null;
  let scheduledUsingRaf = false;
  let wordFallbackApplied = false;

  const providerMeta = providers.map((p, idx) => {
    const builtin = isBuiltinCompletionProvider(p);
    if (!builtin) {
      externalTotal++;
      externalRemaining++;
    }
    return { provider: p, builtin, id: resolveProviderId(p as CompletionProvider & { id?: string }, builtin, idx) };
  });

  const clearScheduled = () => {
    if (scheduledEmit === null) return;
    if (scheduledUsingRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(scheduledEmit as number);
    } else {
      clearTimeout(scheduledEmit as ReturnType<typeof setTimeout>);
    }
    scheduledEmit = null;
    scheduledUsingRaf = false;
  };

  const buildSnapshot = (): SessionSnapshot => {
    const hasExternal = externalRaw.length > 0;
    let combined: CompletionItem[];
    if (hasExternal) {
      combined = [...externalRaw];
    } else {
      combined = [...builtinRaw];
      if (
        totalRemaining === 0 &&
        !wordFallbackApplied &&
        !memberAccess &&
        triggerCharacter === undefined &&
        wordBasedSuggestions !== 'off' &&
        completionOptions.wordBasedSuggestions !== false &&
        kindVisibility[CompletionItemKind.Text] !== false
      ) {
        wordFallbackApplied = true;
        const wordItems = collectWordCompletionsForModel(model, lang, prefix, wordBasedSuggestions);
        for (const wi of wordItems) {
          itemProviderIds.set(wi, 'words');
          combined.push(wi);
        }
      }
    }

    const deduped = dedupeCompletionItems(combined, { inString, memberAccess });
    return {
      items: deduped,
      pending: totalRemaining,
      isIncomplete: anyIncomplete,
      providers: traceEntries,
      gotExternalItems: hasExternal,
    };
  };

  const flushEmit = () => {
    clearScheduled();
    if (cts.isCancellationRequested) return;
    const snap = buildSnapshot();
    for (const cb of [...listeners]) {
      try {
        cb(snap);
      } catch (e) {
        console.warn('[mono suggest update]', e);
      }
    }
  };

  const scheduleEmit = (immediate: boolean) => {
    if (cts.isCancellationRequested) return;
    if (immediate || totalRemaining === 0) {
      flushEmit();
      return;
    }
    if (scheduledEmit !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      scheduledUsingRaf = true;
      scheduledEmit = requestAnimationFrame(() => flushEmit());
    } else {
      scheduledUsingRaf = false;
      scheduledEmit = setTimeout(() => flushEmit(), EMIT_THROTTLE_MS);
    }
  };

  const runProviders = async () => {
    if (providers.length === 0) {
      flushEmit();
      return;
    }

    const tasks = providerMeta.map(async ({ provider, builtin, id }) => {
      const started = nowMs();
      try {
        const list = await Promise.resolve(provider.provideCompletionItems(modelLike, pos, context, cts.token));
        const afterResp = nowMs();
        if (cts.isCancellationRequested) {
          traceEntries.push({
            providerId: id,
            durationMs: afterResp - started,
            itemCount: 0,
            cancelled: true,
          });
          return;
        }
        const items = Array.isArray(list) ? list : list?.suggestions ?? [];
        const meta = readProviderTraceMeta(list);
        if (!Array.isArray(list) && list?.isIncomplete) {
          anyIncomplete = true;
        }

        const mergeStart = nowMs();
        if (items.length > 0) {
          attachProviderToItems(items, provider, id, itemProviders, itemProviderIds);
          if (builtin) {
            if (externalRaw.length === 0) {
              for (const it of items) builtinRaw.push(it);
            }
          } else {
            for (const it of items) externalRaw.push(it);
          }
        }
        const mergeMs = nowMs() - mergeStart;

        traceEntries.push({
          providerId: id,
          durationMs: afterResp - started,
          itemCount: items.length,
          sendToResponseMs: meta?.sendToResponseMs,
          mapMs: meta?.mapMs,
          mergeMs,
          engine: meta?.engine,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const isCancelled = (err as { name?: string })?.name === 'AbortError' || msg === 'Cancelled';
        if (!isCancelled) {
          console.warn('[mono suggest]', err);
        }
        traceEntries.push({
          providerId: id,
          durationMs: nowMs() - started,
          itemCount: 0,
          failed: !isCancelled,
          cancelled: isCancelled,
        });
      } finally {
        totalRemaining = Math.max(0, totalRemaining - 1);
        if (!builtin) externalRemaining = Math.max(0, externalRemaining - 1);
        if (!cts.isCancellationRequested) {
          // Coalesce multi-provider streaming into >=16ms / rAF ticks; flush synchronously at end.
          const shouldEmit =
            totalRemaining === 0 ||
            !builtin ||
            (externalTotal === 0 || (externalRemaining > 0 && externalRaw.length === 0));
          if (shouldEmit) {
            scheduleEmit(totalRemaining === 0);
          }
        }
      }
    });

    await Promise.all(tasks);
  };

  const done = runProviders();

  return {
    onUpdate(cb) {
      listeners.add(cb);
      return { dispose: () => listeners.delete(cb) };
    },
    cancel() {
      cts.cancel();
      clearScheduled();
      listeners.clear();
    },
    done,
    get traceEntries() {
      return traceEntries;
    },
    get isIncomplete() {
      return anyIncomplete;
    },
  };
}
