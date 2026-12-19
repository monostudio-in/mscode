import type { MonoEditorOptions } from '../../common/config/editorOptions';
import type { IPosition, IRange } from '../../common/core/types';
import { scanTagsInWindow, type ParsedTagToken } from '../../common/editOperations/tagMatch';
import { languageFeatures } from '../../common/languages/languageFeaturesService';
import type { InputChangeEvent } from '../../browser/input/InputController';
import {
  ContributionIds,
  type IEditorContribution,
  type IEditorContributionHost,
} from '../../browser/editor/editorTypes';

const TAG_LANGUAGES = new Set([
  'html',
  'xml',
  'svg',
  'vue',
  'handlebars',
  'razor',
  'php',
  'markdown',
  'astro',
  'svelte',
  'javascript',
  'javascriptreact',
  'jsx',
  'typescript',
  'typescriptreact',
  'tsx',
]);

function comparePos(aLine: number, aCol: number, bLine: number, bCol: number): number {
  if (aLine !== bLine) return aLine - bLine;
  return aCol - bCol;
}

function isCaretOnTagName(pos: IPosition, tok: ParsedTagToken): boolean {
  if (tok.kind === 'self' || tok.isFragment || !tok.name) return false;
  return (
    comparePos(pos.lineNumber, pos.column, tok.nameLine, tok.nameCol) >= 0 &&
    comparePos(pos.lineNumber, pos.column, tok.nameLine, tok.nameCol + tok.nameLen) <= 0
  );
}

function findStructuralMatchingTag(tokens: readonly ParsedTagToken[], index: number): ParsedTagToken | null {
  const cur = tokens[index]!;
  if (cur.kind === 'self' || cur.isFragment) return null;
  if (cur.kind === 'open') {
    let depth = 0;
    for (let i = index + 1; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (t.kind === 'self' || t.isFragment) continue;
      if (t.kind === 'open') depth++;
      else {
        if (depth === 0) return t;
        depth--;
      }
    }
  } else {
    let depth = 0;
    for (let i = index - 1; i >= 0; i--) {
      const t = tokens[i]!;
      if (t.kind === 'self' || t.isFragment) continue;
      if (t.kind === 'close') depth++;
      else {
        if (depth === 0) return t;
        depth--;
      }
    }
  }
  return null;
}

/**
 * Linked Editing Ranges contribution:
 * Auto-renames matching HTML/XML/SVG/Vue/JSX/TSX/Svelte/Astro opening & closing tags
 * as you type, and supports registered `LinkedEditingRangeProvider`s.
 */
export class LinkedEditingController implements IEditorContribution {
  readonly id = ContributionIds.LinkedEditing;
  private readonly host: IEditorContributionHost;
  private enabled: boolean;
  private applying = false;

  constructor(host: IEditorContributionHost) {
    this.host = host;
    this.enabled = host.initialOptions.linkedEditing !== false;
  }

  onOptionsChange(patch: Partial<MonoEditorOptions>): void {
    if (patch.linkedEditing !== undefined) this.enabled = patch.linkedEditing;
  }

  onInputChange(ev: InputChangeEvent): void {
    if (!this.enabled || this.applying || this.host.isReadOnly()) return;
    if (ev.kind !== 'type' && ev.kind !== 'backspace' && ev.kind !== 'delete') return;
    if (ev.suppressSuggest) return;
    void this.syncLinkedEdit();
  }

  private async syncLinkedEdit(): Promise<void> {
    const model = this.host.getModel();
    const pos = this.host.getPosition();
    const rootLang = (model.getLanguageId?.() ?? '').toLowerCase();
    const langId = (this.host.getLanguageIdAtPosition(pos.lineNumber, pos.column) || rootLang).toLowerCase();

    // 1) Custom registered LinkedEditingRangeProviders (embedded language first, then root model language)
    const providerSet = new Set(languageFeatures.getLinkedEditingRangeProviders(langId));
    if (rootLang && rootLang !== langId) {
      for (const p of languageFeatures.getLinkedEditingRangeProviders(rootLang)) {
        providerSet.add(p);
      }
    }
    if (providerSet.size > 0) {
      const modelLike = this.host.modelAsFeatureLike();
      const token = { isCancellationRequested: false };
      for (const p of providerSet) {
        try {
          const res = await Promise.resolve(p.provideLinkedEditingRanges(modelLike, pos, token));
          if (res?.ranges && res.ranges.length >= 2) {
            this.syncProviderRanges(res.ranges, pos);
            return;
          }
        } catch { /* ignore provider error */ }
      }
    }

    // 2) Built-in paired tag auto-rename using expression/string/comment/raw-block-aware scanner
    const effectiveTagLang = TAG_LANGUAGES.has(langId)
      ? langId
      : TAG_LANGUAGES.has(rootLang)
        ? rootLang
        : '';
    if (!effectiveTagLang) return;

    const lineCount = model.getLineCount();
    if (lineCount > 4000) return;
    const minLine = Math.max(1, pos.lineNumber - 600);
    const maxLine = Math.min(lineCount, pos.lineNumber + 600);
    const tokens = scanTagsInWindow(
      model,
      minLine,
      maxLine,
      effectiveTagLang,
      (ln, col) => this.host.getTokenTypeAt(ln, col),
    );
    const idx = tokens.findIndex((t) => isCaretOnTagName(pos, t));
    if (idx < 0) return;

    const current = tokens[idx]!;
    const pair = findStructuralMatchingTag(tokens, idx);
    if (!pair || !pair.name || pair.name === current.name) return;

    const caretOff = model.getOffsetAt(pos.lineNumber, pos.column);
    const savedPos = this.host.getPosition();

    this.applying = true;
    try {
      const sOff = model.getOffsetAt(pair.nameLine, pair.nameCol);
      const eOff = model.getOffsetAt(pair.nameLine, pair.nameCol + pair.nameLen);
      const delta = current.name.length - pair.name.length;
      model.replaceRange(sOff, eOff, current.name);
      const adjustedCaretOff = sOff < caretOff ? caretOff + delta : caretOff;
      const nextCaret = model.getPositionAt(
        Math.max(0, Math.min(model.getValue().length, adjustedCaretOff)),
      );
      this.host.selection.setCaret(nextCaret.lineNumber, nextCaret.column);
      this.host.view.paint();
      this.host.syncTextarea();
      if (savedPos.lineNumber !== nextCaret.lineNumber || savedPos.column !== nextCaret.column) {
        this.host.emitCursorEvents('linkedEditing');
      }
    } finally {
      this.applying = false;
    }
  }

  private syncProviderRanges(ranges: readonly IRange[], pos: { lineNumber: number; column: number }): void {
    const model = this.host.getModel();
    const activeIdx = ranges.findIndex(
      (r) =>
        pos.lineNumber >= r.startLineNumber &&
        pos.lineNumber <= r.endLineNumber &&
        (pos.lineNumber !== r.startLineNumber || pos.column >= r.startColumn) &&
        (pos.lineNumber !== r.endLineNumber || pos.column <= r.endColumn),
    );
    if (activeIdx < 0) return;
    const activeText = model.getValueInRange(ranges[activeIdx]!);
    const edits = ranges
      .filter((r, i) => i !== activeIdx && model.getValueInRange(r) !== activeText)
      .map((r) => ({ range: r, text: activeText }));
    if (!edits.length) return;
    this.applying = true;
    try {
      const saved = this.host.getPosition();
      model.applyEdits(edits);
      this.host.selection.setCaret(saved.lineNumber, saved.column);
      this.host.view.paint();
      this.host.syncTextarea();
    } finally {
      this.applying = false;
    }
  }

  dispose(): void {
    /* stateless */
  }
}
