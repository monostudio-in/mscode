// Auto-split from LspProviders.ts
import * as monaco from '@/core/mono';
import type { LspState } from '../types';
import { sendRequest } from '../LspTransport';
import { flushDocumentSync } from '../LspDocumentManager';
import { getDocUri, isNonLspModel } from '../utils/uriHelpers';
import { completionKind } from './helpers';
import { cssLocationAt } from './cssContext';
import {
  CSS_LS_TRIGGER_CHARACTERS,
  HTML_EMMET_TRIGGER_CHARACTERS,
  HTML_LS_TRIGGER_CHARACTERS,
  cssEmmetSuggestions,
  htmlEmmetSuggestions,
  htmlLocationAt,
  vueTemplateLocationAt,
} from './htmlEmmet';
import {
  filterTerminalSelectorNoise,
  getHtmlAttrSelectorCompletions,
  getTerminalSelectorCompletions,
} from './terminalCssSelectors';
import {
  getHtmlCompletionEngineSetting,
  requestTerminalWebWorkerCompletion,
  resolveHtmlCompletionEngine,
} from './terminalWebCompletionBridge';

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);

const registeredEmmetLangs = new Set<string>();
const EAGER_COMPLETION_LIMIT = 300;
const CHUNK_BUDGET_MS = 10;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function yieldSlice(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'AbortError';
}

function isHtmlLang(id: string): boolean {
  return id === 'html' || id === 'handlebars' || id === 'razor';
}

function isCssLang(id: string): boolean {
  return id === 'css' || id === 'scss' || id === 'less';
}

/** After `<div` / `<p` — turn bare tag name insert into `<tag>$0</tag>` snippet */
function closeTagSnippet(tagName: string): string {
  const t = tagName.replace(/^<\/?/, '').replace(/>$/, '').trim();
  if (!t || /\s/.test(t)) return tagName;
  const base = t.split(/[\s./]/)[0];
  if (VOID_TAGS.has(base.toLowerCase())) {
    return `${base}>`;
  }
  return `${base}>$0</${base}>`;
}

function serverTriggerCharacters(state: LspState, html: boolean, css: boolean): string[] {
  // HTML/CSS: fixed, per-language lists. The in-app engine advertises one shared superset
  // (`; ( = < " '` …) which would pop the palette at the wrong moments (e.g. after `;` in CSS).
  if (html) return [...HTML_LS_TRIGGER_CHARACTERS];
  if (css) return [...CSS_LS_TRIGGER_CHARACTERS];
  const caps = state.serverCapabilities as { completionProvider?: { triggerCharacters?: string[] } };
  const fromServer = caps?.completionProvider?.triggerCharacters;
  if (Array.isArray(fromServer) && fromServer.length) return fromServer;
  return ['.', ':', '/', '<', '"', "'"];
}

/** LSP `Command` → mono `command` (e.g. `editor.action.triggerSuggest` after accepting a CSS property). */
function mapCommand(c: any): { command?: { id: string; title?: string; arguments?: unknown[] } } {
  if (!c || typeof c.command !== 'string' || !c.command) return {};
  return { command: { id: c.command, title: c.title, arguments: c.arguments } };
}

/** Offset of (line, column) — `ModelLike.getOffsetAt` is optional, so fall back to counting lines. */
function offsetAt(model: any, text: string, line: number, column: number): number {
  if (typeof model.getOffsetAt === 'function') return model.getOffsetAt(line, column);
  let off = 0;
  for (let l = 1; l < line; l++) off += (model.getLineContent(l) as string).length + 1;
  return Math.min(text.length, off + column - 1);
}

function mapDocumentation(rawDoc: any): string | monaco.IMarkdownString | undefined {
  if (rawDoc == null) return undefined;
  if (typeof rawDoc === 'string') return { value: rawDoc };
  if (typeof rawDoc?.value === 'string') return { value: rawDoc.value, isTrusted: true };
  return undefined;
}

function mapTextEdits(edits: any[] | undefined): monaco.languages.TextEdit[] | undefined {
  if (!Array.isArray(edits) || edits.length === 0) return undefined;
  return edits
    .filter((e) => e && e.range)
    .map((e) => ({
      range: {
        startLineNumber: (e.range.start?.line ?? 0) + 1,
        startColumn: (e.range.start?.character ?? 0) + 1,
        endLineNumber: (e.range.end?.line ?? 0) + 1,
        endColumn: (e.range.end?.character ?? 0) + 1,
      },
      text: e.newText ?? '',
    }));
}

function rawSortKey(item: any): string {
  if (typeof item?.sortText === 'string' && item.sortText.length > 0) return item.sortText;
  return typeof item?.label === 'string' ? item.label : String(item?.label ?? '');
}

export interface MapCompletionContext {
  lineNumber: number;
  wordStartColumn: number;
  wordEndColumn: number;
  html: boolean;
  css: boolean;
  inOpenTag: boolean;
}

/**
 * Maps a single raw LSP item into a light Mono CompletionItem.
 * Documentation and `additionalTextEdits` are deliberately deferred to `resolveCompletionItem`
 * so initial list mapping stays under the 16ms frame budget even on 1,500+ items.
 */
export function mapSingleRawCompletionItem(
  item: any,
  ctx: MapCompletionContext,
): monaco.languages.CompletionItem & { __lspItem?: any } {
  let range: monaco.IRange | undefined;
  const te = item.textEdit;
  if (te) {
    const r = te.range ?? te.replace;
    if (r) {
      range = {
        startLineNumber: r.start.line + 1,
        startColumn: r.start.character + 1,
        endLineNumber: r.end.line + 1,
        endColumn: r.end.character + 1,
      };
    }
  }
  if (!range) {
    range = {
      startLineNumber: ctx.lineNumber,
      endLineNumber: ctx.lineNumber,
      startColumn: ctx.wordStartColumn,
      endColumn: ctx.wordEndColumn,
    };
  }

  let insertText = item.textEdit?.newText ?? item.insertText ?? item.label;
  let insertTextRules =
    item.insertTextFormat === 2
      ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
      : undefined;

  if ((ctx.css || ctx.html) && typeof insertText === 'string' && /\$\d+'[^']+'/.test(insertText)) {
    insertText = insertText.replace(/\$(\d+)'([^']+)'/g, '${$1:$2}');
    insertTextRules = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
  }

  if (ctx.html && ctx.inOpenTag && typeof insertText === 'string') {
    const label = String(item.label || '').trim();
    const looksLikeTag =
      item.kind === 7 /* Property */ ||
      item.kind === 14 /* Keyword */ ||
      item.kind === 17 /* Class */ ||
      /^[a-zA-Z][\w:-]*$/.test(label);

    if (looksLikeTag && !insertText.includes('<') && !insertText.includes('</')) {
      const closed = closeTagSnippet(insertText.trim() || label);
      if (closed !== insertText) {
        insertText = closed;
        insertTextRules = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
      }
    }
  }

  const labelStr = String(item.label ?? '').trim();
  const suggestion: monaco.languages.CompletionItem & { __lspItem?: any } = {
    label: labelStr,
    kind: completionKind(item.kind),
    detail: item.detail ?? '',
    insertText,
    range,
    insertTextRules,
    ...(item.filterText ? { filterText: item.filterText } : {}),
    ...(item.preselect ? { preselect: true } : {}),
    ...mapCommand(item.command),
    sortText: item.sortText ?? '1_' + labelStr,
  };
  suggestion.__lspItem = item;
  return suggestion;
}

export interface ChunkedMappingStats {
  eagerCount: number;
  chunkCount: number;
  maxChunkMs: number;
  cancelled: boolean;
}

/**
 * Sorts raw LSP items once by `sortText || label`, maps the first 300 items eagerly,
 * and maps any remaining items in cancellable <=10ms chunks across event-loop turns
 * so the UI thread never blocks for >16ms.
 */
export async function mapCompletionItemsChunked(
  rawItems: readonly any[],
  ctx: MapCompletionContext,
  options?: {
    signal?: AbortSignal;
    eagerLimit?: number;
    chunkBudgetMs?: number;
    yieldFn?: () => Promise<void>;
    onChunkComplete?: (info: { chunkIndex: number; durationMs: number; mappedCount: number }) => void;
  },
): Promise<{
  items: Array<monaco.languages.CompletionItem & { __lspItem?: any }>;
  stats: ChunkedMappingStats;
}> {
  const signal = options?.signal;
  if (signal?.aborted) {
    return {
      items: [],
      stats: { eagerCount: 0, chunkCount: 0, maxChunkMs: 0, cancelled: true },
    };
  }

  const sorted =
    rawItems.length <= 1
      ? rawItems
      : [...rawItems].sort((a, b) => rawSortKey(a).localeCompare(rawSortKey(b)));

  const eagerLimit = Math.max(1, options?.eagerLimit ?? EAGER_COMPLETION_LIMIT);
  const chunkBudgetMs = Math.max(1, options?.chunkBudgetMs ?? CHUNK_BUDGET_MS);
  const yieldFn = options?.yieldFn ?? yieldSlice;

  const out: Array<monaco.languages.CompletionItem & { __lspItem?: any }> = [];
  const eagerEnd = Math.min(sorted.length, eagerLimit);

  const firstStart = nowMs();
  for (let i = 0; i < eagerEnd; i++) {
    out.push(mapSingleRawCompletionItem(sorted[i], ctx));
  }
  const firstDur = nowMs() - firstStart;
  let maxChunkMs = firstDur;
  let chunkCount = 1;
  options?.onChunkComplete?.({ chunkIndex: 0, durationMs: firstDur, mappedCount: out.length });

  let idx = eagerEnd;
  while (idx < sorted.length) {
    await yieldFn();
    if (signal?.aborted) {
      return {
        items: [],
        stats: { eagerCount: eagerEnd, chunkCount, maxChunkMs, cancelled: true },
      };
    }
    const chunkStart = nowMs();
    while (idx < sorted.length) {
      out.push(mapSingleRawCompletionItem(sorted[idx], ctx));
      idx++;
      if (nowMs() - chunkStart >= chunkBudgetMs) break;
    }
    const chunkDur = nowMs() - chunkStart;
    if (chunkDur > maxChunkMs) maxChunkMs = chunkDur;
    options?.onChunkComplete?.({ chunkIndex: chunkCount, durationMs: chunkDur, mappedCount: out.length });
    chunkCount++;
  }

  return {
    items: out,
    stats: { eagerCount: eagerEnd, chunkCount, maxChunkMs, cancelled: false },
  };
}

/** Emmet in HTML — independent of the language server, so it works even before/without it. */
export function ensureHtmlEmmetRegistered(langId = 'html'): void {
  const langs = langId === 'vue' ? ['vue'] : isHtmlLang(langId) ? [langId] : ['html', 'handlebars', 'razor'];
  for (const id of langs) {
    if (registeredEmmetLangs.has(id)) continue;
    registeredEmmetLangs.add(id);
    monaco.languages.registerCompletionItemProvider(id, {
      triggerCharacters: [...HTML_EMMET_TRIGGER_CHARACTERS],
      provideCompletionItems: (model, position) => {
        if (isNonLspModel(model)) return { suggestions: [] };
        try {
          const text = model.getValue() as string;
          const offset = offsetAt(model, text, position.lineNumber, position.column);
          const isVueModel = id === 'vue' || String(model.getLanguageId?.() ?? '').toLowerCase() === 'vue';
          const loc = isVueModel ? vueTemplateLocationAt(text, offset) : htmlLocationAt(text, offset);
          const line = model.getLineContent(position.lineNumber);
          const items = htmlEmmetSuggestions(line, position.column, loc);
          return {
            incomplete: false,
            isIncomplete: false,
            suggestions: items.map((e) => ({
              label: { label: e.label, description: 'Emmet' },
              kind: monaco.languages.CompletionItemKind.Property,
              detail: e.detail,
              documentation: e.documentation ? { value: e.documentation } : undefined,
              insertText: e.insertText,
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              range: {
                startLineNumber: position.lineNumber,
                endLineNumber: position.lineNumber,
                startColumn: e.startColumn,
                endColumn: e.endColumn,
              },
              sortText: e.sortText ?? '0_' + e.label,
              filterText: e.filterText ?? e.label,
            })),
          };
        } catch {
          return { suggestions: [] };
        }
      },
    });
  }
}

export function registerCompletion(state: LspState, opts?: { targetModelLang?: string }): void {
  const langId = state.languageId;
  const html = isHtmlLang(langId);
  const css = isCssLang(langId);
  const targetModelLang = opts?.targetModelLang?.toLowerCase();
  if (html || langId === 'vue') ensureHtmlEmmetRegistered(langId);

  // Max 1 in-flight completion request per document URI
  const inFlightByDoc = new Map<string, AbortController>();

  state.disposables.push(
    monaco.languages.registerCompletionItemProvider(langId, {
      // Server-advertised trigger characters (initialize result). HTML/CSS fall back to official LS chars.
      triggerCharacters: serverTriggerCharacters(state, html, css),

      provideCompletionItems: async (model, position, context, token) => {
        if (!state.initialized || isNonLspModel(model)) return { suggestions: [] };
        if (targetModelLang && String(model.getLanguageId?.() ?? '').toLowerCase() !== targetModelLang) {
          return { suggestions: [] };
        }
        if (token?.isCancellationRequested) return { suggestions: [] };

        const docUri = getDocUri(model, state);
        const prevAc = inFlightByDoc.get(docUri);
        if (prevAc) {
          prevAc.abort();
        }
        const ac = new AbortController();
        inFlightByDoc.set(docUri, ac);
        const tokenSub = token?.onCancellationRequested?.(() => ac.abort());

        try {
          const line = model.getLineContent(position.lineNumber);
          const textBefore = line.substring(0, position.column - 1);

          // Pipelined JIT sync — zero artificial settle wait
          flushDocumentSync(state, model);

          let triggerKind = 1;
          if (context.triggerKind === monaco.languages.CompletionTriggerKind.TriggerCharacter)
            triggerKind = 2;
          else if (context.triggerKind === monaco.languages.CompletionTriggerKind.TriggerForIncompleteCompletions)
            triggerKind = 3;

          const sendStart = nowMs();
          let result: any;
          let usedEngine: 'worker' | 'process' = state.mode === 'web-worker' ? 'worker' : 'process';

          const preferredEngine = resolveHtmlCompletionEngine(state, langId);
          if (state.mode === 'terminal' && (html || css) && preferredEngine === 'worker') {
            try {
              const workerAttempt = await requestTerminalWebWorkerCompletion(
                state,
                model,
                position,
                triggerKind,
                context.triggerCharacter,
                ac.signal,
              );
              if (workerAttempt.usedWorker) {
                result = workerAttempt.result;
                usedEngine = 'worker';
              }
            } catch (err) {
              if (isAbortError(err) || ac.signal.aborted) throw err;
              if (getHtmlCompletionEngineSetting(state) === 'worker') {
                result = { items: [] };
                usedEngine = 'worker';
              }
            }
          }

          if (result === undefined) {
            usedEngine = state.mode === 'web-worker' ? 'worker' : 'process';
            result = await sendRequest(
              state,
              'textDocument/completion',
              {
                textDocument: { uri: docUri },
                position: { line: position.lineNumber - 1, character: position.column - 1 },
                context: { triggerKind, triggerCharacter: context.triggerCharacter },
              },
              { signal: ac.signal, timeoutMs: 5_000 },
            );
          }

          const sendToResponseMs = Math.max(0, nowMs() - sendStart);
          if (ac.signal.aborted || token?.isCancellationRequested) {
            return { suggestions: [] };
          }

          const rawItems = Array.isArray(result) ? result : result?.items ?? [];
          const wordRange = model.getWordUntilPosition(position);
          const inOpenTag = /<[\w:-]*$/.test(textBefore);

          const mapStart = nowMs();
          const { items: lspSuggestions, stats } = await mapCompletionItemsChunked(
            rawItems,
            {
              lineNumber: position.lineNumber,
              wordStartColumn: wordRange.startColumn,
              wordEndColumn: wordRange.endColumn,
              html,
              css,
              inOpenTag,
            },
            { signal: ac.signal },
          );
          if (stats.cancelled || ac.signal.aborted || token?.isCancellationRequested) {
            return { suggestions: [] };
          }
          const mapMs = Math.max(0, nowMs() - mapStart);

          let suggestions: monaco.languages.CompletionItem[] = [...lspSuggestions];

          const fullText = model.getValue() as string;
          const cursorOffset = offsetAt(model, fullText, position.lineNumber, position.column);
          const loc = css ? cssLocationAt(fullText, cursorOffset) : null;

          // Task 3: Terminal-mode `.class` & `#id` CSS selector completion & noise filter
          const modelLang = String(model.getLanguageId?.() ?? '').toLowerCase();
          if (state.mode === 'terminal' && (css || html || langId === 'vue' || modelLang === 'vue')) {
            const selectorRes = getTerminalSelectorCompletions(
              model,
              position,
              docUri,
              cursorOffset,
            );
            if (selectorRes.isSelectorContext) {
              const seenNames = new Set<string>(
                selectorRes.items.map((it) =>
                  typeof it.label === 'string' ? it.label : String(it.label?.label ?? ''),
                ),
              );
              const filteredServer = filterTerminalSelectorNoise(
                suggestions,
                textBefore,
                seenNames,
              );
              suggestions = [...selectorRes.items, ...filteredServer];
            } else if (html || langId === 'vue' || modelLang === 'vue') {
              const attrItems = getHtmlAttrSelectorCompletions(
                model,
                position,
                docUri,
                cursorOffset,
              );
              if (attrItems.length > 0) {
                const seenLabels = new Set<string>(
                  suggestions.map((it) =>
                    typeof it.label === 'string' ? it.label : String(it.label?.label ?? ''),
                  ),
                );
                const fresh = attrItems.filter((it) => {
                  const lbl = typeof it.label === 'string' ? it.label : String(it.label?.label ?? '');
                  if (seenLabels.has(lbl)) return false;
                  seenLabels.add(lbl);
                  return true;
                });
                suggestions = [...fresh, ...suggestions];
              }
            }
          }

          // Always append local CSS Emmet for .css/.scss/.less files
          const inHtmlStyleValue =
            html &&
            (() => {
              const before = fullText.slice(0, cursorOffset);
              const lastStyleOpen = before.lastIndexOf('<style');
              const lastStyleClose = before.lastIndexOf('</style');
              if (lastStyleOpen !== -1 && lastStyleOpen > lastStyleClose) {
                const openEnd = before.indexOf('>', lastStyleOpen);
                if (openEnd !== -1 && openEnd < cursorOffset) {
                  const styleCss = fullText.slice(openEnd + 1);
                  return cssLocationAt(styleCss, cursorOffset - (openEnd + 1)) === 'value';
                }
              }
              const lastOpen = before.lastIndexOf('<');
              const lastClose = before.lastIndexOf('>');
              if (lastOpen > lastClose) {
                const insideTag = before.slice(lastOpen);
                const inlineMatch = /\bstyle\s*=\s*(?:"([^"]*)|'([^']*))$/i.exec(insideTag);
                if (inlineMatch) {
                  const inlineCss = inlineMatch[1] ?? inlineMatch[2] ?? '';
                  return cssLocationAt(`a{${inlineCss}`, inlineCss.length + 2) === 'value';
                }
              }
              return false;
            })();

          const inDeclaration = css && loc === 'declaration';
          if (inDeclaration) {
            const emmetItems = cssEmmetSuggestions(
              line,
              position.column,
              langId as 'css' | 'scss' | 'less',
            );
            for (const e of emmetItems) {
              suggestions.push({
                label: e.label,
                kind: monaco.languages.CompletionItemKind.Snippet,
                detail: e.detail,
                documentation: e.documentation ? { value: e.documentation } : undefined,
                insertText: e.insertText,
                insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                range: {
                  startLineNumber: position.lineNumber,
                  endLineNumber: position.lineNumber,
                  startColumn: e.startColumn,
                  endColumn: e.endColumn,
                },
                sortText: 'zz_emmet_' + (e.sortText ?? e.label),
                filterText: e.filterText ?? e.label,
              });
            }
          }

          const isIncomplete = result?.isIncomplete === true;
          const traceMeta = { sendToResponseMs, mapMs, engine: usedEngine };

          if (!suggestions.length) {
            return { suggestions: [], incomplete: false, isIncomplete: false, __trace: traceMeta } as any;
          }

          if ((css && loc === 'value') || inHtmlStyleValue) {
            const K = monaco.languages.CompletionItemKind;
            const valueFirst = new Set([K.Value, K.Color, K.Unit, K.Constant, K.EnumMember, K.Keyword]);
            const fnNext = new Set([K.Function, K.Method]);
            const ranked = suggestions.filter((s) => s.kind !== K.Snippet);
            for (const s of ranked) {
              const label =
                typeof s.label === 'string'
                  ? s.label
                  : String((s.label as { label?: string })?.label ?? '');
              const isVendorOrSymbol =
                /^-(?:webkit|moz|ms|o)-/i.test(label) || !/^[A-Za-z0-9]/.test(label);
              const isImportant = label === '!important' && /![A-Za-z-]*$/.test(textBefore);
              if (isImportant) {
                s.sortText = '0_0_!important';
                continue;
              }
              const bucket = valueFirst.has(s.kind) ? '0' : fnNext.has(s.kind) ? '1' : '2';
              const alphaTier = isVendorOrSymbol ? '9' : '0';
              s.sortText = `${alphaTier}_${bucket}_${label.toLowerCase()}`;
            }
            return {
              incomplete: isIncomplete,
              isIncomplete,
              suggestions: ranked,
              __trace: traceMeta,
            } as any;
          }

          return {
            incomplete: isIncomplete,
            isIncomplete,
            suggestions,
            __trace: traceMeta,
          } as any;
        } catch {
          return { suggestions: [], incomplete: false, isIncomplete: false };
        } finally {
          tokenSub?.dispose?.();
          if (inFlightByDoc.get(docUri) === ac) {
            inFlightByDoc.delete(docUri);
          }
        }
      },

      // Lazy docs / detail / auto-import additionalTextEdits when user highlights or accepts an item
      resolveCompletionItem: async (item, token) => {
        if (!state.initialized) return item;
        if (token?.isCancellationRequested) return item;

        const raw = (item as any).__lspItem;
        if (!raw) return item;

        // First hydrate any pre-supplied lazy fields stripped from the initial list
        if (item.documentation === undefined && raw.documentation != null) {
          item.documentation = mapDocumentation(raw.documentation);
        }
        if (item.additionalTextEdits === undefined && raw.additionalTextEdits != null) {
          const mappedEdits = mapTextEdits(raw.additionalTextEdits);
          if (mappedEdits) item.additionalTextEdits = mappedEdits;
        }

        const ac = new AbortController();
        const sub = token?.onCancellationRequested?.(() => ac.abort());

        try {
          const resolved: any = await sendRequest(state, 'completionItem/resolve', raw, {
            signal: ac.signal,
            timeoutMs: 5_000,
          });
          if (!resolved || token?.isCancellationRequested) return item;

          if (resolved.documentation != null) {
            item.documentation = mapDocumentation(resolved.documentation);
          }
          if (resolved.detail != null && resolved.detail !== '') {
            item.detail = resolved.detail;
          }
          const resolvedEdits = mapTextEdits(resolved.additionalTextEdits);
          if (resolvedEdits && resolvedEdits.length > 0) {
            item.additionalTextEdits = resolvedEdits;
          }
          if (resolved.command && !(item as any).command) {
            Object.assign(item, mapCommand(resolved.command));
          }
          if (resolved.data != null) raw.data = resolved.data;
        } catch {
          /* resolve optional / cancelled */
        } finally {
          sub?.dispose?.();
        }
        return item;
      },
    }),
  );
}
