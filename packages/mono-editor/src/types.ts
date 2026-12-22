// packages/smart-name/src/types.ts
// Shared types for the independent smart-name analysis engine.

export type ReasonCode =
  | 'header-path'
  | 'header-path-leaf'
  | 'fence-title'
  | 'filename-line'
  | 'mandatory-class'
  | 'test-file'
  | 'special-file'
  | 'document-profile'
  | 'sfc-rule'
  | 'entry-point'
  | 'primary-symbol'
  | 'secondary-symbol'
  | 'markup-title'
  | 'topic-term'
  | 'repeated-symbol'
  | 'convention-match'
  | 'project-template'
  | 'spell-fixed'
  | 'fallback'
  | 'filename-input'
  | 'collision-variant'
  | 'provider';

export type ClassifyKind = 'filename' | 'content';

export type DocumentShape = 'wholeFence' | 'mixed' | 'prose';

export interface ClassifyResult {
  kind: ClassifyKind;
  reason:
    | 'filename-pattern'
    | 'known-filename'
    | 'newline'
    | 'coding-symbol'
    | 'keyword-statement'
    | 'prose-sentence'
    | 'empty';
}

export interface PreprocessResult {
  /** Normalized content ready to push into the created file (fences stripped when wholeFence). */
  pushContent: string;
  /** Bounded sample used for fast offline regex detection (head). */
  analysisSample: string;
  /** Tail sample (useful if top-level code or footer sits at the end). */
  tailSample: string;
  hasBinaryNull: boolean;
  wasFenced: boolean;
  documentShape: DocumentShape;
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
  /** Marks single-file components where interface/type/enum are not primary file names. */
  isSfc?: boolean;
  /** Marks document/markup formats where code blocks are secondary evidence. */
  isDocument?: boolean;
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
  hasStrongEvidence?: boolean;
}

export interface StructureMatch {
  langId: string;
  boost: number;
  suppress?: string[];
  detail: string;
  attrs?: Record<string, string | boolean>;
}

export type SymbolKind =
  | 'default-export'
  | 'component'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'function'
  | 'table';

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

export interface TopicTerm {
  term: string;
  display: string;
  count: number;
  score: number;
  share: number;
  isBigram?: boolean;
}

export interface ProjectTemplate {
  sampleSize: number;
  leadingAffix: { value: string; support: number; total: number } | null;
  numericPrefix: { padWidth: number; sep: string; nextNumber: number; support: number; total: number } | null;
  datePrefix: { sep: string; support: number; total: number } | null;
  trailingWord: { value: string; support: number; total: number } | null;
  dotSuffix: { value: string; support: number; total: number } | null;
  caseStyle: CaseStyle | null;
}

export interface RawCandidate {
  fileName: string;
  explicitName?: boolean;
  extOverride?: string;
  reasonCode: ReasonCode;
  weight: number;
  evidence: EvidenceItem[];
  fromHeaderOrFence?: boolean;
  /** Skip project-template leading affix / dot suffix mutations on entry/special/explicit names. */
  skipTemplateAffix?: boolean;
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
  topicTerms: TopicTerm[];
  siblings: string[];
  loadedDirEntries?: Record<string, Array<{ path: string; isDirectory: boolean }>>;
  targetDir?: string;
  workspacePath?: string | null;
  dominantCaseStyle: CaseStyle | null;
  template: ProjectTemplate | null;
  prefersSpecTests: boolean;
  knownExtensions: ReadonlySet<string>;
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
  topicTerms: TopicTerm[];
  template: ProjectTemplate | null;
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
