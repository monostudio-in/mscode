// packages/app/src/core/services/lsp/providers/terminalCssSelectors.ts
//
// Context-aware `.class` and `#id` selector completion for Terminal LSP mode
// (vscode-css-language-server / vscode-html-language-server / vue-language-server).
// Also filters out bogus pseudo-elements/pseudo-classes (e.g. `::after`, `::backdrop`)
// that external CSS language servers emit after `.` or `#`.

import * as monaco from '@/core/mono';
import {
  detectHtmlClassIdAttrContext,
  detectSelectorContextAt,
  extractVueTemplateAsHtml,
  HtmlSelectorIndex,
} from '@/features/lsp/workers/htmlSelectorIndex';
export { extractVueTemplateAsHtml };
import { isNonLspModel, toLspUri } from '../utils/uriHelpers';

type CssDialect = 'css' | 'scss' | 'less';

export interface TerminalStyleContext {
  cssLang: CssDialect;
  cssText: string;
  cssOffset: number;
  isEmbeddedInHtml: boolean;
  isInlineStyle: boolean;
  isVue: boolean;
}

export interface TerminalSelectorResult {
  isSelectorContext: boolean;
  kind?: 'class' | 'id';
  items: monaco.languages.CompletionItem[];
}

const WORKSPACE_WEB_FILES = new Map<string, string>();

const HTML_EXT_RE = /\.(?:html?|xhtml|shtml)$/i;
const CSS_EXT_RE = /\.(?:css|scss|less)$/i;

function normalizePath(uriOrPath: string): string {
  let p = String(uriOrPath || '').replace(/^file:\/\//i, '');
  try {
    p = decodeURIComponent(p);
  } catch {
    /* keep raw */
  }
  p = p.replace(/\\/g, '/');
  if (!p.startsWith('/')) p = '/' + p;
  return p;
}

function basename(p: string): string {
  const clean = normalizePath(p);
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

export function setTerminalWorkspaceWebFiles(
  files: ReadonlyArray<{ uri: string; text: string }>,
): void {
  WORKSPACE_WEB_FILES.clear();
  for (const f of files) {
    if (!f?.uri || typeof f.text !== 'string') continue;
    WORKSPACE_WEB_FILES.set(normalizePath(f.uri), f.text);
  }
}

export function getTerminalWorkspaceWebFiles(): Array<{ uri: string; text: string }> {
  const out: Array<{ uri: string; text: string }> = [];
  for (const [p, text] of WORKSPACE_WEB_FILES.entries()) {
    out.push({ uri: toLspUri(p), text });
  }
  return out;
}

export function clearTerminalWorkspaceWebFiles(): void {
  WORKSPACE_WEB_FILES.clear();
}

function parseStyleDialect(tagHeader: string): CssDialect {
  const m = /\b(?:lang|type)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/i.exec(tagHeader);
  const raw = (m?.[1] || m?.[2] || m?.[3] || '').trim().toLowerCase();
  if (raw.includes('scss')) return 'scss';
  if (raw.includes('less')) return 'less';
  return 'css';
}

/**
 * Determine if `cursorOffset` is inside a CSS / SCSS / Less stylesheet context
 * (top-level stylesheet, `<style>` inside HTML, or `<style>` inside Vue SFC).
 * Never returns a context for inline `style="..."` attributes or markup/script regions.
 */
export function detectTerminalStyleContext(
  fullText: string,
  cursorOffset: number,
  languageId: string,
): TerminalStyleContext | null {
  const lang = languageId.toLowerCase();
  if (lang === 'css' || lang === 'scss' || lang === 'less') {
    return {
      cssLang: lang,
      cssText: fullText,
      cssOffset: cursorOffset,
      isEmbeddedInHtml: false,
      isInlineStyle: false,
      isVue: false,
    };
  }

  const isHtml = lang === 'html' || lang === 'handlebars' || lang === 'razor';
  const isVue = lang === 'vue';
  if (!isHtml && !isVue) return null;

  const safeOffset = Math.max(0, Math.min(cursorOffset, fullText.length));
  const len = fullText.length;
  let i = 0;

  while (i < safeOffset) {
    const lt = fullText.indexOf('<', i);
    if (lt < 0 || lt >= safeOffset) break;

    if (fullText.startsWith('<!--', lt)) {
      const endComment = fullText.indexOf('-->', lt + 4);
      if (endComment < 0 || endComment + 3 > safeOffset) return null;
      i = endComment + 3;
      continue;
    }

    const nextCh = fullText[lt + 1] ?? '';
    if (!/[A-Za-z/]/.test(nextCh)) {
      i = lt + 1;
      continue;
    }

    const isClose = nextCh === '/';
    const nameMatch = isClose
      ? /^<\/([A-Za-z][\w:-]*)/.exec(fullText.slice(lt, lt + 64))
      : /^<([A-Za-z][\w:-]*)/.exec(fullText.slice(lt, lt + 64));
    const tag = nameMatch ? nameMatch[1].toLowerCase() : '';

    let j = lt + 1;
    let quote = '';
    while (j < len) {
      const ch = fullText[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= safeOffset) {
      // Caret is inside an opening/closing tag (including inline `style="..."`) — never selector context
      return null;
    }

    const tagHeader = fullText.slice(lt, j + 1);
    const selfClosing = !isClose && tagHeader.slice(0, -1).trimEnd().endsWith('/');
    i = j + 1;

    if (!isClose && !selfClosing && tag === 'style') {
      const closeMatch = /<\/style\s*>/i.exec(fullText.slice(i));
      const bodyEnd = closeMatch ? i + closeMatch.index : len;
      if (safeOffset >= i && safeOffset <= bodyEnd) {
        return {
          cssLang: parseStyleDialect(tagHeader),
          cssText: fullText.slice(i, bodyEnd),
          cssOffset: safeOffset - i,
          isEmbeddedInHtml: true,
          isInlineStyle: false,
          isVue,
        };
      }
      i = closeMatch ? i + closeMatch.index + closeMatch[0].length : len;
      continue;
    }

    if (!isClose && !selfClosing && tag === 'script') {
      const closeMatch = /<\/script\s*>/i.exec(fullText.slice(i));
      const bodyEnd = closeMatch ? i + closeMatch.index : len;
      if (safeOffset >= i && safeOffset <= bodyEnd) return null;
      i = closeMatch ? i + closeMatch.index + closeMatch[0].length : len;
    }
  }

  return null;
}

function scanCssDeclaredSelectors(
  css: string,
  kind: 'class' | 'id',
  prefixLow: string,
  source: string,
  skipOffset: number | null,
  results: Map<string, string>,
  languageId: CssDialect = 'css',
): void {
  let inBlockComment = false;
  let inLineComment = false;
  let quote = '';
  let braceDepth = 0;
  let inValue = false;
  const len = css.length;
  const targetPrefix = kind === 'class' ? '.' : '#';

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

    if (ch === targetPrefix && !inValue) {
      const prev = i > 0 ? css[i - 1] : '';
      if (kind === 'class' && /\d/.test(prev)) continue;

      let end = i + 1;
      while (end < len && /[A-Za-z0-9_-]/.test(css[end])) end++;
      if (end === i + 1) continue;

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
}

function collectLiveModelsMap(): {
  htmlDocs: Map<string, string>;
  cssDocs: Map<string, { text: string; lang: CssDialect }>;
} {
  const htmlDocs = new Map<string, string>();
  const cssDocs = new Map<string, { text: string; lang: CssDialect }>();

  for (const [p, text] of WORKSPACE_WEB_FILES.entries()) {
    if (HTML_EXT_RE.test(p)) {
      htmlDocs.set(p, text);
    } else if (CSS_EXT_RE.test(p)) {
      const lang: CssDialect = p.endsWith('.scss') ? 'scss' : p.endsWith('.less') ? 'less' : 'css';
      cssDocs.set(p, { text, lang });
    } else if (/\.vue$/i.test(p)) {
      const tpl = extractVueTemplateAsHtml(text);
      if (tpl) htmlDocs.set(p, tpl);
    }
  }

  try {
    const models: any[] = [];
    for (const m of monaco.editor.getModels?.() ?? []) {
      if (m && !isNonLspModel(m)) models.push(m);
    }
    for (const ed of monaco.editor.getEditors?.() ?? []) {
      const m = ed?.getModel?.();
      if (m && !isNonLspModel(m)) models.push(m);
    }
    for (const m of models) {
      const lang = String(m.getLanguageId?.() ?? '').toLowerCase();
      const rawUri = m.uri?.toString?.() ?? '';
      if (!rawUri) continue;
      const p = normalizePath(toLspUri(rawUri));
      const text = typeof m.getValue === 'function' ? String(m.getValue()) : '';
      if (lang === 'html' || lang === 'handlebars' || lang === 'razor') {
        htmlDocs.set(p, text);
      } else if (lang === 'css' || lang === 'scss' || lang === 'less') {
        cssDocs.set(p, { text, lang });
      } else if (lang === 'vue') {
        const tpl = extractVueTemplateAsHtml(text);
        if (tpl) htmlDocs.set(p, tpl);
      }
    }
  } catch {
    /* ignore outside editor runtime */
  }

  return { htmlDocs, cssDocs };
}

/**
 * Compute `.class` and `#id` selector completions for terminal-mode CSS/SCSS/Less,
 * HTML `<style>`, and Vue `<style>` blocks.
 */
export function getTerminalSelectorCompletions(
  model: any,
  position: { lineNumber: number; column: number },
  docUriOverride?: string,
  offsetOverride?: number,
): TerminalSelectorResult {
  const fullText = String(model?.getValue?.() ?? '');
  const langId = String(model?.getLanguageId?.() ?? '').toLowerCase();
  const docUri = docUriOverride || toLspUri(model?.uri?.toString?.() ?? '') || 'file:///untitled';

  let cursorOffset = offsetOverride;
  if (cursorOffset == null) {
    if (typeof model?.getOffsetAt === 'function') {
      cursorOffset = model.getOffsetAt(position.lineNumber, position.column);
    } else {
      let off = 0;
      for (let l = 1; l < position.lineNumber; l++) {
        off += String(model.getLineContent(l) ?? '').length + 1;
      }
      cursorOffset = Math.min(fullText.length, off + position.column - 1);
    }
  }

  const styleCtx = detectTerminalStyleContext(fullText, cursorOffset, langId);
  if (!styleCtx || styleCtx.isInlineStyle) {
    return { isSelectorContext: false, items: [] };
  }

  const selectorCtx = detectSelectorContextAt(styleCtx.cssText, styleCtx.cssOffset, styleCtx.cssLang);
  if (!selectorCtx || (selectorCtx.kind !== 'class' && selectorCtx.kind !== 'id')) {
    return { isSelectorContext: false, items: [] };
  }

  const currentPath = normalizePath(docUri);
  const { htmlDocs, cssDocs } = collectLiveModelsMap();

  const index = new HtmlSelectorIndex();
  for (const [p, text] of htmlDocs.entries()) {
    index.updateHtmlFile(`file://${p}`, text);
  }
  if (styleCtx.isVue) {
    const vueHtml = extractVueTemplateAsHtml(fullText);
    if (vueHtml) index.updateHtmlFile(`file://${currentPath}`, vueHtml);
  } else if (styleCtx.isEmbeddedInHtml) {
    index.updateHtmlFile(`file://${currentPath}`, fullText);
  }

  const prefixLen = Math.max(0, selectorCtx.replaceEndChar - selectorCtx.replaceStartChar);
  const replaceRange: monaco.IRange = {
    startLineNumber: position.lineNumber,
    endLineNumber: position.lineNumber,
    startColumn: Math.max(1, position.column - prefixLen),
    endColumn: position.column,
  };

  const K = monaco.languages.CompletionItemKind;
  const itemKind = selectorCtx.kind === 'class' ? K.Class : K.Variable;
  const seenNames = new Set<string>();
  const items: monaco.languages.CompletionItem[] = [];

  if (index.hasHtmlFiles()) {
    const htmlCandidates = index.getSelectorCompletions(
      `file://${currentPath}`,
      styleCtx.cssText,
      styleCtx.cssOffset,
      {
        languageId: styleCtx.cssLang,
        isEmbeddedInHtml: styleCtx.isEmbeddedInHtml,
        isInlineStyle: false,
      },
    );
    for (let i = 0; i < htmlCandidates.length; i++) {
      const cand = htmlCandidates[i];
      if (seenNames.has(cand.label)) continue;
      seenNames.add(cand.label);
      items.push({
        label: cand.label,
        kind: itemKind,
        detail: cand.detail,
        documentation: cand.documentation ? { value: cand.documentation } : undefined,
        insertText: cand.insertText,
        range: replaceRange,
        sortText: `00_html_${String(i).padStart(4, '0')}_${cand.label}`,
        filterText: cand.label,
      });
    }
  }

  const hasCompoundConstraint = Boolean(
    selectorCtx.tagFilter || selectorCtx.idFilter || selectorCtx.classFilters.length > 0,
  );
  if (!hasCompoundConstraint || items.length === 0) {
    const cssDeclared = new Map<string, string>();
    const prefixLow = selectorCtx.prefix.toLowerCase();
    scanCssDeclaredSelectors(
      styleCtx.cssText,
      selectorCtx.kind,
      prefixLow,
      basename(currentPath) || 'current',
      styleCtx.cssOffset,
      cssDeclared,
      styleCtx.cssLang,
    );

    if (!styleCtx.isEmbeddedInHtml) {
      for (const [p, entry] of cssDocs.entries()) {
        if (p === currentPath) continue;
        scanCssDeclaredSelectors(
          entry.text,
          selectorCtx.kind,
          prefixLow,
          basename(p),
          null,
          cssDeclared,
          entry.lang,
        );
      }
    }

    const sortedCss = Array.from(cssDeclared.entries())
      .map(([name, source]) => ({ name, source }))
      .sort((a, b) => {
        if (prefixLow) {
          const as = a.name.toLowerCase().startsWith(prefixLow) ? 0 : 1;
          const bs = b.name.toLowerCase().startsWith(prefixLow) ? 0 : 1;
          if (as !== bs) return as - bs;
        }
        return a.name.localeCompare(b.name);
      });

    const sym = selectorCtx.kind === 'class' ? '.' : '#';
    for (let i = 0; i < sortedCss.length; i++) {
      const entry = sortedCss[i];
      if (seenNames.has(entry.name)) continue;
      seenNames.add(entry.name);
      items.push({
        label: entry.name,
        kind: itemKind,
        detail: `${sym}${entry.name} — CSS (${entry.source})`,
        insertText: entry.name,
        range: replaceRange,
        sortText: `01_css_${String(i).padStart(4, '0')}_${entry.name}`,
        filterText: entry.name,
      });
    }
  }

  return {
    isSelectorContext: true,
    kind: selectorCtx.kind,
    items,
  };
}

/**
 * Strip bogus CSS server suggestions (e.g. `::after`, `::backdrop`, `:hover`,
 * property names, units) when the caret is completing `.class` or `#id`.
 */
export function filterTerminalSelectorNoise(
  serverItems: readonly monaco.languages.CompletionItem[],
  textBeforeCursor: string,
  seenNames?: ReadonlySet<string>,
): monaco.languages.CompletionItem[] {
  // If user actually typed `:` after `.class:` / tag, do not strip pseudos
  if (/:[A-Za-z-]*$/.test(textBeforeCursor)) return [...serverItems];

  const K = monaco.languages.CompletionItemKind;
  const noisyKinds = new Set<number>([
    K.Property,
    K.Unit,
    K.Value,
    K.Color,
    K.Keyword,
  ]);

  const out: monaco.languages.CompletionItem[] = [];
  for (const item of serverItems) {
    const rawLabel = typeof item.label === 'string' ? item.label : String(item.label?.label ?? '');
    const trimmed = rawLabel.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(':') || trimmed.startsWith('@')) continue;
    if (typeof item.kind === 'number' && noisyKinds.has(item.kind)) continue;
    const stripped = trimmed.replace(/^[.#]/, '');
    if (seenNames && seenNames.has(stripped)) continue;
    out.push(item);
  }
  return out;
}

function extractInlineStyleBlocksText(fullText: string): Array<{ css: string; lang: CssDialect }> {
  const blocks: Array<{ css: string; lang: CssDialect }> = [];
  const re = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(fullText)) !== null) {
    blocks.push({ css: m[2] ?? '', lang: parseStyleDialect(m[1] ?? '') });
  }
  return blocks;
}

/**
 * Suggest CSS classes or IDs declared in same-file `<style>` blocks and workspace CSS/SCSS/Less
 * files when typing inside HTML/Vue `class="..."` or `id="..."` attributes.
 */
export function getHtmlAttrSelectorCompletions(
  model: any,
  position: { lineNumber: number; column: number },
  docUriOverride?: string,
  offsetOverride?: number,
): monaco.languages.CompletionItem[] {
  const fullText = String(model?.getValue?.() ?? '');
  const langId = String(model?.getLanguageId?.() ?? '').toLowerCase();
  if (langId !== 'html' && langId !== 'handlebars' && langId !== 'razor' && langId !== 'vue') {
    return [];
  }

  let cursorOffset = offsetOverride;
  if (cursorOffset == null) {
    if (typeof model?.getOffsetAt === 'function') {
      cursorOffset = model.getOffsetAt(position.lineNumber, position.column);
    } else {
      let off = 0;
      for (let l = 1; l < position.lineNumber; l++) {
        off += String(model.getLineContent(l) ?? '').length + 1;
      }
      cursorOffset = Math.min(fullText.length, off + position.column - 1);
    }
  }

  const attrCtx = detectHtmlClassIdAttrContext(fullText, cursorOffset);
  if (!attrCtx) return [];

  const docUri = docUriOverride || toLspUri(model?.uri?.toString?.() ?? '') || 'file:///untitled';
  const currentPath = normalizePath(docUri);
  const { cssDocs } = collectLiveModelsMap();
  const cssDeclared = new Map<string, string>();
  const prefixLow = attrCtx.prefix.toLowerCase();

  const localSource = basename(currentPath) || 'current';
  for (const blk of extractInlineStyleBlocksText(fullText)) {
    scanCssDeclaredSelectors(blk.css, attrCtx.kind, prefixLow, localSource, null, cssDeclared, blk.lang);
  }
  for (const [p, entry] of cssDocs.entries()) {
    if (p === currentPath) continue;
    scanCssDeclaredSelectors(entry.text, attrCtx.kind, prefixLow, basename(p), null, cssDeclared, entry.lang);
  }

  const existing = new Set(attrCtx.existingValues);
  const sorted = Array.from(cssDeclared.entries())
    .filter(([name]) => !existing.has(name))
    .map(([name, source]) => ({ name, source }))
    .sort((a, b) => {
      if (prefixLow) {
        const as = a.name.toLowerCase().startsWith(prefixLow) ? 0 : 1;
        const bs = b.name.toLowerCase().startsWith(prefixLow) ? 0 : 1;
        if (as !== bs) return as - bs;
      }
      return a.name.localeCompare(b.name);
    });

  const prefixLen = Math.max(0, attrCtx.replaceEndChar - attrCtx.replaceStartChar);
  const replaceRange: monaco.IRange = {
    startLineNumber: position.lineNumber,
    endLineNumber: position.lineNumber,
    startColumn: Math.max(1, position.column - prefixLen),
    endColumn: position.column,
  };
  const K = monaco.languages.CompletionItemKind;
  const itemKind = attrCtx.kind === 'class' ? K.Class : K.Variable;
  const sym = attrCtx.kind === 'class' ? '.' : '#';

  return sorted.map((entry, i) => ({
    label: entry.name,
    kind: itemKind,
    detail: `${sym}${entry.name} — CSS (${entry.source})`,
    insertText: entry.name,
    range: replaceRange,
    sortText: `00_css_${String(i).padStart(4, '0')}_${entry.name}`,
    filterText: entry.name,
  }));
}

