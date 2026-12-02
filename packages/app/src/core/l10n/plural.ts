// packages/app/src/core/l10n/plural.ts

const pluralRulesCache = new Map<string, Intl.PluralRules>();

function getPluralRules(locale: string): Intl.PluralRules {
  const key = locale || 'en';
  let rules = pluralRulesCache.get(key);
  if (!rules) {
    try {
      rules = new Intl.PluralRules(key);
    } catch {
      rules = new Intl.PluralRules('en');
    }
    pluralRulesCache.set(key, rules);
  }
  return rules;
}

export function selectPluralCategory(
  count: number,
  locale: string,
): Intl.LDMLPluralRule {
  return getPluralRules(locale).select(count);
}

/**
 * Resolves a pluralized template using CLDR categories via Intl.PluralRules.
 * Checks optional category-specific entries (`${plural}#${category}`) first,
 * then exact count (`${plural}#=${count}`), then flat singular/plural keys,
 * and falls back to English singular/plural.
 */
export function resolvePluralTemplate(
  singular: string,
  plural: string,
  count: number,
  locale: string,
  bundle?: Readonly<Record<string, string>>,
): string {
  const category = selectPluralCategory(count, locale);

  if (bundle) {
    const exactMatch = bundle[`${plural}#=${count}`];
    if (typeof exactMatch === 'string' && exactMatch.length > 0) {
      return exactMatch;
    }

    const catMatch = bundle[`${plural}#${category}`];
    if (typeof catMatch === 'string' && catMatch.length > 0) {
      return catMatch;
    }

    if (category === 'one') {
      const singularHit = bundle[singular];
      if (typeof singularHit === 'string' && singularHit.length > 0) {
        return singularHit;
      }
    }

    const pluralHit = bundle[plural];
    if (typeof pluralHit === 'string' && pluralHit.length > 0) {
      return pluralHit;
    }
  }

  return category === 'one' ? singular : plural;
}
