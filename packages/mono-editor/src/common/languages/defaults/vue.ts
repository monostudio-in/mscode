import {
  coalesceLanguageSegments,
  delegateEmbeddedSlice,
  isOverTimeBudget,
  nowMs,
  resolveLineBudget,
} from '../tokenization/monarchEngine';
import { StateInterner } from '../tokenization/stateInterner';
import type { LanguageSegment, MonoToken } from '../tokenization/tokenTypes';
import {
  languages,
  type LineTokenizeResult,
  type MonoTokensProvider,
  type TokenizeLineOptions,
} from '../tokenization/TokensProvider';

type VueMode =
  | { kind: 'root'; templateDepth: number; scriptLang: string }
  | { kind: 'comment'; templateDepth: number; scriptLang: string }
  | {
      kind: 'openTag';
      tagName: string;
      templateDepth: number;
      scriptLang: string;
      tagScriptLang: string;
      tagStyleLang: string;
      tagTemplateLang: string;
    }
  | {
      kind: 'mustache';
      langId: string;
      innerState: unknown;
      templateDepth: number;
      scriptLang: string;
    }
  | {
      kind: 'embedded';
      tagName: 'script' | 'style' | 'template';
      langId: string;
      innerState: unknown;
      templateDepth: number;
      scriptLang: string;
    };

const vueInterner = new StateInterner<VueMode>();
const VUE_ROOT_ID = vueInterner.intern('root:0:javascript', () => ({
  kind: 'root',
  templateDepth: 0,
  scriptLang: 'javascript',
}));

function stateKeyOf(v: unknown): string {
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return String(v);
  if (v == null) return 'null';
  try {
    return JSON.stringify(v);
  } catch {
    return 'obj';
  }
}

function internVue(m: VueMode): number {
  if (m.kind === 'root' && m.templateDepth === 0 && m.scriptLang === 'javascript') {
    return VUE_ROOT_ID;
  }
  switch (m.kind) {
    case 'root':
      return vueInterner.intern(`root:${m.templateDepth}:${m.scriptLang}`, () => ({ ...m }));
    case 'comment':
      return vueInterner.intern(`comment:${m.templateDepth}:${m.scriptLang}`, () => ({ ...m }));
    case 'openTag':
      return vueInterner.intern(
        `tag:${m.tagName}:${m.templateDepth}:${m.scriptLang}:${m.tagScriptLang}:${m.tagStyleLang}:${m.tagTemplateLang}`,
        () => ({ ...m }),
      );
    case 'mustache':
      return vueInterner.intern(
        `mustache:${m.langId}:${m.templateDepth}:${m.scriptLang}:${stateKeyOf(m.innerState)}`,
        () => ({ ...m }),
      );
    case 'embedded':
      return vueInterner.intern(
        `emb:${m.tagName}:${m.langId}:${m.templateDepth}:${m.scriptLang}:${stateKeyOf(m.innerState)}`,
        () => ({ ...m }),
      );
  }
}

function resolveScriptAttrLang(attrName: string, attrVal: string, current: string): string {
  const name = attrName.toLowerCase();
  const val = attrVal.trim().toLowerCase();
  if (name === 'lang') {
    if (val === 'ts' || val === 'typescript') return 'typescript';
    if (val === 'tsx') return 'tsx';
    if (val === 'jsx') return 'jsx';
    if (val === 'js' || val === 'javascript' || val === '') return 'javascript';
    return 'plaintext';
  }
  if (name === 'type') {
    if (
      val === '' ||
      val === 'module' ||
      val === 'text/javascript' ||
      val === 'application/javascript' ||
      val === 'application/ecmascript' ||
      val === 'text/ecmascript'
    ) {
      return 'javascript';
    }
    if (val === 'text/typescript' || val === 'application/typescript' || val === 'ts') {
      return 'typescript';
    }
    if (
      val === 'application/json' ||
      val === 'application/ld+json' ||
      val === 'importmap' ||
      val === 'speculationrules'
    ) {
      return 'json';
    }
    return 'plaintext';
  }
  return current;
}

function resolveStyleAttrLang(attrName: string, attrVal: string, current: string): string {
  if (attrName.toLowerCase() !== 'lang') return current;
  const val = attrVal.trim().toLowerCase();
  if (val === '' || val === 'css' || val === 'postcss' || val === 'pcss') return 'css';
  if (val === 'scss' || val === 'sass') return 'scss';
  if (val === 'less') return 'less';
  if (val === 'stylus' || val === 'styl') return 'plaintext';
  return 'plaintext';
}

function resolveTemplateAttrLang(attrName: string, attrVal: string, current: string): string {
  if (attrName.toLowerCase() !== 'lang') return current;
  const val = attrVal.trim().toLowerCase();
  if (val === '' || val === 'html') return 'html';
  if (val === 'pug' || val === 'jade') return 'plaintext';
  return 'plaintext';
}

function isVueDirectiveAttr(attrName: string): boolean {
  const lower = attrName.toLowerCase();
  return (
    lower.startsWith('v-') ||
    lower.startsWith('@') ||
    lower.startsWith(':') ||
    lower.startsWith('#')
  );
}

function findRawEndTag(line: string, from: number, tagName: 'style' | 'script' | 'template'): number {
  const needle = `</${tagName}`;
  const lower = line.toLowerCase();
  let pos = from;
  while (pos < line.length) {
    const idx = lower.indexOf(needle, pos);
    if (idx < 0) return -1;
    const after = line[idx + needle.length];
    if (
      after === undefined ||
      after === '>' ||
      after === '/' ||
      after === ' ' ||
      after === '\t' ||
      after === '\r'
    ) {
      return idx;
    }
    pos = idx + needle.length;
  }
  return -1;
}

function findMustacheClose(line: string, from: number): number {
  let quote = '';
  for (let i = from; i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '}' && line[i + 1] === '}') {
      return i;
    }
  }
  return -1;
}

function pushMarkupSegment(segments: LanguageSegment[], start0: number, end0: number, templateDepth: number): void {
  if (end0 <= start0) return;
  segments.push({
    startColumn: start0 + 1,
    endColumn: end0 + 1,
    languageId: templateDepth > 0 ? 'html' : 'vue',
  });
}

/**
 * Stateful Vue SFC tokenizer supporting `<template>` (HTML / nested `<template>` / Pug),
 * `<script>` / `<script setup>` (JS/TS/JSX/TSX), `<style>` (CSS/SCSS/Less/Stylus),
 * Vue template directives (`v-*`, `@*`, `:*`, `#*`), and multiline mustache `{{ ... }}`.
 */
export function createVueTokensProvider(): MonoTokensProvider {
  return {
    languageId: 'vue',
    getInitialState: () => VUE_ROOT_ID,
    tokenizeLine(
      line: string,
      state: unknown,
      options?: TokenizeLineOptions,
    ): LineTokenizeResult {
      const { maxLineLength, timeBudgetMs } = resolveLineBudget(options);
      const len = line.length;
      const incomingId = typeof state === 'number' ? state : VUE_ROOT_ID;
      let mode: VueMode = vueInterner.get(incomingId) ?? {
        kind: 'root',
        templateDepth: 0,
        scriptLang: 'javascript',
      };

      const emptyLineLang =
        mode.kind === 'embedded' || mode.kind === 'mustache'
          ? mode.langId
          : mode.templateDepth > 0
            ? 'html'
            : undefined;

      if (len === 0) {
        return {
          tokens: [],
          endState: incomingId,
          languageSegments: emptyLineLang ? [{ startColumn: 1, endColumn: 1, languageId: emptyLineLang }] : undefined,
        };
      }
      if (len > maxLineLength) {
        return {
          tokens: [{ startColumn: 1, endColumn: len + 1, type: 'plain' }],
          endState: incomingId,
          languageSegments: emptyLineLang
            ? [{ startColumn: 1, endColumn: len + 1, languageId: emptyLineLang }]
            : undefined,
        };
      }

      const tokens: MonoToken[] = [];
      const segments: LanguageSegment[] = [];
      const startMs = nowMs();
      let i = 0;
      let steps = 0;

      while (i < len) {
        if (isOverTimeBudget(startMs, timeBudgetMs, ++steps)) {
          tokens.push({ startColumn: i + 1, endColumn: len + 1, type: 'plain' });
          break;
        }

        // 1. HTML comment
        if (mode.kind === 'comment') {
          const end = line.indexOf('-->', i);
          if (end < 0) {
            tokens.push({ startColumn: i + 1, endColumn: len + 1, type: 'comment' });
            pushMarkupSegment(segments, i, len, mode.templateDepth);
            i = len;
          } else {
            tokens.push({ startColumn: i + 1, endColumn: end + 4, type: 'comment' });
            pushMarkupSegment(segments, i, end + 3, mode.templateDepth);
            i = end + 3;
            mode = { kind: 'root', templateDepth: mode.templateDepth, scriptLang: mode.scriptLang };
          }
          continue;
        }

        // 2. Embedded <script>, <style>, or <template lang="pug">
        if (mode.kind === 'embedded') {
          const endIdx = findRawEndTag(line, i, mode.tagName);
          const sliceEnd = endIdx >= 0 ? endIdx : len;
          if (sliceEnd > i) {
            const slice = line.slice(i, sliceEnd);
            const nextInner = delegateEmbeddedSlice(
              mode.langId,
              slice,
              i,
              mode.innerState,
              tokens,
              options,
            );
            segments.push({ startColumn: i + 1, endColumn: sliceEnd + 1, languageId: mode.langId });
            mode = { ...mode, innerState: nextInner };
            i = sliceEnd;
          }
          if (endIdx >= 0) {
            const closeGt = line.indexOf('>', i);
            const tagNameEnd = i + 2 + mode.tagName.length;
            tokens.push({ startColumn: i + 1, endColumn: i + 3, type: 'punctuation' });
            tokens.push({ startColumn: i + 3, endColumn: tagNameEnd + 1, type: 'tag' });
            if (closeGt >= 0) {
              if (closeGt > tagNameEnd) {
                tokens.push({ startColumn: tagNameEnd + 1, endColumn: closeGt + 1, type: 'plain' });
              }
              tokens.push({ startColumn: closeGt + 1, endColumn: closeGt + 2, type: 'punctuation' });
              i = closeGt + 1;
            } else {
              i = tagNameEnd;
            }
            mode = { kind: 'root', templateDepth: mode.templateDepth, scriptLang: mode.scriptLang };
          }
          continue;
        }

        // 3. Multiline mustache interpolation {{ ... }}
        if (mode.kind === 'mustache') {
          const closeIdx = findMustacheClose(line, i);
          const sliceEnd = closeIdx >= 0 ? closeIdx : len;
          if (sliceEnd > i) {
            const slice = line.slice(i, sliceEnd);
            const nextInner = delegateEmbeddedSlice(
              mode.langId,
              slice,
              i,
              mode.innerState,
              tokens,
              options,
            );
            segments.push({ startColumn: i + 1, endColumn: sliceEnd + 1, languageId: mode.langId });
            mode = { ...mode, innerState: nextInner };
            i = sliceEnd;
          }
          if (closeIdx >= 0) {
            tokens.push({ startColumn: closeIdx + 1, endColumn: closeIdx + 3, type: 'punctuation' });
            pushMarkupSegment(segments, closeIdx, closeIdx + 2, mode.templateDepth);
            i = closeIdx + 2;
            mode = { kind: 'root', templateDepth: mode.templateDepth, scriptLang: mode.scriptLang };
          }
          continue;
        }

        // 4. Inside an opening tag `<tag attr="val" ...>`
        if (mode.kind === 'openTag') {
          const segDepth = mode.tagName === 'template' && mode.templateDepth === 0 ? 0 : mode.templateDepth;
          const ch = line[i]!;
          if (ch === ' ' || ch === '\t') {
            i++;
            continue;
          }
          if (ch === '/' && line[i + 1] === '>') {
            tokens.push({ startColumn: i + 1, endColumn: i + 3, type: 'punctuation' });
            pushMarkupSegment(segments, i, i + 2, segDepth);
            i += 2;
            mode = { kind: 'root', templateDepth: mode.templateDepth, scriptLang: mode.scriptLang };
            continue;
          }
          if (ch === '>') {
            tokens.push({ startColumn: i + 1, endColumn: i + 2, type: 'punctuation' });
            pushMarkupSegment(segments, i, i + 1, segDepth);
            i++;
            if (mode.tagName === 'style') {
              const langId = mode.tagStyleLang || 'css';
              const cssProvider = languages.getTokensProvider(langId);
              mode = {
                kind: 'embedded',
                tagName: 'style',
                langId,
                innerState: cssProvider?.getInitialState(),
                templateDepth: mode.templateDepth,
                scriptLang: mode.scriptLang,
              };
            } else if (mode.tagName === 'script') {
              const langId = mode.tagScriptLang || 'javascript';
              const innerProvider = languages.getTokensProvider(langId);
              mode = {
                kind: 'embedded',
                tagName: 'script',
                langId,
                innerState: innerProvider?.getInitialState(),
                templateDepth: mode.templateDepth,
                scriptLang: langId === 'plaintext' || langId === 'json' ? mode.scriptLang : langId,
              };
            } else if (mode.tagName === 'template') {
              if (mode.templateDepth === 0 && mode.tagTemplateLang === 'plaintext') {
                const plainProv = languages.getTokensProvider('plaintext');
                mode = {
                  kind: 'embedded',
                  tagName: 'template',
                  langId: 'plaintext',
                  innerState: plainProv?.getInitialState(),
                  templateDepth: 0,
                  scriptLang: mode.scriptLang,
                };
              } else {
                mode = {
                  kind: 'root',
                  templateDepth: mode.templateDepth + 1,
                  scriptLang: mode.scriptLang,
                };
              }
            } else {
              mode = { kind: 'root', templateDepth: mode.templateDepth, scriptLang: mode.scriptLang };
            }
            continue;
          }

          if (/[A-Za-z_:@#-]/.test(ch)) {
            let j = i + 1;
            while (j < len && /[A-Za-z0-9_:.@#\[\]-]/.test(line[j]!)) j++;
            const attrName = line.slice(i, j);
            const isDirective = isVueDirectiveAttr(attrName);
            tokens.push({
              startColumn: i + 1,
              endColumn: j + 1,
              type: isDirective ? 'decorator' : 'attribute',
            });
            pushMarkupSegment(segments, i, j, segDepth);
            i = j;

            let k = i;
            while (k < len && (line[k] === ' ' || line[k] === '\t')) k++;
            if (line[k] === '=') {
              tokens.push({ startColumn: k + 1, endColumn: k + 2, type: 'operator' });
              pushMarkupSegment(segments, k, k + 1, segDepth);
              k++;
              while (k < len && (line[k] === ' ' || line[k] === '\t')) k++;
              const q = line[k];
              if (q === '"' || q === "'") {
                let endQ = k + 1;
                while (endQ < len && line[endQ] !== q) endQ++;
                const rawVal = line.slice(k + 1, endQ);
                const fullEnd = endQ < len ? endQ + 1 : len;
                const lowerAttr = attrName.toLowerCase();

                if (lowerAttr === 'style' && rawVal.length > 0) {
                  tokens.push({ startColumn: k + 1, endColumn: k + 2, type: 'string' });
                  pushMarkupSegment(segments, k, k + 1, segDepth);
                  const cssProv = languages.getTokensProvider('css');
                  delegateEmbeddedSlice('css', rawVal, k + 1, cssProv?.getInitialState(), tokens, options);
                  segments.push({ startColumn: k + 2, endColumn: endQ + 1, languageId: 'css' });
                  if (endQ < len) {
                    tokens.push({ startColumn: endQ + 1, endColumn: endQ + 2, type: 'string' });
                    pushMarkupSegment(segments, endQ, endQ + 1, segDepth);
                  }
                } else if (isDirective && rawVal.length > 0 && !lowerAttr.startsWith('v-slot') && !lowerAttr.startsWith('#')) {
                  const exprLang = mode.scriptLang || 'javascript';
                  tokens.push({ startColumn: k + 1, endColumn: k + 2, type: 'string' });
                  pushMarkupSegment(segments, k, k + 1, segDepth);
                  const exprProv = languages.getTokensProvider(exprLang);
                  delegateEmbeddedSlice(exprLang, rawVal, k + 1, exprProv?.getInitialState(), tokens, options);
                  segments.push({ startColumn: k + 2, endColumn: endQ + 1, languageId: exprLang });
                  if (endQ < len) {
                    tokens.push({ startColumn: endQ + 1, endColumn: endQ + 2, type: 'string' });
                    pushMarkupSegment(segments, endQ, endQ + 1, segDepth);
                  }
                } else {
                  tokens.push({ startColumn: k + 1, endColumn: fullEnd + 1, type: 'string' });
                  pushMarkupSegment(segments, k, fullEnd, segDepth);
                }

                if (mode.tagName === 'script') {
                  mode = { ...mode, tagScriptLang: resolveScriptAttrLang(attrName, rawVal, mode.tagScriptLang) };
                } else if (mode.tagName === 'style') {
                  mode = { ...mode, tagStyleLang: resolveStyleAttrLang(attrName, rawVal, mode.tagStyleLang) };
                } else if (mode.tagName === 'template') {
                  mode = { ...mode, tagTemplateLang: resolveTemplateAttrLang(attrName, rawVal, mode.tagTemplateLang) };
                }
                i = fullEnd;
              } else if (k < len && !/[\s/>]/.test(line[k]!)) {
                let endV = k + 1;
                while (endV < len && !/[\s/>]/.test(line[endV]!)) endV++;
                const rawVal = line.slice(k, endV);
                tokens.push({ startColumn: k + 1, endColumn: endV + 1, type: 'string' });
                pushMarkupSegment(segments, k, endV, segDepth);
                if (mode.tagName === 'script') {
                  mode = { ...mode, tagScriptLang: resolveScriptAttrLang(attrName, rawVal, mode.tagScriptLang) };
                } else if (mode.tagName === 'style') {
                  mode = { ...mode, tagStyleLang: resolveStyleAttrLang(attrName, rawVal, mode.tagStyleLang) };
                } else if (mode.tagName === 'template') {
                  mode = { ...mode, tagTemplateLang: resolveTemplateAttrLang(attrName, rawVal, mode.tagTemplateLang) };
                }
                i = endV;
              } else {
                i = k;
              }
            }
            continue;
          }

          tokens.push({ startColumn: i + 1, endColumn: i + 2, type: 'punctuation' });
          pushMarkupSegment(segments, i, i + 1, segDepth);
          i++;
          continue;
        }

        // 5. Root SFC / HTML template mode
        const ch = line[i]!;

        // Mustache `{{ ... }}`
        if (ch === '{' && line[i + 1] === '{') {
          const exprLang = mode.scriptLang || 'javascript';
          tokens.push({ startColumn: i + 1, endColumn: i + 3, type: 'punctuation' });
          pushMarkupSegment(segments, i, i + 2, mode.templateDepth);
          const exprStart = i + 2;
          const exprProvider = languages.getTokensProvider(exprLang);
          const closeIdx = findMustacheClose(line, exprStart);
          if (closeIdx >= 0) {
            if (closeIdx > exprStart) {
              const slice = line.slice(exprStart, closeIdx);
              delegateEmbeddedSlice(exprLang, slice, exprStart, exprProvider?.getInitialState(), tokens, options);
              segments.push({ startColumn: exprStart + 1, endColumn: closeIdx + 1, languageId: exprLang });
            }
            tokens.push({ startColumn: closeIdx + 1, endColumn: closeIdx + 3, type: 'punctuation' });
            pushMarkupSegment(segments, closeIdx, closeIdx + 2, mode.templateDepth);
            i = closeIdx + 2;
          } else {
            if (exprStart < len) {
              const slice = line.slice(exprStart);
              const nextInner = delegateEmbeddedSlice(
                exprLang,
                slice,
                exprStart,
                exprProvider?.getInitialState(),
                tokens,
                options,
              );
              segments.push({ startColumn: exprStart + 1, endColumn: len + 1, languageId: exprLang });
              mode = {
                kind: 'mustache',
                langId: exprLang,
                innerState: nextInner,
                templateDepth: mode.templateDepth,
                scriptLang: mode.scriptLang,
              };
            } else {
              mode = {
                kind: 'mustache',
                langId: exprLang,
                innerState: exprProvider?.getInitialState(),
                templateDepth: mode.templateDepth,
                scriptLang: mode.scriptLang,
              };
            }
            i = len;
          }
          continue;
        }

        // Comment start `<!--`
        if (ch === '<' && line.startsWith('<!--', i)) {
          const end = line.indexOf('-->', i + 4);
          if (end >= 0) {
            tokens.push({ startColumn: i + 1, endColumn: end + 4, type: 'comment' });
            pushMarkupSegment(segments, i, end + 3, mode.templateDepth);
            i = end + 3;
          } else {
            tokens.push({ startColumn: i + 1, endColumn: len + 1, type: 'comment' });
            pushMarkupSegment(segments, i, len, mode.templateDepth);
            mode = { kind: 'comment', templateDepth: mode.templateDepth, scriptLang: mode.scriptLang };
            i = len;
          }
          continue;
        }

        // DOCTYPE / declaration `<!...>`
        if (ch === '<' && line[i + 1] === '!') {
          const end = line.indexOf('>', i + 2);
          const stop = end >= 0 ? end + 1 : len;
          tokens.push({ startColumn: i + 1, endColumn: stop + 1, type: 'macro' });
          pushMarkupSegment(segments, i, stop, mode.templateDepth);
          i = stop;
          continue;
        }

        // Closing tag `</tag>`
        if (ch === '<' && line[i + 1] === '/' && i + 2 < len && /[A-Za-z]/.test(line[i + 2]!)) {
          let j = i + 3;
          while (j < len && /[A-Za-z0-9_:-]/.test(line[j]!)) j++;
          const tagName = line.slice(i + 2, j).toLowerCase();
          tokens.push({ startColumn: i + 1, endColumn: i + 3, type: 'punctuation' });
          tokens.push({ startColumn: i + 3, endColumn: j + 1, type: 'tag' });
          let k = j;
          while (k < len && (line[k] === ' ' || line[k] === '\t')) k++;
          let stop = j;
          if (line[k] === '>') {
            tokens.push({ startColumn: k + 1, endColumn: k + 2, type: 'punctuation' });
            stop = k + 1;
          }
          let nextDepth = mode.templateDepth;
          let segDepth = mode.templateDepth;
          if (tagName === 'template' && mode.templateDepth > 0) {
            nextDepth = mode.templateDepth - 1;
            segDepth = nextDepth === 0 ? 0 : mode.templateDepth;
          }
          pushMarkupSegment(segments, i, stop, segDepth);
          mode = { kind: 'root', templateDepth: nextDepth, scriptLang: mode.scriptLang };
          i = stop;
          continue;
        }

        // Opening tag `<tag ...>`
        if (ch === '<' && i + 1 < len && /[A-Za-z]/.test(line[i + 1]!)) {
          let j = i + 2;
          while (j < len && /[A-Za-z0-9_:-]/.test(line[j]!)) j++;
          const tagName = line.slice(i + 1, j).toLowerCase();
          tokens.push({ startColumn: i + 1, endColumn: i + 2, type: 'punctuation' });
          tokens.push({ startColumn: i + 2, endColumn: j + 1, type: 'tag' });
          const segDepth = tagName === 'template' && mode.templateDepth === 0 ? 0 : mode.templateDepth;
          pushMarkupSegment(segments, i, j, segDepth);
          i = j;
          mode = {
            kind: 'openTag',
            tagName,
            templateDepth: mode.templateDepth,
            scriptLang: mode.scriptLang,
            tagScriptLang: 'javascript',
            tagStyleLang: 'css',
            tagTemplateLang: 'html',
          };
          continue;
        }

        // HTML entities `&amp;`, `&#x20;`
        if (ch === '&') {
          const m = /^&(?:#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/.exec(line.slice(i));
          if (m) {
            tokens.push({ startColumn: i + 1, endColumn: i + m[0].length + 1, type: 'constant' });
            pushMarkupSegment(segments, i, i + m[0].length, mode.templateDepth);
            i += m[0].length;
            continue;
          }
        }

        // Plain text run up to next `<`, `&`, or `{{`
        let next = i + 1;
        while (
          next < len &&
          line[next] !== '<' &&
          line[next] !== '&' &&
          !(line[next] === '{' && line[next + 1] === '{')
        ) {
          next++;
        }
        tokens.push({ startColumn: i + 1, endColumn: next + 1, type: 'plain' });
        pushMarkupSegment(segments, i, next, mode.templateDepth);
        i = next;
      }

      return {
        tokens,
        endState: internVue(mode),
        languageSegments: coalesceLanguageSegments(segments, 'vue'),
      };
    },
  };
}
