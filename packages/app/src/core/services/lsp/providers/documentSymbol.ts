// Auto-split from LspProviders.ts
import * as monaco from '@/core/mono';
import type { LspState } from '../types';
import { sendRequest } from '../LspTransport';
import { flushDocumentSync } from '../LspDocumentManager';
import { getDocUri, isNonLspModel } from '../utils/uriHelpers';
import { toMonacoRange, mapDocumentSymbol, mapSymbolKind } from './helpers';

function rangeContains(
  outer: monaco.IRange,
  inner: monaco.IRange,
): boolean {
  if (inner.startLineNumber < outer.startLineNumber || inner.endLineNumber > outer.endLineNumber) {
    return false;
  }
  if (inner.startLineNumber === outer.startLineNumber && inner.startColumn < outer.startColumn) {
    return false;
  }
  if (inner.endLineNumber === outer.endLineNumber && inner.endColumn > outer.endColumn) {
    return false;
  }
  return true;
}

function rangeSpanScore(r: monaco.IRange): number {
  return (r.endLineNumber - r.startLineNumber) * 100000 + (r.endColumn - r.startColumn);
}

function nestFlatSymbols(
  flat: monaco.languages.DocumentSymbol[],
): monaco.languages.DocumentSymbol[] {
  const nodes: Array<monaco.languages.DocumentSymbol & { children: monaco.languages.DocumentSymbol[] }> =
    flat.map((s) => ({
      ...s,
      children: s.children?.length ? nestFlatSymbols(s.children as monaco.languages.DocumentSymbol[]) : [],
    }));

  nodes.sort((a, b) => {
    const ls = a.range.startLineNumber - b.range.startLineNumber;
    if (ls !== 0) return ls;
    const cs = a.range.startColumn - b.range.startColumn;
    if (cs !== 0) return cs;
    return rangeSpanScore(b.range) - rangeSpanScore(a.range);
  });

  const roots: monaco.languages.DocumentSymbol[] = [];
  const stack: Array<monaco.languages.DocumentSymbol & { children: monaco.languages.DocumentSymbol[] }> = [];

  for (const sym of nodes) {
    while (stack.length > 0 && !rangeContains(stack[stack.length - 1]!.range, sym.range)) {
      stack.pop();
    }
    if (stack.length > 0) {
      const parent = stack[stack.length - 1]!;
      parent.children.push(sym);
    } else {
      roots.push(sym);
    }
    stack.push(sym);
  }

  return roots;
}

export function registerDocumentSymbol(state: LspState): void {
  state.disposables.push(
    monaco.languages.registerDocumentSymbolProvider(state.languageId, {
      provideDocumentSymbols: async (model) => {
        if (!state.initialized || isNonLspModel(model)) return [];
        try {
          flushDocumentSync(state, model);
          const result: any = await sendRequest(state, 'textDocument/documentSymbol', {
            textDocument: { uri: getDocUri(model, state) },
          });
          if (!Array.isArray(result) || result.length === 0) return [];
          const hasFlatSymbolInfo = result.some((s: any) => s && s.location && !Array.isArray(s.children));
          const mapped: monaco.languages.DocumentSymbol[] = result.map((s: any) => {
            if (s.location) {
              // SymbolInformation shape (e.g. vscode-html-languageserver)
              const range = toMonacoRange(s.location.range);
              return {
                name: s.name || '?',
                detail: s.containerName || '',
                kind: mapSymbolKind(s.kind),
                tags: [],
                range,
                selectionRange: range,
                children: [],
              } as monaco.languages.DocumentSymbol;
            }
            return mapDocumentSymbol(s);
          });
          return hasFlatSymbolInfo ? nestFlatSymbols(mapped) : mapped;
        } catch {
          return [];
        }
      },
    })
  );
}
