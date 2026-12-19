// packages/app/src/features/lsp/workers/webLspEngine.ts
//
// Full JSON-RPC 2.0 HTML + CSS / SCSS / Less Language Server powered by
// Microsoft's official `vscode-css-languageservice`, `vscode-html-languageservice`,
// `vscode-emmet-helper`, and MS Code's `HtmlSelectorIndex`.
//
// Runs inside a Web Worker in Browser & Android AND directly in Node for tests.

import {
  getCSSLanguageService,
  getSCSSLanguageService,
  getLESSLanguageService,
  newCSSDataProvider,
  FileType,
  type LanguageService as CssLanguageService,
  type LanguageSettings as CssLanguageSettings,
  type Stylesheet,
  type DocumentContext,
  type FileSystemProvider,
  type CSSDataV1,
  type CSSFormatConfiguration,
  type Position,
  type Range,
  type CompletionItem,
  type CompletionList,
  type Diagnostic,
  type DocumentSymbol,
  type FoldingRange,
  type Hover,
  type Location,
  type DocumentHighlight,
  type DocumentLink,
  type ColorInformation,
  type ColorPresentation,
  type SelectionRange,
  type TextEdit,
  type WorkspaceEdit,
  type CodeAction,
} from 'vscode-css-languageservice';
import {
  getLanguageService as getHTMLLanguageService,
  TokenType as HtmlTokenType,
  type LanguageService as HtmlLanguageService,
  type HTMLDocument,
} from 'vscode-html-languageservice';
import { doComplete as doEmmetComplete } from 'vscode-emmet-helper';
import { TextDocument } from 'vscode-languageserver-textdocument';
import {
  detectHtmlClassIdAttrContext,
  detectSelectorContextAt,
  extractVueTemplateAsHtml,
  HtmlSelectorIndex,
} from './htmlSelectorIndex';

export interface JsonRpcMessage {
  jsonrpc?: '2.0';
  id?: number | string;
  method?: string;
  params?: any;
  result?: any;
  error?: { code: number; message: string; data?: any };
}

type CssLang = 'css' | 'scss' | 'less';
type WebLang = 'html' | CssLang;

interface OpenDoc {
  uri: string;
  path: string;
  languageId: WebLang;
  version: number;
  text: string;
  doc: TextDocument;
}

interface EmbeddedStyleRegion {
  kind: 'style-tag' | 'inline-style';
  languageId: CssLang;
  /** Offset in parent HTML document where CSS content starts */
  startOffset: number;
  /** Offset in parent HTML document where CSS content ends */
  endOffset: number;
  /** For inline styles: exact line/col of startOffset in HTML */
  startLine: number;
  startChar: number;
  rawCss: string;
}

interface EmbeddedCssContext {
  region: EmbeddedStyleRegion;
  virtualDoc: TextDocument;
  stylesheet: Stylesheet;
  cssService: CssLanguageService;
  /** Translate a position from the HTML doc into the virtual CSS doc */
  toVirtualPos: (htmlPos: Position) => Position;
  /** Translate a range from the virtual CSS doc back to the HTML doc */
  toHtmlRange: (virtualRange: Range) => Range;
  /** Translate a position from the virtual CSS doc back to the HTML doc */
  toHtmlPos: (virtualPos: Position) => Position;
}

const INLINE_WRAPPER_PREFIX = '_mscode_inline_ { ';
const INLINE_WRAPPER_SUFFIX = ' }';

const CSS_LINT_KEYS = [
  'compatibleVendorPrefixes',
  'vendorPrefix',
  'duplicateProperties',
  'emptyRules',
  'importStatement',
  'boxModel',
  'universalSelector',
  'zeroUnits',
  'fontFaceProperties',
  'hexColorLength',
  'argumentsInColorFunction',
  'unknownProperties',
  'validProperties',
  'ieHack',
  'unknownVendorSpecificProperties',
  'propertyIgnoredDueToDisplay',
  'important',
  'float',
  'idSelector',
  'unknownAtRules',
] as const;

const STANDARD_PREFIX_RE = /^-(?:webkit|moz|ms|o)-([a-z-]+)$/i;

const EMMET_CONFIG: Parameters<typeof doEmmetComplete>[3] = {
  showExpandedAbbreviation: 'always',
  showAbbreviationSuggestions: true,
  syntaxProfiles: {},
  variables: {},
  preferences: {},
};

const CSS_SNIPPETS_TOP_LEVEL: Array<{
  label: string;
  detail: string;
  insertText: string;
  documentation: string;
  filterText?: string;
}> = [
  {
    label: '@media',
    detail: 'Media query block',
    insertText: '@media (${1:max-width: 768px}) {\n\t$0\n}',
    documentation: 'Define responsive CSS rules for a media condition.',
  },
  {
    label: '@keyframes',
    detail: 'Keyframes animation block',
    insertText: '@keyframes ${1:animationName} {\n\t0% {\n\t\t$2\n\t}\n\t100% {\n\t\t$0\n\t}\n}',
    documentation: 'Define steps in a CSS animation sequence.',
  },
  {
    label: '@font-face',
    detail: 'Custom web font block',
    insertText: "@font-face {\n\tfont-family: '${1:MyFont}';\n\tsrc: url('${2:font.woff2}') format('woff2');\n\tfont-weight: ${3:400};\n\tfont-style: ${4:normal};\n\tfont-display: swap;\n}$0",
    documentation: 'Load a custom font family.',
  },
  {
    label: '@supports',
    detail: 'Feature query block',
    insertText: '@supports (${1:display: grid}) {\n\t$0\n}',
    documentation: 'Apply CSS rules conditionally if the browser supports a feature.',
  },
  {
    label: '@container',
    detail: 'Container query block',
    insertText: '@container (${1:min-width: 400px}) {\n\t$0\n}',
    documentation: 'Apply styles based on the size of a containment context.',
  },
  {
    label: '@import',
    detail: 'Import stylesheet',
    insertText: "@import url('${1:./styles.css}');$0",
    documentation: 'Import style rules from another stylesheet.',
  },
];

function normalizePath(uriOrPath: string): string {
  if (!uriOrPath) return '/untitled.css';
  let p = uriOrPath.replace(/^file:\/\//i, '');
  try {
    p = decodeURIComponent(p);
  } catch {
    /* keep raw */
  }
  p = p.replace(/\\/g, '/');
  if (!p.startsWith('/')) p = '/' + p;
  const parts = p.split('/');
  const out: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return '/' + out.join('/');
}

function pathToUri(path: string): string {
  if (path.startsWith('file://')) return path;
  const clean = normalizePath(path);
  return 'file://' + clean.split('/').map((s) => (s ? encodeURIComponent(s) : '')).join('/');
}

function dirname(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx > 0 ? p.slice(0, idx) : '/';
}

function basename(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx >= 0 ? p.slice(idx + 1) : p;
}

function inferLangFromPath(p: string, fallback?: string): WebLang {
  const lower = p.toLowerCase();
  if (/\.(?:html?|xhtml|shtml)$/.test(lower)) return 'html';
  if (lower.endsWith('.scss')) return 'scss';
  if (lower.endsWith('.less')) return 'less';
  if (lower.endsWith('.css')) return 'css';
  if (fallback === 'html' || fallback === 'css' || fallback === 'scss' || fallback === 'less') {
    return fallback;
  }
  return 'html';
}

function isCssLang(lang: string): lang is CssLang {
  return lang === 'css' || lang === 'scss' || lang === 'less';
}

function isHtmlPath(p: string): boolean {
  return /\.(?:html?|xhtml|shtml)$/i.test(p);
}

function isVuePath(p: string): boolean {
  return /\.vue$/i.test(p);
}

/**
 * Create a whitespace-masked copy of an HTML document keeping ONLY `<style>` blocks
 * of a given CSS dialect (`css` | `scss` | `less`) at their EXACT byte/line/col positions.
 */
function buildMaskedStylesDocument(
  htmlText: string,
  regions: EmbeddedStyleRegion[],
  targetLang: CssLang,
): string {
  const chars = new Array<string>(htmlText.length);
  for (let i = 0; i < htmlText.length; i++) {
    const c = htmlText.charCodeAt(i);
    chars[i] = c === 10 ? '\n' : c === 13 ? '\r' : ' ';
  }
  for (const r of regions) {
    if (r.kind !== 'style-tag' || r.languageId !== targetLang) continue;
    for (let i = r.startOffset; i < r.endOffset && i < htmlText.length; i++) {
      chars[i] = htmlText[i];
    }
  }
  return chars.join('');
}

/**
 * Check if `offset` in CSS/SCSS/Less text is inside a declaration block `{ ... }`
 * (so CSS Emmet & `!important` make sense there, and top-level `@media` snippets don't hijack values).
 */
function inspectCssOffset(
  cssText: string,
  offset: number,
  languageId: CssLang,
): {
  braceDepth: number;
  inComment: boolean;
  inString: boolean;
  inParen: boolean;
  afterColonInDecl: boolean;
  inAtRule: boolean;
  stmtTrimmed: string;
} {
  const end = Math.max(0, Math.min(offset, cssText.length));
  let inBlockComment = false;
  let inLineComment = false;
  let quote = '';
  let parenDepth = 0;
  let braceDepth = 0;
  let lastDelimiter = 0;

  for (let i = 0; i < end; i++) {
    const ch = cssText[i];
    const next = cssText[i + 1] ?? '';

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if ((languageId === 'scss' || languageId === 'less') && ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      lastDelimiter = i + 1;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      lastDelimiter = i + 1;
      continue;
    }
    if (ch === ';') {
      lastDelimiter = i + 1;
    }
  }

  const stmtTrimmed = cssText.slice(lastDelimiter, end).trimStart();
  const afterColonInDecl = braceDepth > 0 && /^[A-Za-z_-][\w-]*\s*:/.test(stmtTrimmed);
  const inAtRule = stmtTrimmed.startsWith('@');

  return {
    braceDepth,
    inComment: inBlockComment || inLineComment,
    inString: Boolean(quote),
    inParen: parenDepth > 0,
    afterColonInDecl,
    inAtRule,
    stmtTrimmed,
  };
}

function offsetToPos(doc: TextDocument, offset: number): Position {
  return doc.positionAt(Math.max(0, Math.min(offset, doc.getText().length)));
}

function rangeContainsPos(range: Range, pos: Position): boolean {
  if (pos.line < range.start.line || pos.line > range.end.line) return false;
  if (pos.line === range.start.line && pos.character < range.start.character) return false;
  if (pos.line === range.end.line && pos.character > range.end.character) return false;
  return true;
}

function rangeIntersects(a: Range, b: Range): boolean {
  if (a.end.line < b.start.line || b.end.line < a.start.line) return false;
  if (a.end.line === b.start.line && a.end.character < b.start.character) return false;
  if (b.end.line === a.start.line && b.end.character < a.start.character) return false;
  return true;
}

function cssSelectorTokenAt(lineText: string, character: number): { kind: 'class' | 'id'; name: string } | null {
  if (!lineText) return null;
  let start = Math.min(character, lineText.length);
  let end = start;
  while (start > 0 && /[A-Za-z0-9_-]/.test(lineText[start - 1])) start--;
  while (end < lineText.length && /[A-Za-z0-9_-]/.test(lineText[end])) end++;
  if (start === 0 || end <= start) return null;
  const sigil = lineText[start - 1];
  if (sigil !== '.' && sigil !== '#') return null;
  // Don't match hex color values like `color: #fff`
  const beforeSigil = lineText.slice(0, start - 1);
  if (sigil === '#' && /:\s*[^;{]*$/.test(beforeSigil)) return null;
  const name = lineText.slice(start, end);
  if (!name) return null;
  return { kind: sigil === '.' ? 'class' : 'id', name };
}

export interface WebLspEngineOptions {
  send: (msg: JsonRpcMessage) => void;
}

export class WebLspEngine {
  private readonly send: (msg: JsonRpcMessage) => void;
  private rootPath = '/workspace';

  private readonly openDocs = new Map<string, OpenDoc>();
  private readonly workspaceFiles = new Map<string, string>();
  private readonly workspacePaths = new Set<string>();
  private readonly htmlSelectorIndex = new HtmlSelectorIndex();

  private readonly cssService: CssLanguageService;
  private readonly scssService: CssLanguageService;
  private readonly lessService: CssLanguageService;
  private readonly htmlService: HtmlLanguageService;

  private rawConfig: Record<string, any> = {};
  private cssCustomDataLoadedKey = '';

  constructor(options: WebLspEngineOptions) {
    this.send = options.send;
    const fileSystemProvider = this.createFileSystemProvider();
    this.cssService = getCSSLanguageService({ fileSystemProvider });
    this.scssService = getSCSSLanguageService({ fileSystemProvider });
    this.lessService = getLESSLanguageService({ fileSystemProvider });
    this.htmlService = getHTMLLanguageService({ fileSystemProvider });
    this.applyConfiguration({});
  }

  // ─── Virtual FileSystem for path completion (`url()`, `@import`, `href`, `src`) ─

  private createFileSystemProvider(): FileSystemProvider {
    const self = this;
    return {
      async stat(uri: string) {
        const p = normalizePath(uri);
        if (self.openDocs.has(p) || self.workspaceFiles.has(p) || self.workspacePaths.has(p)) {
          const text = self.openDocs.get(p)?.text ?? self.workspaceFiles.get(p) ?? '';
          return { type: FileType.File, ctime: 0, mtime: 0, size: text.length };
        }
        // Check if `p` is a directory prefix of any known file
        const prefix = p === '/' ? '/' : p + '/';
        for (const known of self.allKnownPaths()) {
          if (known.startsWith(prefix)) {
            return { type: FileType.Directory, ctime: 0, mtime: 0, size: 0 };
          }
        }
        return { type: FileType.Unknown, ctime: 0, mtime: 0, size: -1 };
      },
      async readDirectory(uri: string) {
        const dir = normalizePath(uri);
        const prefix = dir === '/' ? '/' : dir + '/';
        const entries = new Map<string, FileType>();
        for (const p of self.allKnownPaths()) {
          if (!p.startsWith(prefix)) continue;
          const rest = p.slice(prefix.length);
          if (!rest) continue;
          const slashIdx = rest.indexOf('/');
          if (slashIdx === -1) {
            entries.set(rest, FileType.File);
          } else {
            const subDir = rest.slice(0, slashIdx);
            if (!entries.has(subDir)) entries.set(subDir, FileType.Directory);
          }
        }
        return Array.from(entries.entries());
      },
    };
  }

  private allKnownPaths(): Set<string> {
    const all = new Set<string>();
    for (const p of this.workspacePaths) all.add(p);
    for (const p of this.workspaceFiles.keys()) all.add(p);
    for (const p of this.openDocs.keys()) all.add(p);
    return all;
  }

  private createDocumentContext(docUri: string): DocumentContext {
    const docPath = normalizePath(docUri);
    const rootPath = this.rootPath;
    return {
      resolveReference(ref: string, baseUri: string): string | undefined {
        if (!ref || /^(?:https?:|data:|\/\/|mailto:|javascript:|#)/i.test(ref)) {
          return undefined;
        }
        const cleanRef = ref.split(/[?#]/)[0];
        if (!cleanRef) return undefined;
        const trailingSlash = cleanRef.endsWith('/') ? '/' : '';
        if (cleanRef.startsWith('/')) {
          const uri = pathToUri(`${rootPath}${cleanRef}`);
          return trailingSlash && !uri.endsWith('/') ? `${uri}/` : uri;
        }
        const baseDir = dirname(normalizePath(baseUri || docPath));
        const uri = pathToUri(`${baseDir}/${cleanRef}`);
        return trailingSlash && !uri.endsWith('/') ? `${uri}/` : uri;
      },
    };
  }

  private getCssService(lang: CssLang): CssLanguageService {
    if (lang === 'scss') return this.scssService;
    if (lang === 'less') return this.lessService;
    return this.cssService;
  }

  // ─── Settings & Custom Data ──────────────────────────────────────────────────

  private getSetting(key: string, fallback?: any): any {
    const cfg = this.rawConfig;
    if (cfg[key] !== undefined && cfg[key] !== null) return cfg[key];
    // Support nested lookup e.g. cfg.css?.lint?.emptyRules
    const parts = key.split('.');
    let cur: any = cfg;
    for (const part of parts) {
      if (cur && typeof cur === 'object' && part in cur) {
        cur = cur[part];
      } else {
        cur = undefined;
        break;
      }
    }
    return cur !== undefined && cur !== null ? cur : fallback;
  }

  private buildCssLanguageSettings(lang: CssLang): CssLanguageSettings {
    const validate =
      this.getSetting(`${lang}.validate`, undefined) ??
      this.getSetting('css.validate', true);

    const lint: Record<string, any> = {};
    for (const rule of CSS_LINT_KEYS) {
      const val =
        this.getSetting(`${lang}.lint.${rule}`, undefined) ??
        this.getSetting(`css.lint.${rule}`, undefined);
      if (val !== undefined) {
        lint[rule] = val;
      }
    }

    const triggerPropertyValueCompletion =
      this.getSetting(`${lang}.completion.triggerPropertyValueCompletion`, undefined) ??
      this.getSetting('css.completion.triggerPropertyValueCompletion', true);

    const completePropertyWithSemicolon =
      this.getSetting(`${lang}.completion.completePropertyWithSemicolon`, undefined) ??
      this.getSetting('css.completion.completePropertyWithSemicolon', true);

    const hoverDocumentation =
      this.getSetting(`${lang}.hover.documentation`, undefined) ??
      this.getSetting('css.hover.documentation', true);

    const hoverReferences =
      this.getSetting(`${lang}.hover.references`, undefined) ??
      this.getSetting('css.hover.references', true);

    const importAliases =
      this.getSetting(`${lang}.importAliases`, undefined) ??
      this.getSetting('css.importAliases', undefined);

    return {
      validate: validate !== false,
      lint,
      completion: {
        triggerPropertyValueCompletion: triggerPropertyValueCompletion !== false,
        completePropertyWithSemicolon: completePropertyWithSemicolon !== false,
      },
      hover: {
        documentation: hoverDocumentation !== false,
        references: hoverReferences !== false,
      },
      ...(importAliases && typeof importAliases === 'object' ? { importAliases } : {}),
    };
  }

  private buildCssFormatConfig(lang: CssLang, lspOptions?: any): CSSFormatConfiguration {
    const getFmt = (key: string, fallback: any) =>
      this.getSetting(`${lang}.format.${key}`, undefined) ??
      this.getSetting(`css.format.${key}`, fallback);

    return {
      tabSize: lspOptions?.tabSize ?? this.getSetting('editor.tabSize', 2),
      insertSpaces: lspOptions?.insertSpaces ?? this.getSetting('editor.insertSpaces', true),
      newlineBetweenSelectors: getFmt('newlineBetweenSelectors', true),
      newlineBetweenRules: getFmt('newlineBetweenRules', true),
      spaceAroundSelectorSeparator: getFmt('spaceAroundSelectorSeparator', false),
      braceStyle: getFmt('braceStyle', 'collapse'),
      preserveNewLines: getFmt('preserveNewLines', true),
      maxPreserveNewLines: getFmt('maxPreserveNewLines', 2),
    };
  }

  private reloadCustomData(): void {
    const rawCustomData =
      this.getSetting('css.customData', undefined) ??
      this.getSetting('scss.customData', undefined) ??
      this.getSetting('less.customData', undefined);

    const entries: any[] = Array.isArray(rawCustomData) ? rawCustomData : [];
    const customProviders = [];
    const fingerprintParts: string[] = [];

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      let parsed: CSSDataV1 | null = null;
      if (typeof entry === 'string' && entry.trim()) {
        const candidatePath = entry.startsWith('/')
          ? normalizePath(entry)
          : normalizePath(`${this.rootPath}/${entry}`);
        const content =
          this.openDocs.get(candidatePath)?.text ??
          this.workspaceFiles.get(candidatePath);
        if (content) {
          fingerprintParts.push(`${candidatePath}:${content.length}`);
          try {
            parsed = JSON.parse(content) as CSSDataV1;
          } catch {
            /* ignore malformed customData json */
          }
        }
      } else if (entry && typeof entry === 'object') {
        parsed = entry as CSSDataV1;
        fingerprintParts.push(`inline:${i}:${JSON.stringify(entry).length}`);
      }
      if (parsed && typeof parsed === 'object') {
        customProviders.push(newCSSDataProvider(parsed));
      }
    }

    const nextKey = fingerprintParts.join('|');
    if (nextKey === this.cssCustomDataLoadedKey && this.cssCustomDataLoadedKey !== '') {
      return;
    }
    this.cssCustomDataLoadedKey = nextKey;

    this.cssService.setDataProviders(true, customProviders);
    this.scssService.setDataProviders(true, customProviders);
    this.lessService.setDataProviders(true, customProviders);
  }

  private applyConfiguration(incoming: Record<string, any>): void {
    if (incoming && typeof incoming === 'object') {
      this.rawConfig = { ...this.rawConfig, ...incoming };
    }
    this.cssService.configure(this.buildCssLanguageSettings('css'));
    this.scssService.configure(this.buildCssLanguageSettings('scss'));
    this.lessService.configure(this.buildCssLanguageSettings('less'));
    this.reloadCustomData();
  }

  // ─── Embedded CSS Extraction in HTML ─────────────────────────────────────────

  private extractEmbeddedStyleRegions(doc: TextDocument): EmbeddedStyleRegion[] {
    const text = doc.getText();
    const regions: EmbeddedStyleRegion[] = [];
    const scanner = this.htmlService.createScanner(text);

    let token = scanner.scan();
    let currentTag = '';
    let lastAttrName = '';
    let styleLang: CssLang = 'css';

    while (token !== HtmlTokenType.EOS) {
      if (token === HtmlTokenType.StartTagOpen) {
        currentTag = '';
        lastAttrName = '';
        styleLang = 'css';
      } else if (token === HtmlTokenType.StartTag) {
        currentTag = scanner.getTokenText().toLowerCase();
      } else if (token === HtmlTokenType.AttributeName) {
        lastAttrName = scanner.getTokenText().toLowerCase();
      } else if (token === HtmlTokenType.AttributeValue) {
        const raw = scanner.getTokenText();
        const unquoted =
          (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
            ? raw.slice(1, -1)
            : raw;

        if (currentTag === 'style' && (lastAttrName === 'lang' || lastAttrName === 'type')) {
          const low = unquoted.toLowerCase();
          if (low.includes('scss')) styleLang = 'scss';
          else if (low.includes('less')) styleLang = 'less';
        }

        // Inline `style="..."` attribute
        if (lastAttrName === 'style' && raw.length >= 2 && (raw[0] === '"' || raw[0] === "'")) {
          const valStart = scanner.getTokenOffset() + 1;
          const valEnd = scanner.getTokenEnd() - 1;
          if (valEnd >= valStart) {
            const pos = doc.positionAt(valStart);
            regions.push({
              kind: 'inline-style',
              languageId: 'css',
              startOffset: valStart,
              endOffset: valEnd,
              startLine: pos.line,
              startChar: pos.character,
              rawCss: text.slice(valStart, valEnd),
            });
          }
        }
      } else if (token === HtmlTokenType.Styles) {
        const startOffset = scanner.getTokenOffset();
        const endOffset = scanner.getTokenEnd();
        const pos = doc.positionAt(startOffset);
        regions.push({
          kind: 'style-tag',
          languageId: styleLang,
          startOffset,
          endOffset,
          startLine: pos.line,
          startChar: pos.character,
          rawCss: text.slice(startOffset, endOffset),
        });
      }
      token = scanner.scan();
    }

    return regions;
  }

  private getEmbeddedCssContextAt(
    openDoc: OpenDoc,
    position: Position,
  ): EmbeddedCssContext | null {
    if (openDoc.languageId !== 'html') return null;
    const offset = openDoc.doc.offsetAt(position);
    const regions = this.extractEmbeddedStyleRegions(openDoc.doc);

    const region = regions.find(
      (r) => offset >= r.startOffset && offset <= r.endOffset,
    );
    if (!region) return null;

    return this.buildEmbeddedCssContext(openDoc, regions, region);
  }

  private buildEmbeddedCssContext(
    openDoc: OpenDoc,
    allRegions: EmbeddedStyleRegion[],
    region: EmbeddedStyleRegion,
  ): EmbeddedCssContext {
    const cssService = this.getCssService(region.languageId);

    if (region.kind === 'style-tag') {
      // Exact 1:1 coordinate mapping via whitespace-masked stylesheet document
      const masked = buildMaskedStylesDocument(openDoc.text, allRegions, region.languageId);
      const virtualDoc = TextDocument.create(
        openDoc.uri,
        region.languageId,
        openDoc.version,
        masked,
      );
      const stylesheet = cssService.parseStylesheet(virtualDoc);
      return {
        region,
        virtualDoc,
        stylesheet,
        cssService,
        toVirtualPos: (p) => p,
        toHtmlPos: (p) => p,
        toHtmlRange: (r) => r,
      };
    }

    // Inline `style="..."`: wrap in `_mscode_inline_ { ... }` and translate offsets cleanly
    const wrapped = `${INLINE_WRAPPER_PREFIX}${region.rawCss}${INLINE_WRAPPER_SUFFIX}`;
    const virtualDoc = TextDocument.create(
      openDoc.uri,
      'css',
      openDoc.version,
      wrapped,
    );
    const stylesheet = cssService.parseStylesheet(virtualDoc);

    const toVirtualPos = (htmlPos: Position): Position => {
      const htmlOff = openDoc.doc.offsetAt(htmlPos);
      const rel = Math.max(0, Math.min(region.rawCss.length, htmlOff - region.startOffset));
      return virtualDoc.positionAt(INLINE_WRAPPER_PREFIX.length + rel);
    };

    const toHtmlPos = (vPos: Position): Position => {
      const vOff = virtualDoc.offsetAt(vPos);
      const rel = Math.max(0, Math.min(region.rawCss.length, vOff - INLINE_WRAPPER_PREFIX.length));
      return openDoc.doc.positionAt(region.startOffset + rel);
    };

    const toHtmlRange = (vRange: Range): Range => ({
      start: toHtmlPos(vRange.start),
      end: toHtmlPos(vRange.end),
    });

    return {
      region,
      virtualDoc,
      stylesheet,
      cssService,
      toVirtualPos,
      toHtmlPos,
      toHtmlRange,
    };
  }

  // ─── JSON-RPC Dispatch ───────────────────────────────────────────────────────

  handleMessage(msg: JsonRpcMessage): void {
    if (!msg || typeof msg !== 'object') return;

    const { id, method, params } = msg;
    if (!method) return;

    if (id === undefined) {
      // Notification
      this.handleNotification(method, params);
      return;
    }

    // Request
    Promise.resolve()
      .then(() => this.handleRequest(method, params))
      .then((result) => {
        this.send({ jsonrpc: '2.0', id, result: result === undefined ? null : result });
      })
      .catch((err: any) => {
        this.send({
          jsonrpc: '2.0',
          id,
          error: {
            code: -32603,
            message: err?.message || String(err),
          },
        });
      });
  }

  private handleNotification(method: string, params: any): void {
    switch (method) {
      case 'initialized':
      case 'exit':
      case '$/cancelRequest':
      case '$/setTrace':
        break;

      case 'workspace/didChangeConfiguration': {
        const incoming = params?.settings ?? params ?? {};
        this.applyConfiguration(incoming);
        this.revalidateAllOpenDocs();
        break;
      }

      case 'mscode/syncFiles': {
        const files: Array<{ uri: string; text: string }> = params?.files ?? [];
        const removeUris: string[] = params?.removeUris ?? [];
        const assetPaths: string[] = params?.assetPaths ?? [];

        for (const u of removeUris) {
          const p = normalizePath(u);
          this.workspaceFiles.delete(p);
          this.workspacePaths.delete(p);
          if (isHtmlPath(p) || isVuePath(p)) this.htmlSelectorIndex.removeFile(u);
          this.send({
            jsonrpc: '2.0',
            method: 'textDocument/publishDiagnostics',
            params: { uri: u, diagnostics: [] },
          });
        }

        let customDataMayHaveChanged = false;
        const syncedWebDocs: Array<{ uri: string; path: string; text: string }> = [];
        for (const f of files) {
          if (!f?.uri) continue;
          const p = normalizePath(f.uri);
          this.workspacePaths.add(p);
          if (typeof f.text === 'string') {
            this.workspaceFiles.set(p, f.text);
            if (isHtmlPath(p)) {
              this.htmlSelectorIndex.updateHtmlFile(f.uri, f.text);
            } else if (isVuePath(p)) {
              const tpl = extractVueTemplateAsHtml(f.text);
              if (tpl) this.htmlSelectorIndex.updateHtmlFile(f.uri, tpl);
            }
            if (p.endsWith('.json')) {
              customDataMayHaveChanged = true;
            } else if (!this.openDocs.has(p) && syncedWebDocs.length < 60) {
              syncedWebDocs.push({ uri: f.uri, path: p, text: f.text });
            }
          }
        }

        for (const ap of assetPaths) {
          if (ap) this.workspacePaths.add(normalizePath(ap));
        }

        if (customDataMayHaveChanged) {
          this.cssCustomDataLoadedKey = '';
          this.reloadCustomData();
          this.revalidateAllOpenDocs();
        }

        // Publish diagnostics for synced workspace HTML/CSS/SCSS/Less files
        for (const item of syncedWebDocs) {
          const languageId = inferLangFromPath(item.path);
          if (!isCssLang(languageId) && languageId !== 'html') continue;
          const doc = TextDocument.create(item.uri, languageId, 1, item.text);
          this.publishDiagnostics({
            uri: item.uri,
            path: item.path,
            languageId,
            version: 1,
            text: item.text,
            doc,
          });
        }
        break;
      }

      case 'textDocument/didOpen': {
        const td = params?.textDocument;
        if (!td?.uri) return;
        const path = normalizePath(td.uri);
        const languageId = inferLangFromPath(path, td.languageId);
        const text = typeof td.text === 'string' ? td.text : '';
        const version = typeof td.version === 'number' ? td.version : 1;
        const doc = TextDocument.create(td.uri, languageId, version, text);
        const openDoc: OpenDoc = { uri: td.uri, path, languageId, version, text, doc };
        this.openDocs.set(path, openDoc);
        this.workspaceFiles.set(path, text);
        this.workspacePaths.add(path);
        if (languageId === 'html' || isHtmlPath(path)) {
          this.htmlSelectorIndex.updateHtmlFile(td.uri, text);
        } else if (isVuePath(path)) {
          const tpl = extractVueTemplateAsHtml(text);
          if (tpl) this.htmlSelectorIndex.updateHtmlFile(td.uri, tpl);
        }
        this.publishDiagnostics(openDoc);
        break;
      }

      case 'textDocument/didChange': {
        const td = params?.textDocument;
        if (!td?.uri) return;
        const path = normalizePath(td.uri);
        const existing = this.openDocs.get(path);
        if (!existing) return;

        let nextText = existing.text;
        const changes = Array.isArray(params?.contentChanges) ? params.contentChanges : [];
        for (const ch of changes) {
          if (ch.range) {
            const startOff = existing.doc.offsetAt(ch.range.start);
            const endOff = existing.doc.offsetAt(ch.range.end);
            nextText = nextText.slice(0, startOff) + (ch.text ?? '') + nextText.slice(endOff);
            existing.doc = TextDocument.create(
              existing.uri,
              existing.languageId,
              td.version ?? existing.version + 1,
              nextText,
            );
          } else if (typeof ch.text === 'string') {
            nextText = ch.text;
          }
        }
        existing.version = td.version ?? existing.version + 1;
        existing.text = nextText;
        existing.doc = TextDocument.create(existing.uri, existing.languageId, existing.version, nextText);
        this.workspaceFiles.set(path, nextText);

        if (existing.languageId === 'html' || isHtmlPath(path)) {
          this.htmlSelectorIndex.updateHtmlFile(existing.uri, nextText);
        } else if (isVuePath(path)) {
          const tpl = extractVueTemplateAsHtml(nextText);
          if (tpl) this.htmlSelectorIndex.updateHtmlFile(existing.uri, tpl);
        }
        this.publishDiagnostics(existing);
        break;
      }

      case 'textDocument/didSave': {
        const td = params?.textDocument;
        if (!td?.uri) return;
        const openDoc = this.openDocs.get(normalizePath(td.uri));
        if (openDoc) this.publishDiagnostics(openDoc);
        break;
      }

      case 'textDocument/didClose': {
        const td = params?.textDocument;
        if (!td?.uri) return;
        const path = normalizePath(td.uri);
        this.openDocs.delete(path);
        const isEphemeral =
          td.uri.startsWith('untitled:') ||
          td.uri.startsWith('inmemory:') ||
          !this.workspaceFiles.has(path);
        if (isEphemeral) {
          this.send({
            jsonrpc: '2.0',
            method: 'textDocument/publishDiagnostics',
            params: { uri: td.uri, diagnostics: [] },
          });
        }
        break;
      }
    }
  }

  private async handleRequest(method: string, params: any): Promise<any> {
    switch (method) {
      case 'initialize':
        return this.onInitialize(params);
      case 'shutdown':
        return null;
      case 'textDocument/completion':
        return this.onCompletion(params);
      case 'completionItem/resolve':
        return params;
      case 'textDocument/hover':
        return this.onHover(params);
      case 'textDocument/documentColor':
        return this.onDocumentColor(params);
      case 'textDocument/colorPresentation':
        return this.onColorPresentation(params);
      case 'textDocument/definition':
        return this.onDefinition(params);
      case 'textDocument/references':
        return this.onReferences(params);
      case 'textDocument/documentHighlight':
        return this.onDocumentHighlight(params);
      case 'textDocument/prepareRename':
        return this.onPrepareRename(params);
      case 'textDocument/rename':
        return this.onRename(params);
      case 'textDocument/documentSymbol':
        return this.onDocumentSymbol(params);
      case 'textDocument/foldingRange':
        return this.onFoldingRange(params);
      case 'textDocument/selectionRange':
        return this.onSelectionRange(params);
      case 'textDocument/documentLink':
        return this.onDocumentLink(params);
      case 'textDocument/codeAction':
        return this.onCodeAction(params);
      case 'codeAction/resolve':
        return params;
      case 'textDocument/formatting':
        return this.onFormatting(params);
      case 'textDocument/rangeFormatting':
        return this.onRangeFormatting(params);
      default:
        return null;
    }
  }

  // ─── Initialize ──────────────────────────────────────────────────────────────

  private onInitialize(params: any): any {
    if (params?.rootUri) {
      this.rootPath = normalizePath(params.rootUri);
    } else if (params?.workspaceFolders?.[0]?.uri) {
      this.rootPath = normalizePath(params.workspaceFolders[0].uri);
    }
    if (params?.initializationOptions && typeof params.initializationOptions === 'object') {
      this.applyConfiguration(params.initializationOptions);
    }

    return {
      capabilities: {
        textDocumentSync: 1, // Full sync
        completionProvider: {
          resolveProvider: true,
          triggerCharacters: [':', '(', '.', '#', '-', '@', '/', '!', '<', '"', "'", '='],
        },
        hoverProvider: true,
        definitionProvider: true,
        referencesProvider: true,
        documentHighlightProvider: true,
        documentSymbolProvider: true,
        documentLinkProvider: { resolveProvider: false },
        foldingRangeProvider: true,
        selectionRangeProvider: true,
        colorProvider: true,
        renameProvider: { prepareProvider: true },
        codeActionProvider: {
          codeActionKinds: ['quickfix'],
        },
        documentFormattingProvider: true,
        documentRangeFormattingProvider: true,
      },
      serverInfo: {
        name: 'MS Code HTML & CSS Language Server',
        version: '2.0.0',
      },
    };
  }

  private getOpenDoc(uri: string): OpenDoc | null {
    if (!uri) return null;
    const path = normalizePath(uri);
    const open = this.openDocs.get(path);
    if (open) return open;
    const text = this.workspaceFiles.get(path);
    if (text === undefined) return null;
    const languageId = inferLangFromPath(path);
    const doc = TextDocument.create(uri, languageId, 1, text);
    return { uri, path, languageId, version: 1, text, doc };
  }

  // ─── Diagnostics ─────────────────────────────────────────────────────────────

  private revalidateAllOpenDocs(): void {
    for (const doc of this.openDocs.values()) {
      this.publishDiagnostics(doc);
    }
  }

  private publishDiagnostics(openDoc: OpenDoc): void {
    const diagnostics = this.computeDiagnostics(openDoc);
    this.send({
      jsonrpc: '2.0',
      method: 'textDocument/publishDiagnostics',
      params: {
        uri: openDoc.uri,
        diagnostics,
      },
    });
  }

  private computeDiagnostics(openDoc: OpenDoc): Diagnostic[] {
    if (isCssLang(openDoc.languageId)) {
      const settings = this.buildCssLanguageSettings(openDoc.languageId);
      if (settings.validate === false) return [];
      const svc = this.getCssService(openDoc.languageId);
      const stylesheet = svc.parseStylesheet(openDoc.doc);
      return svc.doValidation(openDoc.doc, stylesheet, settings);
    }

    // HTML document → validate embedded `<style>` and inline `style="..."` when enabled
    const validateStyles =
      this.getSetting('html.validate.styles', true) !== false &&
      this.getSetting('css.validate', true) !== false;
    if (!validateStyles) return [];

    const regions = this.extractEmbeddedStyleRegions(openDoc.doc);
    if (regions.length === 0) return [];

    const allDiagnostics: Diagnostic[] = [];

    // Group `<style>` blocks by dialect (`css`, `scss`, `less`)
    const dialects = new Set<CssLang>();
    for (const r of regions) {
      if (r.kind === 'style-tag') dialects.add(r.languageId);
    }
    for (const dialect of dialects) {
      const settings = this.buildCssLanguageSettings(dialect);
      if (settings.validate === false) continue;
      const masked = buildMaskedStylesDocument(openDoc.text, regions, dialect);
      const vDoc = TextDocument.create(openDoc.uri, dialect, openDoc.version, masked);
      const svc = this.getCssService(dialect);
      const sheet = svc.parseStylesheet(vDoc);
      allDiagnostics.push(...svc.doValidation(vDoc, sheet, settings));
    }

    // Inline `style="..."` diagnostics
    const inlineCssSettings = this.buildCssLanguageSettings('css');
    if (inlineCssSettings.validate !== false) {
      // Inline empty `style=""` should not trigger `emptyRules` on our wrapper
      const inlineLint = { ...(inlineCssSettings.lint || {}), emptyRules: 'ignore' };
      const inlineSettings: CssLanguageSettings = { ...inlineCssSettings, lint: inlineLint };
      for (const r of regions) {
        if (r.kind !== 'inline-style' || !r.rawCss.trim()) continue;
        const ctx = this.buildEmbeddedCssContext(openDoc, regions, r);
        const diags = ctx.cssService.doValidation(ctx.virtualDoc, ctx.stylesheet, inlineSettings);
        for (const d of diags) {
          allDiagnostics.push({
            ...d,
            range: ctx.toHtmlRange(d.range),
          });
        }
      }
    }

    return allDiagnostics;
  }

  // ─── Completion ──────────────────────────────────────────────────────────────

  private async onCompletion(params: any): Promise<CompletionList> {
    const uri: string = params?.textDocument?.uri;
    const position: Position = params?.position;
    const triggerCharacter: string | undefined = params?.context?.triggerCharacter;
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc || !position) return { isIncomplete: false, items: [] };
    if (triggerCharacter === ';') return { isIncomplete: false, items: [] };

    if (isCssLang(openDoc.languageId)) {
      return this.completeCss(openDoc.doc, position, openDoc.languageId, {
        isEmbeddedInHtml: false,
        isInlineStyle: false,
        triggerCharacter,
      });
    }

    // HTML document: check if inside `<style>` or `style="..."`
    const embedded = this.getEmbeddedCssContextAt(openDoc, position);
    if (embedded) {
      const vPos = embedded.toVirtualPos(position);
      const list = await this.completeCss(
        embedded.virtualDoc,
        vPos,
        embedded.region.languageId,
        {
          isEmbeddedInHtml: true,
          isInlineStyle: embedded.region.kind === 'inline-style',
          stylesheet: embedded.stylesheet,
          docUriOverride: openDoc.uri,
          triggerCharacter,
        },
      );
      if (embedded.region.kind === 'inline-style') {
        return {
          isIncomplete: list.isIncomplete,
          items: list.items.map((it) => this.translateCompletionItem(it, embedded.toHtmlRange)),
        };
      }
      return list;
    }

    // Regular HTML completion
    const htmlDoc = this.htmlService.parseHTMLDocument(openDoc.doc);
    const docCtx = this.createDocumentContext(openDoc.uri);
    const htmlList = await this.htmlService.doComplete2(openDoc.doc, position, htmlDoc, docCtx);
    const items = [...(htmlList?.items ?? [])];

    // Append declared CSS classes/IDs when inside HTML `class="..."` or `id="..."`
    const htmlOffset = openDoc.doc.offsetAt(position);
    const attrCtx = detectHtmlClassIdAttrContext(openDoc.text, htmlOffset);
    if (attrCtx) {
      const styleBodies = this.extractEmbeddedStyleRegions(openDoc.doc)
        .filter((r) => r.kind === 'style-tag')
        .map((r) => r.rawCss)
        .join('\n');
      const cssMatches = this.collectCssDeclaredSelectors(
        attrCtx.kind,
        attrCtx.prefix,
        styleBodies,
        -1,
        openDoc.uri,
      );
      const existingSet = new Set(attrCtx.existingValues);
      const existingLabels = new Set(items.map((it) => it.label));
      const kindNum = attrCtx.kind === 'class' ? 7 /* Class */ : 6 /* Variable */;
      const sym = attrCtx.kind === 'class' ? '.' : '#';
      for (let i = 0; i < cssMatches.length; i++) {
        const entry = cssMatches[i];
        if (existingSet.has(entry.name) || existingLabels.has(entry.name)) continue;
        existingLabels.add(entry.name);
        items.push({
          label: entry.name,
          kind: kindNum,
          detail: `${sym}${entry.name} — CSS (${entry.source})`,
          sortText: `00_css_${String(i).padStart(4, '0')}_${entry.name}`,
          filterText: entry.name,
          textEdit: {
            range: {
              start: { line: position.line, character: attrCtx.replaceStartChar },
              end: { line: position.line, character: attrCtx.replaceEndChar },
            },
            newText: entry.name,
          },
        });
      }
    }

    return { isIncomplete: htmlList?.isIncomplete ?? false, items };
  }

  private translateCompletionItem(
    item: CompletionItem,
    toHtmlRange: (r: Range) => Range,
  ): CompletionItem {
    const copy: any = { ...item };
    if (copy.textEdit) {
      if (copy.textEdit.range) {
        copy.textEdit = { ...copy.textEdit, range: toHtmlRange(copy.textEdit.range) };
      } else if (copy.textEdit.insert && copy.textEdit.replace) {
        copy.textEdit = {
          ...copy.textEdit,
          insert: toHtmlRange(copy.textEdit.insert),
          replace: toHtmlRange(copy.textEdit.replace),
        };
      }
    }
    if (Array.isArray(copy.additionalTextEdits)) {
      copy.additionalTextEdits = copy.additionalTextEdits.map((e: TextEdit) => ({
        ...e,
        range: toHtmlRange(e.range),
      }));
    }
    return copy;
  }

  private async completeCss(
    doc: TextDocument,
    position: Position,
    languageId: CssLang,
    opts: {
      isEmbeddedInHtml: boolean;
      isInlineStyle: boolean;
      stylesheet?: Stylesheet;
      docUriOverride?: string;
      triggerCharacter?: string;
    },
  ): Promise<CompletionList> {
    if (opts.triggerCharacter === ';') {
      return { isIncomplete: false, items: [] };
    }
    const text = doc.getText();
    const offset = doc.offsetAt(position);
    if (offset > 0 && text[offset - 1] === ';') {
      return { isIncomplete: false, items: [] };
    }

    const svc = this.getCssService(languageId);
    const stylesheet = opts.stylesheet ?? svc.parseStylesheet(doc);
    const docUri = opts.docUriOverride ?? doc.uri;
    const docCtx = this.createDocumentContext(docUri);

    const ctx = inspectCssOffset(text, offset, languageId);

    const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
    const lineText = text.slice(lineStart, text.indexOf('\n', offset) === -1 ? text.length : text.indexOf('\n', offset));
    const beforeCursorOnLine = text.slice(lineStart, offset);

    const htmlSelectorSuggestEnabled = this.getSetting('css.htmlSelectorSuggestions', true) !== false;
    const selectorCtx = !opts.isInlineStyle ? detectSelectorContextAt(text, offset, languageId) : null;

    // Dedicated `.class` / `#id` selector mode: return ONLY matching classes or IDs
    // (never pollute `.` / `#` with 370+ invalid pseudo-classes/tags like `:active`, `abbr`).
    if (selectorCtx && (selectorCtx.kind === 'class' || selectorCtx.kind === 'id')) {
      const selectorItems: CompletionItem[] = [];
      const seenNames = new Set<string>();
      const kindNum = selectorCtx.kind === 'class' ? 7 /* Class */ : 6 /* Variable / ID */;

      if (htmlSelectorSuggestEnabled && this.htmlSelectorIndex.hasHtmlFiles()) {
        const htmlCandidates = this.htmlSelectorIndex.getSelectorCompletions(
          docUri,
          text,
          offset,
          {
            languageId,
            isEmbeddedInHtml: opts.isEmbeddedInHtml,
            isInlineStyle: opts.isInlineStyle,
          },
        );
        for (let i = 0; i < htmlCandidates.length; i++) {
          const cand = htmlCandidates[i];
          if (seenNames.has(cand.label)) continue;
          seenNames.add(cand.label);
          selectorItems.push({
            label: cand.label,
            kind: kindNum,
            detail: cand.detail,
            documentation: { kind: 'markdown', value: cand.documentation },
            sortText: `00_html_${String(i).padStart(4, '0')}_${cand.label}`,
            filterText: cand.label,
            textEdit: {
              range: {
                start: { line: position.line, character: cand.replaceStartChar },
                end: { line: position.line, character: cand.replaceEndChar },
              },
              newText: cand.insertText,
            },
          });
        }
      }

      // Secondary candidates: classes/IDs already declared in this stylesheet (or workspace CSS)
      // when there is no compound HTML constraint (e.g. standalone `.css` without linked HTML).
      const hasCompoundConstraint = Boolean(
        selectorCtx.tagFilter || selectorCtx.idFilter || selectorCtx.classFilters.length > 0,
      );
      if (!hasCompoundConstraint || selectorItems.length === 0) {
        const cssSelectors = this.collectCssDeclaredSelectors(
          selectorCtx.kind,
          selectorCtx.prefix,
          text,
          offset,
          docUri,
        );
        for (let i = 0; i < cssSelectors.length; i++) {
          const entry = cssSelectors[i];
          if (seenNames.has(entry.name)) continue;
          seenNames.add(entry.name);
          const sym = selectorCtx.kind === 'class' ? '.' : '#';
          selectorItems.push({
            label: entry.name,
            kind: kindNum,
            detail: `${sym}${entry.name} — CSS (${entry.source})`,
            sortText: `01_css_${String(i).padStart(4, '0')}_${entry.name}`,
            filterText: entry.name,
            textEdit: {
              range: {
                start: { line: position.line, character: selectorCtx.replaceStartChar },
                end: { line: position.line, character: selectorCtx.replaceEndChar },
              },
              newText: entry.name,
            },
          });
        }
      }

      return {
        isIncomplete: false,
        items: selectorItems,
      };
    }

    const completionSettings = this.buildCssLanguageSettings(languageId).completion;
    const baseList = await svc.doComplete2(
      doc,
      position,
      stylesheet,
      docCtx,
      completionSettings,
    );

    const normalizeCssSnippet = (raw: string): string =>
      raw.replace(/\$(\d+)'([^']+)'/g, '${$1:$2}');

    const items: CompletionItem[] = (baseList?.items ?? []).map((it) => {
      let changed = false;
      const next: CompletionItem = { ...it };
      if (typeof next.insertText === 'string' && /\$\d+'[^']+'/.test(next.insertText)) {
        next.insertText = normalizeCssSnippet(next.insertText);
        next.insertTextFormat = 2 /* Snippet */;
        changed = true;
      }
      if (next.textEdit && 'newText' in next.textEdit && typeof next.textEdit.newText === 'string' && /\$\d+'[^']+'/.test(next.textEdit.newText)) {
        next.textEdit = {
          ...next.textEdit,
          newText: normalizeCssSnippet(next.textEdit.newText),
        };
        next.insertTextFormat = 2 /* Snippet */;
        changed = true;
      }
      return changed ? next : it;
    });
    const seen = new Set<string>(items.map((i) => `${i.label}::${i.kind ?? ''}`));

    // 1. HTML ↔ CSS bare tag selector intelligence (boost tags present in linked/same HTML)
    if (
      htmlSelectorSuggestEnabled &&
      !opts.isInlineStyle &&
      selectorCtx?.kind === 'tag' &&
      this.htmlSelectorIndex.hasHtmlFiles()
    ) {
      const selectorCandidates = this.htmlSelectorIndex.getSelectorCompletions(
        docUri,
        text,
        offset,
        {
          languageId,
          isEmbeddedInHtml: opts.isEmbeddedInHtml,
          isInlineStyle: opts.isInlineStyle,
        },
      );

      for (let i = 0; i < selectorCandidates.length; i++) {
        const cand = selectorCandidates[i];
        const kind = 10 /* Property / Tag */;
        const sortIdx = String(i).padStart(4, '0');
        const existingIdx = items.findIndex((it) => it.label === cand.label);

        if (existingIdx >= 0) {
          items[existingIdx] = {
            ...items[existingIdx],
            detail: cand.detail,
            sortText: `00_tag_${sortIdx}_${cand.label}`,
          };
        } else if (!seen.has(`${cand.label}::${kind}`)) {
          seen.add(`${cand.label}::${kind}`);
          items.push({
            label: cand.label,
            kind,
            detail: cand.detail,
            documentation: { kind: 'markdown', value: cand.documentation },
            sortText: `00_tag_${sortIdx}_${cand.label}`,
            filterText: cand.label,
            textEdit: {
              range: {
                start: { line: position.line, character: cand.replaceStartChar },
                end: { line: position.line, character: cand.replaceEndChar },
              },
              newText: cand.insertText,
            },
          });
        }
      }
    }

    // 2. Snippet completions (`!important` inside values, `@media`/`@keyframes`/etc. at top-level)
    if (!ctx.inComment && !ctx.inString) {
      // `!important` inside declaration value
      if (ctx.afterColonInDecl && /(?:^|\s)![A-Za-z-]*$/.test(beforeCursorOnLine)) {
        const bangIdx = beforeCursorOnLine.lastIndexOf('!');
        if (!items.some((i) => i.label === '!important')) {
          items.push({
            label: '!important',
            kind: 14 /* Keyword */,
            detail: 'Override cascade specificity',
            documentation: {
              kind: 'markdown',
              value: 'Marks this CSS declaration as `!important`.',
            },
            sortText: '00_!important',
            filterText: '!important',
            textEdit: {
              range: {
                start: { line: position.line, character: bangIdx },
                end: { line: position.line, character: position.character },
              },
              newText: '!important',
            },
          });
        }
      }

      // Top-level / nested at-rule block snippets (`@media`, `@keyframes`, `@font-face`, etc.)
      if (!ctx.afterColonInDecl && /(?:^|[\s{;])@[A-Za-z-]*$/.test(beforeCursorOnLine)) {
        const atIdx = beforeCursorOnLine.lastIndexOf('@');
        const typed = beforeCursorOnLine.slice(atIdx).toLowerCase();
        for (const snip of CSS_SNIPPETS_TOP_LEVEL) {
          if (!snip.label.toLowerCase().startsWith(typed)) continue;
          const label = `${snip.label} { ... }`;
          if (seen.has(`${label}::15`)) continue;
          seen.add(`${label}::15`);
          items.push({
            label,
            kind: 15 /* Snippet */,
            detail: snip.detail,
            documentation: { kind: 'markdown', value: snip.documentation },
            insertTextFormat: 2 /* Snippet */,
            sortText: `01_snip_${snip.label}`,
            filterText: snip.filterText ?? snip.label,
            textEdit: {
              range: {
                start: { line: position.line, character: atIdx },
                end: { line: position.line, character: position.character },
              },
              newText: snip.insertText,
            },
          });
        }
      }
    }

    // 3. CSS Emmet abbreviations (`m10` -> `margin: 10px;`, `df` -> `display: flex;`, etc.)
    // Only inside declaration blocks (`braceDepth > 0`) or inline `style="..."`,
    // and NOT inside comments, strings, or after `:` (where CSS property values belong).
    const emmetEnabled = this.getSetting('html.emmet.enabled', true) !== false;
    if (
      emmetEnabled &&
      !ctx.inComment &&
      !ctx.inString &&
      !ctx.inParen &&
      (opts.isInlineStyle || ctx.braceDepth > 0) &&
      !ctx.afterColonInDecl &&
      !ctx.inAtRule
    ) {
      const emmetItems = this.getCssEmmetCompletions(lineText, position, languageId);
      for (const ei of emmetItems) {
        const key = `${ei.label}::emmet`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push(ei);
      }
    }

    // 4. Clean VS Code–grade ranking for property values (`background:|`, `display:|`, `border:|`, etc.)
    //    Push vendor-prefixed values (`-webkit-`, `-moz-`, `-ms-`, `-o-`) to the bottom and rank
    //    property-specific standard values & functions ahead of the 148 generic named colors.
    if (ctx.afterColonInDecl) {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const lbl = String(it.label ?? '');
        if (lbl === '!important') {
          items[i] = { ...it, sortText: '00_!important' };
          continue;
        }
        const isVendor = /^-(?:webkit|moz|ms|o)-/i.test(lbl);
        const isVar = lbl.startsWith('--') || lbl.startsWith('$') || lbl.startsWith('@') || lbl === 'var()';
        const isLeadingSymbol = !isVar && /^[^a-zA-Z0-9]/.test(lbl);
        let tier = '25_';
        if (isVendor || isLeadingSymbol) {
          tier = '90_';
        } else if (isVar) {
          tier = '05_';
        } else if (it.kind === 12 /* Value */ || it.kind === 14 /* Keyword */) {
          tier = '10_';
        } else if (it.kind === 3 /* Function */) {
          tier = '20_';
        } else if (it.kind === 16 /* Color */) {
          tier = '30_';
        } else if (it.kind === 11 /* Unit */) {
          tier = '40_';
        } else if (it.kind === 17 /* File */ || it.kind === 19 /* Folder */) {
          tier = '02_';
        }
        items[i] = { ...it, sortText: `${tier}${lbl.toLowerCase()}` };
      }
    }

    return {
      isIncomplete: baseList?.isIncomplete ?? false,
      items,
    };
  }

  private collectCssDeclaredSelectors(
    kind: 'class' | 'id',
    prefix: string,
    currentText: string,
    cursorOffset: number,
    docUri: string,
  ): Array<{ name: string; source: string }> {
    const prefixLow = prefix.toLowerCase();
    const results = new Map<string, string>();
    const targetPrefix = kind === 'class' ? '.' : '#';

    const scanCss = (css: string, source: string, skipOffset: number | null) => {
      let inBlockComment = false;
      let quote = '';
      let braceDepth = 0;
      let inValue = false;
      const len = css.length;

      for (let i = 0; i < len; i++) {
        const ch = css[i];
        const next = css[i + 1] ?? '';

        if (inBlockComment) {
          if (ch === '*' && next === '/') {
            inBlockComment = false;
            i++;
          }
          continue;
        }
        if (quote) {
          if (ch === '\\') { i++; continue; }
          if (ch === quote) quote = '';
          continue;
        }
        if (ch === '/' && next === '*') {
          inBlockComment = true;
          i++;
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
          continue;
        }
        if (ch === '{') {
          braceDepth++;
          inValue = false;
          continue;
        }
        if (ch === '}') {
          braceDepth = Math.max(0, braceDepth - 1);
          inValue = false;
          continue;
        }
        if (ch === ';') {
          inValue = false;
          continue;
        }
        if (braceDepth > 0 && ch === ':') {
          inValue = true;
          continue;
        }

        // Only scan selector tokens (outside property values)
        if (ch === targetPrefix && !inValue) {
          // Avoid decimals like `0.5em` or hex colors like `#fff` inside values
          const prev = i > 0 ? css[i - 1] : '';
          if (kind === 'class' && /\d/.test(prev)) continue;

          let end = i + 1;
          while (end < len && /[A-Za-z0-9_-]/.test(css[end])) end++;
          if (end === i + 1) continue;

          // Skip the token currently being typed at the cursor
          if (skipOffset !== null && skipOffset >= i && skipOffset <= end) {
            i = end - 1;
            continue;
          }

          const name = css.slice(i + 1, end);
          if (kind === 'id' && /^[0-9a-fA-F]{3,8}$/.test(name) && braceDepth > 0) {
            i = end - 1;
            continue;
          }
          if (!prefixLow || name.toLowerCase().includes(prefixLow)) {
            if (!results.has(name)) results.set(name, source);
          }
          i = end - 1;
        }
      }
    };

    const currentPath = normalizePath(docUri);
    scanCss(currentText, basename(currentPath) || 'current', cursorOffset);

    for (const [p, content] of this.workspaceFiles.entries()) {
      if (p === currentPath) continue;
      if (!/\.(?:css|scss|less)$/i.test(p)) continue;
      scanCss(content, basename(p), null);
    }

    return Array.from(results.entries())
      .map(([name, source]) => ({ name, source }))
      .sort((a, b) => {
        if (prefixLow) {
          const aStarts = a.name.toLowerCase().startsWith(prefixLow) ? 0 : 1;
          const bStarts = b.name.toLowerCase().startsWith(prefixLow) ? 0 : 1;
          if (aStarts !== bStarts) return aStarts - bStarts;
        }
        return a.name.localeCompare(b.name);
      });
  }

  private getCssEmmetCompletions(
    lineText: string,
    position: Position,
    languageId: CssLang,
  ): CompletionItem[] {
    const before = lineText.slice(0, position.character);
    // Avoid firing Emmet on selectors (`.foo`, `#bar`, `&`), variables (`$x`, `@x`, `--x`), or empty whitespace
    const tokenMatch = /([A-Za-z][A-Za-z0-9#%-]*)$/.exec(before);
    if (!tokenMatch) return [];
    const token = tokenMatch[1];
    // Skip if preceded by `.`, `#`, `$`, `@`, `-`, `:` (selector / variable / pseudo-class / value)
    const charBeforeToken = before[before.length - token.length - 1] ?? '';
    if (charBeforeToken && /[.#$@:\-]/.test(charBeforeToken)) return [];

    try {
      const singleLineDoc = TextDocument.create(
        `file:///emmet.${languageId}`,
        languageId,
        1,
        lineText,
      );
      const list = doEmmetComplete(
        singleLineDoc,
        { line: 0, character: position.character },
        languageId,
        EMMET_CONFIG,
      );
      if (!list?.items?.length) return [];

      const out: CompletionItem[] = [];
      for (const it of list.items) {
        const te = it.textEdit as { range?: Range; newText?: string } | undefined;
        const newText = te?.newText ?? it.insertText;
        if (!newText) continue;
        const startChar = te?.range?.start.character ?? (position.character - token.length);
        const endChar = te?.range?.end.character ?? position.character;
        const docStr =
          typeof it.documentation === 'string'
            ? it.documentation
            : (it.documentation as any)?.value ?? '';
        out.push({
          label: typeof it.label === 'string' ? it.label : String(it.label),
          kind: 15 /* Snippet */,
          detail: it.detail ? `Emmet · ${it.detail}` : 'Emmet CSS Abbreviation',
          documentation: docStr ? { kind: 'markdown', value: `\`\`\`css\n${docStr}\n\`\`\`` } : undefined,
          insertTextFormat: 2 /* Snippet */,
          sortText: `02_emmet_${it.sortText ?? it.label}`,
          filterText: it.filterText ?? token,
          textEdit: {
            range: {
              start: { line: position.line, character: startChar },
              end: { line: position.line, character: endChar },
            },
            newText,
          },
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  // ─── Hover ───────────────────────────────────────────────────────────────────

  private onHover(params: any): Hover | null {
    const uri: string = params?.textDocument?.uri;
    const position: Position = params?.position;
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc || !position) return null;

    if (isCssLang(openDoc.languageId)) {
      return this.hoverCss(openDoc.doc, position, openDoc.languageId, {
        isEmbeddedInHtml: false,
        isInlineStyle: false,
      });
    }

    // HTML: check embedded `<style>` or `style="..."`
    const embedded = this.getEmbeddedCssContextAt(openDoc, position);
    if (embedded) {
      const vPos = embedded.toVirtualPos(position);
      const hover = this.hoverCss(embedded.virtualDoc, vPos, embedded.region.languageId, {
        isEmbeddedInHtml: true,
        isInlineStyle: embedded.region.kind === 'inline-style',
        stylesheet: embedded.stylesheet,
        docUriOverride: openDoc.uri,
      });
      if (hover && hover.range && embedded.region.kind === 'inline-style') {
        return { ...hover, range: embedded.toHtmlRange(hover.range) };
      }
      return hover;
    }

    const htmlDoc = this.htmlService.parseHTMLDocument(openDoc.doc);
    const hoverSettings = {
      documentation: this.getSetting('html.hover.documentation', true) !== false,
      references: this.getSetting('html.hover.references', true) !== false,
    };
    return this.htmlService.doHover(openDoc.doc, position, htmlDoc, hoverSettings);
  }

  private hoverCss(
    doc: TextDocument,
    position: Position,
    languageId: CssLang,
    opts: {
      isEmbeddedInHtml: boolean;
      isInlineStyle: boolean;
      stylesheet?: Stylesheet;
      docUriOverride?: string;
    },
  ): Hover | null {
    const svc = this.getCssService(languageId);
    const stylesheet = opts.stylesheet ?? svc.parseStylesheet(doc);
    const hoverSettings = this.buildCssLanguageSettings(languageId).hover;
    const hover = svc.doHover(doc, position, stylesheet, hoverSettings);

    // Enrich selector hover with matching HTML elements info (for CSS files & `<style>`)
    if (!opts.isInlineStyle && this.htmlSelectorIndex.hasHtmlFiles()) {
      const lineText = doc.getText({
        start: { line: position.line, character: 0 },
        end: { line: position.line, character: 10_000 },
      });
      const tok = cssSelectorTokenAt(lineText, position.character);
      if (tok) {
        const matches = this.htmlSelectorIndex.findHtmlMatchesForSelectorToken(
          opts.docUriOverride ?? doc.uri,
          tok.kind,
          tok.name,
          opts.isEmbeddedInHtml,
        );
        if (matches.length > 0) {
          const preview = matches
            .slice(0, 4)
            .map((m) => {
              const idPart = m.id ? ` id="${m.id}"` : '';
              const clsPart = m.classes.length ? ` class="${m.classes.join(' ')}"` : '';
              return `- \`<${m.tag}${idPart}${clsPart}>\` (${m.fileName}:${m.line + 1})`;
            })
            .join('\n');
          const extraMd = `\n\n**Matched HTML (${matches.length}):**\n${preview}`;

          if (hover) {
            const existing =
              typeof hover.contents === 'string'
                ? hover.contents
                : Array.isArray(hover.contents)
                  ? hover.contents.map((c) => (typeof c === 'string' ? c : c.value)).join('\n\n')
                  : (hover.contents as any)?.value ?? '';
            return {
              ...hover,
              contents: { kind: 'markdown', value: existing + extraMd },
            };
          }
          return {
            contents: {
              kind: 'markdown',
              value: `\`${tok.kind === 'class' ? '.' : '#'}${tok.name}\`${extraMd}`,
            },
          };
        }
      }
    }

    return hover;
  }

  // ─── Document Colors & Color Presentations (hex ⇄ rgb ⇄ hsl) ────────────────

  private onDocumentColor(params: any): ColorInformation[] {
    const uri: string = params?.textDocument?.uri;
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc) return [];

    if (isCssLang(openDoc.languageId)) {
      const svc = this.getCssService(openDoc.languageId);
      const sheet = svc.parseStylesheet(openDoc.doc);
      return svc.findDocumentColors(openDoc.doc, sheet);
    }

    // HTML: collect colors from all `<style>` blocks AND inline `style="..."` attributes!
    const regions = this.extractEmbeddedStyleRegions(openDoc.doc);
    if (regions.length === 0) return [];

    const out: ColorInformation[] = [];
    const dialects = new Set<CssLang>();
    for (const r of regions) {
      if (r.kind === 'style-tag') dialects.add(r.languageId);
    }
    for (const dialect of dialects) {
      const masked = buildMaskedStylesDocument(openDoc.text, regions, dialect);
      const vDoc = TextDocument.create(openDoc.uri, dialect, openDoc.version, masked);
      const svc = this.getCssService(dialect);
      const sheet = svc.parseStylesheet(vDoc);
      out.push(...svc.findDocumentColors(vDoc, sheet));
    }

    for (const r of regions) {
      if (r.kind !== 'inline-style' || !r.rawCss.trim()) continue;
      const ctx = this.buildEmbeddedCssContext(openDoc, regions, r);
      const colors = ctx.cssService.findDocumentColors(ctx.virtualDoc, ctx.stylesheet);
      for (const c of colors) {
        out.push({ color: c.color, range: ctx.toHtmlRange(c.range) });
      }
    }

    return out;
  }

  private onColorPresentation(params: any): ColorPresentation[] {
    const uri: string = params?.textDocument?.uri;
    const color = params?.color;
    const range: Range = params?.range;
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc || !color || !range) return [];

    if (isCssLang(openDoc.languageId)) {
      const svc = this.getCssService(openDoc.languageId);
      const sheet = svc.parseStylesheet(openDoc.doc);
      return svc.getColorPresentations(openDoc.doc, sheet, color, range);
    }

    const embedded = this.getEmbeddedCssContextAt(openDoc, range.start);
    if (!embedded) return [];

    const vRange: Range = {
      start: embedded.toVirtualPos(range.start),
      end: embedded.toVirtualPos(range.end),
    };
    const presentations = embedded.cssService.getColorPresentations(
      embedded.virtualDoc,
      embedded.stylesheet,
      color,
      vRange,
    );
    if (embedded.region.kind === 'inline-style') {
      return presentations.map((p) => ({
        ...p,
        textEdit: p.textEdit
          ? { ...p.textEdit, range: embedded.toHtmlRange(p.textEdit.range) }
          : undefined,
        additionalTextEdits: p.additionalTextEdits?.map((e) => ({
          ...e,
          range: embedded.toHtmlRange(e.range),
        })),
      }));
    }
    return presentations;
  }

  // ─── Navigation: Definition, References, Highlight, Rename ───────────────────

  private onDefinition(params: any): Location | Location[] | null {
    const uri: string = params?.textDocument?.uri;
    const position: Position = params?.position;
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc || !position) return null;

    if (isCssLang(openDoc.languageId)) {
      const svc = this.getCssService(openDoc.languageId);
      const sheet = svc.parseStylesheet(openDoc.doc);
      const def = svc.findDefinition(openDoc.doc, position, sheet);
      if (def) return def;
      // Fallback: jump from `.class` or `#id` in CSS to matching element(s) in linked HTML!
      return this.findHtmlLocationsForCssSelector(openDoc.doc, position, openDoc.uri, false);
    }

    const embedded = this.getEmbeddedCssContextAt(openDoc, position);
    if (embedded) {
      const vPos = embedded.toVirtualPos(position);
      const def = embedded.cssService.findDefinition(embedded.virtualDoc, vPos, embedded.stylesheet);
      if (def) {
        return embedded.region.kind === 'inline-style'
          ? { uri: openDoc.uri, range: embedded.toHtmlRange(def.range) }
          : def;
      }
      if (embedded.region.kind === 'style-tag') {
        return this.findHtmlLocationsForCssSelector(openDoc.doc, position, openDoc.uri, true);
      }
    }

    return null;
  }

  private findHtmlLocationsForCssSelector(
    doc: TextDocument,
    position: Position,
    docUri: string,
    isEmbeddedInHtml: boolean,
  ): Location[] | null {
    const lineText = doc.getText({
      start: { line: position.line, character: 0 },
      end: { line: position.line, character: 10_000 },
    });
    const tok = cssSelectorTokenAt(lineText, position.character);
    if (!tok) return null;
    const matches = this.htmlSelectorIndex.findHtmlMatchesForSelectorToken(
      docUri,
      tok.kind,
      tok.name,
      isEmbeddedInHtml,
    );
    if (matches.length === 0) return null;
    return matches.map((m) => ({
      uri: m.uri,
      range: {
        start: { line: m.line, character: m.character },
        end: { line: m.line, character: m.endCharacter },
      },
    }));
  }

  private onReferences(params: any): Location[] {
    const uri: string = params?.textDocument?.uri;
    const position: Position = params?.position;
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc || !position) return [];

    if (isCssLang(openDoc.languageId)) {
      const svc = this.getCssService(openDoc.languageId);
      const sheet = svc.parseStylesheet(openDoc.doc);
      return svc.findReferences(openDoc.doc, position, sheet);
    }

    const embedded = this.getEmbeddedCssContextAt(openDoc, position);
    if (embedded) {
      const vPos = embedded.toVirtualPos(position);
      const refs = embedded.cssService.findReferences(embedded.virtualDoc, vPos, embedded.stylesheet);
      if (embedded.region.kind === 'inline-style') {
        return refs.map((r) => ({ uri: openDoc.uri, range: embedded.toHtmlRange(r.range) }));
      }
      return refs;
    }

    return [];
  }

  private onDocumentHighlight(params: any): DocumentHighlight[] {
    const uri: string = params?.textDocument?.uri;
    const position: Position = params?.position;
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc || !position) return [];

    if (isCssLang(openDoc.languageId)) {
      const svc = this.getCssService(openDoc.languageId);
      const sheet = svc.parseStylesheet(openDoc.doc);
      return svc.findDocumentHighlights(openDoc.doc, position, sheet);
    }

    const embedded = this.getEmbeddedCssContextAt(openDoc, position);
    if (embedded) {
      const vPos = embedded.toVirtualPos(position);
      const hs = embedded.cssService.findDocumentHighlights(
        embedded.virtualDoc,
        vPos,
        embedded.stylesheet,
      );
      if (embedded.region.kind === 'inline-style') {
        return hs.map((h) => ({ ...h, range: embedded.toHtmlRange(h.range) }));
      }
      return hs;
    }

    const htmlDoc = this.htmlService.parseHTMLDocument(openDoc.doc);
    return this.htmlService.findDocumentHighlights(openDoc.doc, position, htmlDoc);
  }

  private onPrepareRename(params: any): Range | null {
    const uri: string = params?.textDocument?.uri;
    const position: Position = params?.position;
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc || !position) return null;

    if (isCssLang(openDoc.languageId)) {
      const svc = this.getCssService(openDoc.languageId);
      const sheet = svc.parseStylesheet(openDoc.doc);
      return svc.prepareRename(openDoc.doc, position, sheet) ?? null;
    }

    const embedded = this.getEmbeddedCssContextAt(openDoc, position);
    if (embedded) {
      const vPos = embedded.toVirtualPos(position);
      const range = embedded.cssService.prepareRename(embedded.virtualDoc, vPos, embedded.stylesheet);
      if (!range) return null;
      return embedded.region.kind === 'inline-style' ? embedded.toHtmlRange(range) : range;
    }

    return null;
  }

  private onRename(params: any): WorkspaceEdit | null {
    const uri: string = params?.textDocument?.uri;
    const position: Position = params?.position;
    const newName: string = params?.newName ?? '';
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc || !position || !newName) return null;

    if (isCssLang(openDoc.languageId)) {
      const svc = this.getCssService(openDoc.languageId);
      const sheet = svc.parseStylesheet(openDoc.doc);
      return svc.doRename(openDoc.doc, position, newName, sheet);
    }

    const embedded = this.getEmbeddedCssContextAt(openDoc, position);
    if (embedded) {
      const vPos = embedded.toVirtualPos(position);
      const edit = embedded.cssService.doRename(
        embedded.virtualDoc,
        vPos,
        newName,
        embedded.stylesheet,
      );
      if (edit?.changes && embedded.region.kind === 'inline-style') {
        const mapped: Record<string, TextEdit[]> = {};
        for (const [u, edits] of Object.entries(edit.changes) as Array<[string, TextEdit[]]>) {
          mapped[u] = edits.map((e) => ({ ...e, range: embedded.toHtmlRange(e.range) }));
        }
        return { changes: mapped };
      }
      return edit;
    }

    const htmlDoc = this.htmlService.parseHTMLDocument(openDoc.doc);
    return (this.htmlService.doRename(openDoc.doc, position, newName, htmlDoc) ??
      null) as WorkspaceEdit | null;
  }

  // ─── Outline / Breadcrumbs (Document Symbols) ────────────────────────────────

  private onDocumentSymbol(params: any): DocumentSymbol[] {
    const uri: string = params?.textDocument?.uri;
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc) return [];

    if (isCssLang(openDoc.languageId)) {
      const svc = this.getCssService(openDoc.languageId);
      const sheet = svc.parseStylesheet(openDoc.doc);
      return svc.findDocumentSymbols2(openDoc.doc, sheet);
    }

    // HTML document: merge HTML symbols with embedded `<style>` CSS symbols!
    const htmlDoc: HTMLDocument = this.htmlService.parseHTMLDocument(openDoc.doc);
    const htmlSymbols = this.htmlService.findDocumentSymbols2(openDoc.doc, htmlDoc);
    const regions = this.extractEmbeddedStyleRegions(openDoc.doc).filter(
      (r) => r.kind === 'style-tag',
    );
    if (regions.length === 0) return htmlSymbols;

    const cssSymbols: DocumentSymbol[] = [];
    const dialects = new Set(regions.map((r) => r.languageId));
    for (const dialect of dialects) {
      const masked = buildMaskedStylesDocument(openDoc.text, regions, dialect);
      const vDoc = TextDocument.create(openDoc.uri, dialect, openDoc.version, masked);
      const svc = this.getCssService(dialect);
      const sheet = svc.parseStylesheet(vDoc);
      cssSymbols.push(...svc.findDocumentSymbols2(vDoc, sheet));
    }

    if (cssSymbols.length === 0) return htmlSymbols;

    // Attach each CSS symbol under its enclosing `<style>` HTML symbol (so breadcrumbs show `html > head > style > .hero`)
    const attachIntoTree = (nodes: DocumentSymbol[], sym: DocumentSymbol): boolean => {
      for (const node of nodes) {
        if (rangeContainsPos(node.range, sym.range.start)) {
          if (node.children && attachIntoTree(node.children, sym)) {
            return true;
          }
          if (!node.children) node.children = [];
          node.children.push(sym);
          return true;
        }
      }
      return false;
    };

    for (const sym of cssSymbols) {
      if (!attachIntoTree(htmlSymbols, sym)) {
        htmlSymbols.push(sym);
      }
    }

    return htmlSymbols;
  }

  // ─── Folding Ranges (`{}` + `/* #region */`, merged in HTML) ─────────────────

  private onFoldingRange(params: any): FoldingRange[] {
    const uri: string = params?.textDocument?.uri;
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc) return [];

    if (isCssLang(openDoc.languageId)) {
      const svc = this.getCssService(openDoc.languageId);
      return svc.getFoldingRanges(openDoc.doc);
    }

    const htmlRanges = this.htmlService.getFoldingRanges(openDoc.doc);
    const regions = this.extractEmbeddedStyleRegions(openDoc.doc).filter(
      (r) => r.kind === 'style-tag',
    );
    if (regions.length === 0) return htmlRanges;

    const merged = [...htmlRanges];
    const dialects = new Set(regions.map((r) => r.languageId));
    for (const dialect of dialects) {
      const masked = buildMaskedStylesDocument(openDoc.text, regions, dialect);
      const vDoc = TextDocument.create(openDoc.uri, dialect, openDoc.version, masked);
      const svc = this.getCssService(dialect);
      merged.push(...svc.getFoldingRanges(vDoc));
    }

    merged.sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine);
    return merged;
  }

  // ─── Selection Ranges (Expand Selection) ─────────────────────────────────────

  private onSelectionRange(params: any): SelectionRange[] {
    const uri: string = params?.textDocument?.uri;
    const positions: Position[] = params?.positions ?? [];
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc || !positions.length) return [];

    if (isCssLang(openDoc.languageId)) {
      const svc = this.getCssService(openDoc.languageId);
      const sheet = svc.parseStylesheet(openDoc.doc);
      return svc.getSelectionRanges(openDoc.doc, positions, sheet);
    }

    return positions.map((pos) => {
      const embedded = this.getEmbeddedCssContextAt(openDoc, pos);
      if (embedded) {
        const vPos = embedded.toVirtualPos(pos);
        const cssSel = embedded.cssService.getSelectionRanges(
          embedded.virtualDoc,
          [vPos],
          embedded.stylesheet,
        )[0];
        if (cssSel) {
          if (embedded.region.kind === 'inline-style') {
            return this.translateSelectionRange(cssSel, embedded.toHtmlRange);
          }
          return cssSel;
        }
      }
      return this.htmlService.getSelectionRanges(openDoc.doc, [pos])[0];
    });
  }

  private translateSelectionRange(
    sr: SelectionRange,
    toHtmlRange: (r: Range) => Range,
  ): SelectionRange {
    return {
      range: toHtmlRange(sr.range),
      parent: sr.parent ? this.translateSelectionRange(sr.parent, toHtmlRange) : undefined,
    };
  }

  // ─── Document Links (`url()`, `@import`, HTML `href`/`src`) ──────────────────

  private async onDocumentLink(params: any): Promise<DocumentLink[]> {
    const uri: string = params?.textDocument?.uri;
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc) return [];

    const docCtx = this.createDocumentContext(openDoc.uri);

    if (isCssLang(openDoc.languageId)) {
      const svc = this.getCssService(openDoc.languageId);
      const sheet = svc.parseStylesheet(openDoc.doc);
      return svc.findDocumentLinks2(openDoc.doc, sheet, docCtx);
    }

    const htmlDoc = this.htmlService.parseHTMLDocument(openDoc.doc);
    const links: DocumentLink[] = [...this.htmlService.findDocumentLinks(openDoc.doc, docCtx)];
    void htmlDoc;

    const regions = this.extractEmbeddedStyleRegions(openDoc.doc);
    const dialects = new Set<CssLang>();
    for (const r of regions) {
      if (r.kind === 'style-tag') dialects.add(r.languageId);
    }
    for (const dialect of dialects) {
      const masked = buildMaskedStylesDocument(openDoc.text, regions, dialect);
      const vDoc = TextDocument.create(openDoc.uri, dialect, openDoc.version, masked);
      const svc = this.getCssService(dialect);
      const sheet = svc.parseStylesheet(vDoc);
      const cssLinks = await svc.findDocumentLinks2(vDoc, sheet, docCtx);
      links.push(...cssLinks);
    }
    for (const r of regions) {
      if (r.kind !== 'inline-style' || !r.rawCss.trim()) continue;
      const ctx = this.buildEmbeddedCssContext(openDoc, regions, r);
      const inlineLinks = await ctx.cssService.findDocumentLinks2(
        ctx.virtualDoc,
        ctx.stylesheet,
        docCtx,
      );
      for (const l of inlineLinks) {
        links.push({ ...l, range: ctx.toHtmlRange(l.range) });
      }
    }

    return links;
  }

  // ─── Code Actions (Quick Fixes: vendor prefix, 0px -> 0, empty rules, etc.) ──

  private onCodeAction(params: any): CodeAction[] {
    const uri: string = params?.textDocument?.uri;
    const range: Range = params?.range;
    const context = params?.context ?? { diagnostics: [] };
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc || !range) return [];

    if (isCssLang(openDoc.languageId)) {
      return this.computeCssCodeActions(openDoc.doc, openDoc.languageId, range, context);
    }

    const embedded = this.getEmbeddedCssContextAt(openDoc, range.start);
    if (embedded) {
      const vRange: Range = {
        start: embedded.toVirtualPos(range.start),
        end: embedded.toVirtualPos(range.end),
      };
      const vDiags = (context.diagnostics || []).map((d: Diagnostic) => ({
        ...d,
        range:
          embedded.region.kind === 'inline-style'
            ? {
                start: embedded.toVirtualPos(d.range.start),
                end: embedded.toVirtualPos(d.range.end),
              }
            : d.range,
      }));
      const actions = this.computeCssCodeActions(
        embedded.virtualDoc,
        embedded.region.languageId,
        vRange,
        { ...context, diagnostics: vDiags },
        embedded.stylesheet,
      );
      if (embedded.region.kind === 'inline-style') {
        return actions.map((a) => this.translateCodeAction(a, embedded.toHtmlRange));
      }
      return actions;
    }

    return [];
  }

  private translateCodeAction(
    action: CodeAction,
    toHtmlRange: (r: Range) => Range,
  ): CodeAction {
    if (!action.edit?.changes) return action;
    const nextChanges: Record<string, TextEdit[]> = {};
    for (const [u, edits] of Object.entries(action.edit.changes) as Array<[string, TextEdit[]]>) {
      nextChanges[u] = edits.map((e) => ({ ...e, range: toHtmlRange(e.range) }));
    }
    return {
      ...action,
      edit: { ...action.edit, changes: nextChanges },
    };
  }

  private computeCssCodeActions(
    doc: TextDocument,
    languageId: CssLang,
    range: Range,
    context: any,
    existingSheet?: Stylesheet,
  ): CodeAction[] {
    const svc = this.getCssService(languageId);
    const sheet = existingSheet ?? svc.parseStylesheet(doc);
    const settings = this.buildCssLanguageSettings(languageId);

    // Ensure we have diagnostics covering the requested range even if client didn't pass them
    const providedDiags: Diagnostic[] = Array.isArray(context?.diagnostics)
      ? context.diagnostics
      : [];
    const liveDiags = svc
      .doValidation(doc, sheet, settings)
      .filter((d) => rangeIntersects(d.range, range));

    const combinedDiags: Diagnostic[] = [...providedDiags];
    for (const d of liveDiags) {
      if (
        !combinedDiags.some(
          (p) =>
            String(p.code) === String(d.code) &&
            p.range.start.line === d.range.start.line &&
            p.range.start.character === d.range.start.character,
        )
      ) {
        combinedDiags.push(d);
      }
    }

    // 1. Built-in `vscode-css-languageservice` quick fixes (e.g. typo rename for unknown properties)
    const actions: CodeAction[] = svc.doCodeActions2(
      doc,
      range,
      { diagnostics: combinedDiags },
      sheet,
    );

    const text = doc.getText();

    // 2. Custom smart quick fixes for common CSS lint rules
    for (const diag of combinedDiags) {
      const code = String(diag.code ?? '');

      // (a) Vendor prefix missing standard property: e.g. `-webkit-transform: scale(1);` → add `transform: scale(1);`
      if (code === 'vendorPrefix' || code === 'compatibleVendorPrefixes') {
        const lineStartOff = doc.offsetAt({ line: diag.range.start.line, character: 0 });
        const lineEndPos = { line: diag.range.end.line + 1, character: 0 };
        const lineEndOff = Math.min(text.length, doc.offsetAt(lineEndPos));
        const lineStr = text.slice(lineStartOff, lineEndOff);
        const declMatch = /^([ \t]*)(-(?:webkit|moz|ms|o)-([a-z-]+))(\s*:\s*[^;\r\n]+;?)/i.exec(
          lineStr,
        );
        if (declMatch) {
          const indent = declMatch[1];
          const prefixedProp = declMatch[2];
          const stdProp = declMatch[3];
          const rest = declMatch[4].endsWith(';') ? declMatch[4] : `${declMatch[4]};`;
          const insertPos = offsetToPos(doc, lineStartOff + declMatch[0].length);

          if (code === 'vendorPrefix') {
            actions.push({
              title: `Add standard property '${stdProp}'`,
              kind: 'quickfix',
              isPreferred: true,
              diagnostics: [diag],
              edit: {
                changes: {
                  [doc.uri]: [
                    {
                      range: { start: insertPos, end: insertPos },
                      newText: `\n${indent}${stdProp}${rest}`,
                    },
                  ],
                },
              },
            });
          } else if (code === 'compatibleVendorPrefixes') {
            // Suggest adding missing vendor prefix(es) mentioned in diagnostic message
            const missingMatch = /'(-[a-z-]+)'/g;
            const missingPrefixes: string[] = [];
            let pm: RegExpExecArray | null;
            while ((pm = missingMatch.exec(diag.message || '')) !== null) {
              if (pm[1] !== prefixedProp) missingPrefixes.push(pm[1]);
            }
            if (missingPrefixes.length > 0) {
              const additions = missingPrefixes
                .map((mp) => `\n${indent}${mp}${rest}`)
                .join('');
              actions.push({
                title: `Add missing vendor prefix (${missingPrefixes.join(', ')})`,
                kind: 'quickfix',
                isPreferred: true,
                diagnostics: [diag],
                edit: {
                  changes: {
                    [doc.uri]: [
                      {
                        range: { start: insertPos, end: insertPos },
                        newText: additions,
                      },
                    ],
                  },
                },
              });
            }
          }
        } else if (STANDARD_PREFIX_RE.test(doc.getText(diag.range))) {
          const propText = doc.getText(diag.range);
          const std = propText.replace(STANDARD_PREFIX_RE, '$1');
          actions.push({
            title: `Replace '${propText}' with standard '${std}'`,
            kind: 'quickfix',
            diagnostics: [diag],
            edit: {
              changes: {
                [doc.uri]: [{ range: diag.range, newText: std }],
              },
            },
          });
        }
      }

      // (b) `zeroUnits`: e.g. `0px` → `0`
      if (code === 'zeroUnits') {
        const rawVal = doc.getText(diag.range);
        if (/^[+-]?0+(?:\.0+)?[a-z%]+$/i.test(rawVal.trim())) {
          actions.push({
            title: `Remove unit ('${rawVal.trim()}' → '0')`,
            kind: 'quickfix',
            isPreferred: true,
            diagnostics: [diag],
            edit: {
              changes: {
                [doc.uri]: [{ range: diag.range, newText: '0' }],
              },
            },
          });
        }
      }

      // (c) `important`: remove `!important`
      if (code === 'important') {
        const raw = doc.getText(diag.range);
        if (/!important/i.test(raw)) {
          actions.push({
            title: "Remove '!important'",
            kind: 'quickfix',
            diagnostics: [diag],
            edit: {
              changes: {
                [doc.uri]: [{ range: diag.range, newText: '' }],
              },
            },
          });
        }
      }

      // (d) `emptyRules`: remove empty rule
      if (code === 'emptyRules') {
        const ruleStartOff = doc.offsetAt(diag.range.start);
        const closeBrace = text.indexOf('}', doc.offsetAt(diag.range.end));
        if (closeBrace >= 0) {
          actions.push({
            title: 'Remove empty ruleset',
            kind: 'quickfix',
            diagnostics: [diag],
            edit: {
              changes: {
                [doc.uri]: [
                  {
                    range: {
                      start: offsetToPos(doc, ruleStartOff),
                      end: offsetToPos(doc, closeBrace + 1),
                    },
                    newText: '',
                  },
                ],
              },
            },
          });
        }
      }

      // (e) `duplicateProperties`: remove duplicate declaration line
      if (code === 'duplicateProperties') {
        const lineStart = { line: diag.range.start.line, character: 0 };
        const nextLineStart = { line: diag.range.end.line + 1, character: 0 };
        actions.push({
          title: 'Remove duplicate property declaration',
          kind: 'quickfix',
          diagnostics: [diag],
          edit: {
            changes: {
              [doc.uri]: [
                {
                  range: { start: lineStart, end: nextLineStart },
                  newText: '',
                },
              ],
            },
          },
        });
      }
    }

    return actions;
  }

  // ─── Formatting (Document & Range) ───────────────────────────────────────────

  private onFormatting(params: any): TextEdit[] {
    const uri: string = params?.textDocument?.uri;
    const options = params?.options ?? {};
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc) return [];

    if (isCssLang(openDoc.languageId)) {
      if (this.getSetting(`${openDoc.languageId}.format.enable`, true) === false) return [];
      if (this.getSetting('css.format.enable', true) === false) return [];
      const svc = this.getCssService(openDoc.languageId);
      const fmtOpts = this.buildCssFormatConfig(openDoc.languageId, options);
      return svc.format(openDoc.doc, undefined, fmtOpts);
    }

    if (this.getSetting('html.format.enable', true) === false) return [];
    return this.htmlService.format(openDoc.doc, undefined, {
      tabSize: options.tabSize ?? this.getSetting('editor.tabSize', 2),
      insertSpaces: options.insertSpaces ?? this.getSetting('editor.insertSpaces', true),
      wrapLineLength: 120,
      indentInnerHtml: false,
      preserveNewLines: true,
    });
  }

  private onRangeFormatting(params: any): TextEdit[] {
    const uri: string = params?.textDocument?.uri;
    const range: Range = params?.range;
    const options = params?.options ?? {};
    const openDoc = this.getOpenDoc(uri);
    if (!openDoc || !range) return [];

    if (isCssLang(openDoc.languageId)) {
      if (this.getSetting(`${openDoc.languageId}.format.enable`, true) === false) return [];
      if (this.getSetting('css.format.enable', true) === false) return [];
      const svc = this.getCssService(openDoc.languageId);
      const fmtOpts = this.buildCssFormatConfig(openDoc.languageId, options);
      return svc.format(openDoc.doc, range, fmtOpts);
    }

    const embedded = this.getEmbeddedCssContextAt(openDoc, range.start);
    if (embedded && embedded.region.kind === 'style-tag') {
      const fmtOpts = this.buildCssFormatConfig(embedded.region.languageId, options);
      return embedded.cssService.format(embedded.virtualDoc, range, fmtOpts);
    }

    if (this.getSetting('html.format.enable', true) === false) return [];
    return this.htmlService.format(openDoc.doc, range, {
      tabSize: options.tabSize ?? this.getSetting('editor.tabSize', 2),
      insertSpaces: options.insertSpaces ?? this.getSetting('editor.insertSpaces', true),
      wrapLineLength: 120,
      indentInnerHtml: false,
      preserveNewLines: true,
    });
  }
}
