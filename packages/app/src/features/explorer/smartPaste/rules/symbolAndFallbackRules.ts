// src/features/explorer/smartPaste/rules/symbolAndFallbackRules.ts
// Naming rules for extracted top-level symbols, SQL tables, optional repeated fallback, and defaults.

import { formatByCaseStyle, resolveCaseStyleForSymbol } from '../conventions';
import { getLanguageProfileById } from '../languages';
import type { NamingRule, RawCandidate, RuleContext } from '../types';
import { WEIGHTS } from '../weights';

export const primarySymbolRule: NamingRule = {
  id: 'primary-symbol',
  applies: (ctx: RuleContext) => ctx.symbols.all.length > 0,
  produce: (ctx: RuleContext): RawCandidate[] => {
    const profile = getLanguageProfileById(ctx.language?.id);
    const ext = ctx.language?.ext ?? '.txt';
    const out: RawCandidate[] = [];

    ctx.symbols.all.slice(0, 4).forEach((sym, idx) => {
      const style = resolveCaseStyleForSymbol(profile, sym.kind, ctx.dominantCaseStyle);
      const formatted = formatByCaseStyle(sym.name, style) || sym.name;

      if (sym.kind === 'table') {
        out.push({
          fileName: `${formatted}.sql`,
          explicitName: true,
          reasonCode: 'primary-symbol',
          weight: WEIGHTS.primarySymbol + 5 - idx * 6,
          evidence: [
            { reasonCode: 'primary-symbol', weight: WEIGHTS.primarySymbol + 5, detail: sym.name },
          ],
        });
        out.push({
          fileName: `create_${formatted}_table.sql`,
          explicitName: true,
          reasonCode: 'secondary-symbol',
          weight: WEIGHTS.secondarySymbol - idx * 6,
          evidence: [
            { reasonCode: 'secondary-symbol', weight: WEIGHTS.secondarySymbol, detail: sym.name },
          ],
        });
        return;
      }

      const isPrimary = idx === 0;
      const baseWeight = isPrimary
        ? WEIGHTS.primarySymbol
        : Math.max(40, WEIGHTS.secondarySymbol - (idx - 1) * 8);
      const reasonCode = isPrimary ? 'primary-symbol' : 'secondary-symbol';

      out.push({
        fileName: `${formatted}${ext}`,
        explicitName: true,
        reasonCode,
        weight: baseWeight,
        evidence: [{ reasonCode, weight: baseWeight, detail: sym.name }],
      });
    });

    return out;
  },
};

export const repeatedFallbackRule: NamingRule = {
  id: 'repeated-fallback',
  applies: (ctx: RuleContext) =>
    ctx.symbols.all.length === 0 && ctx.symbols.repeatedFallback.length > 0,
  produce: (ctx: RuleContext): RawCandidate[] => {
    const profile = getLanguageProfileById(ctx.language?.id);
    const ext = ctx.language?.ext ?? '.txt';

    return ctx.symbols.repeatedFallback.slice(0, 2).map((item, idx) => {
      const style = resolveCaseStyleForSymbol(profile, 'function', ctx.dominantCaseStyle);
      const formatted = formatByCaseStyle(item.name, style) || item.name;
      const weight = WEIGHTS.repeatedSymbol - idx * 5;
      return {
        fileName: `${formatted}${ext}`,
        explicitName: true,
        reasonCode: 'repeated-symbol',
        weight,
        evidence: [
          { reasonCode: 'repeated-symbol', weight, detail: `${item.name} (${item.count}x)` },
        ],
      };
    });
  },
};

export const fallbackRule: NamingRule = {
  id: 'fallback',
  applies: () => true,
  produce: (ctx: RuleContext): RawCandidate[] => {
    const profile = getLanguageProfileById(ctx.language?.id);
    const base = profile?.fallbackBase ?? 'untitled';
    const ext = profile ? (ctx.language?.ext ?? profile.defaultExt) : '.txt';
    const name = `${base}${ext}`;

    return [
      {
        fileName: name,
        explicitName: true,
        reasonCode: 'fallback',
        weight: WEIGHTS.fallback,
        evidence: [{ reasonCode: 'fallback', weight: WEIGHTS.fallback, detail: name }],
      },
    ];
  },
};
