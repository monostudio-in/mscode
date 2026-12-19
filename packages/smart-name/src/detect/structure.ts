// packages/smart-name/src/detect/structure.ts
// Bounded depth-0 structural detector for SFCs and frontmatter markup (Vue, Svelte, Astro, MDX).

import type { StructureMatch } from '../types';
import { THRESHOLDS, WEIGHTS } from '../weights';

export interface TopLevelBlock {
  tag: string;
  attrs: string;
  start: number;
  end: number;
  content: string;
}

const KNOWN_SFC_TAGS = new Set(['template', 'script', 'style']);

function skipQuoted(text: string, idx: number): number {
  const quote = text[idx]!;
  let i = idx + 1;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    i += 1;
  }
  return text.length;
}

/**
 * Scans top-level `<template>`, `<script>`, and `<style>` blocks in linear time, bounded to 64 KB.
 */
export function scanTopLevelSfcBlocks(rawSample: string): TopLevelBlock[] {
  const sample = rawSample.slice(0, THRESHOLDS.maxStructureScanBytes);
  const blocks: TopLevelBlock[] = [];
  let i = 0;

  while (i < sample.length && blocks.length < 16) {
    // Skip HTML comments
    if (sample.startsWith('<!--', i)) {
      const endComment = sample.indexOf('-->', i + 4);
      if (endComment < 0) break;
      i = endComment + 3;
      continue;
    }

    if (sample[i] !== '<') {
      i += 1;
      continue;
    }

    const openMatch = /^<(template|script|style)\b/i.exec(sample.slice(i, i + 24));
    if (!openMatch) {
      i += 1;
      continue;
    }

    const tag = openMatch[1]!.toLowerCase();
    if (!KNOWN_SFC_TAGS.has(tag)) {
      i += 1;
      continue;
    }

    // Advance past opening tag `>`, respecting quoted attrs
    let j = i + openMatch[0].length;
    while (j < sample.length) {
      const ch = sample[j]!;
      if (ch === '"' || ch === "'") {
        j = skipQuoted(sample, j);
        continue;
      }
      if (ch === '>') break;
      j += 1;
    }
    if (j >= sample.length) break;

    const attrs = sample.slice(i + openMatch[0].length, j).trim();
    const contentStart = j + 1;
    const closeToken = `</${tag}`;
    const lowerSample = sample.toLowerCase();

    // Find matching closing tag (tracks nesting for <template> inside <template v-if>)
    let depth = 1;
    let cursor = contentStart;
    let closeStart = -1;
    let closeEnd = -1;

    while (cursor < sample.length && depth > 0) {
      const nextOpen = lowerSample.indexOf(`<${tag}`, cursor);
      const nextClose = lowerSample.indexOf(closeToken, cursor);
      if (nextClose < 0) break;

      if (nextOpen >= 0 && nextOpen < nextClose && /[\s>/]/.test(sample[nextOpen + tag.length + 1] ?? '')) {
        depth += 1;
        cursor = nextOpen + tag.length + 1;
        continue;
      }

      const afterClose = sample.indexOf('>', nextClose + closeToken.length);
      if (afterClose < 0) break;
      depth -= 1;
      if (depth === 0) {
        closeStart = nextClose;
        closeEnd = afterClose + 1;
        break;
      }
      cursor = afterClose + 1;
    }

    if (closeStart < 0) {
      i = contentStart;
      continue;
    }

    blocks.push({
      tag,
      attrs,
      start: i,
      end: closeEnd,
      content: sample.slice(contentStart, closeStart),
    });
    i = closeEnd;
  }

  return blocks;
}

function parseTagAttrs(rawAttrs: string): Record<string, string | boolean> {
  const attrs: Record<string, string | boolean> = {};
  const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rawAttrs)) !== null) {
    const key = m[1]!.toLowerCase();
    const val = m[2] ?? m[3] ?? m[4];
    attrs[key] = val !== undefined ? val : true;
  }
  return attrs;
}

/**
 * Detects multi-block SFC and frontmatter formats structurally (Vue, Svelte, Astro, MDX).
 */
export function detectStructuralMatches(rawSample: string): StructureMatch[] {
  const sample = rawSample.slice(0, THRESHOLDS.maxStructureScanBytes);
  const matches: StructureMatch[] = [];
  const blocks = scanTopLevelSfcBlocks(sample);
  const distinctTags = new Set(blocks.map((b) => b.tag));

  // 1. Svelte: <script> + markup + <style> or template/reactivity runes
  const hasSvelteSyntax =
    /\{#(?:if|each|await|key)\b/.test(sample) ||
    /\{@html\b/.test(sample) ||
    /\b(?:on:[a-z]+|bind:[a-z]+)=/.test(sample) ||
    /^\s*\$:\s+/m.test(sample) ||
    /\$state\s*\(/.test(sample);

  const hasVueSyntax =
    /\bv-(?:for|if|else|else-if|model|show|bind|on|slot)\b/.test(sample) ||
    /\b(?:defineProps|defineEmits|defineOptions|defineExpose)\b/.test(sample) ||
    blocks.some((b) => b.tag === 'script' && /\bsetup\b/i.test(b.attrs)) ||
    blocks.some((b) => b.tag === 'style' && /\bscoped\b/i.test(b.attrs));

  if (distinctTags.size >= 2 && (distinctTags.has('template') || (hasVueSyntax && !hasSvelteSyntax))) {
    const scriptBlock = blocks.find((b) => b.tag === 'script');
    matches.push({
      langId: 'vue',
      boost: WEIGHTS.structureBoostVue,
      suppress: ['typescript', 'javascript', 'tsx', 'jsx', 'html', 'xml', 'svelte'],
      detail: `sfc:${Array.from(distinctTags).join('+')}`,
      attrs: scriptBlock ? parseTagAttrs(scriptBlock.attrs) : undefined,
    });
  } else if (
    hasSvelteSyntax &&
    (distinctTags.has('script') || distinctTags.has('style') || /<[a-zA-Z]/.test(sample)) &&
    !distinctTags.has('template')
  ) {
    matches.push({
      langId: 'svelte',
      boost: WEIGHTS.structureBoostSvelte,
      suppress: ['typescript', 'javascript', 'tsx', 'jsx', 'html', 'xml', 'vue'],
      detail: 'sfc:svelte',
    });
  }

  // 2. Astro: leading `---` frontmatter fence + HTML/JSX markup
  const astroMatch = /^---\r?\n[\s\S]{1,4000}?\r?\n---\s*\r?\n([\s\S]+)/.exec(sample.trimStart());
  if (astroMatch && /<[A-Za-z][A-Za-z0-9-]*[\s>/]/.test(astroMatch[1]!)) {
    const frontmatter = sample.trimStart().slice(0, sample.trimStart().indexOf('---', 3));
    const looksLikeYamlFrontmatter = !/\b(?:const|let|import|export|interface|type)\b/.test(frontmatter);
    if (!looksLikeYamlFrontmatter) {
      matches.push({
        langId: 'astro',
        boost: WEIGHTS.structureBoostAstro,
        suppress: ['typescript', 'javascript', 'tsx', 'jsx', 'html', 'markdown', 'yaml'],
        detail: 'frontmatter+markup',
      });
    }
  }

  // 3. MDX: JS import/export lines combined with Markdown headings/prose and JSX tag
  const hasImportExport = /^(?:import|export)\s+.+/m.test(sample);
  const hasMdHeading = /^#{1,6}\s+\S+/m.test(sample);
  const hasJsxTag = /<[A-Z][A-Za-z0-9]*[\s>/]/.test(sample);
  if (hasImportExport && hasMdHeading && (hasJsxTag || !/\{/.test(sample.replace(/import\s*\{[^}]*\}/g, '')))) {
    matches.push({
      langId: 'mdx',
      boost: WEIGHTS.structureBoostMdx,
      suppress: ['markdown', 'tsx', 'jsx', 'typescript', 'javascript'],
      detail: 'import+markdown',
    });
  }

  return matches;
}
