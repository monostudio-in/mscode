// packages/smart-name/src/rules/index.ts

import type { NamingRule, RawCandidate, RuleContext } from '../types';
import { documentProfileRule } from './documents';
import { fenceTitleRule, headerPathRule } from './headerAndFenceRules';
import { entryPointRule, mandatoryClassRule, testFileRule } from './languageRules';
import { sfcRule } from './sfc';
import { markupRule } from './specialAndMarkupRules';
import { specialFileRule } from './specialFiles';
import {
  fallbackRule,
  primarySymbolRule,
  repeatedFallbackRule,
  topicTermRule,
} from './symbolAndFallbackRules';

const NAMING_RULES: readonly NamingRule[] = [
  headerPathRule,
  fenceTitleRule,
  mandatoryClassRule,
  testFileRule,
  specialFileRule,
  documentProfileRule,
  entryPointRule,
  sfcRule,
  markupRule,
  primarySymbolRule,
  topicTermRule,
  repeatedFallbackRule,
  fallbackRule,
];

export function collectRuleCandidates(ctx: RuleContext): RawCandidate[] {
  const all: RawCandidate[] = [];
  for (const rule of NAMING_RULES) {
    try {
      if (!rule.applies(ctx)) continue;
      all.push(...rule.produce(ctx));
    } catch {
      // Stage isolation: a failing rule never breaks the pipeline
    }
  }
  return all;
}
