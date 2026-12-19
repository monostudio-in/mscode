// packages/smart-name/src/rules/symbolAndFallbackRules.ts
// Naming rules for extracted top-level symbols, SQL tables, topic terms (§D), repeated fallback, and defaults.

import { getLanguageProfileById } from '../langs';
import { formatByCaseStyle, resolveCaseStyleForSymbol } from '../naming/conventions';
import type { EvidenceItem, NamingRule, RawCandidate, RuleContext } from '../types';
import { WEIGHTS } from '../weights';

export const primarySymbolRule: NamingRule = {
  id: 'primary-symbol',
  applies: (ctx: RuleContext) => ctx.symbols.all.length > 0,
  produce: (ctx: RuleContext): RawCandidate[] => {
    const profile = getLanguageProfileById(ctx.language?.id);
    const ext = ctx.language?.ext ?? '.txt';
    const isDocumentMode =
      ctx.preprocess.documentShape === 'mixed' || Boolean(profile?.isDocument);
    const out: RawCandidate[] = [];
    const topTopic = ctx.topicTerms[0]?.term.toLowerCase();

    ctx.symbols.all.slice(0, 4).forEach((sym, idx) => {
      const style = resolveCaseStyleForSymbol(profile, sym.kind, ctx.dominantCaseStyle);
      const formatted = formatByCaseStyle(sym.name, style) || sym.name;

      if (sym.kind === 'table') {
        out.push({
          fileName: `${formatted}.sql`,
          explicitName: true,
          reasonCode: 'primary-symbol',
          weight: isDocumentMode ? WEIGHTS.documentCodeSymbolMax : WEIGHTS.primarySymbol + 5 - idx * 6,
          evidence: [{ reasonCode: 'primary-symbol', weight: WEIGHTS.primarySymbol + 5, detail: sym.name }],
        });
        out.push({
          fileName: `create_${formatted}_table.sql`,
          explicitName: true,
          reasonCode: 'secondary-symbol',
          weight: isDocumentMode ? WEIGHTS.documentCodeSymbolMax - 4 : WEIGHTS.secondarySymbol - idx * 6,
          evidence: [{ reasonCode: 'secondary-symbol', weight: WEIGHTS.secondarySymbol, detail: sym.name }],
        });
        return;
      }

      const isPrimary = idx === 0;
      let baseWeight = isPrimary
        ? WEIGHTS.primarySymbol
        : Math.max(40, WEIGHTS.secondarySymbol - (idx - 1) * 8);

      // B2: Code-block symbols inside mixed/markdown documents are capped as secondary evidence
      if (isDocumentMode) {
        baseWeight = Math.min(baseWeight, WEIGHTS.documentCodeSymbolMax - idx * 4);
      }

      // §D: Boost primary symbol when it also contains the dominant topic term
      const evidence: EvidenceItem[] = [
        { reasonCode: isPrimary ? 'primary-symbol' : 'secondary-symbol', weight: baseWeight, detail: sym.name },
      ];
      if (!isDocumentMode && topTopic && sym.name.toLowerCase().includes(topTopic)) {
        baseWeight += WEIGHTS.topicBoostOnSymbol;
        evidence.push({ reasonCode: 'topic-term', weight: WEIGHTS.topicBoostOnSymbol, detail: `symbol+topic:${topTopic}` });
      }

      out.push({
        fileName: `${formatted}${ext}`,
        explicitName: true,
        reasonCode: isPrimary ? 'primary-symbol' : 'secondary-symbol',
        weight: baseWeight,
        evidence,
      });
    });

    return out;
  },
};

export const topicTermRule: NamingRule = {
  id: 'topic-term',
  applies: (ctx: RuleContext) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    return (
      ctx.topicTerms.length > 0 &&
      ctx.preprocess.documentShape !== 'mixed' &&
      !profile?.isSfc
    );
  },
  produce: (ctx: RuleContext): RawCandidate[] => {
    const profile = getLanguageProfileById(ctx.language?.id);
    const ext = ctx.language?.ext ?? '.txt';
    const isDoc = Boolean(profile?.isDocument);

    return ctx.topicTerms.slice(0, 2).map((item, idx) => {
      const style = isDoc
        ? 'kebab'
        : resolveCaseStyleForSymbol(profile, 'class', ctx.dominantCaseStyle);
      const formatted = formatByCaseStyle(item.display, style) || item.display;
      const weight = WEIGHTS.topicTerm - idx * 5;
      return {
        fileName: `${formatted}${ext}`,
        explicitName: true,
        reasonCode: 'topic-term',
        weight,
        evidence: [{ reasonCode: 'topic-term', weight, detail: `${item.display} (${item.count}x)` }],
      };
    });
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
        evidence: [{ reasonCode: 'repeated-symbol', weight, detail: `${item.name} (${item.count}x)` }],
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
        skipTemplateAffix: true,
        evidence: [{ reasonCode: 'fallback', weight: WEIGHTS.fallback, detail: name }],
      },
    ];
  },
};
