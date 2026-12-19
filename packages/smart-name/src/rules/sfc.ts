// packages/smart-name/src/rules/sfc.ts
// Table-driven naming rules for Vue, Svelte, and Astro SFCs (B1).
// Applies multi-word component naming and respects kebab-case sibling conventions.

import { scanTopLevelSfcBlocks } from '../detect/structure';
import { formatByCaseStyle } from '../text/case';
import { singularize } from '../text/grammar';
import type { NamingRule, RawCandidate, RuleContext } from '../types';
import { WEIGHTS } from '../weights';

interface SfcHeuristicRow {
  id: string;
  extract: (template: string, script: string, entities: string[]) => string | null;
  weightDelta: number;
}

function toPascalWord(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9]/g, '');
  if (!clean) return '';
  return clean[0]!.toUpperCase() + clean.slice(1);
}

function extractEntityInterfaces(script: string): string[] {
  const out: string[] = [];
  const re = /\b(?:interface|type)\s+([A-Z][A-Za-z0-9]*)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(script)) !== null) {
    const name = m[1]!;
    if (!/^(?:Props|Emits|State|Options|Config)$/.test(name)) {
      out.push(name);
    }
  }
  return out;
}

const SFC_HEURISTICS: readonly SfcHeuristicRow[] = [
  {
    id: 'v-for-list',
    extract: (template, script) => {
      const m = /\bv-for\s*=\s*["']\s*\(?([a-zA-Z_]\w*)(?:\s*,\s*\w+)?\)?\s+in\s+([a-zA-Z_]\w*)/i.exec(template);
      if (!m?.[1] || !m?.[2]) return null;
      const itemVar = m[1];
      const listVar = m[2];
      // Verify plural/array variable exists in script or template
      const hasRefArray =
        new RegExp(`\\b${listVar}\\s*=\\s*(?:ref|reactive)\\s*(?:<[^>]+>)?\\s*\\(\\s*\\[`).test(script) ||
        listVar.toLowerCase().endsWith('s');
      if (!hasRefArray) return null;
      return `${toPascalWord(singularize(itemVar))}List`;
    },
    weightDelta: 4,
  },
  {
    id: 'svelte-each-list',
    extract: (template) => {
      const m = /\{#each\s+([a-zA-Z_]\w*)\s+as\s+([a-zA-Z_]\w*)/.exec(template);
      if (!m?.[2]) return null;
      return `${toPascalWord(singularize(m[2]))}List`;
    },
    weightDelta: 4,
  },
  {
    id: 'form-submit',
    extract: (template, script, entities) => {
      if (!/<form\b/i.test(template) && !/@submit(?:\.prevent)?=/.test(template)) return null;
      if (entities[0]) return `${toPascalWord(entities[0])}Form`;
      const fnMatch = /\bfunction\s+(?:add|create|submit|save)([A-Z][A-Za-z0-9]*)\b/.exec(script);
      if (fnMatch?.[1]) return `${toPascalWord(fnMatch[1])}Form`;
      return null;
    },
    weightDelta: 0,
  },
  {
    id: 'props-entity-card',
    extract: (_template, script, entities) => {
      if (!/\bdefineProps\b/.test(script)) return null;
      if (entities.length === 1) return `${toPascalWord(entities[0]!)}Card`;
      return null;
    },
    weightDelta: -6,
  },
  {
    id: 'script-entity-manager',
    extract: (_template, script, entities) => {
      if (entities[0] && /\b(?:add|remove|delete|toggle|update)[A-Z]/.test(script)) {
        return `${toPascalWord(entities[0])}Manager`;
      }
      return null;
    },
    weightDelta: -8,
  },
];

function ensureMultiWordComponent(name: string): string {
  const words = formatByCaseStyle(name, 'kebab').split('-').filter(Boolean);
  if (words.length >= 2 || name.toLowerCase() === 'app') return name;
  return `${toPascalWord(name)}Item`;
}

export const sfcRule: NamingRule = {
  id: 'sfc-naming',
  applies: (ctx: RuleContext) =>
    ctx.language?.id === 'vue' || ctx.language?.id === 'svelte' || ctx.language?.id === 'astro',
  produce: (ctx: RuleContext): RawCandidate[] => {
    const langId = ctx.language!.id;
    const ext = ctx.language!.ext || `.${langId}`;
    const sample = ctx.preprocess.analysisSample;
    const blocks = scanTopLevelSfcBlocks(sample);

    const template = blocks.find((b) => b.tag === 'template')?.content ?? sample;
    const script = blocks.filter((b) => b.tag === 'script').map((b) => b.content).join('\n') || sample;
    const entities = extractEntityInterfaces(script);

    const style = ctx.dominantCaseStyle === 'kebab' ? 'kebab' : 'pascal';
    const out: RawCandidate[] = [];
    const seen = new Set<string>();

    const pushComp = (rawName: string, weight: number, detail: string) => {
      const multi = ensureMultiWordComponent(rawName);
      const formatted = formatByCaseStyle(multi, style);
      if (!formatted || seen.has(formatted.toLowerCase())) return;
      seen.add(formatted.toLowerCase());
      out.push({
        fileName: `${formatted}${ext}`,
        explicitName: true,
        reasonCode: 'sfc-rule',
        weight,
        evidence: [{ reasonCode: 'sfc-rule', weight, detail }],
      });
    };

    // Explicit defineOptions({ name }) / export default { name } wins first; skip plain <script setup> handlers
    if (
      ctx.symbols.primary &&
      (ctx.symbols.primary.kind === 'component' || ctx.symbols.primary.kind === 'default-export')
    ) {
      pushComp(ctx.symbols.primary.name, WEIGHTS.sfcRule + 6, `symbol:${ctx.symbols.primary.name}`);
    }

    for (const row of SFC_HEURISTICS) {
      const result = row.extract(template, script, entities);
      if (result) {
        pushComp(result, WEIGHTS.sfcRule + row.weightDelta, row.id);
      }
    }

    // Topic fallback if no structural heuristic matched
    if (out.length === 0 && ctx.topicTerms[0]) {
      const topicPascal = formatByCaseStyle(ctx.topicTerms[0].display, 'pascal');
      if (topicPascal) {
        pushComp(`${topicPascal}View`, WEIGHTS.sfcRule - 12, `topic:${ctx.topicTerms[0].display}`);
      }
    }

    return out;
  },
};
