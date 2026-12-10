// src/core/extensionAPI/modules/languagesModule.ts
//
// Language feature contributions: snippets, diagnostics (problems), and future additions
// (formatters, hover providers, code-lens providers, etc.)

import * as monaco from '@/core/mono';
import { createSnippetsAPI }    from './languages/snippetsAPI';
import { createDiagnosticsAPI } from './languages/diagnosticsAPI';
import { createFormattersAPI }  from './languages/formattersAPI';

export const createLanguagesModule = (extId: string) => ({
  ...createSnippetsAPI(extId),
  ...createDiagnosticsAPI(extId),
  ...createFormattersAPI(extId),
  setLanguageConfiguration: (
    languageId: string,
    configuration: monaco.languages.LanguageConfiguration,
  ) => {
    const disp = monaco.languages.setLanguageConfiguration(languageId, configuration);
    return disp && typeof disp.dispose === 'function' ? disp : { dispose: () => {} };
  },
});

export type LanguagesModule = ReturnType<typeof createLanguagesModule>;