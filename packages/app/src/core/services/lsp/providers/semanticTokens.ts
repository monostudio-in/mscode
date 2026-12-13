// Auto-split from LspProviders.ts
import * as monaco from '@/core/mono';
import type { LspState } from '../types';
import { sendRequest } from '../LspTransport';
import { getDocUri, isNonLspModel } from '../utils/uriHelpers';

export const SEMANTIC_LEGEND = {
  tokenTypes: [
    'namespace', 'type', 'class', 'enum', 'interface', 'struct', 'typeParameter',
    'parameter', 'variable', 'property', 'enumMember', 'event', 'function',
    'method', 'macro', 'keyword', 'modifier', 'comment', 'string', 'number',
    'regexp', 'operator', 'decorator',
  ],
  tokenModifiers: [
    'declaration', 'definition', 'readonly', 'static', 'deprecated',
    'abstract', 'async', 'modification', 'documentation', 'defaultLibrary',
  ],
};

const semanticTokenEmitters = new Map<string, { fire: () => void; event: (l: () => void) => { dispose: () => void } }>();

function getOrCreateSemanticEmitter(langId: string) {
  let em = semanticTokenEmitters.get(langId);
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
  semanticTokenEmitters.set(langId, em);
  return em;
}

export function refreshSemanticTokens(langId?: string): void {
  if (langId) {
    semanticTokenEmitters.get(langId)?.fire();
    return;
  }
  for (const em of semanticTokenEmitters.values()) em.fire();
}

export function registerSemanticTokens(state: LspState): void {
  const emitter = getOrCreateSemanticEmitter(state.languageId);
  const serverLegend = (state.serverCapabilities?.semanticTokensProvider as any)?.legend;
  const legend =
    serverLegend &&
    Array.isArray(serverLegend.tokenTypes) &&
    Array.isArray(serverLegend.tokenModifiers)
      ? {
          tokenTypes: serverLegend.tokenTypes,
          tokenModifiers: serverLegend.tokenModifiers,
        }
      : SEMANTIC_LEGEND;

  const provider: any = {
    onDidChange: emitter.event,
    onDidChangeSemanticTokens: emitter.event,
    getLegend: () => legend,
    provideDocumentSemanticTokens: async (model: monaco.editor.ITextModel) => {
      if (!state.initialized || isNonLspModel(model)) return null;
      try {
        const result: any = await sendRequest(state, 'textDocument/semanticTokens/full', {
          textDocument: { uri: getDocUri(model, state) },
        });
        if (!result?.data) return null;
        // Monaco expects a Uint32Array of the same delta-encoded LSP data
        return {
          data: Uint32Array.from(result.data),
          resultId: result.resultId,
        };
      } catch {
        return null;
      }
    },
    releaseDocumentSemanticTokens: () => {},
  };

  try {
    state.disposables.push(
      monaco.languages.registerDocumentSemanticTokensProvider(state.languageId, provider)
    );
  } catch (e) {
    console.warn('[LSP] semantic tokens not available in this monaco build:', e);
  }
}
