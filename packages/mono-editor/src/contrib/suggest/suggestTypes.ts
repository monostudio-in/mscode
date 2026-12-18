import type { WidgetBoxRect } from '../../browser/editor/editorTypes';
import type {
  AcceptSuggestionOnEnterMode,
  SnippetSuggestionsMode,
  SuggestInsertMode,
  SuggestPreviewMode,
  SuggestSelectionMode,
  TabCompletionMode,
  WordBasedSuggestionsMode,
} from '../../common/config/editorOptions';
import type { GhostTextItem, ModelLike } from '../../common/languages/providers/types';
import type { TextModel } from '../../common/model/TextModel';
import type { SuggestDocsMode, SuggestWidgetOptions } from './SuggestWidget';
import type { SuggestTraceReport } from './suggestTrace';

export type QuickSuggestionsOption =
  | boolean
  | {
      other?: boolean | 'on' | 'off';
      comments?: boolean | 'on' | 'off';
      strings?: boolean | 'on' | 'off';
    };

export interface SuggestControllerOptions {
  quickSuggestions?: QuickSuggestionsOption;
  quickSuggestionsDelay?: number;
  suggestOnTriggerCharacters?: boolean;
  suggestMode?: 'palette' | 'ghost';
  suggestDocs?: SuggestDocsMode;
  trace?: 'off' | 'verbose' | boolean;
  onTrace?: (report: SuggestTraceReport) => void;
  acceptSuggestionOnCommitCharacter?: boolean;
  acceptSuggestionOnEnter?: AcceptSuggestionOnEnterMode;
  suggestSelection?: SuggestSelectionMode;
  insertMode?: SuggestInsertMode;
  filterGraceful?: boolean;
  matchOnWordStartOnly?: boolean;
  localityBonus?: boolean;
  preview?: boolean;
  previewMode?: SuggestPreviewMode;
  showIcons?: boolean;
  showStatusBar?: boolean;
  wordBasedSuggestions?: WordBasedSuggestionsMode;
  snippetSuggestions?: SnippetSuggestionsMode;
  tabCompletion?: TabCompletionMode;
  kindVisibility?: Partial<Record<number, boolean>>;
  getTokenTypeAt?: (lineNumber: number, column: number) => string | null;
  getLanguageIdAtPosition?: (lineNumber: number, column: number) => string;
  getModelLike?: (effectiveLang?: string) => ModelLike;
  onVisibilityChange?: (visible: boolean, rect: WidgetBoxRect | null) => void;
  setGhostTexts?: (items: readonly GhostTextItem[]) => void;
  clearGhostTexts?: (owner?: string) => void;
  getGhostTexts?: (owner?: string) => readonly GhostTextItem[];
  onTabFallback?: () => void;
  beforeApply?: () => void;
  /** Executes an accepted item's `command` (completion item `command` → host command). */
  runCommand?: (id: string, args?: readonly unknown[]) => void;
}

export interface SuggestControllerState {
  quickSuggestions: QuickSuggestionsOption;
  quickSuggestionsDelay: number;
  suggestOnTriggerCharacters: boolean;
  suggestMode: 'palette' | 'ghost';
  traceMode: 'off' | 'verbose';
  onTrace?: (report: SuggestTraceReport) => void;
  acceptSuggestionOnCommitCharacter: boolean;
  acceptSuggestionOnEnter: AcceptSuggestionOnEnterMode;
  suggestSelection: SuggestSelectionMode;
  insertMode: SuggestInsertMode;
  filterGraceful: boolean;
  matchOnWordStartOnly: boolean;
  localityBonus: boolean;
  preview: boolean;
  previewMode: SuggestPreviewMode;
  wordBasedSuggestions: WordBasedSuggestionsMode;
  snippetSuggestions: SnippetSuggestionsMode;
  tabCompletion: TabCompletionMode;
  kindVisibility: Partial<Record<number, boolean>>;
  getTokenTypeAt?: (lineNumber: number, column: number) => string | null;
  getLanguageIdAtPosition?: (lineNumber: number, column: number) => string;
  getModelLike?: (effectiveLang?: string) => ModelLike;
  onVisibilityChange?: (visible: boolean, rect: WidgetBoxRect | null) => void;
  onTabFallback?: () => void;
  beforeApply?: () => void;
  runCommand?: (id: string, args?: readonly unknown[]) => void;
}

export function createDefaultSuggestState(): SuggestControllerState {
  return {
    quickSuggestions: true,
    quickSuggestionsDelay: 25,
    suggestOnTriggerCharacters: true,
    suggestMode: 'palette',
    traceMode: 'off',
    acceptSuggestionOnCommitCharacter: true,
    acceptSuggestionOnEnter: 'on',
    suggestSelection: 'first',
    insertMode: 'insert',
    filterGraceful: true,
    matchOnWordStartOnly: true,
    localityBonus: false,
    preview: false,
    previewMode: 'subwordSmart',
    wordBasedSuggestions: 'matchingDocuments',
    snippetSuggestions: 'inline',
    tabCompletion: 'off',
    kindVisibility: {},
  };
}

export function applySuggestOptionPatch(
  cfg: SuggestControllerState,
  opts: SuggestControllerOptions,
): { modeChanged: boolean; previewDisabled: boolean; widgetPatch: SuggestWidgetOptions | null } {
  const modeChanged = opts.suggestMode !== undefined && cfg.suggestMode !== opts.suggestMode;
  if (opts.quickSuggestions !== undefined) cfg.quickSuggestions = opts.quickSuggestions;
  if (opts.quickSuggestionsDelay !== undefined) cfg.quickSuggestionsDelay = Math.max(0, opts.quickSuggestionsDelay);
  if (opts.suggestOnTriggerCharacters !== undefined) cfg.suggestOnTriggerCharacters = opts.suggestOnTriggerCharacters;
  if (opts.suggestMode !== undefined) cfg.suggestMode = opts.suggestMode;
  if (opts.trace !== undefined) cfg.traceMode = opts.trace === 'verbose' || opts.trace === true ? 'verbose' : 'off';
  if (opts.onTrace !== undefined) cfg.onTrace = opts.onTrace;
  if (opts.acceptSuggestionOnCommitCharacter !== undefined) cfg.acceptSuggestionOnCommitCharacter = opts.acceptSuggestionOnCommitCharacter;
  if (opts.acceptSuggestionOnEnter !== undefined) cfg.acceptSuggestionOnEnter = opts.acceptSuggestionOnEnter;
  if (opts.suggestSelection !== undefined) cfg.suggestSelection = opts.suggestSelection;
  if (opts.insertMode !== undefined) cfg.insertMode = opts.insertMode;
  if (opts.filterGraceful !== undefined) cfg.filterGraceful = opts.filterGraceful;
  if (opts.matchOnWordStartOnly !== undefined) cfg.matchOnWordStartOnly = opts.matchOnWordStartOnly;
  if (opts.localityBonus !== undefined) cfg.localityBonus = opts.localityBonus;
  const previewDisabled = opts.preview === false;
  if (opts.preview !== undefined) cfg.preview = opts.preview;
  if (opts.previewMode !== undefined) cfg.previewMode = opts.previewMode;
  if (opts.wordBasedSuggestions !== undefined) cfg.wordBasedSuggestions = opts.wordBasedSuggestions;
  if (opts.snippetSuggestions !== undefined) cfg.snippetSuggestions = opts.snippetSuggestions;
  if (opts.tabCompletion !== undefined) cfg.tabCompletion = opts.tabCompletion;
  if (opts.kindVisibility !== undefined) cfg.kindVisibility = { ...cfg.kindVisibility, ...opts.kindVisibility };
  if (opts.getTokenTypeAt !== undefined) cfg.getTokenTypeAt = opts.getTokenTypeAt;
  if (opts.getLanguageIdAtPosition !== undefined) cfg.getLanguageIdAtPosition = opts.getLanguageIdAtPosition;
  if (opts.getModelLike !== undefined) cfg.getModelLike = opts.getModelLike;
  if (opts.onVisibilityChange !== undefined) cfg.onVisibilityChange = opts.onVisibilityChange;
  if (opts.onTabFallback !== undefined) cfg.onTabFallback = opts.onTabFallback;
  if (opts.beforeApply !== undefined) cfg.beforeApply = opts.beforeApply;
  if (opts.runCommand !== undefined) cfg.runCommand = opts.runCommand;

  const widgetPatch: SuggestWidgetOptions = {};
  if (opts.suggestDocs !== undefined) widgetPatch.docsMode = opts.suggestDocs;
  if (opts.showIcons !== undefined) widgetPatch.showIcons = opts.showIcons;
  if (opts.showStatusBar !== undefined) widgetPatch.showStatusBar = opts.showStatusBar;
  return {
    modeChanged,
    previewDisabled,
    widgetPatch: Object.keys(widgetPatch).length > 0 ? widgetPatch : null,
  };
}

export function createModelLikeAdapter(model: TextModel, lang: string): ModelLike {
  return {
    getValue: () => model.getValue(),
    getLineContent: (n: number) => model.getLineContent(n),
    getLineCount: () => model.getLineCount(),
    getOffsetAt: (l: number, c: number) => model.getOffsetAt(l, c),
    getPositionAt: (o: number) => model.getPositionAt(o),
    getLanguageId: () => lang,
    getVersionId: () => model.getVersionId(),
    getWordAtPosition: (p) => model.getWordAtPosition(p),
    getWordUntilPosition: (p) => model.getWordUntilPosition(p),
  };
}
