// src/features/explorer/smartPaste/rules/languageRules.ts
// Profile-driven rules: MandatoryClass, EntryPoint, and TestFile.
// Zero per-language conditionals — behavior comes purely from LanguageProfile metadata.

import { getLanguageProfileById } from '../languages';
import type { EvidenceItem, NamingRule, RawCandidate, RuleContext } from '../types';
import { WEIGHTS } from '../weights';

export const mandatoryClassRule: NamingRule = {
  id: 'mandatory-class',
  applies: (ctx: RuleContext) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    return Boolean(profile?.mandatoryClassFilename && ctx.symbols.primary);
  },
  produce: (ctx: RuleContext): RawCandidate[] => {
    const classSym =
      ctx.symbols.all.find((s) => s.kind === 'class' && s.exported) ?? ctx.symbols.primary;
    if (!classSym) return [];
    const ext = ctx.language?.ext ?? '';
    return [
      {
        fileName: `${classSym.name}${ext}`,
        explicitName: true,
        reasonCode: 'mandatory-class',
        weight: WEIGHTS.mandatory,
        evidence: [
          { reasonCode: 'mandatory-class', weight: WEIGHTS.mandatory, detail: classSym.name },
        ],
      },
    ];
  },
};

export const entryPointRule: NamingRule = {
  id: 'entry-point',
  applies: (ctx: RuleContext) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    return Boolean(profile?.entry && profile.entry.pattern.test(ctx.preprocess.analysisSample));
  },
  produce: (ctx: RuleContext): RawCandidate[] => {
    const profile = getLanguageProfileById(ctx.language?.id);
    if (!profile?.entry) return [];

    const candidates: RawCandidate[] = [];
    const lowerSiblings = new Set(ctx.siblings.map((s) => s.toLowerCase()));
    const names = [profile.entry.fileName, ...(profile.entry.altFileNames ?? [])];

    names.forEach((name, idx) => {
      const existsInSiblings = lowerSiblings.has(name.toLowerCase());
      const baseWeight = WEIGHTS.entryPoint - idx * 6;
      const weight = existsInSiblings ? baseWeight + WEIGHTS.entryExistsDelta : baseWeight;
      const evidence: EvidenceItem[] = [
        { reasonCode: 'entry-point', weight: baseWeight, detail: name },
      ];
      if (existsInSiblings) {
        evidence.push({
          reasonCode: 'collision-variant',
          weight: WEIGHTS.entryExistsDelta,
          detail: name,
        });
      }
      candidates.push({
        fileName: name,
        explicitName: true,
        reasonCode: 'entry-point',
        weight,
        evidence,
      });
    });

    return candidates;
  },
};

export const testFileRule: NamingRule = {
  id: 'test-file',
  applies: (ctx: RuleContext) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    return Boolean(
      profile?.test && profile.test.detectPattern.test(ctx.preprocess.analysisSample),
    );
  },
  produce: (ctx: RuleContext): RawCandidate[] => {
    const profile = getLanguageProfileById(ctx.language?.id);
    if (!profile?.test) return [];

    const sample = ctx.preprocess.analysisSample;
    const ext = ctx.language?.ext || profile.defaultExt;
    let subject: string | null = null;

    if (profile.test.subjectImportPattern) {
      const m = profile.test.subjectImportPattern.exec(sample);
      const rawImport = (m?.[1] || m?.[2] || '').trim();
      if (rawImport) {
        subject = rawImport.replace(/\.[a-zA-Z0-9]+$/, '');
      }
    }

    if (!subject) {
      const suiteMatch = /\b(?:describe|it|test)\s*\(\s*['"`]([A-Za-z0-9_.\- ]+)['"`]/.exec(sample);
      if (suiteMatch?.[1]) {
        subject = suiteMatch[1].trim().split(/\s+/)[0]!;
      }
    }

    if (!subject && ctx.symbols.primary) {
      subject = ctx.symbols.primary.name;
    }

    if (!subject) {
      const pyDefMatch = /\bdef\s+test_([a-zA-Z0-9_]+)/.exec(sample);
      if (pyDefMatch?.[1]) {
        subject = pyDefMatch[1];
      }
    }

    if (!subject) {
      const goTestMatch = /\bfunc\s+Test([A-Za-z0-9_]+)/.exec(sample);
      if (goTestMatch?.[1]) {
        subject = goTestMatch[1].toLowerCase();
      }
    }

    const baseSubject = (subject || profile.fallbackBase || 'app').replace(/^test_/i, '');
    const fileName = profile.test.formatTestName(baseSubject, ext, ctx.prefersSpecTests);

    return [
      {
        fileName,
        explicitName: true,
        reasonCode: 'test-file',
        weight: WEIGHTS.testFile,
        evidence: [{ reasonCode: 'test-file', weight: WEIGHTS.testFile, detail: fileName }],
      },
    ];
  },
};
