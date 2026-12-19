// packages/app/src/features/explorer/smartPaste/index.ts
// Thin facade re-exporting @monostudio/smart-name bound to @mono/editor's language catalog.

import type { SmartPasteAnalysis, SmartPasteContext } from '@monostudio/smart-name';
import { getAppSmartNameEngine, getMonoSmartNameCatalog } from './adapter';

export * from '@monostudio/smart-name';
export { getAppSmartNameEngine, getMonoSmartNameCatalog };

export function analyzeClipboard(rawText: string, ctx?: SmartPasteContext): SmartPasteAnalysis {
  return getAppSmartNameEngine().analyzeSync({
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
  return getAppSmartNameEngine().analyze({
    text: rawText,
    targetDir: ctx?.targetDir,
    siblings: ctx?.siblings,
    workspaceRoot: ctx?.workspacePath,
    loadedDirEntries: ctx?.loadedDirEntries,
  });
}
