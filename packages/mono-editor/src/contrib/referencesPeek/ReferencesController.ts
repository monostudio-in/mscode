import {
  ContributionIds,
  type IEditorContribution,
  type IEditorContributionHost,
} from '../../browser/editor/editorTypes';
import type { ColorDecoratorRules } from '../../common/color/colorTypes';
import type { MonoEditorOptions } from '../../common/config/editorOptions';
import type { MonoEditorTheme } from '../../common/config/themeTypes';
import { languageFeatures } from '../../common/languages/languageFeaturesService';
import type { Location } from '../../common/languages/providers/types';
import type { TextModel } from '../../common/model/TextModel';
import { getRegisteredStandaloneModel } from '../../common/model/modelRegistry';
import { MonoCommands } from '../../platform/keybindings/KeybindingService';
import type { ResolvedWidgetTheme } from '../../platform/theme/widgetTheme';
import { ReferencesPeekView, type PeekReferenceItem } from './ReferencesPeekView';

export class ReferencesController implements IEditorContribution {
  readonly id = ContributionIds.ReferencesPeek;
  private readonly host: IEditorContributionHost;
  private readonly peek: ReferencesPeekView;
  private colorDecoratorsEnabled: boolean;
  private colorDecoratorsRules: ColorDecoratorRules | undefined;

  constructor(host: IEditorContributionHost) {
    this.host = host;
    this.peek = new ReferencesPeekView(host.root);
    this.colorDecoratorsEnabled = host.initialOptions.colorDecorators !== false;
    this.colorDecoratorsRules = host.initialOptions.colorDecoratorsRules;

    host.keybindings.add({
      id: MonoCommands.ReferenceSearch,
      primary: 'shift+f12',
      weight: 5,
      handler: () => { void this.runFindReferences(); },
    });

    host.commands.registerCommand(
      MonoCommands.ReferenceSearch,
      (posArg?: unknown) => {
        const target =
          posArg &&
          typeof posArg === 'object' &&
          typeof (posArg as { lineNumber?: unknown }).lineNumber === 'number' &&
          typeof (posArg as { column?: unknown }).column === 'number'
            ? {
                lineNumber: (posArg as { lineNumber: number }).lineNumber,
                column: (posArg as { column: number }).column,
              }
            : undefined;
        return this.runFindReferences(target);
      },
      { title: 'Find All References', category: 'Go' },
    );

    const handleShowReferences = (_uriOrPos?: unknown, posArg?: unknown, locsArg?: unknown) => {
      const normalized = this.normalizeExternalShowReferencesArgs(_uriOrPos, posArg, locsArg);
      if (!normalized) return false;
      return this.showProvidedLocations(normalized.pos, normalized.locs);
    };

    host.commands.registerCommand(
      'editor.action.showReferences',
      handleShowReferences,
      { title: 'Show References', category: 'Go' },
    );
    host.commands.registerCommand(
      'java.show.references',
      handleShowReferences,
      { title: 'Show Java References', category: 'Go' },
    );
  }

  onKeyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && this.peek.isVisible()) {
      this.peek.close(true);
      return true;
    }
    return false;
  }

  shouldAllowWheelTarget(target: Node): boolean {
    return Boolean(this.peek.getElement()?.contains(target));
  }

  onScroll(): void { this.syncPosition(); }
  onPaint(): void { this.syncPosition(); }
  onLayout(): void { this.syncPosition(); }

  onModelChange(_model: TextModel): void {
    this.peek.close(false);
    this.host.view.setViewZone(null);
  }

  onThemeChange(wt: ResolvedWidgetTheme, editorTheme: MonoEditorTheme): void {
    this.peek.applyTheme(wt);
    this.peek.getPeekEditor()?.setTheme?.({ ...editorTheme });
  }

  onOptionsChange(patch: Partial<MonoEditorOptions>): void {
    if (patch.colorDecorators !== undefined) this.colorDecoratorsEnabled = patch.colorDecorators;
    if (patch.colorDecoratorsRules !== undefined) this.colorDecoratorsRules = patch.colorDecoratorsRules;
  }

  async runFindReferences(targetPos?: { lineNumber: number; column: number }): Promise<boolean> {
    if (this.host.isPeekEditor) return false;
    const model = this.host.getModel();
    const pos = targetPos ?? this.host.getPosition();
    const langId = this.host.getLanguageIdAtPosition(pos.lineNumber, pos.column);
    const providers = languageFeatures.getReferenceProviders(langId);
    if (!providers.length) return false;
    const word = this.host.wordAtPosition(pos.lineNumber, pos.column);
    const modelLike = this.host.modelAsFeatureLike();
    const token = { isCancellationRequested: false };
    const locs: Location[] = [];
    for (const p of providers) {
      try {
        const res = await Promise.resolve(
          p.provideReferences(modelLike, pos, { includeDeclaration: true }, token),
        );
        if (res?.length) locs.push(...res);
      } catch (e) {
        console.warn('[mono references]', e);
      }
    }
    if (!locs.length) return false;
    return this.showProvidedLocations(pos, locs);
  }

  showProvidedLocations(pos: { lineNumber: number; column: number }, locs: Location[]): boolean {
    if (this.host.isPeekEditor || !locs.length) return false;
    const model = this.host.getModel();
    const word = this.host.wordAtPosition(pos.lineNumber, pos.column);
    const currentUriKey = this.host.getModelUriKey();
    const splitUriLabel = (uriStr: string): { fileName: string; dirPath: string } => {
      const cleaned = uriStr.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '').replace(/^\/+/, '');
      const parts = cleaned.split('/').filter(Boolean);
      const fileName = parts.pop() || 'untitled';
      const dirPath = parts.join('/');
      return { fileName, dirPath };
    };

    const items: PeekReferenceItem[] = locs.map((location) => {
      const uriStr = location.uri?.toString() ?? currentUriKey;
      const other = uriStr !== currentUriKey ? getRegisteredStandaloneModel(uriStr) : null;
      const ln = location.range.startLineNumber;
      let lineText = '';
      if (other) {
        lineText = other.getLineContent(Math.max(1, Math.min(other.getLineCount(), ln)));
      } else if (ln >= 1 && ln <= model.getLineCount()) {
        lineText = model.getLineContent(ln);
      }
      const { fileName, dirPath } = splitUriLabel(uriStr);
      return {
        location,
        lineNumber: ln,
        startColumn: location.range.startColumn,
        endColumn: location.range.endColumn,
        lineText,
        fileName,
        dirPath,
        uriString: uriStr,
      };
    });

    const peekHeight = 232;
    this.host.view.setViewZone({
      id: 'references-peek',
      afterLineNumber: pos.lineNumber,
      heightPx: peekHeight,
    });

    this.peek.open({
      anchorLine: pos.lineNumber,
      anchorColumn: word?.startColumn ?? pos.column,
      anchorEndColumn: word?.endColumn ?? pos.column + 1,
      items,
      model,
      heightPx: peekHeight,
      callbacks: {
        createPeekEditor: (container, sharedModel) =>
          this.host.createNestedEditor(container, sharedModel, {
            theme: { ...this.host.getTheme() },
            fontFamily: this.host.getFontFamily(),
            fontSize: Math.max(11, this.host.getFontSize() - 1),
            lineHeight: Math.max(17, this.host.getLineHeight() - 2),
            tabSize: this.host.getTabSize(),
            stickyScroll: { enabled: true, maxLineCount: 2 },
            minimap: { enabled: false },
            colorDecorators: this.colorDecoratorsEnabled,
            colorDecoratorsRules: this.colorDecoratorsRules,
            scrollbar: {
              vertical: 'auto',
              horizontal: 'auto',
              hideVerticalOnScrollEnd: true,
              hideHorizontalOnScrollEnd: true,
            },
          }),
        onJumpMainEditor: (loc) => { this.host.jumpToLocation(loc); },
        onClose: () => {
          this.host.view.setViewZone(null);
          this.host.view.paint();
          this.host.focus();
        },
      },
    });
    this.host.view.paint();
    this.syncPosition();
    return true;
  }

  private normalizeExternalShowReferencesArgs(
    uriOrPos: unknown,
    posArg: unknown,
    locsArg: unknown,
  ): { pos: { lineNumber: number; column: number }; locs: Location[] } | null {
    const toPos = (raw: unknown): { lineNumber: number; column: number } | null => {
      if (!raw || typeof raw !== 'object') return null;
      const obj = raw as { lineNumber?: number; column?: number; line?: number; character?: number };
      if (typeof obj.lineNumber === 'number' && typeof obj.column === 'number') {
        return { lineNumber: Math.max(1, obj.lineNumber), column: Math.max(1, obj.column) };
      }
      if (typeof obj.line === 'number' && typeof obj.character === 'number') {
        return { lineNumber: Math.max(1, obj.line + 1), column: Math.max(1, obj.character + 1) };
      }
      return null;
    };

    const toLocations = (raw: unknown): Location[] => {
      if (!Array.isArray(raw)) return [];
      const out: Location[] = [];
      for (const entry of raw) {
        if (!entry || typeof entry !== 'object') continue;
        const e = entry as {
          uri?: string | { toString(): string };
          targetUri?: string | { toString(): string };
          range?: {
            startLineNumber?: number;
            startColumn?: number;
            endLineNumber?: number;
            endColumn?: number;
            start?: { line: number; character: number };
            end?: { line: number; character: number };
          };
          targetRange?: {
            start?: { line: number; character: number };
            end?: { line: number; character: number };
          };
        };
        const rawUri = e.uri ?? e.targetUri;
        const uri = typeof rawUri === 'string' ? { toString: () => rawUri } : rawUri;
        const r = e.range ?? e.targetRange;
        if (!r) continue;
        if (
          typeof (r as { startLineNumber?: number }).startLineNumber === 'number' &&
          typeof (r as { startColumn?: number }).startColumn === 'number'
        ) {
          const mr = r as { startLineNumber: number; startColumn: number; endLineNumber?: number; endColumn?: number };
          out.push({
            uri,
            range: {
              startLineNumber: mr.startLineNumber,
              startColumn: mr.startColumn,
              endLineNumber: mr.endLineNumber ?? mr.startLineNumber,
              endColumn: mr.endColumn ?? mr.startColumn,
            },
          });
        } else if (r.start && r.end) {
          out.push({
            uri,
            range: {
              startLineNumber: r.start.line + 1,
              startColumn: r.start.character + 1,
              endLineNumber: r.end.line + 1,
              endColumn: r.end.character + 1,
            },
          });
        }
      }
      return out;
    };

    const pos = toPos(posArg) ?? toPos(uriOrPos) ?? this.host.getPosition();
    const rawLocs = Array.isArray(locsArg) ? locsArg : Array.isArray(posArg) ? posArg : [];
    const locs = toLocations(rawLocs);
    if (!locs.length) return null;
    return { pos, locs };
  }

  dispose(): void { this.peek.dispose(); }

  private syncPosition(): void {
    if (!this.peek.isVisible()) return;
    const zoneRect = this.host.view.getViewZoneScreenRect();
    if (!zoneRect) return;
    const anchor = this.peek.getAnchor();
    const startScr = this.host.view.screenPosOf(anchor.lineNumber, anchor.column);
    const endScr = this.host.view.screenPosOf(
      anchor.lineNumber,
      Math.max(anchor.column + 1, anchor.endColumn),
    );
    const pointerX = (startScr.x + endScr.x) / 2;
    this.peek.syncPosition({
      top: zoneRect.top,
      height: zoneRect.height,
      pointerX,
      rightInset: this.host.getMinimapWidth(),
      viewportHeight: this.host.view.cssHeight,
      topInset: this.host.view.getTopInset(),
    });
  }
}
