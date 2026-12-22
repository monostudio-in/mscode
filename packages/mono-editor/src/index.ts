// packages/smart-name/src/index.ts
// Public entry point for @monostudio/smart-name.

import { createEngine } from './engine/pipeline';
import type { SmartPasteAnalysis, SmartPasteContext } from './types';

export * from './types';
export * from './weights';
export * from './host';
export { createEngine, type SmartNameEngine } from './engine/pipeline';
export { sanitizeFileName, clampAtWordBoundary } from './sanitize/sanitize';
export { classifyClipboardText, isKnownExtensionlessName } from './classify/classify';
export { preprocessClipboardText } from './preprocess/preprocess';
export { detectLanguages } from './detect/detect';
export { detectStructuralMatches, scanTopLevelSfcBlocks } from './detect/structure';
export { extractTopLevelSymbols } from './symbols/extractSymbols';
export { extractTopicTerms } from './naming/topicTerms';
export {
  induceProjectTemplate,
  applyProjectTemplate,
  decomposeFileName,
  collectSiblingSampleNames,
} from './naming/template';
export { formatByCaseStyle, classifyFileNameCase, splitWords } from './text/case';
export { buildProseSlug, buildHeadingSlug, lightStem, singularize, pluralize } from './text/grammar';
export {
  registerNameSuggestionProvider,
  unregisterNameSuggestionProvider,
  getRegisteredNameSuggestionProviders,
  clearNameSuggestionProviders,
} from './providers/providers';

const defaultEngine = createEngine();

export function analyzeClipboard(rawText: string, ctx?: SmartPasteContext): SmartPasteAnalysis {
  return defaultEngine.analyzeSync({
    text: rawText,
    targetDir: ctx?.targetDir,
    siblings: ctx?.siblings,
    workspaceRoot: ctx?.workspacePath,
    loadedDirEntries: ctx?.loadedDirEntries,
  });
}

export async function analyzeClipboardWithProviders(
  rawText: string,
  ctx?: SmartPasteContext,
): Promise<SmartPasteAnalysis> {
  return defaultEngine.analyze({
    text: rawText,
    targetDir: ctx?.targetDir,
    siblings: ctx?.siblings,
    workspaceRoot: ctx?.workspacePath,
    loadedDirEntries: ctx?.loadedDirEntries,
  });
}
