import {
  BracketColorizer,
  DEFAULT_RAINBOW_BRACKET_COLORS,
  DEFAULT_UNEXPECTED_BRACKET_COLOR,
} from '../../common/brackets';
import {
  DEFAULT_MONO_FONT_FAMILY,
  normalizeFontWeight,
  type MonoEditorOptions,
  type RenderMetrics,
} from '../../common/config/editorOptions';
import { DEFAULT_THEME } from '../../common/config/themeTypes';
import type { SelectionState } from '../../common/core/SelectionState';
import type { IRange } from '../../common/core/types';
import type { DecorationsCollection } from '../../common/decorations/DecorationsCollection';
import type { MarkerService } from '../../common/decorations/MarkerService';
import type { DecorationRenderItem } from '../../common/decorations/types';
import type { Location, TextEdit, WorkspaceEdit } from '../../common/languages/providers/types';
import type { TokenizationSupport } from '../../common/languages/tokenization/TokenizationSupport';
import type { TextModel } from '../../common/model/TextModel';
import type { DocumentStructureService } from '../../common/structure/StructureBuilder';
import type { FoldingModel } from '../../common/viewModel/FoldingModel';
import type { CommandService } from '../../platform/commands/CommandService';
import type { KeybindingService } from '../../platform/keybindings/KeybindingService';
import { monoThemeService } from '../../platform/theme';
import { InputController, type InputChangeEvent } from '../input/InputController';
import { PointerController } from '../input/pointer/PointerController';
import { CanvasRenderer } from '../render/CanvasRenderer';
import { ViewController } from '../view/ViewController';
import { EditorWidgetManager } from '../view/WidgetManagers';
import { HandleVisibility } from '../view/viewParts/HandleVisibility';
import { MinimapController } from '../view/viewParts/MinimapController';
import { OverlayScrollbar } from '../view/viewParts/OverlayScrollbar';
import type { EditorEventBus } from './editorEvents';
import { dispatchPointerInteraction, jumpEditorToLocation, type EditorOptionState } from './editorLifecycle';
import { wrapEditorMouseEvent } from './editorViewFacade';
import {
  ContributionIds,
  type IEditorContribution,
  type IEditorContributionHost,
  type IFindContribution,
  type IMonoEditor,
  type WidgetBoxRect,
} from './editorTypes';
import type { ModelController } from './modelController';
import { ReadOnlyFeedbackWidget } from './readOnlyFeedback';

export function createInitialOptionState(options: MonoEditorOptions): EditorOptionState {
  const fontSize = options.fontSize ?? 14;
  const lineNumbersMode = options.lineNumbers ?? 'on';
  return {
    fontFamily: options.fontFamily ?? DEFAULT_MONO_FONT_FAMILY,
    fontSize,
    fontWeight: normalizeFontWeight(options.fontWeight ?? '500'),
    fontLigatures: options.fontLigatures ?? true,
    lineHeight: options.lineHeight ?? Math.round(fontSize * 1.45),
    lineNumbers: lineNumbersMode !== 'off',
    lineNumbersMode,
    lineNumbersMinChars: options.lineNumbersMinChars != null ? Math.max(1, Math.floor(options.lineNumbersMinChars)) : 2,
    tabSize: options.tabSize ?? 2,
    indentSize: options.indentSize ?? 'tabSize',
    insertSpaces: options.insertSpaces ?? true,
    detectIndentation: options.detectIndentation ?? false,
    trimAutoWhitespace: options.trimAutoWhitespace ?? true,
    stickyTabStops: options.stickyTabStops ?? options.useTabStops ?? false,
    emptySelectionClipboard: options.emptySelectionClipboard ?? true,
    formatOnPaste: options.formatOnPaste ?? false,
    formatOnType: options.formatOnType ?? false,
    defaultFormatter: options.defaultFormatter ?? '',
    readOnly: !!options.readOnly,
    readOnlyMessage: options.readOnlyMessage ?? '',
    autoClosingTags: options.autoClosingTags !== false,
    autoClosingDelete: options.autoClosingDelete ?? 'auto',
    wordWrapColumn: Math.max(10, Math.round(options.wordWrapColumn ?? 80)),
    foldingEnabled: typeof options.folding === 'boolean' ? options.folding : options.folding?.enabled !== false,
    foldingStrategy: options.foldingStrategy ?? (typeof options.folding === 'object' ? options.folding?.strategy : undefined) ?? 'auto',
    foldingHighlight: options.foldingHighlight !== false,
    foldingImportsByDefault: options.foldingImportsByDefault === true,
    showFoldingControls: options.showFoldingControls ?? 'always',
    showUnused: options.showUnused !== false,
    selectWholeUrl: options.selectWholeUrl !== false,
    bracketPairGuides: options.guides?.bracketPairs ?? false,
    bracketPairGuidesHorizontal: options.guides?.bracketPairsHorizontal ?? 'active',
    glyphMargin: !!options.glyphMargin,
    renderWhitespace: options.renderWhitespace ?? 'none',
    renderControlCharacters: options.renderControlCharacters !== false,
    rulers: options.rulers ? [...options.rulers] : [],
    renderLineHighlight: options.renderLineHighlight ?? 'line',
    lineHighlightStyle: options.lineHighlightStyle ?? 'background',
    cursorStyle: options.cursorStyle ?? 'line',
    cursorWidth: Math.max(1, Math.min(10, Math.round(options.cursorWidth ?? 2))),
    cursorBlinking: options.cursorBlinking ?? 'blink',
    cursorSurroundingLines: Math.max(0, options.cursorSurroundingLines ?? 0),
    cursorSurroundingLinesStyle: options.cursorSurroundingLinesStyle ?? 'default',
    cursorRevealLines: Math.max(0, Math.round(options.cursorRevealLines ?? 1)),
    cursorSmoothCaretAnimation: options.cursorSmoothCaretAnimation ?? 'off',
    multiCursorModifier: options.multiCursorModifier ?? 'alt',
    multiCursorPaste: options.multiCursorPaste ?? 'spread',
    multiCursorLimit: Math.max(1, Math.min(100000, Math.round(options.multiCursorLimit ?? 10000))),
    linkedEditing: options.linkedEditing !== false,
    codeLens: options.codeLens !== false,
    diagnosticUnderlineStyle: options.diagnostics?.underlineStyle ?? 'squiggle',
    errorLens: options.errorLens ?? false,
    pinchZoom: options.pinchZoom !== false,
    mobileQuickKeys: options.mobileQuickKeys ?? false,
    teardropHitboxPadding: {
      left: Math.max(0, Math.min(64, Math.round(options.teardrops?.hitboxPadding?.left ?? 10))),
      bottom: Math.max(0, Math.min(64, Math.round(options.teardrops?.hitboxPadding?.bottom ?? 12))),
      right: Math.max(0, Math.min(64, Math.round(options.teardrops?.hitboxPadding?.right ?? 10))),
    },
    paddingTop: options.padding?.top != null ? Math.max(0, Math.round(options.padding.top)) : 4,
    paddingBottom: options.padding?.bottom != null ? Math.max(0, Math.round(options.padding.bottom)) : 0,
    alwaysConsumeMouseWheel: options.scrollbar?.alwaysConsumeMouseWheel !== false,
    verticalScrollbarHidden: options.scrollbar?.vertical === 'hidden',
    ariaLabel: options.ariaLabel ?? 'Mono Code Editor',
    accessibilitySupport: options.accessibilitySupport ?? 'auto',
    theme: { ...DEFAULT_THEME, ...monoThemeService.toPartialEditorTheme(), ...options.theme },
    localize: options.localize,
    rawOptions: { ...options },
  };
}

export function createRootDom(
  host: HTMLElement,
  background: string,
  allowOverflow = false,
): { root: HTMLDivElement; canvas: HTMLCanvasElement } {
  const root = document.createElement('div');
  root.className = 'mono-editor';
  root.dataset.monoEditor = 'true';
  Object.assign(root.style, {
    position: 'relative',
    width: '100%',
    height: '100%',
    overflow: allowOverflow ? 'visible' : 'clip',
    outline: 'none',
    background: allowOverflow ? 'transparent' : background,
    touchAction: 'none',
    userSelect: 'none',
  });
  root.style.setProperty('-webkit-user-select', 'none');
  root.style.setProperty('-webkit-touch-callout', 'none');
  root.tabIndex = -1;

  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, {
    display: 'block',
    width: '100%',
    height: '100%',
    touchAction: 'inherit',
    pointerEvents: allowOverflow ? 'none' : 'auto',
  });
  root.appendChild(canvas);
  host.appendChild(root);
  return { root, canvas };
}

export function createEditorSubsystems(params: {
  root: HTMLDivElement;
  canvas: HTMLCanvasElement;
  options: MonoEditorOptions;
  opts: EditorOptionState;
  overscan: number;
  isPeekEditor: boolean;
  modelCtrl: ModelController;
  selection: SelectionState;
  tokenization: TokenizationSupport;
  folding: FoldingModel;
  decorations: DecorationsCollection;
  markers: MarkerService;
  contributions: Map<string, IEditorContribution>;
  getMetrics: (renderer: CanvasRenderer) => RenderMetrics;
  onScrollCommit: (topChanged: boolean, leftChanged: boolean) => void;
  onSyncScrollbar: (activeScroll: boolean) => void;
  onInputComplete: (ev: InputChangeEvent) => void;
  onCompositionStart?: () => void;
  onCompositionEnd?: () => void;
  onDidPaste?: (range: IRange) => void;
  onKeyDownEvent?: (e: KeyboardEvent) => void;
  onKeyUpEvent?: (e: KeyboardEvent) => void;
  onTextFocus?: () => void;
  onTextBlur?: () => void;
}) {
  const renderer = new CanvasRenderer(params.canvas);
  renderer.setFontLigatures(params.opts.fontLigatures);
  const view = new ViewController(
    params.modelCtrl.model, params.selection, renderer, () => params.getMetrics(renderer), () => params.opts.theme,
    () => params.opts.lineNumbers, params.overscan, params.tokenization,
    params.options.stickyScroll, params.options.scrollBeyondLastLine !== false,
  );
  params.selection.setMaxCursors(params.opts.multiCursorLimit);
  view.setTokenTypeProvider((ln, col) => params.modelCtrl.getTokenTypeAt(params.tokenization, ln, col));
  view.setFoldingModel(params.folding);
  view.setFoldingEnabled(params.opts.foldingEnabled);
  view.setTabSize(params.opts.tabSize);
  view.setDynamicCaretColor(params.options.dynamicCaretColor !== false);
  view.setDisplayOptions({
    lineNumbersMode: params.opts.lineNumbersMode,
    glyphMargin: params.opts.glyphMargin,
    renderWhitespace: params.opts.renderWhitespace,
    renderControlCharacters: params.opts.renderControlCharacters,
    rulers: params.opts.rulers,
    renderLineHighlight: params.opts.renderLineHighlight,
    lineHighlightStyle: params.opts.lineHighlightStyle,
    cursorStyle: params.opts.cursorStyle,
    cursorWidth: params.opts.cursorWidth,
    cursorBlinking: params.opts.cursorBlinking,
    cursorSurroundingLines: params.opts.cursorSurroundingLines,
    cursorSurroundingLinesStyle: params.opts.cursorSurroundingLinesStyle,
    cursorRevealLines: params.opts.cursorRevealLines,
    cursorSmoothCaretAnimation: params.opts.cursorSmoothCaretAnimation,
    hideCursorOnBlur: Boolean(params.options.hideCursorOnBlur),
    diagnosticUnderlineStyle: params.opts.diagnosticUnderlineStyle,
    errorLens: params.opts.errorLens,
    foldingHighlight: params.opts.foldingHighlight,
    showFoldingControls: params.opts.showFoldingControls,
    showUnused: params.opts.showUnused,
    wordWrapColumn: params.opts.wordWrapColumn,
  });
  if (params.options._visibleLineRange !== undefined) {
    view.setVisibleLineRange(params.options._visibleLineRange ?? null);
  }
  if (params.options.teardrops?.allowOverflow) {
    view.setTeardropOverflowBottomPx(48);
  }
  view.setMarkersProvider(() => params.markers.getModelMarkers());
  if (params.options.wordWrap || params.options.wrappingIndent || params.options.wordWrapColumn != null) {
    view.setWordWrap(params.options.wordWrap ?? 'off', params.options.wrappingIndent ?? 'same', params.opts.wordWrapColumn);
  }
  view.setIndentGuides({
    indentation: params.options.guides?.indentation,
    highlightActiveIndentation: params.options.guides?.highlightActiveIndentation,
    bracketPairs: params.opts.bracketPairGuides,
    bracketPairsHorizontal: params.opts.bracketPairGuidesHorizontal,
  });
  if (params.options.matchBrackets) view.setMatchBrackets(params.options.matchBrackets);
  if (params.options.occurrencesHighlight !== undefined) {
    view.setOccurrencesHighlight(params.options.occurrencesHighlight);
  }
  if (params.options.maxTokenizationLineLength != null) {
    params.tokenization.setLimits({ maxTokenizationLineLength: params.options.maxTokenizationLineLength });
  }
  const bracketColorizer = new BracketColorizer(
    params.options.bracketPairColorization,
    params.modelCtrl.model.getLanguageId(),
  );
  view.setLineBracketsProvider(
    (ln) => bracketColorizer.getLineBrackets(params.modelCtrl.model, ln, (lineNo) => params.tokenization.getLineTokens(params.modelCtrl.model, lineNo)),
    (entry) => bracketColorizer.resolveColor(entry, params.opts.theme.rainbowBrackets ?? DEFAULT_RAINBOW_BRACKET_COLORS, params.opts.theme.unexpectedBracketColor ?? DEFAULT_UNEXPECTED_BRACKET_COLOR),
  );
  let prevMItems: DecorationRenderItem[] | null = null;
  let prevDItems: DecorationRenderItem[] | null = null;
  let prevMergedItems: DecorationRenderItem[] = [];
  view.setDecorationRenderProvider(() => {
    const mItems = params.markers.toRenderItems();
    const dItems = params.decorations.toRenderItems();
    if (mItems !== prevMItems || dItems !== prevDItems) {
      prevMItems = mItems;
      prevDItems = dItems;
      prevMergedItems =
        dItems.length === 0 ? mItems : mItems.length === 0 ? dItems : [...mItems, ...dItems];
    }
    return prevMergedItems;
  });

  const widgets = new EditorWidgetManager({
    root: params.root,
    getLineHeight: () => params.opts.lineHeight,
    getContentLeft: () => view.contentLeft,
    getCssWidth: () => view.cssWidth,
    getCssHeight: () => view.cssHeight,
    screenPosOf: (ln, col) => view.screenPosOf(ln, col),
    getZoneTopForLine: (afterLn, zoneId) => view.getZoneTopForLine(afterLn, zoneId),
    onZonesChanged: (specs) => view.setExtraViewZones(specs),
  });

  const scrollbar = new OverlayScrollbar(
    params.root,
    (scrollTop, scrollLeft) => {
      const topChanged = scrollTop !== null && Math.abs(scrollTop - view.scrollTop) > 0.01;
      const leftChanged = scrollLeft !== null && Math.abs(scrollLeft - view.scrollLeft) > 0.01;
      if (scrollTop !== null) view.scrollTop = scrollTop;
      if (scrollLeft !== null) view.scrollLeft = scrollLeft;
      view.clampScrollPublic();
      view.paint();
      if (topChanged || leftChanged) params.onScrollCommit(topChanged, leftChanged);
    },
    params.options.scrollbar,
  );

  const minimap = new MinimapController(
    params.root, params.modelCtrl.model, params.selection, view, params.tokenization, () => params.opts.theme,
    () => ({
      findMatches: (params.contributions.get(ContributionIds.Find) as IFindContribution | undefined)?.getMatches() ?? [],
      diagnostics: params.markers.getModelMarkers().map((mk) => ({
        startLineNumber: mk.startLineNumber,
        color: mk.severity >= 8 ? '#ef4444' : mk.severity >= 4 ? '#f59e0b' : '#38bdf8',
      })),
    }),
    params.isPeekEditor ? { enabled: false } : params.options.minimap,
    () => params.onScrollCommit(true, false),
  );
  view.setRightInset(minimap.getWidth());
  if (params.opts.paddingBottom > 0) {
    view.setBottomInset(params.opts.paddingBottom);
  }
  const overflowHitEls: HTMLDivElement[] = [];
  const syncOverflowTeardropHits = () => {
    const overflowPx = renderer.getOverflowBottomPx();
    const hits =
      overflowPx > 0 && view.handlesVisible && view.handleAlpha > 0.01
        ? renderer.lastTeardrops.filter((td) => td.y + td.h > view.cssHeight - 1)
        : [];
    while (overflowHitEls.length > hits.length) {
      overflowHitEls.pop()?.remove();
    }
    const pad = params.opts.teardropHitboxPadding;
    for (let i = 0; i < hits.length; i++) {
      const td = hits[i]!;
      let el = overflowHitEls[i];
      if (!el) {
        el = document.createElement('div');
        el.className = 'mono-teardrop-overflow-hit';
        Object.assign(el.style, {
          position: 'absolute',
          pointerEvents: 'auto',
          touchAction: 'none',
          background: 'transparent',
          zIndex: '15',
        });
        params.root.appendChild(el);
        overflowHitEls.push(el);
      }
      const left = Math.round(td.x - pad.left);
      const top = Math.max(Math.floor(view.cssHeight - 4), Math.round(td.y));
      const width = Math.max(24, Math.round(td.w + pad.left + pad.right));
      const height = Math.max(16, Math.round(td.y + td.h + pad.bottom - top));
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
    }
  };

  view.setOnPaint(() => {
    params.onSyncScrollbar(false);
    minimap.paint();
    widgets.layoutAll();
    syncOverflowTeardropHits();
    for (const c of params.contributions.values()) c.onPaint?.();
  });

  const handleVis = new HandleVisibility(
    (state, alpha) => {
      view.handlesVisible = state !== 'hidden';
      view.handleAlpha = alpha;
      view.schedulePaint();
    },
    params.options.teardrops,
  );

  const readOnlyFeedback = new ReadOnlyFeedbackWidget(params.root);
  const showReadOnlyHint = () => {
    const caret = view.caretScreenPos();
    const t = params.opts.theme;
    readOnlyFeedback.show(params.opts.readOnlyMessage, caret ? { x: caret.x, y: caret.y } : null, {
      background: t.gutterBackground || t.background,
      foreground: t.foreground,
      border: t.gutterForeground || 'rgba(148,163,184,0.4)',
    });
  };

  const input = new InputController(
    params.root, params.modelCtrl.model, params.selection,
    (ev) => {
      handleVis.onType();
      if (ev.kind !== 'composition') {
        view.notifyCaretActivity(ev.kind === 'move' ? 'explicit' : 'edit');
      }
      params.onInputComplete(ev);
    },
    {
      tabSize: params.opts.tabSize,
      indentSize: params.opts.indentSize,
      insertSpaces: params.opts.insertSpaces,
      stickyTabStops: params.opts.stickyTabStops,
      trimAutoWhitespace: params.opts.trimAutoWhitespace,
      readOnly: params.opts.readOnly,
      ariaLabel: params.opts.ariaLabel,
      pageSize: 40,
      multiCursorPaste: params.opts.multiCursorPaste,
      bracketEnterIndent: params.options.bracketEnterIndent !== false,
      autoClosingTags: params.opts.autoClosingTags,
      autoClosingBrackets: params.options.autoClosingBrackets,
      autoClosingQuotes: params.options.autoClosingQuotes,
      autoClosingDelete: params.opts.autoClosingDelete,
      autoSurround: params.options.autoSurround,
      autoIndent: params.options.autoIndent,
      getTokenTypeAt: (ln, col) => params.modelCtrl.getTokenTypeAt(params.tokenization, ln, col),
      getLanguageIdAtPosition: (ln, col) => params.tokenization.getLanguageIdAtPosition(params.modelCtrl.model, ln, col),
      onCompositionChange: (range) => { view.compositionRange = range; view.paint(); },
      onCompositionStart: params.onCompositionStart,
      onCompositionEnd: params.onCompositionEnd,
      onDidPaste: params.onDidPaste,
      onKeyDownEvent: params.onKeyDownEvent,
      onKeyUpEvent: params.onKeyUpEvent,
      onReadOnlyEdit: showReadOnlyHint,
      onFocus: () => {
        view.setCursorFocused(true);
        handleVis.onFocus();
        params.onTextFocus?.();
      },
      onBlur: () => {
        handleVis.onBlur();
        setTimeout(() => {
          const active = document.activeElement;
          const stayedInEditor =
            Boolean(active) &&
            (active === input.textarea ||
              (params.root.contains(active) &&
                !(active as HTMLElement).closest?.('input, textarea, select, [contenteditable="true"], [data-mono-focusable="true"]')));
          if (!stayedInEditor) {
            view.setCursorFocused(false);
            handleVis.onBlur();
          }
        }, 0);
        params.onTextBlur?.();
      },
    },
  );

  if (params.options.teardrops?.hideOnBlur && (typeof document === 'undefined' || document.activeElement !== input.textarea)) {
    handleVis.onBlur();
  }

  return { renderer, view, widgets, scrollbar, minimap, handleVis, input, bracketColorizer, readOnlyFeedback };
}

export function buildContributionHost(params: {
  editor: IMonoEditor;
  root: HTMLDivElement;
  view: ViewController;
  widgets: EditorWidgetManager;
  input: InputController;
  selection: SelectionState;
  commands: CommandService;
  keybindings: KeybindingService;
  folding: FoldingModel;
  structure: DocumentStructureService;
  tokenization: TokenizationSupport;
  markers: MarkerService;
  minimap: MinimapController;
  modelCtrl: ModelController;
  opts: EditorOptionState;
  isPeekEditor: boolean;
  initialOptions: MonoEditorOptions;
  contributions: Map<string, IEditorContribution>;
  events: EditorEventBus;
  isDisposed: () => boolean;
  getMetrics: () => RenderMetrics;
  syncTextarea: () => void;
  emitContent: () => void;
  emitCursorEvents: (source: string, keepSuggest?: boolean) => void;
  createNestedEditor: (container: HTMLElement, sharedModel: TextModel, extra?: Partial<MonoEditorOptions>) => IMonoEditor;
}): IEditorContributionHost {
  let suggestRect: WidgetBoxRect | null = null;
  return {
    root: params.root, view: params.view, input: params.input, selection: params.selection,
    commands: params.commands, keybindings: params.keybindings, folding: params.folding,
    tokenization: params.tokenization, isPeekEditor: params.isPeekEditor, initialOptions: params.initialOptions,
    isDisposed: params.isDisposed, isReadOnly: () => params.opts.readOnly,
    isFoldingEnabled: () => params.opts.foldingEnabled,
    isFoldingImportsByDefault: () => params.opts.foldingImportsByDefault,
    getTabSize: () => params.opts.tabSize,
    getIndentSize: () => (typeof params.opts.indentSize === 'number' && params.opts.indentSize > 0 ? params.opts.indentSize : params.opts.tabSize),
    getInsertSpaces: () => params.opts.insertSpaces,
    isFormatOnTypeEnabled: () => params.opts.formatOnType,
    getDefaultFormatter: () => params.opts.defaultFormatter || undefined,
    getMultiCursorLimit: () => params.opts.multiCursorLimit,
    getFontFamily: () => params.opts.fontFamily, getFontSize: () => params.opts.fontSize,
    getLineHeight: () => params.opts.lineHeight, showLineNumbers: () => params.opts.lineNumbers,
    getTheme: () => params.opts.theme, getMinimapWidth: () => params.minimap.getWidth(),
    getHandlesShown: () => params.view.handlesVisible && params.view.handleAlpha > 0.01,
    getModel: () => params.modelCtrl.model, getModelUriKey: () => params.modelCtrl.modelUriKey,
    getMarkers: (filter) => params.markers.getModelMarkers(filter), getMetrics: params.getMetrics,
    getPosition: () => params.editor.getPosition(), getSelection: () => params.editor.getSelection(),
    focus: () => params.editor.focus(), syncTextarea: params.syncTextarea,
    emitContent: params.emitContent, emitCursorEvents: params.emitCursorEvents,
    setPosition: (p, c) => params.editor.setPosition(p, c),
    revealPosition: (p) => params.editor.revealPosition(p),
    revealPositionInCenter: (p) => params.editor.revealPositionInCenter(p),
    executeEdits: (s, e) => params.editor.executeEdits(s, e),
    pushUndoStop: () => params.editor.pushUndoStop(),
    applyTextEditsAtomic: (edits: TextEdit[], src: string) =>
      params.opts.readOnly || !edits.length
        ? false
        : params.editor.executeEdits(src, edits.map((ed) => ({ range: ed.range, text: ed.text }))),
    applyWorkspaceEdit: (edit: WorkspaceEdit, src: string) =>
      params.modelCtrl.applyWorkspaceEdit(edit, (te) =>
        params.editor.executeEdits(src, te.map((ed) => ({ range: ed.range, text: ed.text }))),
      ),
    jumpToLocation: (loc: Location) =>
      jumpEditorToLocation(
        loc, params.modelCtrl.modelUriKey, (m) => params.editor.setModel(m ?? null),
        (p) => params.editor.setPosition(p), (p) => params.editor.revealPositionInCenter(p), () => params.editor.focus(),
      ),
    executeCommand: (id, ...args) => params.editor.executeCommand(id, ...args),
    getTokenTypeAt: (ln, col) => params.modelCtrl.getTokenTypeAt(params.tokenization, ln, col),
    getLanguageIdAtPosition: (ln, col) => params.tokenization.getLanguageIdAtPosition(params.modelCtrl.model, ln, col),
    modelAsFeatureLike: () => params.modelCtrl.asFeatureLike(),
    wordAtPosition: (ln, col) => params.modelCtrl.wordAtPosition(ln, col),
    createNestedEditor: params.createNestedEditor,
    notifyLayoutChange: () => {
      params.syncTextarea();
      params.widgets.layoutAll();
      for (const c of params.contributions.values()) c.onLayout?.();
    },
    changeViewZones: (cb) => params.widgets.changeViewZones(cb),
    addContentWidget: (w) => params.widgets.addContentWidget(w),
    layoutContentWidget: (w) => params.widgets.layoutContentWidget(w),
    removeContentWidget: (w) => params.widgets.removeContentWidget(w),
    addOverlayWidget: (w) => params.widgets.addOverlayWidget(w),
    layoutOverlayWidget: (w) => params.widgets.layoutOverlayWidget(w),
    removeOverlayWidget: (w) => params.widgets.removeOverlayWidget(w),
    announce: (msg) => params.input.announce(msg),
    getDocumentSymbols: () => params.editor.getDocumentSymbols(),
    getStructure: () => params.structure,
    setExternalStructureSymbols: (syms) => params.structure.setExternalSymbols(syms),
    emitInlayHintClick: (e) => params.events.emitInlayHintClick(e),
    emitRequestGoToLine: (e) => params.events.emitRequestGoToLine(e),
    emitRequestGoToSymbol: () => params.events.emitRequestGoToSymbol(),
    setContext: (k, v) => params.commands.setContext(k, v),
    getContext: (k) => params.commands.getContext(k),
    setSuggestWidgetRect: (r) => {
      suggestRect = r;
      params.commands.setContext('suggestWidgetVisible', r !== null);
    },
    getSuggestWidgetRect: () => suggestRect,
    isSuggestVisible: () => suggestRect !== null,
    setGhostTexts: (items) => params.editor.setGhostTexts(items),
    clearGhostTexts: (owner) => params.editor.clearGhostTexts(owner),
    getGhostTexts: (owner) => params.editor.getGhostTexts(owner),
    showContextMenu: () => params.editor.showContextMenu(),
    hideContextMenu: () => params.editor.hideContextMenu(),
    localize: (message) => (params.opts.localize ? params.opts.localize(message) : message),
  };
}

export function createEditorPointer(params: {
  root: HTMLDivElement;
  modelCtrl: ModelController;
  selection: SelectionState;
  view: ViewController;
  renderer: CanvasRenderer;
  input: InputController;
  commands: CommandService;
  handleVis: HandleVisibility;
  events: EditorEventBus;
  opts: EditorOptionState;
  contributions: Map<string, IEditorContribution>;
  getMetrics: () => RenderMetrics;
  syncTextarea: () => void;
  emitCursorEvents: (source: string) => void;
  onScrollDelta: () => void;
  toggleFoldAtLine: (ln: number) => void;
  updateFontSize: (fontSize: number) => void;
}): PointerController {
  return new PointerController(
    params.root,
    params.modelCtrl.model,
    params.selection,
    params.view,
    params.getMetrics,
    () => params.renderer.lastTeardrops,
    (kind) => dispatchPointerInteraction(kind, {
      view: params.view,
      input: params.input,
      selection: params.selection,
      commands: params.commands,
      handleVis: params.handleVis,
      contributions: params.contributions.values(),
      pushStackElement: () => params.modelCtrl.model.pushStackElement(),
      syncTextarea: params.syncTextarea,
      emitCursorEvents: params.emitCursorEvents,
      onScrollDelta: params.onScrollDelta,
    }),
    params.toggleFoldAtLine,
    (h) => { for (const c of params.contributions.values()) c.onColorSwatchClick?.(h); },
    (h, meta) => { for (const c of params.contributions.values()) c.onInlayHintClick?.(h, meta); },
    (h, ev) => { for (const c of params.contributions.values()) c.onLinkClick?.(h, ev); },
    {
      onMouseEvent: (k, e) => {
        const r = params.root.getBoundingClientRect();
        const target = params.view.getTargetAtLocalPoint(e.clientX - r.left, e.clientY - r.top, e.target);
        params.events.emitMouse(k, wrapEditorMouseEvent(e, target));
      },
      onTapMeta: (info) => {
        for (const c of params.contributions.values()) c.onPointerTapMeta?.(info);
      },
      onHandleTapMeta: (handleType) => {
        for (const c of params.contributions.values()) c.onHandleTapMeta?.(handleType);
      },
      onPinchZoom: (ratio) => {
        if (!params.opts.pinchZoom) return;
        const n = Math.max(10, Math.min(32, Math.round(params.opts.fontSize * ratio)));
        if (n !== params.opts.fontSize) params.updateFontSize(n);
      },
      getMultiCursorModifier: () => params.opts.multiCursorModifier,
      getSelectWholeUrl: () => params.opts.selectWholeUrl,
      getTeardropHitboxPadding: () => params.opts.teardropHitboxPadding,
      allowParentVerticalScroll: () =>
        !params.opts.alwaysConsumeMouseWheel &&
        (params.opts.verticalScrollbarHidden || params.view.getMaxScrollTop() <= 0),
    },
  );
}
