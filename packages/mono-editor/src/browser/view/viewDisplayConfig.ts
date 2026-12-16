import type {
  BracketPairGuidesMode,
  CursorBlinkingMode,
  CursorSmoothCaretAnimationMode,
  CursorStyleMode,
  CursorSurroundingLinesStyleMode,
  DiagnosticUnderlineStyle,
  LineHighlightStyleMode,
  MonoErrorLensOptions,
  MonoLineNumbers,
  RenderLineHighlightMode,
  RenderWhitespaceMode,
  ShowFoldingControlsMode,
} from '../../common/config/editorOptions';

export interface ViewDisplayPatch {
  lineNumbersMode?: MonoLineNumbers;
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
  cursorRevealLines?: number;
  cursorSmoothCaretAnimation?: CursorSmoothCaretAnimationMode;
  hideCursorOnBlur?: boolean;
  diagnosticUnderlineStyle?: DiagnosticUnderlineStyle;
  errorLens?: boolean | MonoErrorLensOptions;
  foldingHighlight?: boolean;
  showFoldingControls?: ShowFoldingControlsMode;
  showUnused?: boolean;
  wordWrapColumn?: number;
}

export interface ViewDisplayState {
  lineNumbersMode: MonoLineNumbers;
  glyphMargin: boolean;
  renderWhitespace: RenderWhitespaceMode;
  renderControlCharacters: boolean;
  rulers: readonly number[];
  renderLineHighlight: RenderLineHighlightMode;
  lineHighlightStyle: LineHighlightStyleMode;
  cursorStyle: CursorStyleMode;
  cursorWidth: number;
  cursorSurroundingLines: number;
  cursorSurroundingLinesStyle: CursorSurroundingLinesStyleMode;
  cursorRevealLines: number;
  diagnosticUnderlineStyle: DiagnosticUnderlineStyle;
  errorLens: MonoErrorLensOptions | null;
  foldingHighlight: boolean;
  showFoldingControls: ShowFoldingControlsMode;
  showUnused: boolean;
  wordWrapColumn: number;
  bracketPairGuides: { vertical: BracketPairGuidesMode; horizontal: BracketPairGuidesMode };
  gutterHovered: boolean;
}

export function createDefaultViewDisplayState(): ViewDisplayState {
  return {
    lineNumbersMode: 'on',
    glyphMargin: false,
    renderWhitespace: 'none',
    renderControlCharacters: true,
    rulers: [],
    renderLineHighlight: 'line',
    lineHighlightStyle: 'background',
    cursorStyle: 'line',
    cursorWidth: 2,
    cursorSurroundingLines: 0,
    cursorSurroundingLinesStyle: 'default',
    cursorRevealLines: 1,
    diagnosticUnderlineStyle: 'squiggle',
    errorLens: null,
    foldingHighlight: true,
    showFoldingControls: 'always',
    showUnused: true,
    wordWrapColumn: 80,
    bracketPairGuides: { vertical: false, horizontal: 'active' },
    gutterHovered: false,
  };
}
