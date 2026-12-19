import type { ViewController } from '../../browser/view/ViewController';
import type { SelectionState } from '../../common/core/SelectionState';
import type { SnippetSession } from '../../common/editOperations/SnippetSession';
import { isPositionInComment } from '../../common/languages/callContext';
import {
  CompletionItemKind,
  type CompletionItem,
  type CompletionProvider,
  type ModelLike,
} from '../../common/languages/providers/types';
import type { ModelChange, TextModel } from '../../common/model/TextModel';
import { applyCompletionToModel, getWordPrefixAtCaret, shouldSmartAcceptCompletionOnEnter } from './suggestApply';
import { SuggestCache } from './suggestCache';
import {
  collectProviderTriggerCharacters,
  ensureDefaultCompletionProviders,
  filterAndSortSuggestions,
  isSuppressedSuggestOpenBracket,
  isSuppressedSuggestOperator,
  quickSuggestAllowed,
  scoreCompletionMatch,
} from './suggestFilter';
import { SuggestGhostManager, SuggestMruTracker, SUGGEST_GHOST_OWNER } from './suggestGhost';
import {
  startCompletionSession,
  SuggestCancellationTokenSource,
  type CompletionSession,
  type SessionSnapshot,
} from './suggestSession';
import { SuggestTraceRecorder, type SuggestTraceReport } from './suggestTrace';
import {
  applySuggestOptionPatch,
  createDefaultSuggestState,
  createModelLikeAdapter,
  type QuickSuggestionsOption,
  type SuggestControllerOptions,
} from './suggestTypes';
import { SuggestWidget, type SuggestAnchor, type SuggestWidgetOptions } from './SuggestWidget';
import { computeWordLocalityScores } from './suggestWordCollector';

export { filterAndSortSuggestions, scoreCompletionMatch, SUGGEST_GHOST_OWNER };
export type { QuickSuggestionsOption, SuggestControllerOptions, SuggestTraceReport };

const nowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();

/**
 * True when `<` typed at `column` (1-based, right after `<`) opens a JSX element
 * (e.g. `return (<|`, `<div><|`, `{ok && <|`, `  <|`) rather than a comparison or TS generic (`a < b`, `useState<`).
 */
export function isJsxTagTriggerPosition(lineContent: string, column: number): boolean {
  const beforeLt = lineContent.slice(0, Math.max(0, column - 2));
  const trimmed = beforeLt.trimEnd();
  if (!trimmed) return true;
  const last = trimmed[trimmed.length - 1]!;
  if ('({[,:;?=|&!>'.includes(last)) return true;
  if (/\b(?:return|yield|await|case|throw|default|else)$/.test(trimmed)) return true;
  return false;
}

export class SuggestController {
  private model: TextModel;
  private selection: SelectionState;
  private view: ViewController;
  private widget: SuggestWidget;
  private ghost = new SuggestGhostManager();
  private mru = new SuggestMruTracker();
  private cache = new SuggestCache();
  private traceRecorder = new SuggestTraceRecorder();
  private cfg = createDefaultSuggestState();
  private open = false;
  private seq = 0;
  private activeSession: CompletionSession | null = null;
  private resolveCts: SuggestCancellationTokenSource | null = null;
  private onEdit: () => void;
  private disposed = false;
  private quickTimer: ReturnType<typeof setTimeout> | null = null;
  private anchorPos: { lineNumber: number; column: number } | null = null;
  private wordStartCol = 1;
  private itemProviders = new WeakMap<CompletionItem, CompletionProvider>();
  private itemProviderIds = new WeakMap<CompletionItem, string>();
  private snippetSession: SnippetSession | null = null;
  private resolveSeq = 0;
  private currentPrefixText = '';

  constructor(
    host: HTMLElement,
    model: TextModel,
    selection: SelectionState,
    view: ViewController,
    onEdit: () => void,
    widgetOptions?: SuggestWidgetOptions,
    options?: SuggestControllerOptions,
  ) {
    this.model = model;
    this.selection = selection;
    this.view = view;
    this.onEdit = onEdit;
    const mergedWidgetOpts: SuggestWidgetOptions = {
      docsMode: options?.suggestDocs ?? 'off',
      showIcons: options?.showIcons ?? true,
      showStatusBar: options?.showStatusBar ?? false,
      ...widgetOptions,
    };
    this.widget = new SuggestWidget(
      host,
      {
        onAccept: (item) => {
          this.cancelActiveSession(false);
          this.open = false;
          this.seq++;
          this.anchorPos = null;
          this.clearQuickTimer();
          this.ghost.clear();
          this.apply(item);
        },
        onDismiss: () => this.cancel(),
        onSelectionChange: (item) => {
          void this.resolveItem(item);
          this.ghost.updatePalettePreview(
            this.open,
            this.cfg.preview,
            item,
            this.anchorPos,
            this.currentPrefixText,
            this.cfg.previewMode,
          );
        },
        onBoundsChange: (rect) => this.cfg.onVisibilityChange?.(rect !== null, rect),
      },
      mergedWidgetOpts,
    );
    if (options) this.setOptions(options);
    ensureDefaultCompletionProviders();
  }

  setModel(model: TextModel): void {
    this.cancel();
    this.cache.clear(this.model);
    this.model = model;
  }

  setSnippetSession(session: SnippetSession | null): void { this.snippetSession = session; }
  getWidget(): SuggestWidget { return this.widget; }
  getTraceRecorder(): SuggestTraceRecorder { return this.traceRecorder; }

  onModelContentChange(_versionId: number, change?: ModelChange): void {
    const isUndoRedo = Boolean(change?.isUndoing || change?.isRedoing);
    this.cache.invalidateIfUndoOrOutOfWord(this.model, isUndoRedo, this.selection.active);
    if (isUndoRedo) this.cancel();
  }

  setOptions(opts: SuggestControllerOptions): void {
    const { modeChanged, previewDisabled, widgetPatch } = applySuggestOptionPatch(this.cfg, opts);
    if (modeChanged) this.cancel();
    if (previewDisabled) this.ghost.clear();
    if (widgetPatch) this.widget.setOptions(widgetPatch);
    this.ghost.setCallbacks({
      setGhostTexts: opts.setGhostTexts,
      clearGhostTexts: opts.clearGhostTexts,
      getGhostTexts: opts.getGhostTexts,
    });
  }

  setWidgetOptions(opts: SuggestWidgetOptions): void { this.widget.setOptions(opts); }
  isOpen(): boolean { return this.open; }
  isDocsOpen(): boolean { return this.widget.isDocsOpen(); }
  hasGhostCandidates(): boolean { return this.ghost.hasCandidates(); }
  toggleDocs(): boolean { return this.widget.toggleDocs(); }

  handleCommitCharacter(ch: string): boolean {
    if (!this.cfg.acceptSuggestionOnCommitCharacter) return false;
    if (!this.open || this.widget.isSuspended() || !ch || ch.length !== 1) return false;
    const item = this.widget.getSelectedItem();
    if (!item?.commitCharacters?.length || !item.commitCharacters.includes(ch)) return false;
    return this.widget.acceptSelected();
  }

  async trigger(triggerCharacter?: string, manual = true): Promise<void> {
    if (this.disposed) return;
    if (manual && !triggerCharacter && this.open) {
      this.widget.toggleDocs();
      return;
    }
    this.clearQuickTimer();
    this.cancelActiveSession(true);
    const my = ++this.seq;
    const sessionStart = nowMs();
    const pos = { lineNumber: this.selection.active.lineNumber, column: this.selection.active.column };
    if (isPositionInComment(this.model, pos, this.cfg.getTokenTypeAt)) {
      this.cancel();
      return;
    }
    const lang = this.cfg.getLanguageIdAtPosition?.(pos.lineNumber, pos.column) ?? this.model.getLanguageId();
    const prefix = this.currentPrefix();
    const wordStartPos = { lineNumber: pos.lineNumber, column: Math.max(1, pos.column - prefix.length) };
    const ctxLabel = triggerCharacter ? `trigger '${triggerCharacter}'` : manual ? 'manual' : 'quick';

    // P2: Reuse bounded per-doc cache for `isIncomplete: false` when typing/backspacing within the same word
    const cached = this.cache.tryLookup({ model: this.model, languageId: lang, pos, prefix, triggerCharacter, manual });
    if (cached) {
      for (const [it, p] of cached.providers.entries()) this.itemProviders.set(it, p);
      for (const [it, id] of cached.providerIds.entries()) this.itemProviderIds.set(it, id);
      const filtered = this.filterCandidates(cached.items, prefix, pos.lineNumber);
      this.presentResults(filtered, prefix, pos, wordStartPos.column, manual, 0);
      this.publishTrace(my, lang, ctxLabel, [], 0, nowMs() - sessionStart, true);
      return;
    }

    let firstPaintMs = -1;
    let lastSnap: SessionSnapshot | null = null;
    const session = startCompletionSession({
      model: this.model,
      modelLike: this.modelAsLike(lang),
      lang,
      pos,
      prefix,
      triggerCharacter,
      getTokenTypeAt: this.cfg.getTokenTypeAt,
      wordBasedSuggestions: this.cfg.wordBasedSuggestions,
      kindVisibility: this.cfg.kindVisibility,
      itemProviders: this.itemProviders,
      itemProviderIds: this.itemProviderIds,
    });
    this.activeSession = session;

    session.onUpdate((snap) => {
      lastSnap = snap;
      if (my !== this.seq || this.disposed) return;
      const now = this.selection.active;
      if (now.lineNumber !== pos.lineNumber || now.column !== pos.column) return;
      if (!manual && !triggerCharacter && !prefix) {
        if (snap.pending === 0) this.cancel();
        return;
      }
      const filtered = this.filterCandidates(snap.items, prefix, pos.lineNumber);
      if (filtered.length > 0 && firstPaintMs < 0) firstPaintMs = nowMs() - sessionStart;
      this.presentResults(filtered, prefix, pos, wordStartPos.column, manual, snap.pending);
    });

    await session.done;
    if (this.activeSession === session) this.activeSession = null;
    if (my !== this.seq || this.disposed) return;
    const now = this.selection.active;
    if (now.lineNumber !== pos.lineNumber || now.column !== pos.column) return;

    if (lastSnap && !lastSnap.isIncomplete && lastSnap.items.length > 0) {
      this.cache.set(this.model, {
        languageId: lang,
        wordStartPos,
        providerId: lastSnap.providers.map((p) => p.providerId).join('+') || 'merged',
        items: lastSnap.items,
        itemProviders: this.itemProviders,
        itemProviderIds: this.itemProviderIds,
        isIncomplete: false,
      });
    } else if (lastSnap?.isIncomplete) {
      this.cache.clear(this.model);
    }

    const fullMs = nowMs() - sessionStart;
    this.publishTrace(my, lang, ctxLabel, session.traceEntries, firstPaintMs >= 0 ? firstPaintMs : fullMs, fullMs, false);
  }

  async onType(typedText: string): Promise<void> {
    if (this.disposed || !typedText || typedText.includes('\n')) { this.cancel(); return; }
    const ch = typedText[typedText.length - 1]!;
    if (ch === ';' || isSuppressedSuggestOpenBracket(typedText) || isSuppressedSuggestOpenBracket(ch)) { this.cancel(); return; }
    const pos = this.selection.active;
    const lang = (this.cfg.getLanguageIdAtPosition?.(pos.lineNumber, pos.column) ?? this.model.getLanguageId()).toLowerCase();
    if (isPositionInComment(this.model, pos, this.cfg.getTokenTypeAt)) { this.cancel(); return; }
    const isJsxLang = lang === 'javascriptreact' || lang === 'typescriptreact';
    const isMarkupOrStyle = lang === 'html' || lang === 'handlebars' || lang === 'razor' || lang === 'vue' || lang === 'svelte' || lang === 'astro' || lang === 'css' || lang === 'scss' || lang === 'less' || lang === 'xml' || lang === 'svg';
    const isTrigger = this.cfg.suggestOnTriggerCharacters && this.collectTriggerCharacters().has(ch);
    const isJsxTagOpen = isJsxLang && ch === '<' && isJsxTagTriggerPosition(this.model.getLineContent(pos.lineNumber), pos.column);
    if (isSuppressedSuggestOperator(ch) && !(isTrigger && (isMarkupOrStyle || isJsxTagOpen))) { this.cancel(); return; }
    if (isTrigger) {
      this.cache.clear(this.model);
      await this.trigger(ch, false);
      return;
    }

    if (/[A-Za-z0-9_$]/.test(ch) || (isMarkupOrStyle && ch === '-')) {
      const prefix = this.currentPrefix();
      const validWord = isMarkupOrStyle ? /^[A-Za-z_$#!-]/.test(prefix) : /^[A-Za-z_$]/.test(prefix);
      if (!this.open && !this.ghost.hasCandidates() && (!validWord || !this.shouldQuickSuggestAtCaret())) return;
      if (this.open || this.ghost.hasCandidates()) this.anchorPos = { lineNumber: pos.lineNumber, column: pos.column };
      if (this.open || this.ghost.hasCandidates() || this.cfg.quickSuggestionsDelay <= 0) {
        await this.trigger(undefined, false);
      } else {
        this.clearQuickTimer();
        this.quickTimer = setTimeout(() => {
          this.quickTimer = null;
          if (!this.disposed) void this.trigger(undefined, false);
        }, this.cfg.quickSuggestionsDelay);
      }
      return;
    }

    if (this.open || this.quickTimer || this.ghost.hasCandidates()) this.cancel();
  }

  async onBackspace(): Promise<void> {
    if (this.disposed) return;
    this.cache.invalidateIfUndoOrOutOfWord(this.model, false, this.selection.active);
    if (!this.open && !this.ghost.hasCandidates()) { this.clearQuickTimer(); return; }
    const prefix = this.currentPrefix();
    if (prefix.length > 0) {
      this.anchorPos = { lineNumber: this.selection.active.lineNumber, column: this.selection.active.column };
      await this.trigger(undefined, false);
      return;
    }
    const pos = this.selection.active;
    const prevCh = pos.column > 1 ? this.model.getLineContent(pos.lineNumber)[pos.column - 2] : '';
    if (prevCh && !isSuppressedSuggestOpenBracket(prevCh) && this.cfg.suggestOnTriggerCharacters && this.collectTriggerCharacters().has(prevCh)) {
      this.anchorPos = { lineNumber: pos.lineNumber, column: pos.column };
      await this.trigger(prevCh, false);
      return;
    }
    this.cancel();
  }

  handleKey(e: KeyboardEvent): boolean {
    const noMods = !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    if (this.open && !this.widget.isSuspended() && noMods) {
      if (e.key === 'ArrowDown') { e.preventDefault(); this.widget.selectNext(); return true; }
      if (e.key === 'ArrowUp') { e.preventDefault(); this.widget.selectPrev(); return true; }
      if (e.key === 'Tab') { e.preventDefault(); return this.widget.acceptSelected(); }
      if (e.key === 'Enter') {
        if (this.cfg.acceptSuggestionOnEnter === 'off') { this.cancel(); return false; }
        if (this.cfg.acceptSuggestionOnEnter === 'smart' && !shouldSmartAcceptCompletionOnEnter(this.widget.getSelectedItem(), this.currentPrefix())) {
          this.cancel();
          return false;
        }
        e.preventDefault();
        return this.widget.acceptSelected();
      }
      if (e.key === 'Escape') { e.preventDefault(); this.cancel(); return true; }
    }
    if (this.ghost.hasCandidates() && !this.ghost.hasHigherPriorityGhost() && noMods) {
      if (e.key === 'Tab') {
        e.preventDefault();
        const item = this.ghost.takeActiveCandidate();
        if (!item) return false;
        this.anchorPos = null;
        this.seq++;
        this.apply(item);
        return true;
      }
      if (e.key === 'ArrowDown' && this.ghost.candidateCount() > 1) { e.preventDefault(); return this.ghost.cycle(1, this.anchorPos); }
      if (e.key === 'ArrowUp' && this.ghost.candidateCount() > 1) { e.preventDefault(); return this.ghost.cycle(-1, this.anchorPos); }
      if (e.key === 'Escape') { e.preventDefault(); this.ghost.clear(); return true; }
    }
    if (this.cfg.tabCompletion !== 'off' && e.key === 'Tab' && noMods && this.selection.isEmpty && !this.snippetSession?.isActive() && !this.ghost.hasHigherPriorityGhost()) {
      const prefix = this.currentPrefix();
      if (prefix.length > 0) {
        e.preventDefault();
        void this.tryTabComplete(prefix);
        return true;
      }
    }
    return false;
  }

  updatePosition(): void {
    if (!this.open || !this.anchorPos) return;
    const visible = this.view.isLineInView(this.anchorPos.lineNumber);
    this.widget.setSuspended(!visible);
    if (visible) this.widget.reposition(this.anchor());
  }

  syncCursor(): void {
    this.cache.invalidateIfUndoOrOutOfWord(this.model, false, this.selection.active);
    if (!this.open && !this.ghost.hasCandidates()) {
      if (this.quickTimer) this.cancel();
      return;
    }
    if (!this.anchorPos) return;
    const a = this.selection.active;
    if (a.lineNumber !== this.anchorPos.lineNumber || a.column !== this.anchorPos.column) this.cancel();
  }

  cancel(): void {
    this.clearQuickTimer();
    this.cancelActiveSession(true);
    this.resolveCts?.cancel();
    this.resolveCts = null;
    this.open = false;
    this.anchorPos = null;
    this.seq++;
    this.widget.hide();
    this.ghost.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
    this.cache.clear();
    this.widget.dispose();
  }

  private cancelActiveSession(countCancel: boolean): void {
    if (!this.activeSession) return;
    if (countCancel) this.traceRecorder.recordCancellation();
    this.activeSession.cancel();
    this.activeSession = null;
  }

  private filterCandidates(items: CompletionItem[], prefix: string, lineNumber: number): CompletionItem[] {
    const localityScores = this.cfg.localityBonus ? computeWordLocalityScores(this.model, lineNumber) : undefined;
    return filterAndSortSuggestions(items, prefix, {
      filterGraceful: this.cfg.filterGraceful,
      matchOnWordStartOnly: this.cfg.matchOnWordStartOnly,
      localityBonus: this.cfg.localityBonus,
      localityScores,
      snippetSuggestions: this.cfg.snippetSuggestions,
      kindVisibility: this.cfg.kindVisibility,
    });
  }

  private presentResults(
    filtered: CompletionItem[],
    prefix: string,
    pos: { lineNumber: number; column: number },
    wordStartCol: number,
    manual: boolean,
    pending: number,
  ): void {
    if (!filtered.length) {
      if (pending === 0) {
        this.open = false;
        this.anchorPos = null;
        this.widget.hide();
        this.ghost.clear();
      } else if (this.widget.isVisible()) {
        this.widget.update([], { pending, filter: prefix });
      }
      return;
    }

    this.anchorPos = pos;
    this.wordStartCol = wordStartCol;
    this.currentPrefixText = prefix;
    if (!manual && this.cfg.suggestMode === 'ghost') {
      this.open = false;
      this.widget.hide();
      this.ghost.showCandidates(filtered, prefix, pos, this.cfg.previewMode);
      return;
    }

    this.ghost.clear();
    const wasOpen = this.open;
    this.open = true;
    const initialIndex = !wasOpen ? this.mru.resolveInitialIndex(filtered, prefix, this.cfg.suggestSelection) : undefined;
    this.widget.update(filtered, {
      keepSelection: wasOpen,
      pending,
      filter: prefix,
      anchor: this.anchor(),
      initialIndex,
      getProviderId: (it) => this.itemProviderIds.get(it) ?? '',
    });
    this.widget.setSuspended(!this.view.isLineInView(pos.lineNumber));
  }

  private publishTrace(
    seq: number,
    languageId: string,
    contextLabel: string,
    providers: SuggestTraceReport['providers'],
    firstPaintMs: number,
    fullMs: number,
    cacheHit: boolean,
  ): void {
    const report = this.traceRecorder.finalize({
      seq,
      languageId,
      contextLabel,
      providers,
      firstPaintMs,
      fullMs,
      cacheHit,
    });
    if (this.cfg.traceMode === 'verbose') console.info(report.formatted);
    this.cfg.onTrace?.(report);
  }

  private async tryTabComplete(prefix: string): Promise<void> {
    if (this.disposed) return;
    this.cancelActiveSession(true);
    const my = ++this.seq;
    const pos = { lineNumber: this.selection.active.lineNumber, column: this.selection.active.column };
    if (isPositionInComment(this.model, pos, this.cfg.getTokenTypeAt)) { this.cancel(); return; }
    const lang = this.cfg.getLanguageIdAtPosition?.(pos.lineNumber, pos.column) ?? this.model.getLanguageId();
    const session = startCompletionSession({
      model: this.model,
      modelLike: this.modelAsLike(lang),
      lang,
      pos,
      prefix,
      getTokenTypeAt: this.cfg.getTokenTypeAt,
      wordBasedSuggestions: this.cfg.wordBasedSuggestions,
      kindVisibility: this.cfg.kindVisibility,
      itemProviders: this.itemProviders,
      itemProviderIds: this.itemProviderIds,
    });
    this.activeSession = session;
    let lastItems: CompletionItem[] = [];
    session.onUpdate((s) => { lastItems = s.items; });
    await session.done;
    if (this.activeSession === session) this.activeSession = null;
    if (my !== this.seq || this.disposed) return;
    const now = this.selection.active;
    if (now.lineNumber !== pos.lineNumber || now.column !== pos.column) return;

    const candidates = this.cfg.tabCompletion === 'onlySnippets'
      ? lastItems.filter((it) => it.kind === CompletionItemKind.Snippet)
      : lastItems;
    const localityScores = this.cfg.localityBonus ? computeWordLocalityScores(this.model, pos.lineNumber) : undefined;
    const filtered = filterAndSortSuggestions(candidates, prefix, {
      filterGraceful: this.cfg.filterGraceful,
      matchOnWordStartOnly: this.cfg.matchOnWordStartOnly,
      localityBonus: this.cfg.localityBonus,
      localityScores,
      snippetSuggestions: this.cfg.tabCompletion === 'onlySnippets' ? 'inline' : this.cfg.snippetSuggestions,
      kindVisibility: this.cfg.tabCompletion === 'onlySnippets' ? undefined : this.cfg.kindVisibility,
    });
    if (filtered.length > 0) {
      const idx = this.mru.resolveInitialIndex(filtered, prefix, this.cfg.suggestSelection);
      this.currentPrefixText = prefix;
      this.apply(filtered[idx] ?? filtered[0]!);
      return;
    }
    this.cfg.onTabFallback?.();
  }

  private clearQuickTimer(): void {
    if (this.quickTimer) { clearTimeout(this.quickTimer); this.quickTimer = null; }
  }

  private collectTriggerCharacters(): Set<string> {
    const p = this.selection.active;
    return collectProviderTriggerCharacters(this.cfg.getLanguageIdAtPosition?.(p.lineNumber, p.column) ?? this.model.getLanguageId());
  }

  private shouldQuickSuggestAtCaret(): boolean {
    const p = this.selection.active;
    return quickSuggestAllowed(this.cfg.quickSuggestions, this.cfg.getTokenTypeAt?.(p.lineNumber, Math.max(1, p.column - 1)) ?? null);
  }

  private async resolveItem(item: CompletionItem | null): Promise<void> {
    this.resolveCts?.cancel();
    this.resolveCts = null;
    if (!item || !this.open) return;
    const provider = this.itemProviders.get(item);
    if (!provider?.resolveCompletionItem) return;
    const my = ++this.resolveSeq;
    const cts = new SuggestCancellationTokenSource();
    this.resolveCts = cts;
    try {
      const resolved = await Promise.resolve(provider.resolveCompletionItem(item, cts.token));
      if (my !== this.resolveSeq || !this.open || this.disposed || cts.isCancellationRequested) return;
      if (resolved) {
        Object.assign(item, resolved);
        if (this.widget.getSelectedItem() === item) this.widget.showDocumentation(item);
      }
    } catch (e) {
      if ((e as { name?: string })?.name !== 'AbortError') console.warn('[mono suggest resolve]', e);
    }
  }

  private apply(item: CompletionItem): void {
    this.cache.clear(this.model);
    this.cfg.beforeApply?.();
    const prefix = this.currentPrefix();
    this.mru.record(item, prefix || this.currentPrefixText);
    applyCompletionToModel(this.model, this.selection, this.snippetSession, item, {
      prefix,
      insertMode: this.cfg.insertMode,
      getLanguageIdAtPosition: this.cfg.getLanguageIdAtPosition,
    });
    this.onEdit();
    const cmd = item.command;
    if (cmd?.id) setTimeout(() => { if (!this.disposed) this.cfg.runCommand?.(cmd.id, cmd.arguments); }, 0);
  }

  private currentPrefix(): string {
    return getWordPrefixAtCaret(this.model, this.selection, this.cfg.getLanguageIdAtPosition);
  }

  private anchor(): SuggestAnchor {
    const line = this.anchorPos?.lineNumber ?? this.selection.active.lineNumber;
    const p = this.view.screenPosOf(line, this.wordStartCol);
    return { x: p.x, y: p.y + p.h, top: p.y };
  }

  private modelAsLike(effectiveLang?: string): ModelLike {
    const lang = effectiveLang ?? this.model.getLanguageId();
    return this.cfg.getModelLike ? this.cfg.getModelLike(lang) : createModelLikeAdapter(this.model, lang);
  }
}
