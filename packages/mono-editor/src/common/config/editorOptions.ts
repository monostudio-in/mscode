import type { BracketPairColorizationOptions } from '../brackets/bracketColorizerTypes';
import type { ColorDecoratorRules } from '../color/colorTypes';
import type { IMonoTextModel } from '../core/types';
import type { Uri } from '../core/uri';
import type {
  AutoClosingBehavior,
  AutoIndentBehavior,
  AutoSurroundBehavior,
} from '../languages/languageConfigurationTypes';
import type { TextModel } from '../model/TextModel';
import type { MonoStickyScrollOptions } from '../viewModel/StickyScroll';
import type { WordWrapMode, WrappingIndentMode } from '../viewModel/ViewLineProjection';
import type { MonoEditorTheme } from './themeTypes';

export const DEFAULT_MONO_FONT_FAMILY =
  "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace, 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji'";

export function withEmojiFontFallback(fontFamily: string): string {
  const f = (fontFamily || '').trim();
  if (!f) return DEFAULT_MONO_FONT_FAMILY;
  return /emoji/i.test(f)
    ? f
    : `${f}, 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji'`;
}

export function normalizeFontWeight(weight?: string | number): string {
  if (weight == null) return 'normal';
  const s = String(weight).trim().toLowerCase();
  if (!s || s === 'normal' || s === '400') return 'normal';
  if (s === 'bold' || s === '700') return 'bold';
  const num = Number(s);
  if (Number.isFinite(num) && num >= 100 && num <= 900) return String(Math.round(num / 100) * 100);
  return 'normal';
}

export function buildCanvasFont(
  fontSize: number,
  fontFamily: string,
  fontWeight?: string | number,
  italic?: boolean,
  bold?: boolean,
): string {
  const baseWeight = normalizeFontWeight(fontWeight);
  const weightToken = bold
    ? '600 '
    : baseWeight !== 'normal'
      ? `${baseWeight} `
      : '';
  const italicToken = italic ? 'italic ' : '';
  return `${italicToken}${weightToken}${fontSize}px ${withEmojiFontFallback(fontFamily)}`;
}

export type MonoLineNumbers =
  | 'on'
  | 'off'
  | 'relative'
  | 'interval'
  | ((lineNumber: number) => string);

export type RenderWhitespaceMode = 'none' | 'boundary' | 'selection' | 'trailing' | 'all';
export type RenderLineHighlightMode = 'none' | 'gutter' | 'line' | 'all';
export type LineHighlightStyleMode = 'background' | 'border';
export type CursorStyleMode =
  | 'line'
  | 'block'
  | 'underline'
  | 'line-thin'
  | 'block-outline'
  | 'underline-thin';
export type CursorBlinkingMode = 'blink' | 'smooth' | 'phase' | 'expand' | 'solid';
export type CursorSurroundingLinesStyleMode = 'default' | 'all';
export type CursorSmoothCaretAnimationMode = 'off' | 'explicit' | 'on';
export type MultiCursorModifierMode = 'ctrlCmd' | 'alt';
export type MultiCursorPasteMode = 'spread' | 'full';
export type AutoClosingDeleteMode = 'always' | 'auto' | 'never';
export type ShowFoldingControlsMode = 'always' | 'mouseover' | 'never';
export type BracketPairGuidesMode = boolean | 'active';
export type IndentSizeMode = 'tabSize' | number;
export type ReadOnlyMessageOption = string | { value: string };

// ── Gutter layout (CSS px): [ glyph margin | left pad | line numbers | pad | fold chevron | border ] ──
/** Space reserved on the far left for breakpoints / bookmarks when `glyphMargin` is true. */
export const GUTTER_GLYPH_MARGIN_WIDTH = 18;
/** Space left of the line numbers. */
export const GUTTER_LEFT_PAD = 6;
/** Numbers → right border when there is no fold column. */
export const GUTTER_NUMBER_PAD = 6;
/** Numbers → fold chevron column (kept tight so the chevron sits next to the numbers). */
export const GUTTER_NUMBER_PAD_FOLD = 4;
/** Width of the fold chevron column. */
export const GUTTER_FOLD_WIDTH = 14;

export interface RenderMetrics {
  fontFamily: string;
  fontSize: number;
  fontWeight?: string;
  lineHeight: number;
  gutterWidth: number;
  /** Reserved width on the left edge of the gutter for breakpoints/glyphs (0 when glyphMargin is off). */
  glyphMarginWidth?: number;
  /** Reserved width on the right edge of the gutter for fold chevrons (0 when folding is off). */
  foldGutterWidth?: number;
  /** Space between the right edge of the line numbers and the fold chevron area (default 6). */
  gutterNumberPad?: number;
  charWidth: number;
  paddingLeft: number;
  paddingTop: number;
}

/** Single source of truth for gutter width & metrics (shared by editor and renderer). */
export function computeGutterLayout(params: {
  lineNumbers: boolean;
  foldingEnabled: boolean;
  glyphMargin?: boolean;
  lineNumbersMinChars: number;
  lineCount: number;
  charWidth: number;
}): {
  gutterWidth: number;
  glyphMarginWidth: number;
  foldGutterWidth: number;
  gutterNumberPad: number;
} {
  const glyphMarginWidth = params.glyphMargin ? GUTTER_GLYPH_MARGIN_WIDTH : 0;
  const foldGutterWidth = params.lineNumbers && params.foldingEnabled ? GUTTER_FOLD_WIDTH : 0;
  const gutterNumberPad = foldGutterWidth > 0 ? GUTTER_NUMBER_PAD_FOLD : GUTTER_NUMBER_PAD;
  const digits = Math.max(params.lineNumbersMinChars, String(Math.max(1, params.lineCount)).length);
  const numbersWidth = params.lineNumbers
    ? Math.ceil(GUTTER_LEFT_PAD + digits * params.charWidth + gutterNumberPad) + foldGutterWidth
    : 0;
  const gutterWidth = glyphMarginWidth + numbersWidth;
  return { gutterWidth, glyphMarginWidth, foldGutterWidth, gutterNumberPad };
}

export interface OverlayScrollbarOptions {
  vertical?: 'auto' | 'visible' | 'hidden';
  horizontal?: 'auto' | 'visible' | 'hidden';
  hideVerticalOnScrollEnd?: boolean;
  hideHorizontalOnScrollEnd?: boolean;
  verticalScrollbarSize?: number;
  horizontalScrollbarSize?: number;
  verticalThumbHeight?: number;
  horizontalThumbWidth?: number;
  fadeDelayMs?: number;
  /** Hide vertical scrollbar when total document line count is strictly below this threshold (0 = always allow). */
  verticalMinLines?: number;
  /** Whether mouse wheel & vertical touch gestures are unconditionally captured by the editor (default: true). */
  alwaysConsumeMouseWheel?: boolean;
}

export interface MonoMinimapOptions {
  enabled?: boolean;
  side?: 'right' | 'left';
  width?: number;
  maxColumn?: number;
  showSlider?: 'always' | 'mouseover';
  renderCharacters?: boolean;
}

export interface MonoErrorLensOptions {
  enabled?: boolean;
  maxLength?: number;
}

export interface MonoMobileQuickKeysOptions {
  enabled?: boolean;
  /** Custom key definitions overriding default mobile coding bar. */
  keys?: readonly { label: string; insert?: string; command?: string }[];
}

export interface MonoContextMenuOptions {
  enabled?: boolean;
  type?: 'horizontal' | 'vertical';
  animation?: 'cascade' | 'smooth' | 'none';
  /** Where to mount the menu DOM node ('auto' portals to document.body when host is compact/clipped). */
  portal?: 'auto' | 'body' | 'host';
  horizontal?: {
    showIcons?: boolean;
    more?: {
      showIcons?: boolean;
      showShortcuts?: boolean;
      /** Back button inside the "More" overflow list: hidden (default), or pinned top / bottom. */
      backButton?: 'off' | 'top' | 'bottom';
    };
  };
  vertical?: {
    showIcons?: boolean;
    showShortcuts?: boolean;
  };
  maxHeight?: number;
  /** Re-show the selection/context menu automatically after scrolling stops (default: true). */
  restoreOnScrollEnd?: boolean;
}

export interface MonoTeardropHitboxPadding {
  /** Extra touch hit area on the left side of teardrops in CSS px (default: 10). */
  left?: number;
  /** Extra touch hit area below teardrops in CSS px (default: 12). */
  bottom?: number;
  /** Extra touch hit area on the right side of teardrops in CSS px (default: 10). */
  right?: number;
}

export interface MonoTeardropOptions {
  /** Hide teardrop handles while scrolling (default: false). Set true to hide them during scroll and show again when scrolling stops. */
  hideOnScroll?: boolean;
  /** Hide teardrop handles when the editor loses focus (default: false). */
  hideOnBlur?: boolean;
  /** Allow teardrop handles to paint outside the bottom canvas box with a transparent overhang (default: false). */
  allowOverflow?: boolean;
  /** Idle time in ms before teardrops fade to low opacity, or 'never' to disable fading (default: 10000). */
  idleFadeMs?: number | 'never';
  /** Idle time in ms with no cursor activity before teardrops hide, or 'never' to disable auto-hide (default: 20000). */
  idleHideMs?: number | 'never';
  /** Directional touch hitbox expansion around teardrops (left, bottom, right in CSS px). */
  hitboxPadding?: MonoTeardropHitboxPadding;
}

export type AcceptSuggestionOnEnterMode = 'on' | 'smart' | 'off';
export type SuggestSelectionMode = 'first' | 'recentlyUsed' | 'recentlyUsedByPrefix';
export type SuggestInsertMode = 'insert' | 'replace';
export type SuggestPreviewMode = 'prefix' | 'subword' | 'subwordSmart';
export type WordBasedSuggestionsMode = 'off' | 'currentDocument' | 'matchingDocuments' | 'allDocuments';
export type SnippetSuggestionsMode = 'top' | 'bottom' | 'inline' | 'none';
export type TabCompletionMode = 'on' | 'off' | 'onlySnippets';
export type LightbulbEnabledMode = 'off' | 'on' | 'onCode';
export type FoldingStrategy = 'auto' | 'syntax' | 'indentation';
export type DiagnosticUnderlineStyle =
  | 'squiggle-xs'
  | 'squiggle-sm'
  | 'squiggle'
  | 'solid'
  | 'double'
  | 'dashed'
  | 'highlight';

export interface MonoFoldingOptions {
  enabled?: boolean;
  strategy?: FoldingStrategy;
  maxLines?: number;
}

export interface MonoQuickNavOptions {
  gotoLine?: 'builtin' | 'external';
  gotoSymbol?: 'builtin' | 'external';
}

export type BreadcrumbPathMode = 'on' | 'off' | 'last';
export type BreadcrumbSymbolSortOrder = 'position' | 'name' | 'type';
export type BreadcrumbFolderClickBehavior = 'expand' | 'enter';

export interface MonoBreadcrumbsKindFilter {
  showFiles?: boolean;
  showModules?: boolean;
  showNamespaces?: boolean;
  showPackages?: boolean;
  showClasses?: boolean;
  showMethods?: boolean;
  showProperties?: boolean;
  showFields?: boolean;
  showConstructors?: boolean;
  showEnums?: boolean;
  showInterfaces?: boolean;
  showFunctions?: boolean;
  showVariables?: boolean;
  showConstants?: boolean;
  showStrings?: boolean;
  showNumbers?: boolean;
  showBooleans?: boolean;
  showArrays?: boolean;
  showObjects?: boolean;
  showKeys?: boolean;
  showNull?: boolean;
  showEnumMembers?: boolean;
  showStructs?: boolean;
  showEvents?: boolean;
  showOperators?: boolean;
  showTypeParameters?: boolean;
}

export interface MonoBreadcrumbsOptions extends MonoBreadcrumbsKindFilter {
  enabled?: boolean;
  filePath?: BreadcrumbPathMode;
  symbolPath?: BreadcrumbPathMode;
  icons?: boolean;
  symbolSortOrder?: BreadcrumbSymbolSortOrder;
  symbolPathSeparator?: string;
  /** Show right-aligned symbol kind/type detail text in the breadcrumb picker (default: false). */
  showSymbolDetails?: boolean;
  /** Behavior when tapping/clicking a folder row in the breadcrumb picker: 'expand' (inline tree, default) or 'enter' (drill-down). */
  folderClickBehavior?: BreadcrumbFolderClickBehavior;
}

export interface MonoSuggestOptions {
  docs?: 'off' | 'auto' | 'side' | 'below';
  mode?: 'palette' | 'ghost';
  insertMode?: SuggestInsertMode;
  filterGraceful?: boolean;
  localityBonus?: boolean;
  preview?: boolean;
  previewMode?: SuggestPreviewMode;
  showIcons?: boolean;
  showStatusBar?: boolean;
  matchOnWordStartOnly?: boolean;
  showMethods?: boolean;
  showFunctions?: boolean;
  showConstructors?: boolean;
  showFields?: boolean;
  showVariables?: boolean;
  showClasses?: boolean;
  showStructs?: boolean;
  showInterfaces?: boolean;
  showModules?: boolean;
  showProperties?: boolean;
  showEvents?: boolean;
  showOperators?: boolean;
  showUnits?: boolean;
  showValues?: boolean;
  showConstants?: boolean;
  showEnums?: boolean;
  showEnumMembers?: boolean;
  showKeywords?: boolean;
  showWords?: boolean;
  showColors?: boolean;
  showFiles?: boolean;
  showReferences?: boolean;
  showFolders?: boolean;
  showTypeParameters?: boolean;
  showSnippets?: boolean;
  showUsers?: boolean;
  showIssues?: boolean;
  trace?: 'off' | 'verbose' | boolean;
}

export interface MonoEditorOptions {
  value?: string;
  language?: string;
  readOnly?: boolean;
  readOnlyMessage?: ReadOnlyMessageOption;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: string | number;
  fontLigatures?: boolean | string;
  lineHeight?: number;
  tabSize?: number;
  indentSize?: IndentSizeMode;
  insertSpaces?: boolean;
  detectIndentation?: boolean;
  trimAutoWhitespace?: boolean;
  stickyTabStops?: boolean;
  useTabStops?: boolean;
  emptySelectionClipboard?: boolean;
  formatOnPaste?: boolean;
  formatOnType?: boolean;
  defaultFormatter?: string;
  lineNumbers?: MonoLineNumbers;
  lineNumbersMinChars?: number;
  glyphMargin?: boolean;
  renderWhitespace?: RenderWhitespaceMode;
  renderControlCharacters?: boolean;
  rulers?: readonly number[];
  renderLineHighlight?: RenderLineHighlightMode;
  lineHighlightStyle?: LineHighlightStyleMode;
  cursorStyle?: CursorStyleMode;
  cursorWidth?: number;
  cursorBlinking?: CursorBlinkingMode;
  cursorSurroundingLines?: number;
  cursorSurroundingLinesStyle?: CursorSurroundingLinesStyleMode;
  /** Number of margin lines to reveal inside the viewport edge when scrolling an out-of-viewport cursor into view (default 1). */
  cursorRevealLines?: number;
  cursorSmoothCaretAnimation?: CursorSmoothCaretAnimationMode;
  /** Hide cursor caret when editor loses focus (default: false; blurred cursor stays dimmed at 0.45 opacity). */
  hideCursorOnBlur?: boolean;
  multiCursorModifier?: MultiCursorModifierMode;
  multiCursorPaste?: MultiCursorPasteMode;
  multiCursorLimit?: number;
  linkedEditing?: boolean;
  codeLens?: boolean;
  codeLensFontSize?: number;
  codeLensFontFamily?: string;
  errorLens?: boolean | MonoErrorLensOptions;
  pinchZoom?: boolean;
  mobileQuickKeys?: boolean | MonoMobileQuickKeysOptions;
  ariaLabel?: string;
  accessibilitySupport?: 'auto' | 'on' | 'off';
  theme?: Partial<MonoEditorTheme>;
  overscan?: number;
  undoGroupIdleMs?: number;
  stickyScroll?: MonoStickyScrollOptions;
  bracketEnterIndent?: boolean;
  scrollBeyondLastLine?: boolean;
  /** Top and bottom internal canvas padding in CSS px (default `{ top: 4, bottom: 0 }`). */
  padding?: { top?: number; bottom?: number };
  quickSuggestions?:
    | boolean
    | {
        other?: boolean | 'on' | 'off';
        comments?: boolean | 'on' | 'off';
        strings?: boolean | 'on' | 'off';
      };
  quickSuggestionsDelay?: number;
  suggestOnTriggerCharacters?: boolean;
  acceptSuggestionOnCommitCharacter?: boolean;
  acceptSuggestionOnEnter?: AcceptSuggestionOnEnterMode;
  suggestSelection?: SuggestSelectionMode;
  suggestFontSize?: number;
  suggestLineHeight?: number;
  suggestMatchOnWordStartOnly?: boolean;
  wordBasedSuggestions?: WordBasedSuggestionsMode;
  snippetSuggestions?: SnippetSuggestionsMode;
  tabCompletion?: TabCompletionMode;
  suggest?: MonoSuggestOptions;
  signatureHelp?: {
    enabled?: boolean;
    trigger?: 'auto' | 'manual';
    cycle?: boolean;
  };
  autoClosingTags?: boolean;
  autoClosingBrackets?: AutoClosingBehavior;
  autoClosingQuotes?: AutoClosingBehavior;
  autoClosingDelete?: AutoClosingDeleteMode;
  autoSurround?: AutoSurroundBehavior;
  autoIndent?: AutoIndentBehavior;
  wordWrap?: WordWrapMode;
  wordWrapColumn?: number;
  wrappingIndent?: WrappingIndentMode;
  folding?: boolean | MonoFoldingOptions;
  foldingStrategy?: FoldingStrategy;
  foldingHighlight?: boolean;
  foldingImportsByDefault?: boolean;
  showFoldingControls?: ShowFoldingControlsMode;
  showUnused?: boolean;
  selectWholeUrl?: boolean;
  quickNav?: MonoQuickNavOptions;
  breadcrumbs?: MonoBreadcrumbsOptions;
  guides?: {
    indentation?: boolean;
    highlightActiveIndentation?: boolean;
    bracketPairs?: BracketPairGuidesMode;
    bracketPairsHorizontal?: BracketPairGuidesMode;
  };
  matchBrackets?: 'always' | 'near' | 'never';
  occurrencesHighlight?: boolean;
  scrollbar?: OverlayScrollbarOptions;
  dynamicCaretColor?: boolean;
  colorDecorators?: boolean;
  colorDecoratorsOpenOnHover?: boolean;
  colorDecoratorsRules?: ColorDecoratorRules;
  hover?: {
    enabled?: boolean;
    trigger?: 'click' | 'hover' | 'off';
    delay?: number;
    hidingDelay?: number;
    sticky?: boolean;
    above?: boolean;
    openOnMouseHover?: boolean;
  };
  diagnostics?: {
    popup?: 'hover' | 'click' | 'off';
    underlineStyle?: DiagnosticUnderlineStyle;
  };
  lightbulb?: {
    enabled?: LightbulbEnabledMode;
  };
  contextMenu?: MonoContextMenuOptions;
  teardrops?: MonoTeardropOptions;
  inlayHints?: {
    enabled?: boolean;
    fontSize?: number;
    fontFamily?: string;
    padding?: boolean;
    onClick?: 'placeCursor' | 'bubble' | 'none';
  };
  inlineSuggest?: {
    enabled?: boolean;
    debounceMs?: number;
    showToolbar?: 'always' | 'touch' | 'onHover' | 'never';
    italic?: boolean;
  };
  semanticHighlighting?: {
    enabled?: boolean;
  };
  links?: boolean;
  bracketPairColorization?: Partial<BracketPairColorizationOptions>;
  maxTokenizationLineLength?: number;
  minimap?: MonoMinimapOptions;
  model?: IMonoTextModel;
  /** Optional model URI (e.g. `Uri.file(filePath)`) when creating an editor without an external model. */
  uri?: string | Uri;
  /** Optional UI string localizer injected by the host application. */
  localize?: (message: string) => string;
  /** @internal Share an existing backing TextModel directly (used by embedded References Peek editor). */
  _sharedTextModel?: TextModel;
  /** @internal Compact nested peek editor mode (disables nested peek/minimap chrome). */
  _isPeekEditor?: boolean;
  /** @internal Restrict canvas row rendering to an inclusive model line range (used by LiveMarkdownEditor). */
  _visibleLineRange?: { startLineNumber: number; endLineNumber: number } | null;
}

export type EditorOptionKey = keyof MonoEditorOptions;

export function diffEditorOptions(patch: Partial<MonoEditorOptions>): Set<EditorOptionKey> {
  const changed = new Set<EditorOptionKey>();
  for (const k of Object.keys(patch) as EditorOptionKey[]) {
    if (patch[k] !== undefined) changed.add(k);
  }
  return changed;
}
