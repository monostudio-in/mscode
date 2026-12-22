// packages/smart-name/src/rules/specialFiles.ts
// Table-driven special project/config file rules (package.json, Dockerfile, pubspec.yaml, etc.).

import type { NamingRule, RawCandidate, RuleContext } from '../types';
import { WEIGHTS } from '../weights';

interface SpecialFilePattern {
  fileName: string;
  test: (sample: string) => boolean;
}

const SPECIAL_FILE_TABLE: SpecialFilePattern[] = [
  {
    fileName: 'package.json',
    test: (s) => /^\s*\{/.test(s) && /"(?:scripts|dependencies|devDependencies|peerDependencies)"\s*:/.test(s),
  },
  {
    fileName: 'tsconfig.json',
    test: (s) => /^\s*\{/.test(s) && /"compilerOptions"\s*:/.test(s),
  },
  {
    fileName: 'pubspec.yaml',
    test: (s) => /^\s*name\s*:\s*[a-z_]\w*/m.test(s) && /^\s*(?:flutter|dependencies|environment|dev_dependencies)\s*:/m.test(s),
  },
  {
    fileName: 'Dockerfile',
    test: (s) => /^\s*FROM\s+(?:--platform=\S+\s+)?[a-zA-Z0-9._/${}:-]+/im.test(s) && /^\s*(?:WORKDIR|RUN|COPY|CMD|ENTRYPOINT|EXPOSE)\s+/im.test(s),
  },
  {
    fileName: 'docker-compose.yml',
    test: (s) => /^\s*services\s*:/m.test(s) && /^\s*(?:image|build|ports|volumes)\s*:/m.test(s),
  },
  {
    fileName: 'AndroidManifest.xml',
    test: (s) => /<manifest\b[\s\S]*xmlns:android=/i.test(s),
  },
  {
    fileName: 'CMakeLists.txt',
    test: (s) => /\bcmake_minimum_required\s*\(|\badd_executable\s*\(/i.test(s),
  },
  {
    fileName: 'build.gradle.kts',
    test: (s) => /\bplugins\s*\{[\s\S]*\bid\s*\(/.test(s) || /\bimplementation\s*\(/.test(s),
  },
  {
    fileName: 'build.gradle',
    test: (s) => (/\bplugins\s*\{[\s\S]*\bid\s+['"]/.test(s) || /\bimplementation\s+['"]/.test(s)) && !/\bid\s*\(/.test(s),
  },
  {
    fileName: 'vite.config.ts',
    test: (s) => /\bdefineConfig\s*\(/.test(s) && /\bfrom\s+['"]vite['"]/.test(s),
  },
  {
    fileName: 'tailwind.config.js',
    test: (s) => /\bcontent\s*:\s*\[[\s\S]*\btheme\s*:/.test(s),
  },
  {
    fileName: '.eslintrc.json',
    test: (s) => /^\s*\{/.test(s) && /"(?:extends|rules|env|parserOptions)"\s*:/.test(s),
  },
  {
    fileName: 'Makefile',
    test: (s) => /^[a-zA-Z0-9_.-]+\s*:[^\n=]*\n\t/m.test(s) || /^\.PHONY\s*:/m.test(s),
  },
  {
    fileName: 'requirements.txt',
    test: (s) => {
      const lines = s.trim().split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
      return lines.length >= 2 && lines.every((l) => /^[a-zA-Z0-9_.-]+(?:\[[^\]]+\])?(?:[=<>!~]=?[0-9a-zA-Z.*+-]+)?$/.test(l.trim()));
    },
  },
  {
    fileName: '.gitignore',
    test: (s) => {
      const lines = s.trim().split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
      return lines.length >= 2 && lines.some((l) => /^(?:node_modules\/?|\.env|dist\/?|build\/?|\*\.log|\.DS_Store)$/.test(l.trim()));
    },
  },
];

export const specialFileRule: NamingRule = {
  id: 'special-file',
  applies: () => true,
  produce: (ctx: RuleContext): RawCandidate[] => {
    const sample = ctx.preprocess.analysisSample;
    const out: RawCandidate[] = [];

    for (const spec of SPECIAL_FILE_TABLE) {
      if (spec.test(sample)) {
        out.push({
          fileName: spec.fileName,
          explicitName: true,
          reasonCode: 'special-file',
          weight: WEIGHTS.specialFile,
          skipTemplateAffix: true,
          evidence: [{ reasonCode: 'special-file', weight: WEIGHTS.specialFile, detail: spec.fileName }],
        });
      }
    }

    return out;
  },
};
