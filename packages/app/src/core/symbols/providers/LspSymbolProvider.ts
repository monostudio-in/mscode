// src/core/symbols/providers/LspSymbolProvider.ts

import { SymbolSource, SymbolKind } from '../types';
import type { SymbolProvider, DocumentSymbol } from '../types';
import { getActiveLspService } from '@/features/editor/hooks/useLspSync';

const resolveLspUri = (uri: string): string => {
  let safeUri = uri.replace(/([^:/])\/{2,}/g, '$1/');
  if (safeUri.includes('/storage/emulated/0')) {
    safeUri = safeUri.replace('/storage/emulated/0', '/sdcard');
  }
  return safeUri;
};

/**
 * Symbol provider routing document symbol extraction directly through the active LSP service
 * (works identically for built-in Web Worker LSP and external terminal LSP servers).
 */
export const lspSymbolProvider: SymbolProvider = {
  id: 'lsp-native',
  source: SymbolSource.LSP,
  priority: 100,

  provideSymbols: async (_text: string, _languageId: string, model?: any): Promise<DocumentSymbol[] | null> => {
    const lsp = getActiveLspService();
    if (!model || !lsp.isConnected || !lsp.initialized) return null;

    try {
      const uri =
        typeof lsp.getDocUriForModel === 'function'
          ? lsp.getDocUriForModel(model)
          : resolveLspUri(model.uri?.toString?.() ?? '');

      if (!uri) return null;

      const requestFn = (lsp as any).request || (lsp as any)._request;
      if (!requestFn) return null;

      const response: any = await requestFn.call(lsp, 'textDocument/documentSymbol', {
        textDocument: { uri },
      });

      if (!Array.isArray(response) || response.length === 0) return null;

      const toRange = (r: any) => ({
        startLineNumber: (r?.start?.line ?? 0) + 1,
        startColumn: (r?.start?.character ?? 0) + 1,
        endLineNumber: (r?.end?.line ?? 0) + 1,
        endColumn: (r?.end?.character ?? 0) + 1,
      });

      const mapLspSymbol = (sym: any): DocumentSymbol => {
        const rawRange = sym.range ?? sym.location?.range;
        const rawSel = sym.selectionRange ?? rawRange;
        return {
          name: sym.name,
          detail: sym.detail ?? sym.containerName,
          kind: mapLspKindToCustom(sym.kind),
          range: toRange(rawRange),
          selectionRange: toRange(rawSel),
          children: Array.isArray(sym.children) ? sym.children.map(mapLspSymbol) : [],
        };
      };

      const hasFlatSymbolInfo = response.some(
        (sym: any) => sym && sym.location && !Array.isArray(sym.children),
      );
      const mapped = response.map(mapLspSymbol);
      return hasFlatSymbolInfo ? nestFlatLspSymbols(mapped) : mapped;
    } catch {
      return null;
    }
  },
};

function rangeContains(
  outer: DocumentSymbol['range'],
  inner: DocumentSymbol['range'],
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

function nestFlatLspSymbols(flat: DocumentSymbol[]): DocumentSymbol[] {
  const nodes: DocumentSymbol[] = flat.map((s) => ({
    ...s,
    children: s.children?.length ? nestFlatLspSymbols(s.children) : [],
  }));
  nodes.sort((a, b) => {
    const ls = a.range.startLineNumber - b.range.startLineNumber;
    if (ls !== 0) return ls;
    const cs = a.range.startColumn - b.range.startColumn;
    if (cs !== 0) return cs;
    const spanA = (a.range.endLineNumber - a.range.startLineNumber) * 100000 + (a.range.endColumn - a.range.startColumn);
    const spanB = (b.range.endLineNumber - b.range.startLineNumber) * 100000 + (b.range.endColumn - b.range.startColumn);
    return spanB - spanA;
  });
  const roots: DocumentSymbol[] = [];
  const stack: DocumentSymbol[] = [];
  for (const sym of nodes) {
    while (stack.length > 0 && !rangeContains(stack[stack.length - 1]!.range, sym.range)) {
      stack.pop();
    }
    if (stack.length > 0) {
      const parent = stack[stack.length - 1]!;
      parent.children = parent.children ? [...parent.children, sym] : [sym];
    } else {
      roots.push(sym);
    }
    stack.push(sym);
  }
  return roots;
}

const mapLspKindToCustom = (kind: number): SymbolKind => {
  if (kind >= 1 && kind <= 26) {
    return (kind - 1) as SymbolKind;
  }
  return SymbolKind.File;
};
