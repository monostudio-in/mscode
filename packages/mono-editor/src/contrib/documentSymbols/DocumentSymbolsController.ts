import {
  ContributionIds,
  type IDocumentSymbolsContribution,
  type IEditorContributionHost,
} from '../../browser/editor/editorTypes';
import { languageFeatures } from '../../common/languages/languageFeaturesService';
import type { DocumentSymbol } from '../../common/languages/providers/types';
import type { TextModel } from '../../common/model/TextModel';

function rangeContains(outer: DocumentSymbol['range'], inner: DocumentSymbol['range']): boolean {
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

function rangeSpanScore(r: DocumentSymbol['range']): number {
  return (r.endLineNumber - r.startLineNumber) * 100000 + (r.endColumn - r.startColumn);
}

type MutableDocumentSymbol = {
  -readonly [K in keyof DocumentSymbol]: DocumentSymbol[K];
} & { children?: MutableDocumentSymbol[] };

/**
 * Ensures flat symbol lists (like HTML LSP SymbolInformation[]) or out-of-order
 * siblings are cleanly sorted and nested into parent-child `children` trees.
 */
export function normalizeDocumentSymbolHierarchy(symbols: readonly DocumentSymbol[]): DocumentSymbol[] {
  if (!symbols.length) return [];

  // First recursively normalize any existing children and shallow-clone nodes
  const nodes: MutableDocumentSymbol[] = symbols.map((s) => ({
    ...s,
    children: s.children?.length ? (normalizeDocumentSymbolHierarchy(s.children) as MutableDocumentSymbol[]) : [],
  }));

  nodes.sort((a, b) => {
    const ls = a.range.startLineNumber - b.range.startLineNumber;
    if (ls !== 0) return ls;
    const cs = a.range.startColumn - b.range.startColumn;
    if (cs !== 0) return cs;
    // Outermost enclosing range comes first when starts match
    return rangeSpanScore(b.range) - rangeSpanScore(a.range);
  });

  const roots: MutableDocumentSymbol[] = [];
  const stack: MutableDocumentSymbol[] = [];

  for (const sym of nodes) {
    while (stack.length > 0 && !rangeContains(stack[stack.length - 1]!.range, sym.range)) {
      stack.pop();
    }
    if (stack.length > 0) {
      const parent = stack[stack.length - 1]!;
      const existing = parent.children ? [...parent.children] : [];
      // Avoid duplicating if the child was already inside parent.children
      const alreadyPresent = existing.some(
        (c) =>
          c.name === sym.name &&
          c.range.startLineNumber === sym.range.startLineNumber &&
          c.range.startColumn === sym.range.startColumn &&
          c.range.endLineNumber === sym.range.endLineNumber &&
          c.range.endColumn === sym.range.endColumn,
      );
      if (!alreadyPresent) {
        existing.push(sym);
        parent.children = existing;
      }
    } else {
      roots.push(sym);
    }
    stack.push(sym);
  }

  return roots;
}

/**
 * Document Symbol controller (`registerDocumentSymbolProvider` + built-in structure fallback).
 * Powers `editor.getDocumentSymbols()`, feeds Sticky Scroll's `OutlineScopeFinder`,
 * and syncs external LSP symbols into `DocumentStructureService`.
 */
export class DocumentSymbolsController implements IDocumentSymbolsContribution {
  readonly id = ContributionIds.DocumentSymbols;
  private readonly host: IEditorContributionHost;
  private cachedSymbols: DocumentSymbol[] = [];
  private cachedVersion = -1;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;
  private unsubFeatures: { dispose(): void } | null = null;

  constructor(host: IEditorContributionHost) {
    this.host = host;
    this.unsubFeatures = languageFeatures.onDidChange(() => {
      this.cachedVersion = -1;
      this.scheduleSync(60);
    });
    this.applyBuiltInFallback();
    this.scheduleSync(80);
  }

  onModelChange(_model: TextModel): void {
    this.cachedSymbols = [];
    this.cachedVersion = -1;
    this.applyBuiltInFallback();
    this.scheduleSync(80);
  }

  onModelContentChange(_versionId: number): void {
    this.cachedVersion = -1;
    this.applyBuiltInFallback();
    this.scheduleSync(200);
  }

  async getDocumentSymbols(): Promise<DocumentSymbol[]> {
    const model = this.host.getModel();
    const ver = model.getVersionId();
    if (this.cachedVersion === ver && this.cachedSymbols.length > 0) {
      return this.cachedSymbols;
    }
    const providers = languageFeatures.getDocumentSymbolProviders(model.getLanguageId());
    if (!providers.length) {
      const builtin = this.host.getStructure().getTree().symbols;
      this.cachedSymbols = [...builtin];
      this.cachedVersion = ver;
      this.host.setExternalStructureSymbols(null);
      this.host.view.setStickyOutlineSymbols(builtin.length > 0 ? builtin : null);
      return this.cachedSymbols;
    }

    const my = ++this.seq;
    const modelLike = this.host.modelAsFeatureLike();
    const token = { isCancellationRequested: false };
    const collected: DocumentSymbol[] = [];

    for (const p of providers) {
      try {
        const res = await Promise.resolve(p.provideDocumentSymbols(modelLike, token));
        if (my !== this.seq || this.host.isDisposed() || this.host.getModel() !== model) {
          return this.cachedSymbols;
        }
        if (model.getVersionId() !== ver) {
          this.scheduleSync(60);
          return this.cachedSymbols;
        }
        if (res?.length) collected.push(...res);
      } catch (e) {
        console.warn('[mono document symbols]', e);
      }
    }

    if (this.host.isDisposed() || this.host.getModel() !== model || model.getVersionId() !== ver) {
      return this.cachedSymbols;
    }

    if (collected.length > 0) {
      const normalized = normalizeDocumentSymbolHierarchy(collected);
      this.cachedSymbols = normalized;
      this.cachedVersion = ver;
      this.host.setExternalStructureSymbols(normalized);
      this.host.view.setStickyOutlineSymbols(normalized);
      this.host.view.schedulePaint();
      return normalized;
    }

    // LSP returned empty -> fall back to built-in structure outline
    const builtin = [...this.host.getStructure().getTree().symbols];
    this.cachedSymbols = builtin;
    this.cachedVersion = ver;
    this.host.setExternalStructureSymbols(null);
    this.host.view.setStickyOutlineSymbols(builtin.length > 0 ? builtin : null);
    this.host.view.schedulePaint();
    return builtin;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unsubFeatures?.dispose();
    this.unsubFeatures = null;
    this.host.view.setStickyOutlineSymbols(null);
  }

  private applyBuiltInFallback(): void {
    if (this.host.isDisposed()) return;
    const builtin = this.host.getStructure().getTree().symbols;
    this.host.view.setStickyOutlineSymbols(builtin.length > 0 ? builtin : null);
    this.host.view.schedulePaint();
  }

  private scheduleSync(delayMs: number): void {
    if (this.host.isDisposed()) return;
    if (this.timer) clearTimeout(this.timer);
    const providers = languageFeatures.getDocumentSymbolProviders(this.host.getModel().getLanguageId());
    if (!providers.length) {
      this.applyBuiltInFallback();
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.getDocumentSymbols();
    }, delayMs);
  }
}
