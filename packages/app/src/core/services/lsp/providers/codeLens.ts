// Auto-split from LspProviders.ts
import * as monaco from '@/core/mono';
import type { LspState } from '../types';
import { sendRequest } from '../LspTransport';
import { getDocUri, isNonLspModel } from '../utils/uriHelpers';
import { toMonacoRange } from './helpers';
const codeLensEmitters = new Map<string, { fire: () => void; event: (l: () => void) => { dispose: () => void } }>();

function getOrCreateCodeLensEmitter(langId: string) {
  let em = codeLensEmitters.get(langId);
  if (em) return em;
  const listeners = new Set<() => void>();
  em = {
    fire: () => {
      for (const l of [...listeners]) {
        try { l(); } catch { /* ignore */ }
      }
    },
    event: (listener: () => void) => {
      listeners.add(listener);
      return { dispose: () => { listeners.delete(listener); } };
    },
  };
  codeLensEmitters.set(langId, em);
  return em;
}

export function refreshCodeLenses(langId?: string): void {
  if (langId) {
    codeLensEmitters.get(langId)?.fire();
    return;
  }
  for (const em of codeLensEmitters.values()) em.fire();
}

export function registerCodeLens(state: LspState): void {
  const emitter = getOrCreateCodeLensEmitter(state.languageId);
  state.disposables.push(
    monaco.languages.registerCodeLensProvider(state.languageId, {
      onDidChange: emitter.event as any,
      onDidChangeCodeLenses: emitter.event as any,
      provideCodeLenses: async (model) => {
        if (!state.initialized || isNonLspModel(model)) return { lenses: [], dispose: () => {} };
        try {
          const result: any = await sendRequest(state, 'textDocument/codeLens', {
            textDocument: { uri: getDocUri(model, state) },
          });
          if (!Array.isArray(result)) return { lenses: [], dispose: () => {} };
          const lenses = result
            .filter((l: any) => l?.range)
            .map((l: any) => ({
              range: toMonacoRange(l.range),
              id: l.data ? JSON.stringify(l.data) : undefined,
              command: l.command
                ? {
                    id: l.command.command,
                    title: l.command.title || '',
                    arguments: l.command.arguments,
                  }
                : undefined,
            }));
          return { lenses, dispose: () => {} };
        } catch {
          return { lenses: [], dispose: () => {} };
        }
      },
      resolveCodeLens: async (_model, codeLens) => {
        if (!state.initialized || !codeLens.id) return codeLens;
        try {
          const data = JSON.parse(codeLens.id);
          const result: any = await sendRequest(state, 'codeLens/resolve', {
            range: {
              start: {
                line: codeLens.range.startLineNumber - 1,
                character: codeLens.range.startColumn - 1,
              },
              end: {
                line: codeLens.range.endLineNumber - 1,
                character: codeLens.range.endColumn - 1,
              },
            },
            data,
          });
          if (result?.command) {
            codeLens.command = {
              id: result.command.command,
              title: result.command.title || '',
              arguments: result.command.arguments,
            };
          }
        } catch { /* keep unresolved */ }
        return codeLens;
      },
    } as any)
  );
}
