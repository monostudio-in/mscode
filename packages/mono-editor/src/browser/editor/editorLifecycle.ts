import type { BracketColorizer } from '../../common/brackets';
import {
  normalizeFontWeight,
  type AutoClosingDeleteMode,
  type BracketPairGuidesMode,
  type CursorBlinkingMode,
  type CursorSmoothCaretAnimationMode,
  type CursorStyleMode,
  type CursorSurroundingLinesStyleMode,
  type DiagnosticUnderlineStyle,
  type FoldingStrategy,
  type IndentSizeMode,
  type LineHighlightStyleMode,
  type MonoEditorOptions,
  type MonoErrorLensOptions,
  type MonoLineNumbers,
  type MonoMobileQuickKeysOptions,
  type MultiCursorModifierMode,
  type MultiCursorPasteMode,
  type ReadOnlyMessageOption,
  type RenderLineHighlightMode,
  type RenderWhitespaceMode,
  type ShowFoldingControlsMode,
} from '../../common/config/editorOptions';
import type { MonoEditorTheme } from '../../common/config/themeTypes';
import type { SelectionState } from '../../common/core/SelectionState';
import type { Location } from '../../common/languages/providers/types';
import type { TokenizationSupport } from '../../common/languages/tokenization/TokenizationSupport';
import type { TextModel } from '../../common/model/TextModel';
import { getRegisteredStandaloneModel } from '../../common/model/modelRegistry';
import type { FoldingModel } from '../../common/viewModel/FoldingModel';
import type { CommandService } from '../../platform/commands/CommandService';
import { monoThemeService, registerBuiltinThemes, resolveWidgetTheme } from '../../platform/theme';
import type { ResolvedWidgetTheme } from '../../platform/theme/widgetTheme';
import type { InputController } from '../input/InputController';
import type { PointerInteractKind } from '../input/pointer/PointerController';
import type { CanvasRenderer } from '../render/CanvasRenderer';
import type { ViewController } from '../view/ViewController';
import type { HandleVisibility } from '../view/viewParts/HandleVisibility';
import type { MinimapController } from '../view/viewParts/MinimapController';
import type { OverlayScrollbar } from '../view/viewParts/OverlayScrollbar';
import type { IEditorContribution } from './editorTypes';
import type { ModelController, SavedModelViewState } from './modelController';

export interface EditorOptionState {
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  fontLigatures: boolean | string;
  lineHeight: number;
  lineNumbers: boolean;
  lineNumbersMode: MonoLineNumbers;
  lineNumbersMinChars: number;
  tabSize: number;
  indentSize: IndentSizeMode;
  insertSpaces: boolean;
  detectIndentation: boolean;
  trimAutoWhitespace: boolean;
  stickyTabStops: boolean;
  emptySelectionClipboard: boolean;
  formatOnPaste: boolean;
  formatOnType: boolean;
  defaultFormatter: string;
  readOnly: boolean;
  readOnlyMessage: ReadOnlyMessageOption;
  autoClosingTags: boolean;
  autoClosingDelete: AutoClosingDeleteMode;
  wordWrapColumn: number;
  foldingEnabled: boolean;
  foldingStrategy: FoldingStrategy;
  foldingHighlight: boolean;
  foldingImportsByDefault: boolean;
  showFoldingControls: ShowFoldingControlsMode;
  showUnused: boolean;
  selectWholeUrl: boolean;
  bracketPairGuides: BracketPairGuidesMode;
  bracketPairGuidesHorizontal: BracketPairGuidesMode;
  glyphMargin: boolean;
  renderWhitespace: RenderWhitespaceMode;
  renderControlCharacters: boolean;
  rulers: number[];
  renderLineHighlight: RenderLineHighlightMode;
  lineHighlightStyle: LineHighlightStyleMode;
  cursorStyle: CursorStyleMode;
  cursorWidth: number;
  cursorBlinking: CursorBlinkingMode;
  cursorSurroundingLines: number;
  cursorSurroundingLinesStyle: CursorSurroundingLinesStyleMode;
  cursorRevealLines: number;
  cursorSmoothCaretAnimation: CursorSmoothCaretAnimationMode;
  multiCursorModifier: MultiCursorModifierMode;
  multiCursorPaste: MultiCursorPasteMode;
  multiCursorLimit: number;
  linkedEditing: boolean;
  codeLens: boolean;
  diagnosticUnderlineStyle: DiagnosticUnderlineStyle;
  errorLens: boolean | MonoErrorLensOptions;
  pinchZoom: boolean;
  mobileQuickKeys: boolean | MonoMobileQuickKeysOptions;
  teardropHitboxPadding: { left: number; bottom: number; right: number };
  paddingTop: number;
  paddingBottom: number;
  alwaysConsumeMouseWheel: boolean;
  verticalScrollbarHidden: boolean;
  ariaLabel: string;
  accessibilitySupport: 'auto' | 'on' | 'off';
  theme: MonoEditorTheme;
  localize?: (message: string) => string;
  rawOptions: MonoEditorOptions;
}

export function resolveEditorWidgetTheme(editorTheme: MonoEditorTheme): ResolvedWidgetTheme {
  let colors: Record<string, string> = {};
  try {
    colors = monoThemeService.resolve().colors;
  } catch { /* no theme registered */ }
  return resolveWidgetTheme(editorTheme, colors);
}

export function resolveNamedOrPartialTheme(
  current: MonoEditorTheme,
  theme: Partial<MonoEditorTheme> | string,
): MonoEditorTheme {
  if (typeof theme === 'string') {
    registerBuiltinThemes();
    if (monoThemeService.getTheme(theme)) {
      monoThemeService.setTheme(theme);
      return { ...current, ...monoThemeService.toPartialEditorTheme(theme) };
    }
    if (theme === 'vs' || theme === 'light') {
      monoThemeService.setTheme('mscode-light');
      return { ...current, ...monoThemeService.toPartialEditorTheme() };
    }
    if (theme === 'vs-dark' || theme === 'dark') {
      monoThemeService.setTheme('mscode-dark');
      return { ...current, ...monoThemeService.toPartialEditorTheme() };
    }
    console.warn(`[MonoEditor] Unknown theme id "${theme}"`);
    return current;
  }
  return { ...current, ...theme };
}

export function applyEditorOptionsPatch(
  state: EditorOptionState,
  options: Partial<MonoEditorOptions>,
  deps: {
    root: HTMLDivElement;
    modelCtrl: ModelController;
    selection?: SelectionState;
    renderer?: CanvasRenderer;
    view: ViewController;
    input: InputController;
    commands: CommandService;
    scrollbar: OverlayScrollbar;
    minimap: MinimapController;
    handleVis?: HandleVisibility;
    tokenization?: TokenizationSupport;
    bracketColorizer?: BracketColorizer;
    folding?: FoldingModel;
    isPeekEditor: boolean;
    applyAllWidgetThemes: () => void;
    setLanguageId: (id: string) => void;
    setValue: (v: string) => void;
    notifyContributions: (patch: Partial<MonoEditorOptions>) => void;
  },
): void {
  state.rawOptions = { ...state.rawOptions, ...options };
  if (options.undoGroupIdleMs != null) deps.modelCtrl.model.editStack.groupIdleMs = Math.max(0, options.undoGroupIdleMs);
  if (options.fontFamily != null) state.fontFamily = options.fontFamily;
  if (options.fontSize != null) {
    state.fontSize = options.fontSize;
    if (options.lineHeight == null) state.lineHeight = Math.round(state.fontSize * 1.45);
  }
  if (options.fontWeight != null) state.fontWeight = normalizeFontWeight(options.fontWeight);
  if (options.fontLigatures !== undefined) {
    state.fontLigatures = options.fontLigatures;
    deps.renderer?.setFontLigatures(options.fontLigatures);
  }
  if (options.lineHeight != null) state.lineHeight = options.lineHeight;
  if (options.fontFamily != null || options.fontSize != null || options.fontWeight != null || options.fontLigatures !== undefined || options.lineHeight != null) {
    deps.view.projection.invalidate();
  }
  if (options.tabSize != null) {
    state.tabSize = options.tabSize;
    deps.input.setTabSize(options.tabSize);
    deps.view.setTabSize(options.tabSize);
    deps.modelCtrl.model.updateOptions({ tabSize: options.tabSize });
  }
  if (options.indentSize !== undefined) {
    state.indentSize = options.indentSize;
    deps.input.setIndentSize(options.indentSize);
  }
  if (options.insertSpaces != null) {
    state.insertSpaces = options.insertSpaces;
    deps.input.setInsertSpaces(options.insertSpaces);
    deps.modelCtrl.model.updateOptions({ insertSpaces: options.insertSpaces });
  }
  if (options.detectIndentation != null) state.detectIndentation = options.detectIndentation;
  if (options.trimAutoWhitespace != null) {
    state.trimAutoWhitespace = options.trimAutoWhitespace;
    deps.input.setTrimAutoWhitespace(options.trimAutoWhitespace);
    deps.modelCtrl.model.updateOptions({ trimAutoWhitespace: options.trimAutoWhitespace });
  }
  const tabStopsPatch = options.stickyTabStops ?? options.useTabStops;
  if (tabStopsPatch != null) {
    state.stickyTabStops = tabStopsPatch;
    deps.input.setStickyTabStops(tabStopsPatch);
  }
  if (options.emptySelectionClipboard != null) state.emptySelectionClipboard = options.emptySelectionClipboard;
  if (options.formatOnPaste != null) state.formatOnPaste = options.formatOnPaste;
  if (options.formatOnType != null) state.formatOnType = options.formatOnType;
  if (options.defaultFormatter !== undefined) state.defaultFormatter = options.defaultFormatter;
  if (options.readOnlyMessage !== undefined) state.readOnlyMessage = options.readOnlyMessage;
  if (options.selectWholeUrl !== undefined) state.selectWholeUrl = options.selectWholeUrl;
  if (options.lineNumbers != null) {
    state.lineNumbersMode = options.lineNumbers;
    state.lineNumbers = options.lineNumbers !== 'off';
    deps.view.setDisplayOptions({ lineNumbersMode: options.lineNumbers });
    deps.view.projection.invalidate();
  }
  if (options.lineNumbersMinChars != null) {
    state.lineNumbersMinChars = Math.max(1, Math.floor(options.lineNumbersMinChars));
    deps.view.projection.invalidate();
  }
  if (options.glyphMargin != null) {
    state.glyphMargin = options.glyphMargin;
    deps.view.setDisplayOptions({ glyphMargin: options.glyphMargin });
  }
  if (options.renderWhitespace != null) {
    state.renderWhitespace = options.renderWhitespace;
    deps.view.setDisplayOptions({ renderWhitespace: options.renderWhitespace });
  }
  if (options.renderControlCharacters !== undefined) {
    state.renderControlCharacters = options.renderControlCharacters;
    deps.view.setDisplayOptions({ renderControlCharacters: options.renderControlCharacters });
  }
  if (options.showUnused !== undefined) {
    state.showUnused = options.showUnused;
    deps.view.setDisplayOptions({ showUnused: options.showUnused });
  }
  if (options.rulers != null) {
    state.rulers = [...options.rulers];
    deps.view.setDisplayOptions({ rulers: state.rulers });
  }
  if (options.renderLineHighlight != null) {
    state.renderLineHighlight = options.renderLineHighlight;
    deps.view.setDisplayOptions({ renderLineHighlight: options.renderLineHighlight });
  }
  if (options.lineHighlightStyle != null) {
    state.lineHighlightStyle = options.lineHighlightStyle;
    deps.view.setDisplayOptions({ lineHighlightStyle: options.lineHighlightStyle });
  }
  if (options.cursorStyle != null) {
    state.cursorStyle = options.cursorStyle;
    deps.view.setDisplayOptions({ cursorStyle: options.cursorStyle });
  }
  if (options.cursorWidth != null) {
    state.cursorWidth = Math.max(1, Math.min(10, Math.round(options.cursorWidth)));
    deps.view.setDisplayOptions({ cursorWidth: state.cursorWidth });
  }
  if (options.cursorBlinking != null) {
    state.cursorBlinking = options.cursorBlinking;
    deps.view.setDisplayOptions({ cursorBlinking: options.cursorBlinking });
  }
  if (options.cursorSurroundingLines != null) {
    state.cursorSurroundingLines = Math.max(0, options.cursorSurroundingLines);
    deps.view.setDisplayOptions({ cursorSurroundingLines: state.cursorSurroundingLines });
  }
  if (options.cursorSurroundingLinesStyle != null) {
    state.cursorSurroundingLinesStyle = options.cursorSurroundingLinesStyle;
    deps.view.setDisplayOptions({ cursorSurroundingLinesStyle: options.cursorSurroundingLinesStyle });
  }
  if (options.cursorRevealLines != null) {
    state.cursorRevealLines = Math.max(0, Math.round(options.cursorRevealLines));
    deps.view.setDisplayOptions({ cursorRevealLines: state.cursorRevealLines });
  }
  if (options.cursorSmoothCaretAnimation != null) {
    state.cursorSmoothCaretAnimation = options.cursorSmoothCaretAnimation;
    deps.view.setDisplayOptions({ cursorSmoothCaretAnimation: options.cursorSmoothCaretAnimation });
  }
  if (options.hideCursorOnBlur !== undefined) {
    deps.view.setDisplayOptions({ hideCursorOnBlur: options.hideCursorOnBlur });
  }
  if (options._visibleLineRange !== undefined) {
    deps.view.setVisibleLineRange(options._visibleLineRange ?? null);
  }
  if (options.multiCursorModifier != null) state.multiCursorModifier = options.multiCursorModifier;
  if (options.multiCursorPaste != null) {
    state.multiCursorPaste = options.multiCursorPaste;
    deps.input.setMultiCursorPaste(options.multiCursorPaste);
  }
  if (options.multiCursorLimit != null) {
    state.multiCursorLimit = Math.max(1, Math.min(100000, Math.round(options.multiCursorLimit)));
    deps.selection?.setMaxCursors(state.multiCursorLimit);
  }
  if (options.linkedEditing != null) state.linkedEditing = options.linkedEditing;
  if (options.codeLens != null) state.codeLens = options.codeLens;
  if (options.diagnostics?.underlineStyle !== undefined) {
    state.diagnosticUnderlineStyle = options.diagnostics.underlineStyle;
    deps.view.setDisplayOptions({ diagnosticUnderlineStyle: options.diagnostics.underlineStyle });
  }
  if (options.errorLens !== undefined) {
    state.errorLens = options.errorLens;
    deps.view.setDisplayOptions({ errorLens: options.errorLens });
  }
  if (options.pinchZoom != null) state.pinchZoom = options.pinchZoom;
  if (options.mobileQuickKeys !== undefined) state.mobileQuickKeys = options.mobileQuickKeys;
  if (options.ariaLabel != null) {
    state.ariaLabel = options.ariaLabel;
    deps.input.setAriaLabel(options.ariaLabel);
  }
  if (options.accessibilitySupport != null) state.accessibilitySupport = options.accessibilitySupport;

  if (options.readOnly != null) {
    state.readOnly = options.readOnly;
    deps.input.setReadOnly(options.readOnly);
    deps.commands.setContext('editorReadonly', options.readOnly);
  }
  if (options.theme) {
    state.theme = { ...state.theme, ...options.theme };
    deps.root.style.background = state.rawOptions.teardrops?.allowOverflow ? 'transparent' : state.theme.background;
    deps.applyAllWidgetThemes();
  }
  if (options.dynamicCaretColor !== undefined) deps.view.setDynamicCaretColor(options.dynamicCaretColor);
  if (options.stickyScroll) deps.view.setStickyScroll(options.stickyScroll);
  if (options.scrollBeyondLastLine != null) deps.view.setScrollBeyondLastLine(options.scrollBeyondLastLine);
  if (options.wordWrap !== undefined || options.wrappingIndent !== undefined || options.wordWrapColumn !== undefined) {
    if (options.wordWrapColumn !== undefined) {
      state.wordWrapColumn = Math.max(10, Math.round(options.wordWrapColumn));
    }
    deps.view.setWordWrap(options.wordWrap ?? deps.view.getWordWrap(), options.wrappingIndent, options.wordWrapColumn);
  }
  if (options.folding !== undefined) {
    const enabled = typeof options.folding === 'boolean' ? options.folding : options.folding.enabled !== false;
    state.foldingEnabled = enabled;
    deps.view.setFoldingEnabled(enabled);
    if (typeof options.folding === 'object' && options.folding !== null) {
      if (options.folding.strategy) {
        state.foldingStrategy = options.folding.strategy;
        deps.folding?.setStrategy(options.folding.strategy);
      }
      if (options.folding.maxLines != null) {
        deps.folding?.setMaxLines(options.folding.maxLines);
      }
    }
  }
  if (options.foldingStrategy !== undefined) {
    state.foldingStrategy = options.foldingStrategy;
    deps.folding?.setStrategy(options.foldingStrategy);
  }
  if (options.foldingHighlight !== undefined) {
    state.foldingHighlight = options.foldingHighlight;
    deps.view.setDisplayOptions({ foldingHighlight: options.foldingHighlight });
  }
  if (options.foldingImportsByDefault !== undefined) {
    state.foldingImportsByDefault = options.foldingImportsByDefault;
  }
  if (options.showFoldingControls !== undefined) {
    state.showFoldingControls = options.showFoldingControls;
    deps.view.setDisplayOptions({ showFoldingControls: options.showFoldingControls });
  }
  if (options.guides) {
    if (options.guides.bracketPairs !== undefined) state.bracketPairGuides = options.guides.bracketPairs;
    if (options.guides.bracketPairsHorizontal !== undefined) state.bracketPairGuidesHorizontal = options.guides.bracketPairsHorizontal;
    deps.view.setIndentGuides(options.guides);
  }
  if (options.matchBrackets !== undefined) deps.view.setMatchBrackets(options.matchBrackets);
  if (options.occurrencesHighlight !== undefined) deps.view.setOccurrencesHighlight(options.occurrencesHighlight);
  if (options.padding) {
    if (options.padding.top !== undefined) {
      state.paddingTop = Math.max(0, Math.round(options.padding.top));
      deps.view.projection.invalidate();
    }
    if (options.padding.bottom !== undefined) {
      state.paddingBottom = Math.max(0, Math.round(options.padding.bottom));
      deps.view.setBottomInset(state.paddingBottom);
    }
  }
  if (options.scrollbar) {
    deps.scrollbar.setOptions(options.scrollbar);
    if (options.scrollbar.alwaysConsumeMouseWheel !== undefined) {
      state.alwaysConsumeMouseWheel = options.scrollbar.alwaysConsumeMouseWheel !== false;
    }
    if (options.scrollbar.vertical !== undefined) {
      state.verticalScrollbarHidden = options.scrollbar.vertical === 'hidden';
    }
    deps.root.style.touchAction =
      !state.alwaysConsumeMouseWheel && state.verticalScrollbarHidden ? 'pan-y' : 'none';
  }
  if (options.teardrops) {
    deps.handleVis?.setOptions(options.teardrops);
    if (options.teardrops.allowOverflow !== undefined) {
      const allow = Boolean(options.teardrops.allowOverflow);
      deps.view.setTeardropOverflowBottomPx(allow ? 48 : 0);
      deps.root.style.overflow = allow ? 'visible' : 'clip';
      deps.root.style.background = allow ? 'transparent' : state.theme.background;
      const canvasEl = deps.root.querySelector('canvas');
      if (canvasEl) canvasEl.style.pointerEvents = allow ? 'none' : 'auto';
    }
    if (options.teardrops.hitboxPadding) {
      const p = options.teardrops.hitboxPadding;
      state.teardropHitboxPadding = {
        left:
          p.left !== undefined
            ? Math.max(0, Math.min(64, Math.round(p.left)))
            : state.teardropHitboxPadding.left,
        bottom:
          p.bottom !== undefined
            ? Math.max(0, Math.min(64, Math.round(p.bottom)))
            : state.teardropHitboxPadding.bottom,
        right:
          p.right !== undefined
            ? Math.max(0, Math.min(64, Math.round(p.right)))
            : state.teardropHitboxPadding.right,
      };
    }
  }
  if (options.minimap && !deps.isPeekEditor) {
    deps.minimap.setOptions(options.minimap);
    deps.view.setRightInset(deps.minimap.getWidth());
  }
  if (options.bracketEnterIndent != null) deps.input.setBracketEnterIndent(options.bracketEnterIndent);
  if (options.autoClosingTags != null) {
    state.autoClosingTags = options.autoClosingTags;
    deps.input.setAutoClosingTags(options.autoClosingTags);
  }
  if (options.autoClosingBrackets != null) deps.input.setAutoClosingBrackets(options.autoClosingBrackets);
  if (options.autoClosingQuotes != null) deps.input.setAutoClosingQuotes(options.autoClosingQuotes);
  if (options.autoClosingDelete != null) {
    state.autoClosingDelete = options.autoClosingDelete;
    deps.input.setAutoClosingDelete(options.autoClosingDelete);
  }
  if (options.autoSurround != null) deps.input.setAutoSurround(options.autoSurround);
  if (options.autoIndent != null) deps.input.setAutoIndent(options.autoIndent);
  if (options.maxTokenizationLineLength != null) {
    deps.tokenization?.setLimits({ maxTokenizationLineLength: options.maxTokenizationLineLength });
  }
  if (options.bracketPairColorization !== undefined) deps.bracketColorizer?.setOptions(options.bracketPairColorization);
  if ('localize' in options) state.localize = options.localize;

  deps.notifyContributions(options);

  if (options.language) deps.setLanguageId(options.language);
  if (options.value != null) deps.setValue(options.value);
}

export function attachRootDomListeners(params: {
  root: HTMLDivElement;
  textarea: HTMLTextAreaElement;
  isDisposed: () => boolean;
  getContributions: () => Iterable<IEditorContribution>;
  dispatchKeybinding: (e: KeyboardEvent) => boolean | { matched: boolean; preventDefault: boolean };
  onOutsidePointerDown: () => void;
  shouldAllowParentWheel?: (dx: number, dy: number) => boolean;
  onWheelScroll: (dx: number, dy: number) => void;
  onWheelEnd: () => void;
}): () => void {
  let wheelEndTimer: number | undefined;

  const onRootKeyDown = (e: KeyboardEvent) => {
    if (params.isDisposed() || e.defaultPrevented) return;
    const active = document.activeElement;
    const inEditor = active === params.textarea || (active != null && params.root.contains(active));
    if (!inEditor) return;

    if (
      active &&
      active !== params.textarea &&
      active instanceof HTMLElement &&
      active.closest('input, textarea, select, [contenteditable="true"], [data-mono-focusable="true"]')
    ) {
      return;
    }

    for (const c of params.getContributions()) {
      if (c.onKeyDown?.(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        e.stopPropagation();
        return;
      }
    }
    const res = params.dispatchKeybinding(e);
    const matched = typeof res === 'boolean' ? res : res.matched;
    if (matched) {
      const shouldPrevent = typeof res === 'boolean' ? true : res.preventDefault;
      if (shouldPrevent) e.preventDefault();
      e.stopImmediatePropagation();
      e.stopPropagation();
    }
  };

  const onDocPointerDown = (e: PointerEvent) => {
    const target = e.target as Node | null;
    if (!target || params.root.contains(target)) return;
    if (target instanceof Element && target.closest('[data-mono-keep-focus="true"]')) return;
    params.onOutsidePointerDown();
  };

  const onWheel = (e: WheelEvent) => {
    const target = e.target as Node | null;
    if (target) {
      for (const c of params.getContributions()) {
        if (c.shouldAllowWheelTarget?.(target)) return;
      }
    }
    const scale = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 400 : 1;
    const dx = Math.max(-600, Math.min(600, e.deltaX * scale));
    const dy = Math.max(-600, Math.min(600, e.deltaY * scale));
    if (params.shouldAllowParentWheel?.(dx, dy)) return;
    e.preventDefault();
    params.onWheelScroll(dx, dy);
    if (wheelEndTimer !== undefined) window.clearTimeout(wheelEndTimer);
    wheelEndTimer = window.setTimeout(() => params.onWheelEnd(), 150);
  };

  window.addEventListener('keydown', onRootKeyDown, true);
  document.addEventListener('pointerdown', onDocPointerDown, true);
  params.root.addEventListener('wheel', onWheel, { passive: false });

  return () => {
    window.removeEventListener('keydown', onRootKeyDown, true);
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    params.root.removeEventListener('wheel', onWheel);
    if (wheelEndTimer !== undefined) window.clearTimeout(wheelEndTimer);
  };
}

export function jumpEditorToLocation(
  loc: Location,
  currentUriKey: string,
  setModel: (m: ReturnType<typeof getRegisteredStandaloneModel>) => void,
  setPosition: (pos: { lineNumber: number; column: number }) => void,
  revealPositionInCenter: (pos: { lineNumber: number; column: number }) => void,
  focus: () => void,
): void {
  const targetKey = loc.uri?.toString();
  if (targetKey && targetKey !== currentUriKey) {
    const targetModel = getRegisteredStandaloneModel(targetKey);
    if (targetModel) setModel(targetModel);
  }
  const pos = { lineNumber: loc.range.startLineNumber, column: loc.range.startColumn };
  setPosition(pos);
  revealPositionInCenter(pos);
  focus();
}

export function restoreModelViewState(params: {
  saved: SavedModelViewState | undefined;
  model: TextModel;
  folding: FoldingModel;
  view: ViewController;
  selection: SelectionState;
  clampPos: (ln: number, col: number) => { lineNumber: number; column: number };
}): void {
  if (params.saved) {
    params.folding.restoreCollapsedLines(params.saved.collapsedLines);
    params.view.projection.invalidate();
    params.selection.anchor = params.clampPos(params.saved.anchor.lineNumber, params.saved.anchor.column);
    params.selection.active = params.clampPos(params.saved.active.lineNumber, params.saved.active.column);
    params.view.scrollTop = params.saved.scrollTop;
    params.view.scrollLeft = params.saved.scrollLeft;
  } else {
    params.folding.unfoldAll();
    params.view.projection.invalidate();
    params.selection.setCaret(1, 1);
    params.view.scrollTop = 0;
    params.view.scrollLeft = 0;
  }
}

export function dispatchPointerInteraction(
  kind: PointerInteractKind,
  deps: {
    view: ViewController;
    input: InputController;
    selection: SelectionState;
    commands: CommandService;
    handleVis: HandleVisibility;
    contributions: Iterable<IEditorContribution>;
    pushStackElement: () => void;
    syncTextarea: () => void;
    emitCursorEvents: (src: string) => void;
    onScrollDelta: () => void;
  },
): void {
  if (kind === 'scroll') {
    deps.handleVis.onScrollStart();
    for (const c of deps.contributions) c.onPointerInteract?.('scroll');
    deps.onScrollDelta();
    return;
  }
  if (kind === 'scrollEnd') {
    deps.handleVis.onScrollEnd();
    for (const c of deps.contributions) c.onScrollEnd?.();
    return;
  }
  deps.pushStackElement();
  deps.handleVis.onUserInteract();
  deps.syncTextarea();
  if (kind === 'tap' || kind === 'handleTap') {
    deps.view.notifyCaretActivity('explicit');
    deps.input.focus();
  } else {
    deps.view.notifyCaretActivity('immediate');
  }
  deps.view.paint();
  if (kind === 'tap' || kind === 'handle' || kind === 'select') deps.emitCursorEvents('mouse');
  if (kind === 'handleTap' || kind === 'select') {
    deps.commands.setContext('editorHasSelection', !deps.selection.isEmpty);
  }
  for (const c of deps.contributions) c.onPointerInteract?.(kind);
}
