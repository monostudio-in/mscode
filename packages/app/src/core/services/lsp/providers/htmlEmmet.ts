// Emmet for HTML completions, built on `vscode-emmet-helper` — the same engine VS Code's Emmet
// extension uses (official `emmet` expander + VS Code's abbreviation extraction/validation), so
// `!`, `div.`, `p#foo`, `div#pokemon`, `ul>li*3`, `html:5`, `lorem` … behave exactly like VS Code.
//
// This file is pure (no editor/monaco import): `htmlLocationAt` decides *where* Emmet may appear
// (VS Code only offers it in element text — never inside a tag, attribute value, comment, <script>
// or <style>), `htmlEmmetSuggestions` runs the helper and returns neutral items for completion.ts.

import { doComplete } from 'vscode-emmet-helper';
import { TextDocument } from 'vscode-languageserver-textdocument';

export type HtmlLocation = 'text' | 'tag' | 'attr-value' | 'comment' | 'script' | 'style';

const RAW_TEXT = new Set(['script', 'style']);

/** Characters that start an Emmet expression; same list as VS Code's Emmet extension for HTML. */
export const HTML_EMMET_TRIGGER_CHARACTERS: readonly string[] = [
  '!', '.', '#', '}', ':', '*', '$', ']', '/', '>', '+',
];

/** Trigger characters advertised by the HTML language server (`vscode-html-languageserver`). */
export const HTML_LS_TRIGGER_CHARACTERS: readonly string[] = ['.', ':', '<', '"', '=', '/'];

/** Trigger characters for CSS / SCSS / Less completions. */
export const CSS_LS_TRIGGER_CHARACTERS: readonly string[] = [
  ':', ';', '(', '.', '#', '-', '@', '/', '!', '"', "'",
];

/**
 * Classify the position `offset` of an HTML document with a single forward scan.
 * Tolerant of broken markup: a lone `<` followed by a non-name character stays text.
 */
export function htmlLocationAt(text: string, offset: number): HtmlLocation {
  const end = Math.min(Math.max(0, offset), text.length);
  let i = 0;
  while (i < end) {
    if (text.startsWith('<!--', i)) {
      const close = text.indexOf('-->', i + 4);
      if (close < 0 || close + 3 > end) return 'comment';
      i = close + 3;
      continue;
    }
    if (text[i] !== '<' || !/[A-Za-z/!?]/.test(text[i + 1] ?? '')) {
      i++;
      continue;
    }
    // inside a start/end tag: `<name ...>` honouring quoted attribute values
    const nameMatch = /^<([A-Za-z][\w:-]*)/.exec(text.slice(i, i + 64));
    const name = nameMatch ? nameMatch[1]!.toLowerCase() : '';
    let j = i + 1;
    let quote = '';
    let closed = false;
    while (j < end) {
      const c = text[j]!;
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === '>') {
        closed = true;
        break;
      }
      j++;
    }
    if (!closed) return quote ? 'attr-value' : 'tag';
    const selfClosed = text[j - 1] === '/';
    i = j + 1;
    if (name && RAW_TEXT.has(name) && !selfClosed) {
      const re = new RegExp(`</${name}\\s*>`, 'i');
      const m = re.exec(text.slice(i));
      if (!m || i + m.index >= end) return name as HtmlLocation;
      i += m.index + m[0].length;
    }
  }
  return 'text';
}

/**
 * Classify `offset` inside a Vue SFC: only returns `'text'` when the caret sits
 * inside an HTML `<template>...</template>` body (excluding `<script>`, `<style>`,
 * `<template lang="pug">`, comments, open tags, and attribute values).
 */
export function vueTemplateLocationAt(text: string, offset: number): HtmlLocation {
  const end = Math.min(Math.max(0, offset), text.length);
  let i = 0;
  let templateDepth = 0;
  let templateLang = 'html';

  while (i < end) {
    if (text.startsWith('<!--', i)) {
      const close = text.indexOf('-->', i + 4);
      if (close < 0 || close + 3 > end) return 'comment';
      i = close + 3;
      continue;
    }
    if (text[i] !== '<' || !/[A-Za-z/!?]/.test(text[i + 1] ?? '')) {
      i++;
      continue;
    }

    const isClose = text[i + 1] === '/';
    const nameMatch = isClose
      ? /^<\/([A-Za-z][\w:-]*)/.exec(text.slice(i, i + 64))
      : /^<([A-Za-z][\w:-]*)/.exec(text.slice(i, i + 64));
    const name = nameMatch ? nameMatch[1]!.toLowerCase() : '';

    let j = i + 1;
    let quote = '';
    let closed = false;
    while (j < end) {
      const c = text[j]!;
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === '>') {
        closed = true;
        break;
      }
      j++;
    }
    if (!closed) return quote ? 'attr-value' : 'tag';
    const tagSrc = text.slice(i, j + 1);
    const selfClosed = text[j - 1] === '/';
    i = j + 1;

    if (!isClose && !selfClosed) {
      if (name === 'script' || name === 'style') {
        const re = new RegExp(`</${name}\\s*>`, 'i');
        const m = re.exec(text.slice(i));
        if (!m || i + m.index >= end) return name as HtmlLocation;
        i += m.index + m[0].length;
        continue;
      }
      if (name === 'template') {
        if (templateDepth === 0) {
          const langMatch = /\blang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/i.exec(tagSrc);
          templateLang = (langMatch?.[1] || langMatch?.[2] || langMatch?.[3] || 'html').trim().toLowerCase();
          if (templateLang === 'pug' || templateLang === 'jade') {
            const re = /<\/template\s*>/i;
            const m = re.exec(text.slice(i));
            if (!m || i + m.index >= end) return 'tag';
            i += m.index + m[0].length;
            templateLang = 'html';
            continue;
          }
        }
        templateDepth++;
      }
    } else if (isClose && name === 'template' && templateDepth > 0) {
      templateDepth--;
      if (templateDepth === 0) templateLang = 'html';
    }
  }

  return templateDepth > 0 && templateLang !== 'pug' && templateLang !== 'jade' ? 'text' : 'tag';
}

export interface EmmetSuggestion {
  label: string;
  detail: string;
  /** Markdown preview of the expansion. */
  documentation: string;
  /** Snippet body (`${1}` / `$0` tab stops). */
  insertText: string;
  /** 1-based, single line. */
  startColumn: number;
  endColumn: number;
  sortText?: string;
  filterText?: string;
}

const CONFIG: Parameters<typeof doComplete>[3] = {
  showExpandedAbbreviation: 'always',
  showAbbreviationSuggestions: true,
  syntaxProfiles: {},
  variables: {},
  preferences: {},
};

function docText(d: unknown): string {
  if (typeof d === 'string') return d;
  const v = (d as { value?: unknown } | undefined)?.value;
  return typeof v === 'string' ? v : '';
}

/**
 * Emmet suggestions for the caret at (`column`, 1-based) of `lineText`, only when the caret is in
 * element text (`location === 'text'`). Returns [] everywhere else — so the palette stays closed.
 */
export function htmlEmmetSuggestions(
  lineText: string,
  column: number,
  location: HtmlLocation,
): EmmetSuggestion[] {
  if (location !== 'text') return [];
  const before = lineText.slice(0, Math.max(0, column - 1));
  if (!before.trim()) return [];
  let list;
  try {
    // One-line document: the helper only reads the current line, so cost is independent of file size.
    const doc = TextDocument.create('file:///emmet.html', 'html', 1, lineText);
    list = doComplete(doc, { line: 0, character: before.length }, 'html', CONFIG);
  } catch {
    return [];
  }
  const out: EmmetSuggestion[] = [];
  for (const it of list?.items ?? []) {
    const te = it.textEdit as { range?: { start: { character: number }; end: { character: number } }; newText?: string } | undefined;
    const insertText = te?.newText ?? it.insertText;
    if (!insertText) continue;
    out.push({
      label: typeof it.label === 'string' ? it.label : String(it.label),
      detail: it.detail ?? 'Emmet Abbreviation',
      documentation: docText(it.documentation),
      insertText,
      startColumn: (te?.range?.start.character ?? before.length) + 1,
      endColumn: (te?.range?.end.character ?? before.length) + 1,
      sortText: it.sortText,
      filterText: it.filterText,
    });
  }

  // `vscode-emmet-helper` treats `!!` as prefix of `!!!` rather than an alias of `<!DOCTYPE html>`.
  if (/(?:^|[^!])!!$/.test(before) && !out.some((it) => it.label === '!!')) {
    out.unshift({
      label: '!!',
      detail: 'Emmet Abbreviation',
      documentation: '```html\n<!DOCTYPE html>\n```',
      insertText: '<!DOCTYPE html>$0',
      startColumn: before.length - 1,
      endColumn: before.length + 1,
      sortText: '0_!!',
      filterText: '!!',
    });
  }

  return out;
}

/**
 * Emmet stylesheet suggestions (e.g. `m10` → `margin: 10px;`, `df` → `display: flex;`)
 * for CSS, SCSS, and Less declarations.
 */
export function cssEmmetSuggestions(
  lineText: string,
  column: number,
  syntax: 'css' | 'scss' | 'less' = 'css',
): EmmetSuggestion[] {
  const before = lineText.slice(0, Math.max(0, column - 1));
  const tok = /([A-Za-z][A-Za-z0-9#%-]*)$/.exec(before);
  console.log(`[CSS-Emmet] before="${before.slice(-20)}" tok=${tok?.[1]} syntax=${syntax}`);
  if (!tok) return [];
  const charBefore = before[before.length - tok[1].length - 1] ?? '';
  if (charBefore && /[.#$@:\-]/.test(charBefore)) return [];

  let list;
  try {
    const doc = TextDocument.create(`file:///emmet.${syntax}`, syntax, 1, lineText);
    list = doComplete(doc, { line: 0, character: before.length }, syntax, CONFIG);
  } catch {
    return [];
  }

  const CSS_PROPS = [
    'display','flex-direction','justify-content','align-items','flex-wrap','gap',
    'grid-template-columns','grid-template-rows','position','top','right','bottom','left',
    'z-index','width','height','min-width','max-width','min-height','max-height',
    'margin','padding','border','border-radius','outline','box-sizing','box-shadow',
    'background','background-color','background-image','background-attachment','background-repeat',
    'color','opacity','overflow','font-family','font-size','font-weight','line-height',
    'letter-spacing','text-align','text-decoration','white-space','cursor','pointer-events',
    'transition','transform','animation','backdrop-filter','filter',
  ];
  const out: EmmetSuggestion[] = [];
  // Prefix property matches (bac → background, background-color, background-attachment)
  const prefix = tok[1].toLowerCase();
  for (const prop of CSS_PROPS) {
    if (prop.startsWith(prefix) && prop !== prefix) {
      out.push({
        label: prop,
        detail: 'CSS property',
        documentation: '',
        insertText: prop + ': ${1};',
        startColumn: before.length - tok[1].length + 1,
        endColumn: before.length + 1,
        sortText: '0_' + prop,
        filterText: prefix,
      });
    }
  }
  for (const it of list?.items ?? []) {
    const te = it.textEdit as { range?: { start: { character: number }; end: { character: number } }; newText?: string } | undefined;
    let insertText = te?.newText ?? it.insertText;
    if (!insertText) continue;
    // Ensure cursor placeholder for property completions (background:|; )
    if (!insertText.includes('$') && /:\s*$/.test(insertText.replace(/;$/, ''))) {
      insertText = insertText.replace(/;\s*$/, '') + '${1};';
    } else if (!insertText.includes('$') && insertText.endsWith(';')) {
      insertText = insertText.slice(0, -1) + '${1};';
    }
    out.push({
      label: typeof it.label === 'string' ? it.label : String(it.label),
      detail: it.detail ?? 'Emmet CSS Abbreviation',
      documentation: docText(it.documentation),
      insertText,
      startColumn: (te?.range?.start.character ?? (before.length - tok[1].length)) + 1,
      endColumn: (te?.range?.end.character ?? before.length) + 1,
      sortText: it.sortText,
      filterText: it.filterText ?? tok[1],
    });
  }
  return out;
}