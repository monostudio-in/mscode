// src/core/extensionAPI/modules/languagesModule.ts
//
// Language feature contributions: snippets, diagnostics (problems), and future additions
// (formatters, hover providers, code-lens providers, etc.)

import { createSnippetsAPI }      from './languages/snippetsAPI';
import { createDiagnosticsAPI }   from './languages/diagnosticsAPI';
import { createFormattersAPI }    from './languages/formattersAPI';
import { createLinkedEditingAPI } from './languages/linkedEditingAPI';

type CombinedLanguagesModule =
  ReturnType<typeof createSnippetsAPI> &
  ReturnType<typeof createDiagnosticsAPI> &
  ReturnType<typeof createFormattersAPI> &
  ReturnType<typeof createLinkedEditingAPI>;

export const createLanguagesModule = (extId: string): CombinedLanguagesModule => {
  const combined = {};
  const apis = [
    createSnippetsAPI(extId),
    createDiagnosticsAPI(extId),
    createFormattersAPI(extId),
    createLinkedEditingAPI(extId),
  ];
  for (const api of apis) {
    Object.defineProperties(combined, Object.getOwnPropertyDescriptors(api));
  }
  return combined as CombinedLanguagesModule;
};

export type LanguagesModule = ReturnType<typeof createLanguagesModule>;