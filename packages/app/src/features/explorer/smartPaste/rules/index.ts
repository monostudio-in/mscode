// src/features/explorer/smartPaste/rules/index.ts

import type { NamingRule, RawCandidate, RuleContext } from '../types';
import { fenceTitleRule, headerPathRule } from './headerAndFenceRules';
import { entryPointRule, mandatoryClassRule, testFileRule } from './languageRules';
import { markupRule, specialFileRule } from './specialAndMarkupRules';
import {
  fallbackRule,
  primarySymbolRule,
  repeatedFallbackRule,
} from './symbolAndFallbackRules';

const NAMING_RULES: readonly NamingRule[] = [
  headerPathRule,
  fenceTitleRule,
  mandatoryClassRule,
  testFileRule,
  specialFileRule,
  entryPointRule,
  markupRule,
  primarySymbolRule,
  repeatedFallbackRule,
  fallbackRule,
];

export function collectRuleCandidates(ctx: RuleContext): RawCandidate[] {
  const all: RawCandidate[] = [];
  for (const rule of NAMING_RULES) {
    if (!rule.applies(ctx)) continue;
    all.push(...rule.produce(ctx));
  }
  return all;
}
