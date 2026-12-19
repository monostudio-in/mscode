// packages/smart-name/src/naming/templateApply.ts
// Safe application of induced ProjectTemplate rules with entry/special/double-suffix gates.

import { formatByCaseStyle, splitWords } from '../text/case';
import type { ProjectTemplate } from '../types';

const SPECIAL_STEMS = new Set([
  'main', 'index', 'app', 'readme', 'changelog', 'contributing', 'license',
  'package', 'tsconfig', 'dockerfile', 'makefile', 'pubspec',
]);

/**
 * Applies a learned ProjectTemplate to a candidate filename, stripping duplicate dot suffixes
 * (e.g. `OrderService.ts` + `.service` -> `order.service.ts`) and skipping special entry files.
 */
export function applyProjectTemplate(
  fileName: string,
  template: ProjectTemplate,
  contentSample = '',
): { name: string; detail: string } | null {
  const slash = fileName.lastIndexOf('/');
  const dir = slash >= 0 ? fileName.slice(0, slash + 1) : '';
  const leaf = slash >= 0 ? fileName.slice(slash + 1) : fileName;
  const dot = leaf.lastIndexOf('.');
  if (dot <= 0) return null;

  let stem = leaf.slice(0, dot);
  const ext = leaf.slice(dot);
  const baseLower = stem.toLowerCase();

  if (SPECIAL_STEMS.has(baseLower) || stem.startsWith('.')) return null;

  const applied: string[] = [];
  let changed = false;

  if (template.dotSuffix && !stem.toLowerCase().endsWith(template.dotSuffix.value)) {
    const dotSuffixVal = template.dotSuffix.value;
    const suffixWord = dotSuffixVal.slice(1).toLowerCase();
    const stemWords = splitWords(stem);
    const lastWord = stemWords[stemWords.length - 1]?.toLowerCase();
    const matchesSymbolSuffix = lastWord === suffixWord && stemWords.length >= 2;
    const matchesDecorator =
      suffixWord === 'service' ? /@Injectable\b/.test(contentSample)
        : suffixWord === 'controller' ? /@Controller\b/.test(contentSample)
          : suffixWord === 'module' ? /@Module\b/.test(contentSample)
            : false;

    if (matchesSymbolSuffix || matchesDecorator) {
      const coreWords = matchesSymbolSuffix ? stemWords.slice(0, -1) : stemWords;
      const style = template.caseStyle ?? 'kebab';
      stem = `${formatByCaseStyle(coreWords.join(' '), style)}${dotSuffixVal}`;
      applied.push(`dotSuffix:${dotSuffixVal} ${template.dotSuffix.support}/${template.dotSuffix.total}`);
      changed = true;
    }
  }

  if (template.leadingAffix && !stem.startsWith(template.leadingAffix.value)) {
    stem = `${template.leadingAffix.value}${stem}`;
    applied.push(`leading:${template.leadingAffix.value} ${template.leadingAffix.support}/${template.leadingAffix.total}`);
    changed = true;
  }

  if (template.numericPrefix && !/^\d+[-_.]/.test(stem)) {
    const padded = String(template.numericPrefix.nextNumber).padStart(template.numericPrefix.padWidth, '0');
    stem = `${padded}${template.numericPrefix.sep}${stem}`;
    applied.push(`numeric:${padded}${template.numericPrefix.sep} ${template.numericPrefix.support}/${template.numericPrefix.total}`);
    changed = true;
  } else if (template.datePrefix && !/^\d{4}-\d{2}-\d{2}[-_]/.test(stem)) {
    const now = new Date();
    const yyyy = String(now.getFullYear());
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    stem = `${yyyy}-${mm}-${dd}${template.datePrefix.sep}${stem}`;
    applied.push(`date:${yyyy}-${mm}-${dd}${template.datePrefix.sep}`);
    changed = true;
  }

  if (!changed) return null;
  return { name: `${dir}${stem}${ext}`, detail: applied.join(', ') };
}
