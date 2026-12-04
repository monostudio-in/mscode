import {
  ContributionIds,
  type IEditorContribution,
  type IEditorContributionHost,
} from '../../browser/editor/editorTypes';
import type { InputChangeEvent } from '../../browser/input/InputController';
import type { IRange } from '../../common/core/types';
import { languageFeatures } from '../../common/languages/languageFeaturesService';
import type { FormattingOptions, TextEdit } from '../../common/languages/providers/types';
import { MonoCommands } from '../../platform/keybindings/KeybindingService';

interface NamedFormatter {
  id?: string;
  extensionId?: string;
  displayName?: string;
}

function orderByDefaultFormatter<T extends NamedFormatter>(
  providers: readonly T[],
  defaultFormatter: string | undefined,
): T[] {
  const pref = defaultFormatter?.trim().toLowerCase();
  if (!pref || providers.length <= 1) return [...providers];
  const matched: T[] = [];
  const rest: T[] = [];
  for (const p of providers) {
    const id = p.id?.toLowerCase();
    const extId = p.extensionId?.toLowerCase();
    const name = p.displayName?.toLowerCase();
    if (id === pref || extId === pref || name === pref) {
      matched.push(p);
    } else {
      rest.push(p);
    }
  }
  return matched.length ? [...matched, ...rest] : [...providers];
}

function isRangeLike(v: unknown): v is IRange {
  return Boolean(
    v &&
    typeof v === 'object' &&
    typeof (v as IRange).startLineNumber === 'number' &&
    typeof (v as IRange).endLineNumber === 'number',
  );
}

export class FormatController implements IEditorContribution {
  readonly id = ContributionIds.Format;
  private readonly host: IEditorContributionHost;
  private onTypeInFlight = false;

  constructor(host: IEditorContributionHost) {
    this.host = host;

    host.keybindings.add({
      id: MonoCommands.FormatDocument,
      primary: 'shift+alt+f',
      weight: 5,
      handler: () => { void this.runFormatDocument(); },
    });

    host.commands.registerCommand(
      MonoCommands.FormatDocument,
      (arg?: unknown) => this.runFormatDocument(typeof arg === 'string' ? arg : undefined),
      { title: 'Format Document', category: 'Format' },
    );
    host.commands.registerCommand(
      MonoCommands.FormatSelection,
      (rangesArg?: unknown) => this.runFormatSelection(rangesArg),
      { title: 'Format Selection', category: 'Format' },
    );
  }

  private buildFormattingOptions(): FormattingOptions {
    const tabSize = this.host.getTabSize();
    const indentSize = this.host.getIndentSize?.() ?? tabSize;
    const insertSpaces = this.host.getInsertSpaces?.() ?? true;
    return { tabSize, insertSpaces, indentSize };
  }

  onInputChange(ev: InputChangeEvent): void {
    if (this.host.isReadOnly() || this.onTypeInFlight) return;
    if (!this.host.isFormatOnTypeEnabled?.()) return;
    let triggerCh = '';
    if (ev.kind === 'enter') triggerCh = '\n';
    else if (ev.kind === 'type' && ev.text && ev.text.length === 1) triggerCh = ev.text;
    if (!triggerCh) return;
    void this.runOnTypeFormatting(triggerCh);
  }

  async runOnTypeFormatting(ch: string): Promise<boolean> {
    if (this.host.isReadOnly() || this.host.isDisposed()) return false;
    const pos = this.host.getPosition();
    const langId = this.host.getLanguageIdAtPosition(pos.lineNumber, pos.column);
    const providers = orderByDefaultFormatter(
      languageFeatures.getOnTypeFormattingProviders(langId),
      this.host.getDefaultFormatter?.(),
    );
    if (!providers.length) return false;

    const matching = providers.filter((p) => p.autoFormatTriggerCharacters.includes(ch));
    if (!matching.length) return false;

    this.onTypeInFlight = true;
    const model = this.host.getModel();
    const versionAtRequest = model.getVersionId();
    const stale = (): boolean =>
      this.host.isDisposed() || this.host.getModel() !== model || model.getVersionId() !== versionAtRequest;
    try {
      const modelLike = this.host.modelAsFeatureLike();
      const opts = this.buildFormattingOptions();
      const token = { isCancellationRequested: false };
      for (const p of matching) {
        try {
          const edits = await Promise.resolve(
            p.provideOnTypeFormattingEdits(modelLike, pos, ch, opts, token),
          );
          if (stale()) return false;
          if (edits?.length) {
            return this.host.applyTextEditsAtomic(edits, 'formatOnType');
          }
        } catch (e) {
          console.warn('[mono on-type format]', e);
        }
      }
      return false;
    } finally {
      this.onTypeInFlight = false;
    }
  }

  async runFormatDocument(preferredProviderId?: string): Promise<boolean> {
    if (this.host.isReadOnly()) return false;
    const allProviders = languageFeatures.getDocumentFormattingProviders(this.host.getModel().getLanguageId());
    const explicitPref = preferredProviderId?.trim().toLowerCase();
    const providers = explicitPref
      ? allProviders.filter((p) => {
          const named = p as NamedFormatter;
          return (
            named.id?.toLowerCase() === explicitPref ||
            named.extensionId?.toLowerCase() === explicitPref ||
            named.displayName?.toLowerCase() === explicitPref
          );
        })
      : orderByDefaultFormatter(allProviders, this.host.getDefaultFormatter?.());
    if (!providers.length) return false;
    const modelLike = this.host.modelAsFeatureLike();
    const opts = this.buildFormattingOptions();
    const token = { isCancellationRequested: false };
    for (const p of providers) {
      try {
        const edits = await Promise.resolve(p.provideDocumentFormattingEdits(modelLike, opts, token));
        if (edits?.length) return this.host.applyTextEditsAtomic(edits, 'formatDocument');
      } catch (e) {
        console.warn('[mono format]', e);
      }
    }
    return false;
  }

  async runFormatSelection(rangesArg?: unknown): Promise<boolean> {
    if (this.host.isReadOnly()) return false;
    let ranges: IRange[];
    if (Array.isArray(rangesArg)) {
      ranges = rangesArg.filter(isRangeLike);
    } else if (isRangeLike(rangesArg)) {
      ranges = [rangesArg];
    } else {
      const sel = this.host.getSelection();
      ranges = [{
        startLineNumber: sel.startLineNumber,
        startColumn: sel.startColumn,
        endLineNumber: sel.endLineNumber,
        endColumn: sel.endColumn,
      }];
    }
    if (!ranges.length) return false;

    const first = ranges[0]!;
    const langId = this.host.getLanguageIdAtPosition(first.startLineNumber, first.startColumn);
    const providers = orderByDefaultFormatter(
      languageFeatures.getDocumentRangeFormattingProviders(langId),
      this.host.getDefaultFormatter?.(),
    );
    if (!providers.length) return false;

    const modelLike = this.host.modelAsFeatureLike();
    const opts = this.buildFormattingOptions();
    const token = { isCancellationRequested: false };
    for (const p of providers) {
      try {
        const allEdits: TextEdit[] = [];
        for (const range of ranges) {
          const edits = await Promise.resolve(
            p.provideDocumentRangeFormattingEdits(modelLike, range, opts, token),
          );
          if (edits?.length) allEdits.push(...edits);
        }
        if (allEdits.length) return this.host.applyTextEditsAtomic(allEdits, 'formatSelection');
      } catch (e) {
        console.warn('[mono range format]', e);
      }
    }
    return false;
  }

  dispose(): void {
    /* stateless */
  }
}
