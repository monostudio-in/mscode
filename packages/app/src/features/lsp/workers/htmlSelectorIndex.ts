// packages/app/src/features/lsp/workers/htmlSelectorIndex.ts
//
// Indexes HTML documents (tags, IDs, classes, and <link rel="stylesheet"> links)
// to provide context-aware CSS/SCSS/Less selector completions, hover summaries,
// and Go-to-Definition targets:
//   - `.|`          → all classes from linked/same HTML
//   - `#|`          → all IDs from linked/same HTML
//   - `div.|`       → classes appearing on <div> elements
//   - `div#|`       → IDs appearing on <div> elements
//   - `div#myid.|`  → classes appearing on <div id="myid" class="...">
//   - `#myid.|`     → classes appearing on <* id="myid" class="...">
//   - `.foo.|`      → classes co-occurring with `.foo` on the same element
//   - bare tag      → HTML tags present in linked/same HTML
//
// Explicitly disabled inside HTML inline `style="..."` attributes by callers.

export interface HtmlElementRecord {
  uri: string;
  fileName: string;
  tag: string;
  id: string | null;
  classes: string[];
  line: number;
  character: number;
  endCharacter: number;
}

export interface IndexedHtmlFile {
  uri: string;
  path: string;
  fileName: string;
  linkedStylesheetPaths: string[];
  linkedStylesheetBaseNames: string[];
  elements: HtmlElementRecord[];
  tags: Set<string>;
  classes: Set<string>;
  ids: Set<string>;
}

export interface SelectorCursorContext {
  kind: 'class' | 'id' | 'tag';
  prefix: string;
  /** 0-based character offset on the current line where the identifier (after `.` / `#`, or tag start) begins */
  replaceStartChar: number;
  /** 0-based character offset on the current line where the cursor sits */
  replaceEndChar: number;
  tagFilter: string | null;
  idFilter: string | null;
  classFilters: string[];
}

export interface SelectorCompletionCandidate {
  label: string;
  insertText: string;
  kind: 'class' | 'id' | 'tag';
  detail: string;
  documentation: string;
  count: number;
  fromLinkedHtml: boolean;
  replaceStartChar: number;
  replaceEndChar: number;
}

const VOID_OR_IGNORED_TAGS = new Set([
  'html', 'head', 'meta', 'title', 'link', 'style', 'script', 'base', 'noscript',
]);

function normalizePath(uriOrPath: string): string {
  let p = String(uriOrPath || '').replace(/^file:\/\//i, '');
  try {
    p = decodeURIComponent(p);
  } catch {
    /* keep raw */
  }
  p = p.replace(/\\/g, '/');
  if (!p.startsWith('/')) p = '/' + p;
  // Collapse /./ and /../
  const parts = p.split('/');
  const out: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      out.pop();
    } else {
      out.push(seg);
    }
  }
  return '/' + out.join('/');
}

function dirname(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx > 0 ? p.slice(0, idx) : '/';
}

function basename(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx >= 0 ? p.slice(idx + 1) : p;
}

function stripExt(name: string): string {
  return name.replace(/\.(?:css|scss|sass|less)$/i, '').toLowerCase();
}

function resolveRelativePath(fromFilePath: string, href: string): string | null {
  const clean = href.split(/[?#]/)[0].trim();
  if (!clean || /^(?:https?:|data:|\/\/|mailto:|javascript:)/i.test(clean)) return null;
  if (clean.startsWith('/')) {
    return normalizePath(clean);
  }
  const baseDir = dirname(fromFilePath);
  return normalizePath(`${baseDir}/${clean}`);
}

function computeLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLineChar(starts: number[], offset: number): { line: number; character: number } {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo, character: offset - starts[lo] };
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(attrText)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = val;
  }
  return attrs;
}

/**
 * Scan an HTML document cleanly (skipping comments, <script>, and <style> bodies)
 * and extract all elements, tags, IDs, classes, and stylesheet <link> references.
 */
export function parseHtmlForSelectors(uri: string, text: string): IndexedHtmlFile {
  const path = normalizePath(uri);
  const fileName = basename(path) || 'index.html';
  const lineStarts = computeLineStarts(text);

  const elements: HtmlElementRecord[] = [];
  const tags = new Set<string>();
  const classes = new Set<string>();
  const ids = new Set<string>();
  const linkedStylesheetPaths: string[] = [];
  const linkedStylesheetBaseNames: string[] = [];

  const len = text.length;
  let i = 0;

  while (i < len) {
    const lt = text.indexOf('<', i);
    if (lt < 0) break;

    // HTML comment
    if (text.startsWith('<!--', lt)) {
      const endComment = text.indexOf('-->', lt + 4);
      i = endComment < 0 ? len : endComment + 3;
      continue;
    }

    // Doctype / CDATA / processing instruction / closing tag
    const nextCh = text[lt + 1] ?? '';
    if (nextCh === '!' || nextCh === '?' || nextCh === '/') {
      const gt = text.indexOf('>', lt + 2);
      i = gt < 0 ? len : gt + 1;
      continue;
    }

    if (!/[A-Za-z]/.test(nextCh)) {
      i = lt + 1;
      continue;
    }

    // Parse start tag name
    let nameEnd = lt + 1;
    while (nameEnd < len && /[A-Za-z0-9:_-]/.test(text[nameEnd])) {
      nameEnd++;
    }
    const tag = text.slice(lt + 1, nameEnd).toLowerCase();

    // Scan to closing `>` honoring quotes
    let j = nameEnd;
    let quote = '';
    while (j < len) {
      const ch = text[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) break;

    const rawAttrs = text.slice(nameEnd, j);
    const selfClosing = rawAttrs.trimEnd().endsWith('/');
    const attrs = parseAttributes(rawAttrs);

    // Check stylesheet link: <link rel="stylesheet" href="styles.css">
    if (tag === 'link') {
      const rel = (attrs.rel || '').toLowerCase();
      const href = attrs.href || '';
      if (href && (rel.includes('stylesheet') || /\.(?:css|scss|less)(?:[?#].*)?$/i.test(href))) {
        const resolved = resolveRelativePath(path, href);
        if (resolved) {
          linkedStylesheetPaths.push(resolved);
          linkedStylesheetBaseNames.push(stripExt(basename(resolved)));
        }
      }
    }

    // Record element for CSS selector suggestions
    const idVal = (attrs.id || '').trim() || null;
    const classList = (attrs.class || '')
      .split(/\s+/)
      .map((c) => c.trim())
      .filter(Boolean);

    if (!VOID_OR_IGNORED_TAGS.has(tag) || idVal || classList.length > 0) {
      const startPos = offsetToLineChar(lineStarts, lt);
      const endPos = offsetToLineChar(lineStarts, nameEnd);
      elements.push({
        uri,
        fileName,
        tag,
        id: idVal,
        classes: classList,
        line: startPos.line,
        character: startPos.character,
        endCharacter: endPos.character,
      });
      tags.add(tag);
      if (idVal) ids.add(idVal);
      for (const cls of classList) classes.add(cls);
    }

    i = j + 1;

    // Skip raw text bodies of <script> and <style>
    if (!selfClosing && (tag === 'script' || tag === 'style')) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'ig');
      closeRe.lastIndex = i;
      const m = closeRe.exec(text);
      i = m ? m.index + m[0].length : len;
    }
  }

  return {
    uri,
    path,
    fileName,
    linkedStylesheetPaths,
    linkedStylesheetBaseNames,
    elements,
    tags,
    classes,
    ids,
  };
}

/**
 * Determine whether `offset` in a CSS / SCSS / Less document is in a selector position
 * (outside comments, strings, parentheses, and NOT in a CSS property-value position).
 */
export function detectSelectorContextAt(
  cssText: string,
  offset: number,
  languageId: 'css' | 'scss' | 'less' = 'css',
): SelectorCursorContext | null {
  const safeOffset = Math.max(0, Math.min(offset, cssText.length));

  // Walk from start up to cursor to track strings, comments, parens, and brace depth
  let inBlockComment = false;
  let inLineComment = false;
  let quote = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let lastDelimiterOffset = 0;

  for (let i = 0; i < safeOffset; i++) {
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
    if (ch === '[') {
      bracketDepth++;
      continue;
    }
    if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      lastDelimiterOffset = i + 1;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      lastDelimiterOffset = i + 1;
      continue;
    }
    if (ch === ';') {
      lastDelimiterOffset = i + 1;
    }
  }

  // Never suggest HTML selectors inside comments, strings, functions `(...)`, or attr selectors `[...]`
  if (inBlockComment || inLineComment || quote || parenDepth > 0 || bracketDepth > 0) {
    return null;
  }

  // Current statement slice since last `{`, `}`, or `;`
  const stmt = cssText.slice(lastDelimiterOffset, safeOffset);
  const trimmedStmt = stmt.trimStart();

  // At-rules like `@media ...`, `@import ...`, `@keyframes ...` are not HTML element selectors
  if (trimmedStmt.startsWith('@')) {
    return null;
  }

  // Inside `{ ... }` in plain CSS, declarations only (unless CSS Nesting explicitly uses `.` / `#` / `&`)
  // Also, if there is a `:` followed by whitespace or not followed by a pseudo-class/combinator, we are in a property value!
  if (braceDepth > 0) {
    // Property value position: e.g. `color: #|` or `background: .|` -> NEVER suggest HTML IDs/classes!
    if (/^[A-Za-z_-][\w-]*\s*:/.test(trimmedStmt)) {
      return null;
    }
    // SCSS/Less variable declaration `$foo: ...` or `@foo: ...`
    if (/^[$@][\w-]*\s*:/.test(trimmedStmt)) {
      return null;
    }
    // In plain CSS inside a block, only allow CSS Nesting selectors that explicitly start with `.`, `#`, or `&`
    if (languageId === 'css' && !/^[.#&]/.test(trimmedStmt)) {
      return null;
    }
  }

  // Extract current line prefix up to cursor for column calculations
  const lineStart = cssText.lastIndexOf('\n', safeOffset - 1) + 1;
  const cursorCol = safeOffset - lineStart;
  const linePrefix = cssText.slice(lineStart, safeOffset);

  // Extract the trailing compound selector (after whitespace, combinators `>`, `+`, `~`, `,`, `{`, `}`, `;`, `&`)
  // Examples:
  //   `.`          -> compound `.`
  //   `div.`       -> compound `div.`
  //   `div#myid.a` -> compound `div#myid.a`
  //   `main > ul li.item#` -> compound `li.item#`
  const compoundMatch = /(?:^|[\s>+~,{};&])([A-Za-z0-9_.*#:-]*)$/.exec(linePrefix);
  if (!compoundMatch) return null;
  const compound = compoundMatch[1];
  if (!compound) return null;

  // If the cursor is in a pseudo-class/element (`:hover`, `::before`), don't hijack with HTML classes/IDs
  const lastColon = compound.lastIndexOf(':');
  const lastDot = compound.lastIndexOf('.');
  const lastHash = compound.lastIndexOf('#');
  if (lastColon > Math.max(lastDot, lastHash)) {
    return null;
  }

  // Case 1: Class or ID completion (`... .prefix` or `... #prefix`)
  if (lastDot >= 0 || lastHash >= 0) {
    const isClass = lastDot > lastHash;
    const sepIdx = isClass ? lastDot : lastHash;
    const prefix = compound.slice(sepIdx + 1);
    // Prefix must be a valid CSS identifier fragment (or empty right after `.` / `#`)
    if (prefix && !/^[A-Za-z0-9_-]*$/.test(prefix)) {
      return null;
    }

    const beforeSep = compound.slice(0, sepIdx);
    const { tagFilter, idFilter, classFilters } = parseCompoundPrefix(beforeSep);

    return {
      kind: isClass ? 'class' : 'id',
      prefix,
      replaceStartChar: cursorCol - prefix.length,
      replaceEndChar: cursorCol,
      tagFilter,
      idFilter,
      classFilters,
    };
  }

  // Case 2: Bare HTML tag selector (only at top-level or right after a combinator, NOT inside a declaration block where properties live!)
  if (braceDepth === 0 && /^[A-Za-z][A-Za-z0-9-]*$/.test(compound)) {
    return {
      kind: 'tag',
      prefix: compound,
      replaceStartChar: cursorCol - compound.length,
      replaceEndChar: cursorCol,
      tagFilter: null,
      idFilter: null,
      classFilters: [],
    };
  }

  return null;
}

function parseCompoundPrefix(beforeSep: string): {
  tagFilter: string | null;
  idFilter: string | null;
  classFilters: string[];
} {
  let tagFilter: string | null = null;
  let idFilter: string | null = null;
  const classFilters: string[] = [];

  if (!beforeSep) {
    return { tagFilter, idFilter, classFilters };
  }

  // Match optional leading tag name, followed by any sequence of `#id` and `.class`
  let rest = beforeSep;
  const tagMatch = /^([A-Za-z][A-Za-z0-9_-]*)/.exec(rest);
  if (tagMatch) {
    tagFilter = tagMatch[1].toLowerCase();
    rest = rest.slice(tagMatch[0].length);
  }

  const partRe = /([.#])([A-Za-z0-9_-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = partRe.exec(rest)) !== null) {
    if (m[1] === '#') {
      idFilter = m[2];
    } else if (m[1] === '.') {
      classFilters.push(m[2]);
    }
  }

  return { tagFilter, idFilter, classFilters };
}

export class HtmlSelectorIndex {
  private files = new Map<string, IndexedHtmlFile>();

  updateHtmlFile(uri: string, content: string): void {
    const key = normalizePath(uri);
    this.files.set(key, parseHtmlForSelectors(uri, content));
  }

  removeFile(uri: string): void {
    const key = normalizePath(uri);
    this.files.delete(key);
  }

  clear(): void {
    this.files.clear();
  }

  hasHtmlFiles(): boolean {
    return this.files.size > 0;
  }

  /**
   * Resolve which HTML file(s) relate to `docUri`:
   * - If `isEmbeddedInHtml` is true, returns ONLY that HTML file.
   * - Otherwise, returns HTML files that explicitly `<link rel="stylesheet">` to this CSS/SCSS/Less file.
   * - If none explicitly link it, falls back to same-directory or workspace HTML files.
   */
  getRelatedHtmlFiles(
    docUri: string,
    isEmbeddedInHtml: boolean,
  ): { files: IndexedHtmlFile[]; linkedDirectly: boolean } {
    const targetPath = normalizePath(docUri);

    if (isEmbeddedInHtml) {
      const exact = this.files.get(targetPath);
      return { files: exact ? [exact] : [], linkedDirectly: true };
    }

    const targetBase = stripExt(basename(targetPath));
    const exactLinked: IndexedHtmlFile[] = [];
    const baseLinked: IndexedHtmlFile[] = [];

    for (const html of this.files.values()) {
      if (html.linkedStylesheetPaths.includes(targetPath)) {
        exactLinked.push(html);
      } else if (targetBase && html.linkedStylesheetBaseNames.includes(targetBase)) {
        baseLinked.push(html);
      }
    }

    if (exactLinked.length > 0) {
      return { files: exactLinked, linkedDirectly: true };
    }
    if (baseLinked.length > 0) {
      return { files: baseLinked, linkedDirectly: true };
    }

    // Fallback: HTML files in same folder first, else all workspace HTML files
    const dir = dirname(targetPath);
    const sameDir: IndexedHtmlFile[] = [];
    for (const html of this.files.values()) {
      if (dirname(html.path) === dir) sameDir.push(html);
    }
    if (sameDir.length > 0) {
      return { files: sameDir, linkedDirectly: false };
    }

    return { files: Array.from(this.files.values()), linkedDirectly: false };
  }

  /**
   * Compute context-aware selector completions for the given CSS/SCSS/Less buffer & offset.
   */
  getSelectorCompletions(
    docUri: string,
    cssText: string,
    offset: number,
    options: {
      languageId: 'css' | 'scss' | 'less';
      isEmbeddedInHtml: boolean;
      isInlineStyle: boolean;
    },
  ): SelectorCompletionCandidate[] {
    // CRITICAL: Never suggest HTML selectors/classes/IDs inside inline `style="..."`!
    if (options.isInlineStyle) return [];

    const ctx = detectSelectorContextAt(cssText, offset, options.languageId);
    if (!ctx) return [];

    const { files, linkedDirectly } = this.getRelatedHtmlFiles(docUri, options.isEmbeddedInHtml);
    if (files.length === 0) return [];

    const prefixLower = ctx.prefix.toLowerCase();

    // Filter elements matching any preceding compound constraints (`div`, `#myid`, `.card`)
    const matchingElements: HtmlElementRecord[] = [];
    for (const html of files) {
      for (const el of html.elements) {
        if (ctx.tagFilter && el.tag !== ctx.tagFilter) continue;
        if (ctx.idFilter && el.id !== ctx.idFilter) continue;
        if (ctx.classFilters.length > 0) {
          let allMatch = true;
          for (const reqCls of ctx.classFilters) {
            if (!el.classes.includes(reqCls)) {
              allMatch = false;
              break;
            }
          }
          if (!allMatch) continue;
        }
        matchingElements.push(el);
      }
    }

    if (matchingElements.length === 0) return [];

    // Aggregate candidates with metadata (which tags + which HTML files + occurrence count)
    const buckets = new Map<
      string,
      {
        count: number;
        tags: Set<string>;
        files: Set<string>;
        sample: string;
      }
    >();

    const recordCandidate = (value: string, el: HtmlElementRecord) => {
      if (!value) return;
      if (prefixLower && !value.toLowerCase().includes(prefixLower)) return;
      let b = buckets.get(value);
      if (!b) {
        const idAttr = el.id ? ` id="${el.id}"` : '';
        const clsAttr = el.classes.length ? ` class="${el.classes.join(' ')}"` : '';
        b = {
          count: 0,
          tags: new Set(),
          files: new Set(),
          sample: `<${el.tag}${idAttr}${clsAttr}>`,
        };
        buckets.set(value, b);
      }
      b.count++;
      b.tags.add(el.tag);
      b.files.add(el.fileName);
    };

    if (ctx.kind === 'class') {
      const alreadyPresent = new Set(ctx.classFilters);
      for (const el of matchingElements) {
        for (const cls of el.classes) {
          if (alreadyPresent.has(cls)) continue;
          recordCandidate(cls, el);
        }
      }
    } else if (ctx.kind === 'id') {
      for (const el of matchingElements) {
        if (el.id) recordCandidate(el.id, el);
      }
    } else if (ctx.kind === 'tag') {
      for (const el of matchingElements) {
        recordCandidate(el.tag, el);
      }
    }

    const out: SelectorCompletionCandidate[] = [];
    for (const [name, info] of buckets.entries()) {
      const fileList = Array.from(info.files).slice(0, 3).join(', ');
      const tagList = Array.from(info.tags).slice(0, 4).map((t) => `<${t}>`).join(', ');
      const scopeLabel = options.isEmbeddedInHtml
        ? 'HTML <style>'
        : linkedDirectly
          ? `Linked HTML (${fileList})`
          : `HTML (${fileList})`;

      const detail =
        ctx.kind === 'class'
          ? `.${name} — ${tagList} · ${scopeLabel}`
          : ctx.kind === 'id'
            ? `#${name} — ${tagList} · ${scopeLabel}`
            : `<${name}> — ${info.count}× in ${fileList}`;

      const documentation = [
        ctx.kind === 'class'
          ? `HTML class \`.${name}\` (${info.count} match${info.count === 1 ? '' : 'es'})`
          : ctx.kind === 'id'
            ? `HTML id \`#${name}\` (${info.count} match${info.count === 1 ? '' : 'es'})`
            : `HTML element \`<${name}>\` (${info.count} in document)`,
        '',
        '```html',
        info.sample,
        '```',
        `Source: \`${fileList}\``,
      ].join('\n');

      out.push({
        label: name,
        insertText: name,
        kind: ctx.kind,
        detail,
        documentation,
        count: info.count,
        fromLinkedHtml: linkedDirectly,
        replaceStartChar: ctx.replaceStartChar,
        replaceEndChar: ctx.replaceEndChar,
      });
    }

    // Sort: startsWith prefix first, then by frequency desc, then alphabetical
    out.sort((a, b) => {
      if (prefixLower) {
        const aStarts = a.label.toLowerCase().startsWith(prefixLower) ? 0 : 1;
        const bStarts = b.label.toLowerCase().startsWith(prefixLower) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
      }
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label);
    });

    return out;
  }

  /**
   * Look up HTML elements matching a `.class` or `#id` token for Hover or Go-to-Definition.
   */
  findHtmlMatchesForSelectorToken(
    docUri: string,
    tokenKind: 'class' | 'id',
    tokenName: string,
    isEmbeddedInHtml: boolean,
  ): HtmlElementRecord[] {
    const { files } = this.getRelatedHtmlFiles(docUri, isEmbeddedInHtml);
    const matches: HtmlElementRecord[] = [];
    for (const html of files) {
      for (const el of html.elements) {
        if (tokenKind === 'class' && el.classes.includes(tokenName)) {
          matches.push(el);
        } else if (tokenKind === 'id' && el.id === tokenName) {
          matches.push(el);
        }
      }
    }
    return matches;
  }
}

/**
 * Extract `<template>...</template>` markup (excluding pug/jade) from a Vue SFC
 * so HTML classes and IDs can feed `<style>` and workspace CSS selector completions.
 */
export function extractVueTemplateAsHtml(sfcText: string): string {
  const len = sfcText.length;
  let i = 0;
  let templateDepth = 0;
  let templateStart = -1;
  let skipPug = false;
  const parts: string[] = [];

  while (i < len) {
    const lt = sfcText.indexOf('<', i);
    if (lt < 0) break;

    if (sfcText.startsWith('<!--', lt)) {
      const end = sfcText.indexOf('-->', lt + 4);
      i = end < 0 ? len : end + 3;
      continue;
    }

    const nextCh = sfcText[lt + 1] ?? '';
    if (!/[A-Za-z/]/.test(nextCh)) {
      i = lt + 1;
      continue;
    }

    const isClose = nextCh === '/';
    const nameMatch = isClose
      ? /^<\/([A-Za-z][\w:-]*)/.exec(sfcText.slice(lt, lt + 64))
      : /^<([A-Za-z][\w:-]*)/.exec(sfcText.slice(lt, lt + 64));
    const tag = nameMatch ? nameMatch[1].toLowerCase() : '';

    let j = lt + 1;
    let quote = '';
    while (j < len) {
      const ch = sfcText[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) break;

    const rawAttrs = sfcText.slice(lt, j + 1);
    const selfClosing = !isClose && rawAttrs.slice(0, -1).trimEnd().endsWith('/');
    i = j + 1;

    if (!isClose && !selfClosing && (tag === 'script' || tag === 'style')) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
      const m = closeRe.exec(sfcText.slice(i));
      i = m ? i + m.index + m[0].length : len;
      continue;
    }

    if (tag === 'template') {
      if (!isClose && !selfClosing) {
        if (templateDepth === 0) {
          const langMatch = /\blang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/i.exec(rawAttrs);
          const lang = (langMatch?.[1] || langMatch?.[2] || langMatch?.[3] || 'html').trim().toLowerCase();
          skipPug = lang === 'pug' || lang === 'jade';
          templateStart = i;
        }
        templateDepth++;
      } else if (isClose && templateDepth > 0) {
        templateDepth--;
        if (templateDepth === 0) {
          if (!skipPug && templateStart >= 0 && lt > templateStart) {
            parts.push(sfcText.slice(templateStart, lt));
          }
          templateStart = -1;
          skipPug = false;
        }
      }
    }
  }

  return parts.join('\n');
}

export interface HtmlClassIdAttrContext {
  kind: 'class' | 'id';
  prefix: string;
  replaceStartChar: number;
  replaceEndChar: number;
  existingValues: string[];
}

/**
 * Detect if the caret sits inside an HTML/Vue static `class="..."` or `id="..."` attribute value.
 */
export function detectHtmlClassIdAttrContext(
  fullText: string,
  offset: number,
): HtmlClassIdAttrContext | null {
  const safeOffset = Math.max(0, Math.min(offset, fullText.length));
  const before = fullText.slice(0, safeOffset);

  const lastLt = before.lastIndexOf('<');
  const lastGt = before.lastIndexOf('>');
  if (lastLt < 0 || lastLt < lastGt) return null;

  // Ignore closing tags, comments, doctype
  const afterLt = before.slice(lastLt);
  if (/^<(?:\/|!|\?)/.test(afterLt)) return null;

  // Match trailing unclosed `class="...` / `id="...` (skip dynamic Vue `:class=` / `v-bind:class=`)
  const attrMatch = /(?:^|[\s"'=])(class|id)\s*=\s*(["'])([^"']*)$/i.exec(afterLt);
  if (!attrMatch) return null;

  const matchStartInAfterLt = attrMatch.index;
  const fullPrefixInTag = afterLt.slice(0, matchStartInAfterLt + attrMatch[0].length - attrMatch[3].length - attrMatch[2].length - attrMatch[1].length);
  // Check character immediately before attr name isn't `:` (e.g. `:class="..."`)
  const attrNamePos = afterLt.length - attrMatch[3].length - attrMatch[2].length - 1;
  const eqSlice = afterLt.slice(0, attrNamePos + 1);
  const nameRe = /([:a-zA-Z_-]*)(class|id)\s*=\s*$/i.exec(eqSlice);
  if (!nameRe || nameRe[1].includes(':') || nameRe[1].toLowerCase().startsWith('v-')) {
    return null;
  }
  void fullPrefixInTag;

  const kind = attrMatch[1].toLowerCase() === 'id' ? 'id' : 'class';
  const rawValue = attrMatch[3];
  const tokenMatch = /([A-Za-z0-9_-]*)$/.exec(rawValue);
  const prefix = tokenMatch ? tokenMatch[1] : '';

  const lineStart = fullText.lastIndexOf('\n', safeOffset - 1) + 1;
  const cursorCol = safeOffset - lineStart;

  const beforeToken = rawValue.slice(0, rawValue.length - prefix.length);
  const existingValues =
    kind === 'class'
      ? beforeToken.split(/\s+/).map((v) => v.trim()).filter(Boolean)
      : [];

  return {
    kind,
    prefix,
    replaceStartChar: cursorCol - prefix.length,
    replaceEndChar: cursorCol,
    existingValues,
  };
}

