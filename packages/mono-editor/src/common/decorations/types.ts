import type { TrackedRangeStickiness } from '../core/enums';
import type { Uri } from '../core/uri';

/** Monaco-compatible decorations & markers (diagnostics). */

export interface IRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export type MarkerSeverity = 1 | 2 | 4 | 8; // Hint, Info, Warning, Error (Monaco values)

export const MarkerSeverity = {
  Hint: 1 as MarkerSeverity,
  Info: 2 as MarkerSeverity,
  Warning: 4 as MarkerSeverity,
  Error: 8 as MarkerSeverity,
};

/** Diagnostic display tags (matches Monaco MarkerTag). */
export const MarkerTag = {
  /** Unused / unreachable code — rendered dimmed. */
  Unnecessary: 1,
  /** Deprecated symbol — rendered with strikethrough. */
  Deprecated: 2,
} as const;
export type MarkerTag = (typeof MarkerTag)[keyof typeof MarkerTag];

export interface IMarkerData {
  severity: MarkerSeverity;
  message: string;
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
  source?: string;
  code?: string | { value: string; target?: string };
  tags?: MarkerTag[];
  relatedInformation?: unknown[];
  /** Preserved raw LSP Diagnostic payload for lossless `textDocument/codeAction` forwarding. */
  rawLspDiagnostic?: unknown;
}

export interface IMarker extends IMarkerData {
  owner: string;
  resource?: Uri | string;
}

export interface IModelDecorationOptions {
  /** CSS class name (used for class-based heuristics & styling) */
  className?: string | null;
  /** Underline / squiggle */
  inlineClassName?: string | null;
  isWholeLine?: boolean;
  hoverMessage?: string | { value: string } | Array<{ value: string }>;
  glyphMarginHoverMessage?: string | { value: string } | Array<{ value: string }>;
  overviewRuler?: { color: string; position?: number } | null;
  minimap?: { color: string; position?: number } | null;
  glyphMarginClassName?: string | null;
  /** Mono canvas: direct glyph margin dot/badge color (e.g. `#e51400` for breakpoints). */
  glyphMarginColor?: string;
  /** Mono canvas: optional single-char or icon symbol in glyph margin (e.g. `●`, `◆`, `▸`). */
  glyphMarginSymbol?: string;
  linesDecorationsClassName?: string | null;
  /** Mono canvas: semantic gutter diff bar kind */
  linesDecorationsKind?: 'added' | 'modified' | 'deleted';
  /** Mono canvas: direct gutter change bar color */
  linesDecorationsColor?: string;
  stickiness?: TrackedRangeStickiness;
  zIndex?: number;
  /** Mono canvas: explicit underline style */
  monoUnderline?: 'none' | 'squiggle' | 'solid' | 'dots';
  monoUnderlineColor?: string;
  monoBackgroundColor?: string;
  /** Mono canvas: optional trailing inline annotation rendered after end-of-line (e.g. Git Blame). */
  monoAfterText?: string;
  monoAfterColor?: string;
  /** Mono canvas: optional custom line number color / bold weight for highlighted lines. */
  monoLineNumberColor?: string;
  monoLineNumberBold?: boolean;
}

export interface IModelDeltaDecoration {
  range: IRange;
  options: IModelDecorationOptions;
}

export interface IModelDecoration {
  id: string;
  ownerId: number;
  range: IRange;
  options: IModelDecorationOptions;
}

export interface DecorationRenderItem {
  range: IRange;
  underline: 'none' | 'squiggle' | 'solid' | 'dots';
  color: string;
  background?: string;
  afterText?: string;
  afterColor?: string;
  isWholeLine?: boolean;
  isDiagnostic?: boolean;
  severity?: MarkerSeverity;
  tags?: MarkerTag[];
  glyphMarginColor?: string;
  glyphMarginSymbol?: string;
  glyphMarginClassName?: string | null;
  linesDecorationsClassName?: string | null;
  linesDecorationsKind?: 'added' | 'modified' | 'deleted';
  linesDecorationsColor?: string;
  lineNumberColor?: string;
  lineNumberBold?: boolean;
}

export interface IEditorDecorationsCollection {
  readonly length: number;
  set(newDecorations: readonly IModelDeltaDecoration[]): string[];
  append(newDecorations: readonly IModelDeltaDecoration[]): string[];
  clear(): void;
  getRange(index: number): IRange | null;
  getRanges(): IRange[];
  has(decoration: IModelDecoration): boolean;
}
