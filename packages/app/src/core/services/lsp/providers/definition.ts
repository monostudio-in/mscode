// textDocument/definition → Monaco DefinitionProvider
// Supports both Location and LocationLink (JDT LS / modern servers).
import * as monaco from '@/core/mono';
import type { LspState } from '../types';
import { sendRequest } from '../LspTransport';
import { getDocUri, fromLspUri, toLspUri, isNonLspModel } from '../utils/uriHelpers';
import { toLspPosition } from './helpers';

function toMonacoLocation(loc: any): monaco.languages.Location | null {
  // LocationLink: targetUri + targetSelectionRange / targetRange
  // Location:     uri + range
  const uriStr = loc?.targetUri ?? loc?.uri;
  const range =
    loc?.targetSelectionRange ?? loc?.targetRange ?? loc?.range;
  if (!uriStr || !range) return null;

  let parsed: monaco.Uri;
  try {
    parsed = monaco.Uri.parse(fromLspUri(uriStr));
  } catch {
    try {
      parsed = monaco.Uri.parse(toLspUri(uriStr));
    } catch {
      return null;
    }
  }

  return {
    uri: parsed,
    range: {
      startLineNumber: (range.start?.line ?? 0) + 1,
      startColumn: (range.start?.character ?? 0) + 1,
      endLineNumber: (range.end?.line ?? 0) + 1,
      endColumn: (range.end?.character ?? 0) + 1,
    },
  };
}

async function queryLocations(
  state: LspState,
  method: string,
  model: monaco.editor.ITextModel,
  position: monaco.Position | monaco.IPosition,
  token?: monaco.CancellationToken,
): Promise<monaco.languages.Location[] | null> {
  if (!state.initialized || isNonLspModel(model)) return null;
  if (token?.isCancellationRequested) return null;

  try {
    const docUri = getDocUri(model, state);
    const result: any = await sendRequest(state, method, {
      textDocument: { uri: docUri },
      position: toLspPosition(position as monaco.Position),
    });

    if (!result) return null;
    const locations = Array.isArray(result) ? result : [result];
    const mapped = locations
      .map(toMonacoLocation)
      .filter((x): x is monaco.languages.Location => x != null);

    return mapped.length ? mapped : null;
  } catch (err: any) {
    console.warn(`[LSP] ${method} failed (${state.languageId}):`, err?.message || err);
    return null;
  }
}

export function registerDefinition(state: LspState): void {
  state.disposables.push(
    monaco.languages.registerDefinitionProvider(state.languageId, {
      provideDefinition: (model, position, token) =>
        queryLocations(state, 'textDocument/definition', model, position, token),
    }),
  );
}

export function registerTypeDefinition(state: LspState): void {
  state.disposables.push(
    monaco.languages.registerTypeDefinitionProvider(state.languageId, {
      provideTypeDefinition: (model, position, token) =>
        queryLocations(state, 'textDocument/typeDefinition', model, position, token),
    }),
  );
}

export function registerImplementation(state: LspState): void {
  state.disposables.push(
    monaco.languages.registerImplementationProvider(state.languageId, {
      provideImplementation: (model, position, token) =>
        queryLocations(state, 'textDocument/implementation', model, position, token),
    }),
  );
}
