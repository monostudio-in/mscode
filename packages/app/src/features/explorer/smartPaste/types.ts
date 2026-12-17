// src/features/explorer/smartPaste/types.ts

export type ReasonCode =
  | 'header-path'
  | 'header-path-leaf'
  | 'fence-title'
  | 'filename-line'
  | 'mandatory-class'
  | 'test-file'
  | 'special-file'
  | 'entry-point'
  | 'primary-symbol'
  | 'secondary-symbol'
  | 'markup-title'
  | 'repeated-symbol'
  | 'convention-match'
  | 'fallback'
  | 'filename-input'
  | 'collision-variant'
  | 'provider';

export type ClassifyKind = 'filename' | 'content';

export interface ClassifyResult {
  kind: ClassifyKind;
  reason: 'filename-pattern' | 'known-filename' | 'newline' | 'coding-symbol' | 'keyword-statement' | 'empty';
}

export interface PreprocessResult {
  /** Normalized content ready to push into the created file (fences stripped when fenced). */
  pushContent: string;
  /** Bounded sample used for fast offline regex detection (head + tail). */
  analysisSample: string;
  /** Tail sample (useful if top-level code or footer sits at the end). */
  tailSample: string;
  hasBinaryNull: boolean;
  wasFenced: boolean;
  fenceCount: number;
  fenceLangHint: string | null;
  fenceFilenameHint: string | null;
  filenameLineHint: string | null;
}

export interface EvidenceItem {
  reasonCode: ReasonCode;
  weight: number;
  detail?: string;
}

export type CaseStyle = 'pascal' | 'camel' | 'snake' | 'kebab' | 'lower' | 'raw';

export interface NamingConvention {
  defaultStyle: CaseStyle;
  classStyle?: CaseStyle;
  functionStyle?: CaseStyle;
}

export interface EntryRule {
  pattern: RegExp;
  fileName: string;
  altFileNames?: string[];
}

export interface TestRule {
  detectPattern: RegExp;
  subjectImportPattern?: RegExp;
  defPattern?: RegExp;
  formatTestName: (subject: string, ext: string, useSpec?: boolean) => string;
}

export interface LanguageProfile {
  id: string;
  /** Preferred default extension including leading dot (empty string for extensionless e.g. Dockerfile). */
  defaultExt: string;
  /** Fallback file stem when no symbols or titles are discovered. */
  fallbackBase: string;
  /** Additional regex hints strongly indicating this language. */
  strong: Array<[RegExp, number]>;
  /** Secondary hints contributing weaker evidence. */
  weak: Array<[RegExp, number]>;
  /** Patterns indicating another language (reduces score). */
  negative?: Array<[RegExp, number]>;
  /** Related mutually competing languages. */
  exclusiveWith?: string[];
  shebang?: RegExp[];
  modelines?: RegExp[];
  customValidator?: (trimmedSample: string) => number;
  conventions: NamingConvention;
  mandatoryClassFilename?: boolean;
  prefersHeaderLeafFirst?: boolean;
  entry?: EntryRule;
  test?: TestRule;
}

export interface DetectedLanguage {
  id: string;
  ext: string;
  score: number;
  confidence: number;
  evidence: string[];
}

export type SymbolKind = 'default-export' | 'component' | 'class' | 'function' | 'table';

export interface ExtractedSymbol {
  kind: SymbolKind;
  name: string;
  exported: boolean;
  line: number;
  refCount: number;
}

export interface ExtractedSymbolsResult {
  primary: ExtractedSymbol | null;
  all: ExtractedSymbol[];
  repeatedFallback: Array<{ name: string; count: number }>;
  importsExcluded: string[];
}

export interface RawCandidate {
  /** Base file path/name with or without extension (can be relative path like `src/foo.ts`). */
  fileName: string;
  /** Whether fileName already specifies an explicit extension or extensionless filename. */
  explicitName?: boolean;
  extOverride?: string;
  reasonCode: ReasonCode;
  weight: number;
  evidence: EvidenceItem[];
  fromHeaderOrFence?: boolean;
}

export interface RankedCandidate {
  name: string;
  reasonCode: ReasonCode;
  score: number;
  exists: boolean;
  evidence: EvidenceItem[];
}

export interface RuleContext {
  preprocess: PreprocessResult;
  language: DetectedLanguage | null;
  topLanguages: DetectedLanguage[];
  symbols: ExtractedSymbolsResult;
  siblings: string[];
  loadedDirEntries?: Record<string, Array<{ path: string; isDirectory: boolean }>>;
  targetDir?: string;
  dominantCaseStyle: CaseStyle | null;
  prefersSpecTests: boolean;
}

export interface NamingRule {
  id: string;
  applies: (ctx: RuleContext) => boolean;
  produce: (ctx: RuleContext) => RawCandidate[];
}

export interface SmartPasteContext {
  targetDir?: string;
  workspacePath?: string | null;
  siblings?: string[];
  loadedDirEntries?: Record<string, Array<{ path: string; isDirectory: boolean }>>;
}

export interface SmartPasteAnalysis {
  classification: ClassifyResult;
  preprocess: PreprocessResult;
  pushable: boolean;
  isBinary: boolean;
  contentToPush: string;
  language: DetectedLanguage | null;
  topLanguages: DetectedLanguage[];
  symbols: ExtractedSymbolsResult;
  candidates: RankedCandidate[];
  autoFillName: string | null;
  reasonCodes: ReasonCode[];
}

export interface NameSuggestionProvider {
  id: string;
  label: string;
  priority: number;
  timeoutMs: number;
  suggest: (ctx: {
    sample: string;
    lang?: string;
    siblings: string[];
  }) => Promise<RawCandidate[]>;
}
