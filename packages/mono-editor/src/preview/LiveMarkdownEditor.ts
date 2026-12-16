import { createMonoEditor } from '../api/editor.api';
import type { IMonoEditor } from '../api/types';
import type { MonoEditorOptions } from '../common/config/editorOptions';
import type { MonoEditorTheme } from '../common/config/themeTypes';
import { DEFAULT_THEME } from '../common/config/themeTypes';
import type { ICursorPositionChangedEvent, MonoContentChangeEvent } from '../browser/editor/editorTypes';
import type { IPosition, MonoDisposable } from '../common/core/types';
import { registerDefaultLanguages } from '../common/languages/defaults/registerDefaults';
import { TokenizationSupport } from '../common/languages/tokenization/TokenizationSupport';
import { DEFAULT_TOKEN_COLORS } from '../common/languages/tokenization/tokenTypes';
import { TextModel } from '../common/model/TextModel';
import { monoThemeService } from '../platform/theme';
import { loadKatex, loadMermaid, type KatexModule } from './lazyLoaders';
import { getCalloutMeta } from './MarkdownPreview';
import {
  getMarkdownEnterContinuation,
  getMarkdownTaskToggleEdit,
  parseMarkdownLiveLines,
  scanMarkdownFeatures,
  type LiveMarkdownItem,
  type MarkdownBlock,
  type MarkdownInline,
} from './markdownParser';

export type LiveMarkdownMode = 'live' | 'source';

export interface LiveMarkdownEditorOptions {
  /** Initial markdown document text. */
  value?: string;
  /** Initial document URI (e.g. `Uri.file(...)`). */
  uri?: MonoEditorOptions['uri'];
  /** Initial mode (`'live'` default: rich preview everywhere, active cursor line edited in MonoEditor). */
  mode?: LiveMarkdownMode;
  /** Read-only toggle. */
  readOnly?: boolean;
  /** Initial editor theme. */
  theme?: Partial<MonoEditorTheme>;
  /** Additional MonoEditor options forwarded to the underlying `MonoEditor` instance. */
  editorOptions?: Omit<Partial<MonoEditorOptions>, 'value' | 'language' | 'uri' | 'theme' | 'readOnly'>;
  /** Optional prose font family for rendered preview lines. */
  fontFamily?: string;
  /** Optional monospace font family for source & code blocks. */
  monoFontFamily?: string;
  /** Optional placeholder shown when document is empty in live mode. */
  placeholder?: string;
}

function isDarkHex(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || '').trim());
  if (!m) return true;
  const n = parseInt(m[1]!, 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum < 0.5;
}

let liveMermaidSeq = 0;

/**
 * Hybrid Live Markdown Editor powered by `@mono/editor`:
 *
 * - Keeps ONE persistent full-document `MonoEditor` instance (`language: 'markdown'`),
 *   preserving full Undo/Redo, Find, Keybindings, IME/Mobile input, and stateful Markdown tokenization.
 * - In `'live'` mode, non-cursor lines render rich `@mono/editor/preview` output,
 *   while the active cursor line (or multi-line table/math/mermaid block) is edited live inside `MonoEditor`
 *   with `_visibleLineRange` isolation (zero next-line bleed at small fonts), `teardrops.allowOverflow`,
 *   hidden Mono scrollbars, and viewport-portaled context menus.
 * - In `'source'` mode, the same `MonoEditor` fills 100% of the viewport as a standard source editor.
 */
export class LiveMarkdownEditor {
  private readonly host: HTMLElement;
  private readonly root: HTMLDivElement;
  private readonly scrollEl: HTMLDivElement;
  private readonly previewEl: HTMLDivElement;
  private readonly editorHostEl: HTMLDivElement;
  private readonly placeholderEl: HTMLDivElement;
  private readonly editor: IMonoEditor;
  private readonly tokenization = new TokenizationSupport();
  private readonly ro: ResizeObserver;
  private readonly disposables: MonoDisposable[] = [];
  private readonly mermaidSvgCache = new Map<string, string>();
  private readonly contentListeners = new Set<(e: MonoContentChangeEvent) => void>();
  private readonly cursorListeners = new Set<(e: ICursorPositionChangedEvent) => void>();
  private readonly modeListeners = new Set<(mode: LiveMarkdownMode) => void>();

  private mode: LiveMarkdownMode;
  private theme: MonoEditorTheme;
  private baseEditorOptions: Partial<MonoEditorOptions>;
  private readonly fontFamily: string;
  private readonly monoFontFamily: string;
  private activeStartLine = 1;
  private activeEndLine = 1;
  private cachedItems: LiveMarkdownItem[] = [];
  private cachedText = '';
  private cachedKatex: KatexModule | null = null;
  private katexRequested = false;
  private slotEl: HTMLDivElement | null = null;
  private renderSeq = 0;
  private syncRaf: number | null = null;
  private isSyncingModeOptions = false;
  private disposed = false;

  constructor(host: HTMLElement, options: LiveMarkdownEditorOptions = {}) {
    registerDefaultLanguages();
    this.host = host;
    this.mode = options.mode ?? 'live';
    this.theme = { ...DEFAULT_THEME, ...(options.theme ?? {}) };
    this.fontFamily =
      options.fontFamily ?? "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif";
    this.monoFontFamily =
      options.monoFontFamily ?? "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

    const initialValue = options.value ?? '';
    this.cachedText = initialValue;

    this.baseEditorOptions = {
      wordWrap: 'on',
      lineNumbers: 'on',
      minimap: { enabled: false },
      folding: false,
      stickyScroll: { enabled: false },
      scrollBeyondLastLine: false,
      ...(options.editorOptions ?? {}),
      readOnly: Boolean(options.readOnly),
    };

    const root = document.createElement('div');
    root.className = 'mono-live-md';
    Object.assign(root.style, {
      position: 'relative',
      width: '100%',
      height: '100%',
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      userSelect: 'text',
    });
    this.root = root;

    const scrollEl = document.createElement('div');
    scrollEl.className = 'mono-live-md-scroll';
    Object.assign(scrollEl.style, {
      position: 'relative',
      flex: '1 1 0%',
      minHeight: '0',
      overflowY: 'auto',
      overflowX: 'hidden',
      WebkitOverflowScrolling: 'touch',
    });
    this.scrollEl = scrollEl;

    const previewEl = document.createElement('div');
    previewEl.className = 'mono-live-md-preview';
    Object.assign(previewEl.style, {
      position: 'relative',
      width: '100%',
      minHeight: '100%',
      padding: '12px 0 64px',
      boxSizing: 'border-box',
      fontFamily: this.fontFamily,
    });
    this.previewEl = previewEl;

    const editorHostEl = document.createElement('div');
    editorHostEl.className = 'mono-live-md-editor-host';
    this.editorHostEl = editorHostEl;

    const placeholderEl = document.createElement('div');
    placeholderEl.className = 'mono-live-md-placeholder';
    placeholderEl.textContent =
      options.placeholder ?? 'Start typing Markdown... (cursor line edits in Mono Editor)';
    Object.assign(placeholderEl.style, {
      position: 'absolute',
      pointerEvents: 'none',
      fontStyle: 'italic',
      fontSize: '13px',
      opacity: '0.52',
      zIndex: '3',
      display: 'none',
    });
    this.placeholderEl = placeholderEl;

    scrollEl.appendChild(previewEl);
    scrollEl.appendChild(editorHostEl);
    scrollEl.appendChild(placeholderEl);
    root.appendChild(scrollEl);
    this.host.appendChild(root);

    this.editor = createMonoEditor(editorHostEl, {
      ...this.buildModeEditorOptions(this.mode),
      uri: options.uri,
      value: initialValue,
      language: 'markdown',
      theme: this.theme,
    });

    const onScrollHideMenu = () => {
      if (!this.disposed && this.mode === 'live') {
        this.editor.hideContextMenu();
      }
    };
    this.scrollEl.addEventListener('scroll', onScrollHideMenu, { passive: true });
    this.disposables.push({
      dispose: () => this.scrollEl.removeEventListener('scroll', onScrollHideMenu),
    });

    this.applySurfaceTheme();
    this.syncPreviewTypography();
    this.applyContainerLayoutForMode();
    this.rebuildLiveTree(true);

    this.disposables.push(
      this.editor.onDidChangeModelContent((ev) => {
        if (this.disposed) return;
        this.cachedText = ev.value;
        this.rebuildLiveTree(false);
        this.scheduleSlotSync(true);
        for (const cb of this.contentListeners) cb(ev);
      }),
    );

    this.disposables.push(
      this.editor.onDidChangeCursorPosition((ev) => {
        if (this.disposed) return;
        const prevStart = this.activeStartLine;
        const prevEnd = this.activeEndLine;
        this.resolveActiveRange(ev.position.lineNumber);
        if (this.mode === 'live' && (prevStart !== this.activeStartLine || prevEnd !== this.activeEndLine)) {
          this.syncVisibleLineRangeOption();
          this.renderPreviewNodes();
        }
        this.scheduleSlotSync(true);
        for (const cb of this.cursorListeners) cb(ev);
      }),
    );

    this.disposables.push(
      this.editor.onKeyDown((e) => {
        if (this.disposed || this.mode !== 'live' || this.baseEditorOptions.readOnly) return;
        if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const sel = this.editor.getSelection();
          if (
            sel.startLineNumber === sel.endLineNumber &&
            sel.startColumn === sel.endColumn
          ) {
            const lineNum = sel.startLineNumber;
            const col = sel.startColumn;
            const model = this.editor.getModel();
            const lineText = model.getLineContent(lineNum);
            const cont = getMarkdownEnterContinuation(lineText);
            if (cont) {
              e.preventDefault();
              e.stopPropagation();
              if (cont.exitEmptyList && col >= lineText.length + 1) {
                this.editor.executeEdits('live-markdown-enter', [
                  {
                    range: {
                      startLineNumber: lineNum,
                      startColumn: 1,
                      endLineNumber: lineNum,
                      endColumn: lineText.length + 1,
                    },
                    text: '',
                  },
                ]);
              } else {
                this.editor.executeEdits('live-markdown-enter', [
                  {
                    range: {
                      startLineNumber: lineNum,
                      startColumn: col,
                      endLineNumber: lineNum,
                      endColumn: col,
                    },
                    text: `\n${cont.prefix}`,
                  },
                ]);
                this.editor.setPosition({
                  lineNumber: lineNum + 1,
                  column: cont.prefix.length + 1,
                });
              }
            }
          }
        }
      }),
    );

    const unsubscribeTheme = monoThemeService.onDidChangeColorTheme(() => {
      if (this.disposed) return;
      this.theme = { ...DEFAULT_THEME, ...this.theme, ...monoThemeService.toPartialEditorTheme() };
      this.applySurfaceTheme();
      this.mermaidSvgCache.clear();
      if (this.mode === 'live') {
        this.renderPreviewNodes();
        this.scheduleSlotSync(false);
      }
    });
    this.disposables.push(unsubscribeTheme);

    this.disposables.push(
      this.editor.onDidChangeConfiguration((patch) => {
        if (this.disposed || this.isSyncingModeOptions) return;
        this.baseEditorOptions = {
          ...this.baseEditorOptions,
          ...patch,
        };
        this.syncPreviewTypography();
        if (this.mode === 'live') {
          this.isSyncingModeOptions = true;
          try {
            this.editor.updateOptions(this.buildModeEditorOptions('live'));
          } finally {
            this.isSyncingModeOptions = false;
          }
          this.renderPreviewNodes();
          this.scheduleSlotSync(false);
        } else {
          this.editor.layout();
        }
      }),
    );

    this.ro = new ResizeObserver(() => {
      if (this.disposed) return;
      if (this.mode === 'source') {
        this.editor.layout();
      } else {
        this.scheduleSlotSync(false);
      }
    });
    this.ro.observe(this.scrollEl);
  }

  getEditor(): IMonoEditor {
    return this.editor;
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  getMode(): LiveMarkdownMode {
    return this.mode;
  }

  setMode(nextMode: LiveMarkdownMode): void {
    if (this.disposed || this.mode === nextMode) return;
    this.mode = nextMode;
    this.root.dataset.mode = nextMode;
    this.isSyncingModeOptions = true;
    try {
      this.editor.updateOptions(this.buildModeEditorOptions(nextMode));
    } finally {
      this.isSyncingModeOptions = false;
    }
    this.applyContainerLayoutForMode();
    if (nextMode === 'live') {
      this.rebuildLiveTree(true);
      this.scheduleSlotSync(true);
    } else {
      this.placeholderEl.style.display = 'none';
      requestAnimationFrame(() => {
        if (!this.disposed) {
          this.editor.layout();
          this.editor.revealPositionInCenter(this.editor.getPosition());
        }
      });
    }
    for (const cb of this.modeListeners) cb(nextMode);
  }

  getValue(): string {
    return this.editor.getValue();
  }

  setValue(value: string): void {
    if (this.disposed) return;
    this.cachedText = value;
    this.editor.setValue(value);
    this.rebuildLiveTree(true);
    this.scheduleSlotSync(false);
  }

  focus(): void {
    this.editor.focus();
  }

  layout(): void {
    if (this.disposed) return;
    if (this.mode === 'source') {
      this.editor.layout();
    } else {
      this.scheduleSlotSync(false);
    }
  }

  setTheme(theme: Partial<MonoEditorTheme>): void {
    this.theme = { ...DEFAULT_THEME, ...this.theme, ...theme };
    this.editor.setTheme(this.theme);
    this.applySurfaceTheme();
    this.mermaidSvgCache.clear();
    if (this.mode === 'live') {
      this.renderPreviewNodes();
      this.scheduleSlotSync(false);
    }
  }

  updateOptions(options: Partial<MonoEditorOptions>): void {
    if (this.disposed || this.isSyncingModeOptions) return;
    const { value: _ignoredVal, language: _ignoredLang, ...rest } = options;
    this.baseEditorOptions = {
      ...this.baseEditorOptions,
      ...rest,
    };
    if (options.theme && typeof options.theme === 'object') {
      this.theme = { ...DEFAULT_THEME, ...this.theme, ...options.theme };
      this.applySurfaceTheme();
    }
    this.syncPreviewTypography();
    this.isSyncingModeOptions = true;
    try {
      this.editor.updateOptions({
        ...this.buildModeEditorOptions(this.mode),
        ...(options.theme ? { theme: options.theme } : {}),
      });
    } finally {
      this.isSyncingModeOptions = false;
    }
    if (this.mode === 'live') {
      this.renderPreviewNodes();
      this.scheduleSlotSync(false);
    } else {
      this.editor.layout();
    }
  }

  applyLinePrefix(prefix: string): void {
    if (this.disposed || this.baseEditorOptions.readOnly) return;
    const pos = this.editor.getPosition();
    const model = this.editor.getModel();
    const lineNum = Math.max(1, Math.min(model.getLineCount(), pos.lineNumber));
    const cur = model.getLineContent(lineNum);
    const hasPrefix = cur.startsWith(prefix);
    const nextText = hasPrefix ? cur.slice(prefix.length) : `${prefix}${cur}`;
    this.editor.executeEdits('live-markdown-prefix', [
      {
        range: {
          startLineNumber: lineNum,
          startColumn: 1,
          endLineNumber: lineNum,
          endColumn: cur.length + 1,
        },
        text: nextText,
      },
    ]);
    const nextCol = hasPrefix
      ? Math.max(1, pos.column - prefix.length)
      : pos.column + prefix.length;
    this.editor.setPosition({ lineNumber: lineNum, column: nextCol });
    this.editor.focus();
  }

  wrapSelection(left: string, right: string, placeholder = 'text'): void {
    if (this.disposed || this.baseEditorOptions.readOnly) return;
    const sel = this.editor.getSelection();
    const model = this.editor.getModel();
    const isEmpty =
      sel.startLineNumber === sel.endLineNumber && sel.startColumn === sel.endColumn;
    if (isEmpty) {
      const lineNum = sel.startLineNumber;
      const col = sel.startColumn;
      this.editor.executeEdits('live-markdown-wrap', [
        {
          range: {
            startLineNumber: lineNum,
            startColumn: col,
            endLineNumber: lineNum,
            endColumn: col,
          },
          text: `${left}${placeholder}${right}`,
        },
      ]);
      this.editor.setSelection({
        startLineNumber: lineNum,
        startColumn: col + left.length,
        endLineNumber: lineNum,
        endColumn: col + left.length + placeholder.length,
      });
      this.editor.focus();
      return;
    }
    const selectedText = model.getValueInRange(sel);
    this.editor.executeEdits('live-markdown-wrap', [
      {
        range: sel,
        text: `${left}${selectedText}${right}`,
      },
    ]);
    this.editor.focus();
  }

  insertBlockSnippet(snippet: string): void {
    if (this.disposed || this.baseEditorOptions.readOnly) return;
    const pos = this.editor.getPosition();
    const model = this.editor.getModel();
    const lineNum = Math.max(1, Math.min(model.getLineCount(), pos.lineNumber));
    const cur = model.getLineContent(lineNum);
    const prefix = cur.trim().length > 0 ? '\n' : '';
    const insertCol = cur.length + 1;
    const full = `${prefix}${snippet}`;
    this.editor.executeEdits('live-markdown-snippet', [
      {
        range: {
          startLineNumber: lineNum,
          startColumn: insertCol,
          endLineNumber: lineNum,
          endColumn: insertCol,
        },
        text: full,
      },
    ]);
    this.editor.focus();
  }

  onDidChangeModelContent(listener: (e: MonoContentChangeEvent) => void): MonoDisposable {
    this.contentListeners.add(listener);
    return { dispose: () => this.contentListeners.delete(listener) };
  }

  onDidChangeCursorPosition(listener: (e: ICursorPositionChangedEvent) => void): MonoDisposable {
    this.cursorListeners.add(listener);
    return { dispose: () => this.cursorListeners.delete(listener) };
  }

  onDidChangeMode(listener: (mode: LiveMarkdownMode) => void): MonoDisposable {
    this.modeListeners.add(listener);
    return { dispose: () => this.modeListeners.delete(listener) };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderSeq++;
    if (this.syncRaf !== null) {
      cancelAnimationFrame(this.syncRaf);
      this.syncRaf = null;
    }
    this.ro.disconnect();
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.contentListeners.clear();
    this.cursorListeners.clear();
    this.modeListeners.clear();
    this.editor.dispose();
    this.root.remove();
  }

  private getEditorTypography(): { fontSize: number; lineHeight: number } {
    const rawFs = Number(this.baseEditorOptions.fontSize ?? this.editor?.getOption?.('fontSize') ?? 14);
    const fontSize = Number.isFinite(rawFs) && rawFs >= 6 ? rawFs : 14;
    const rawLh = Number(this.baseEditorOptions.lineHeight ?? this.editor?.getOption?.('lineHeight'));
    const lineHeight = Number.isFinite(rawLh) && rawLh >= 8 ? rawLh : Math.round(fontSize * 1.45);
    return { fontSize, lineHeight };
  }

  private syncPreviewTypography(): void {
    const { fontSize, lineHeight } = this.getEditorTypography();
    this.previewEl.style.fontSize = `${fontSize}px`;
    this.previewEl.style.lineHeight = `${lineHeight}px`;
  }

  private syncVisibleLineRangeOption(): void {
    if (this.disposed || this.mode !== 'live' || this.isSyncingModeOptions) return;
    this.isSyncingModeOptions = true;
    try {
      this.editor.updateOptions({
        _visibleLineRange: {
          startLineNumber: this.activeStartLine,
          endLineNumber: this.activeEndLine,
        },
      });
    } finally {
      this.isSyncingModeOptions = false;
    }
  }

  private buildModeEditorOptions(mode: LiveMarkdownMode): Partial<MonoEditorOptions> {
    const base = this.baseEditorOptions;
    if (mode === 'source') {
      return {
        ...base,
        padding: { top: 8, bottom: 24 },
        _visibleLineRange: null,
        teardrops: {
          ...(base.teardrops ?? {}),
          allowOverflow: false,
        },
        contextMenu: {
          ...(base.contextMenu ?? {}),
          portal: 'auto',
        },
        scrollbar: {
          ...(base.scrollbar ?? {}),
          vertical: 'auto',
          horizontal: 'auto',
          alwaysConsumeMouseWheel: true,
        },
      };
    }
    return {
      ...base,
      minimap: { enabled: false },
      folding: false,
      stickyScroll: { enabled: false },
      scrollBeyondLastLine: false,
      padding: { top: 0, bottom: 0 },
      _visibleLineRange: {
        startLineNumber: this.activeStartLine,
        endLineNumber: this.activeEndLine,
      },
      teardrops: {
        ...(base.teardrops ?? {}),
        allowOverflow: true,
      },
      contextMenu: {
        ...(base.contextMenu ?? {}),
        portal: 'body',
      },
      scrollbar: {
        ...(base.scrollbar ?? {}),
        vertical: 'hidden',
        horizontal: 'hidden',
        verticalMinLines: 0,
        verticalScrollbarSize: 0,
        horizontalScrollbarSize: 0,
        alwaysConsumeMouseWheel: false,
      },
    };
  }

  private applySurfaceTheme(): void {
    this.root.style.background = this.theme.background;
    this.root.style.color = this.theme.foreground;
    this.scrollEl.style.background = this.theme.background;
    this.previewEl.style.background = this.theme.background;
    this.previewEl.style.color = this.theme.foreground;
    this.placeholderEl.style.color = isDarkHex(this.theme.background) ? '#9ca3af' : '#64748b';
  }

  private applyContainerLayoutForMode(): void {
    this.root.dataset.mode = this.mode;
    if (this.mode === 'source') {
      this.previewEl.style.display = 'none';
      this.scrollEl.style.overflowY = 'hidden';
      Object.assign(this.editorHostEl.style, {
        position: 'absolute',
        inset: '0',
        top: '0',
        left: '0',
        right: '0',
        bottom: '0',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        zIndex: '2',
      });
    } else {
      const { lineHeight } = this.getEditorTypography();
      this.previewEl.style.display = 'block';
      this.scrollEl.style.overflowY = 'auto';
      Object.assign(this.editorHostEl.style, {
        position: 'absolute',
        inset: 'auto',
        left: '0',
        right: '0',
        top: '12px',
        height: `${Math.max(8, lineHeight)}px`,
        width: '100%',
        overflow: 'visible',
        zIndex: '2',
      });
    }
  }

  private resolveActiveRange(cursorLine: number): void {
    const line = Math.max(1, cursorLine);
    for (const item of this.cachedItems) {
      if (item.kind === 'block' && line >= item.startLine && line <= item.endLine) {
        this.activeStartLine = item.startLine;
        this.activeEndLine = item.endLine;
        return;
      }
    }
    this.activeStartLine = line;
    this.activeEndLine = line;
  }

  private rebuildLiveTree(forceRender: boolean): void {
    this.cachedItems = parseMarkdownLiveLines(this.cachedText);
    const pos = this.editor.getPosition();
    this.resolveActiveRange(pos.lineNumber);
    if (this.mode === 'live') {
      this.syncVisibleLineRangeOption();
    }
    const features = scanMarkdownFeatures(this.cachedText);
    if (features.hasMath && !this.cachedKatex && !this.katexRequested) {
      this.katexRequested = true;
      void loadKatex()
        .then((mod) => {
          this.cachedKatex = mod;
          if (!this.disposed && this.mode === 'live') {
            this.renderPreviewNodes();
            this.scheduleSlotSync(false);
          }
        })
        .catch(() => {
          /* ignore lazy katex load error */
        });
    }
    if (this.mode === 'live' || forceRender) {
      this.renderPreviewNodes();
    }
  }

  private renderPreviewNodes(): void {
    if (this.disposed || this.mode !== 'live') return;
    const seq = ++this.renderSeq;
    const dark = isDarkHex(this.theme.background);
    const borderCol = dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.14)';
    const surfaceAlt = dark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(15, 23, 42, 0.04)';
    const mutedCol = dark ? '#9ca3af' : '#64748b';
    const accentCol = dark ? '#38bdf8' : '#0284c7';
    const gutterColor = this.theme.gutterForeground ?? (dark ? '#858585' : '#6e7681');
    const layoutInfo = this.editor.getLayoutInfo();
    const gutterW = Math.max(0, Math.round(layoutInfo.contentLeft));
    const gutterTextPadRight = 10;
    const { fontSize, lineHeight } = this.getEditorTypography();

    const frag = document.createDocumentFragment();
    let slotNode: HTMLDivElement | null = null;
    const mermaidJobs: Array<{ host: HTMLDivElement; code: string }> = [];

    for (const item of this.cachedItems) {
      if (item.kind === 'block') {
        const isActiveBlock =
          this.activeStartLine <= item.endLine && this.activeEndLine >= item.startLine;
        if (isActiveBlock) {
          slotNode = document.createElement('div');
          slotNode.className = 'mono-live-md-slot';
          slotNode.style.width = '100%';
          slotNode.style.overflow = 'visible';
          frag.appendChild(slotNode);
          continue;
        }
        const row = this.createPreviewRow(
          gutterW,
          gutterW > 0 ? String(item.startLine) : '',
          gutterColor,
          gutterTextPadRight,
          fontSize,
          lineHeight,
          () => this.focusEditorAt(item.startLine, 1),
        );
        const body = row.lastElementChild as HTMLDivElement;
        body.appendChild(
          this.renderRichBlock(item.block, {
            dark,
            borderCol,
            surfaceAlt,
            mutedCol,
            accentCol,
            mermaidJobs,
          }),
        );
        frag.appendChild(row);
        continue;
      }

      const isActiveLine =
        item.lineNumber >= this.activeStartLine && item.lineNumber <= this.activeEndLine;
      if (isActiveLine) {
        slotNode = document.createElement('div');
        slotNode.className = 'mono-live-md-slot';
        slotNode.style.width = '100%';
        slotNode.style.overflow = 'visible';
        frag.appendChild(slotNode);
        continue;
      }

      const row = this.createPreviewRow(
        gutterW,
        gutterW > 0 ? String(item.lineNumber) : '',
        gutterColor,
        gutterTextPadRight,
        fontSize,
        lineHeight,
        (ev) => {
          const col = this.estimateClickColumn(ev, item.raw, gutterW);
          this.focusEditorAt(item.lineNumber, col);
        },
      );
      const body = row.lastElementChild as HTMLDivElement;
      this.populateLiveLineBody(body, item, {
        dark,
        borderCol,
        surfaceAlt,
        mutedCol,
        accentCol,
        lineHeight,
      });
      frag.appendChild(row);
    }

    if (!slotNode) {
      slotNode = document.createElement('div');
      slotNode.className = 'mono-live-md-slot';
      slotNode.style.width = '100%';
      slotNode.style.overflow = 'visible';
      frag.appendChild(slotNode);
    }

    this.slotEl = slotNode;
    this.previewEl.replaceChildren(frag);

    if (mermaidJobs.length > 0) {
      void this.hydrateMermaidDiagrams(mermaidJobs, dark, borderCol, seq);
    }
  }

  private createPreviewRow(
    gutterW: number,
    lineLabel: string,
    gutterColor: string,
    gutterPadRight: number,
    fontSize: number,
    lineHeight: number,
    onClickRow: (ev: MouseEvent) => void,
  ): HTMLDivElement {
    const safeLh = Math.max(8, lineHeight);
    const gutterFs = Math.max(8, Math.min(12, Math.round(fontSize * 0.78)));
    const row = document.createElement('div');
    row.className = 'mono-live-md-row';
    Object.assign(row.style, {
      display: 'flex',
      alignItems: 'flex-start',
      width: '100%',
      minHeight: `${safeLh}px`,
      cursor: 'text',
    });
    row.addEventListener('click', onClickRow);

    if (gutterW > 0) {
      const gutter = document.createElement('div');
      gutter.className = 'mono-live-md-gutter';
      gutter.textContent = lineLabel;
      Object.assign(gutter.style, {
        width: `${gutterW}px`,
        paddingRight: `${gutterPadRight}px`,
        boxSizing: 'border-box',
        flexShrink: '0',
        textAlign: 'right',
        fontFamily: this.monoFontFamily,
        fontSize: `${gutterFs}px`,
        lineHeight: `${safeLh}px`,
        color: gutterColor,
        opacity: '0.55',
        userSelect: 'none',
      });
      row.appendChild(gutter);
    }

    const body = document.createElement('div');
    body.className = 'mono-live-md-line-body';
    Object.assign(body.style, {
      flex: '1',
      minWidth: '0',
      padding: safeLh < 16 ? '0 16px 0 6px' : '1px 16px 1px 6px',
      boxSizing: 'border-box',
      wordBreak: 'break-word',
      lineHeight: `${safeLh}px`,
    });
    row.appendChild(body);
    return row;
  }

  private populateLiveLineBody(
    body: HTMLDivElement,
    item: Extract<LiveMarkdownItem, { kind: 'line' }>,
    ctx: {
      dark: boolean;
      borderCol: string;
      surfaceAlt: string;
      mutedCol: string;
      accentCol: string;
      lineHeight: number;
    },
  ): void {
    switch (item.lineKind) {
      case 'empty': {
        body.style.minHeight = `${Math.max(8, ctx.lineHeight)}px`;
        break;
      }
      case 'setext-underline': {
        Object.assign(body.style, {
          minHeight: '4px',
          lineHeight: '4px',
          opacity: '0.25',
          fontSize: '8px',
        });
        body.textContent = '';
        break;
      }
      case 'heading': {
        const lvl = item.headingLevel ?? 1;
        const sizes = ['', '1.75em', '1.4em', '1.18em', '1.05em', '0.96em', '0.9em'];
        Object.assign(body.style, {
          fontSize: sizes[lvl],
          fontWeight: lvl <= 2 ? '700' : '600',
          lineHeight: '1.35',
          paddingTop: lvl === 1 ? '6px' : '4px',
          paddingBottom: lvl <= 2 ? '5px' : '2px',
          borderBottom: lvl <= 2 ? `1px solid ${ctx.borderCol}` : 'none',
          marginBottom: lvl <= 2 ? '2px' : '0',
        });
        this.appendInlines(body, item.inlines, ctx);
        break;
      }
      case 'hr': {
        const hr = document.createElement('div');
        Object.assign(hr.style, {
          height: '2px',
          background: ctx.borderCol,
          margin: '10px 0',
        });
        body.appendChild(hr);
        break;
      }
      case 'callout-header': {
        const meta = getCalloutMeta(item.calloutType ?? 'note', ctx.dark);
        Object.assign(body.style, {
          borderLeft: `3px solid ${meta.color}`,
          paddingLeft: '12px',
          marginLeft: '4px',
          background: meta.bg,
        });
        const badge = document.createElement('span');
        badge.textContent = item.calloutLabel ?? meta.label;
        Object.assign(badge.style, {
          fontSize: '0.78em',
          fontWeight: '700',
          letterSpacing: '0.04em',
          color: meta.color,
          marginRight: item.inlines.length ? '8px' : '0',
        });
        body.appendChild(badge);
        if (item.inlines.length > 0) {
          this.appendInlines(body, item.inlines, ctx);
        }
        break;
      }
      case 'blockquote': {
        const depth = Math.max(1, item.quoteDepth ?? 1);
        const calloutMeta = item.calloutType ? getCalloutMeta(item.calloutType, ctx.dark) : null;
        const borderC = calloutMeta?.color ?? ctx.accentCol;
        const bgC = calloutMeta?.bg ?? ctx.surfaceAlt;
        Object.assign(body.style, {
          borderLeft: `3px solid ${borderC}`,
          paddingLeft: `${10 + (depth - 1) * 10}px`,
          marginLeft: `${4 + (depth - 1) * 8}px`,
          background: bgC,
          color: calloutMeta ? 'inherit' : ctx.mutedCol,
        });
        this.appendInlines(body, item.inlines, ctx);
        break;
      }
      case 'details-open':
      case 'details-close': {
        Object.assign(body.style, {
          fontFamily: this.monoFontFamily,
          fontSize: '0.82em',
          color: ctx.mutedCol,
          opacity: '0.6',
          paddingLeft: '6px',
        });
        body.textContent = item.lineKind === 'details-open' ? '▾ details' : '▴ /details';
        break;
      }
      case 'details-summary': {
        Object.assign(body.style, {
          fontWeight: '600',
          background: ctx.surfaceAlt,
          borderLeft: `2px solid ${ctx.accentCol}`,
          paddingLeft: '10px',
        });
        const tri = document.createElement('span');
        tri.textContent = '▶ ';
        tri.style.color = ctx.accentCol;
        body.appendChild(tri);
        this.appendInlines(body, item.inlines, ctx);
        break;
      }
      case 'footnote': {
        Object.assign(body.style, {
          fontSize: '0.88em',
          color: ctx.mutedCol,
          paddingLeft: '10px',
          borderLeft: `2px solid ${ctx.borderCol}`,
        });
        const badge = document.createElement('strong');
        badge.textContent = `[^${item.footnoteId ?? ''}] `;
        badge.style.color = ctx.accentCol;
        body.appendChild(badge);
        this.appendInlines(body, item.inlines, ctx);
        break;
      }
      case 'link-def': {
        Object.assign(body.style, {
          fontFamily: this.monoFontFamily,
          fontSize: '0.82em',
          color: ctx.mutedCol,
          opacity: '0.72',
        });
        body.textContent = item.raw;
        break;
      }
      case 'task': {
        const indentPx = (item.listIndent?.length ?? 0) * 8;
        Object.assign(body.style, {
          display: 'flex',
          alignItems: 'baseline',
          gap: '8px',
          paddingLeft: `${6 + indentPx}px`,
        });
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = Boolean(item.checked);
        cb.disabled = Boolean(this.baseEditorOptions.readOnly);
        Object.assign(cb.style, {
          width: '14px',
          height: '14px',
          accentColor: ctx.accentCol,
          cursor: this.baseEditorOptions.readOnly ? 'default' : 'pointer',
          transform: 'translateY(2px)',
          flexShrink: '0',
        });
        cb.addEventListener('click', (e) => e.stopPropagation());
        cb.addEventListener('change', (e) => {
          e.stopPropagation();
          if (this.baseEditorOptions.readOnly) return;
          const model = this.editor.getModel();
          const lineText = model.getLineContent(item.lineNumber);
          const edit = getMarkdownTaskToggleEdit(lineText);
          if (!edit) return;
          this.editor.executeEdits('live-markdown-checkbox', [
            {
              range: {
                startLineNumber: item.lineNumber,
                startColumn: edit.startColumn,
                endLineNumber: item.lineNumber,
                endColumn: edit.endColumn,
              },
              text: edit.nextText,
            },
          ]);
        });
        const textSpan = document.createElement('span');
        if (item.checked) {
          textSpan.style.textDecoration = 'line-through';
          textSpan.style.opacity = '0.65';
        }
        this.appendInlines(textSpan, item.inlines, ctx);
        body.appendChild(cb);
        body.appendChild(textSpan);
        break;
      }
      case 'ul':
      case 'ol': {
        const indentPx = (item.listIndent?.length ?? 0) * 8;
        Object.assign(body.style, {
          display: 'flex',
          alignItems: 'baseline',
          gap: '8px',
          paddingLeft: `${6 + indentPx}px`,
        });
        const marker = document.createElement('span');
        marker.textContent = item.lineKind === 'ul' ? '•' : item.listMarker ?? '1.';
        Object.assign(marker.style, {
          color: ctx.accentCol,
          fontWeight: '600',
          flexShrink: '0',
        });
        const textSpan = document.createElement('span');
        this.appendInlines(textSpan, item.inlines, ctx);
        body.appendChild(marker);
        body.appendChild(textSpan);
        break;
      }
      case 'fence-open':
      case 'fence-close': {
        Object.assign(body.style, {
          background: ctx.surfaceAlt,
          fontFamily: this.monoFontFamily,
          fontSize: '0.85em',
          paddingLeft: '10px',
        });
        const pill = document.createElement('span');
        pill.textContent =
          item.lineKind === 'fence-open' ? item.fenceLang || 'code' : 'end';
        Object.assign(pill.style, {
          display: 'inline-block',
          fontSize: '10px',
          color: ctx.mutedCol,
          background: ctx.surfaceAlt,
          border: `1px solid ${ctx.borderCol}`,
          padding: '0 6px',
          borderRadius: '3px',
        });
        body.appendChild(pill);
        break;
      }
      case 'code-line': {
        Object.assign(body.style, {
          background: ctx.surfaceAlt,
          fontFamily: this.monoFontFamily,
          fontSize: '0.92em',
          paddingLeft: '10px',
          whiteSpace: 'pre-wrap',
        });
        this.appendHighlightedCodeLine(body, item.fenceLang || 'plaintext', item.raw);
        break;
      }
      default: {
        this.appendInlines(body, item.inlines, ctx);
        break;
      }
    }
  }

  private renderRichBlock(
    block: Extract<MarkdownBlock, { type: 'table' | 'mathBlock' | 'code' }>,
    ctx: {
      dark: boolean;
      borderCol: string;
      surfaceAlt: string;
      mutedCol: string;
      accentCol: string;
      mermaidJobs: Array<{ host: HTMLDivElement; code: string }>;
    },
  ): HTMLElement {
    if (block.type === 'mathBlock') {
      const box = document.createElement('div');
      Object.assign(box.style, {
        margin: '6px 0',
        padding: '10px 14px',
        overflowX: 'auto',
        textAlign: 'center',
        background: ctx.surfaceAlt,
        border: `1px solid ${ctx.borderCol}`,
        borderRadius: '4px',
      });
      this.renderMathNode(box, block.expression, true);
      return box;
    }

    if (block.type === 'code') {
      const host = document.createElement('div');
      Object.assign(host.style, {
        margin: '6px 0',
        padding: '12px',
        overflowX: 'auto',
        background: ctx.surfaceAlt,
        border: `1px solid ${ctx.borderCol}`,
        borderRadius: '4px',
        textAlign: 'center',
      });
      const cachedSvg = this.mermaidSvgCache.get(block.code);
      if (cachedSvg && typeof DOMParser !== 'undefined') {
        const parsed = new DOMParser().parseFromString(cachedSvg, 'image/svg+xml');
        const svgEl = parsed.querySelector('svg');
        if (svgEl) {
          const imported = document.importNode(svgEl, true);
          imported.style.maxWidth = '100%';
          imported.style.height = 'auto';
          host.replaceChildren(imported);
          return host;
        }
      }
      const loading = document.createElement('span');
      loading.textContent = 'Rendering Mermaid diagram...';
      loading.style.fontSize = '12px';
      loading.style.color = ctx.mutedCol;
      host.appendChild(loading);
      ctx.mermaidJobs.push({ host, code: block.code });
      return host;
    }

    // GFM Table
    const wrap = document.createElement('div');
    Object.assign(wrap.style, {
      overflowX: 'auto',
      margin: '6px 0',
      border: `1px solid ${ctx.borderCol}`,
      borderRadius: '4px',
    });
    const table = document.createElement('table');
    Object.assign(table.style, {
      width: '100%',
      borderCollapse: 'collapse',
      fontSize: '0.92em',
      fontVariantNumeric: 'tabular-nums',
    });
    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    htr.style.background = ctx.surfaceAlt;
    block.headers.forEach((cell, idx) => {
      const th = document.createElement('th');
      Object.assign(th.style, {
        padding: '6px 10px',
        borderBottom: `1px solid ${ctx.borderCol}`,
        borderRight: idx < block.headers.length - 1 ? `1px solid ${ctx.borderCol}` : 'none',
        textAlign: block.alignments[idx] ?? 'left',
        fontWeight: '600',
      });
      this.appendInlines(th, cell, ctx);
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    block.rows.forEach((row, rIdx) => {
      const tr = document.createElement('tr');
      row.forEach((cell, cIdx) => {
        const td = document.createElement('td');
        Object.assign(td.style, {
          padding: '6px 10px',
          borderBottom: rIdx < block.rows.length - 1 ? `1px solid ${ctx.borderCol}` : 'none',
          borderRight: cIdx < row.length - 1 ? `1px solid ${ctx.borderCol}` : 'none',
          textAlign: block.alignments[cIdx] ?? 'left',
        });
        this.appendInlines(td, cell, ctx);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  private appendHighlightedCodeLine(parent: HTMLElement, lang: string, lineText: string): void {
    if (!lineText) {
      parent.appendChild(document.createTextNode(' '));
      return;
    }
    const langAlias: Record<string, string> = {
      js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
      py: 'python', sh: 'shell', bash: 'shell', yml: 'yaml', md: 'markdown',
    };
    const resolved = langAlias[lang] ?? (lang || 'plaintext');
    const model = new TextModel(lineText, resolved);
    const palette: Record<string, string | undefined> = {
      ...DEFAULT_TOKEN_COLORS,
      ...(this.theme.tokenColors ?? {}),
    };
    const tokens = this.tokenization.getLineTokens(model, 1);
    if (!tokens.length) {
      parent.appendChild(document.createTextNode(lineText));
      return;
    }
    let col = 1;
    for (const tok of tokens) {
      if (tok.startColumn > col) {
        parent.appendChild(document.createTextNode(lineText.slice(col - 1, tok.startColumn - 1)));
      }
      const span = document.createElement('span');
      span.textContent = lineText.slice(tok.startColumn - 1, tok.endColumn - 1);
      span.style.color = palette[tok.type] ?? this.theme.foreground;
      parent.appendChild(span);
      col = Math.max(col, tok.endColumn);
    }
    if (col <= lineText.length) {
      parent.appendChild(document.createTextNode(lineText.slice(col - 1)));
    }
  }

  private appendInlines(
    parent: HTMLElement,
    inlines: MarkdownInline[],
    ctx: {
      dark: boolean;
      borderCol: string;
      surfaceAlt: string;
      mutedCol: string;
      accentCol: string;
    },
  ): void {
    for (const node of inlines) {
      switch (node.type) {
        case 'text':
          parent.appendChild(document.createTextNode(node.value));
          break;
        case 'linebreak':
          parent.appendChild(document.createElement('br'));
          break;
        case 'code': {
          const code = document.createElement('code');
          code.textContent = node.value;
          Object.assign(code.style, {
            fontFamily: this.monoFontFamily,
            fontSize: '0.88em',
            padding: '1px 5px',
            borderRadius: '3px',
            background: ctx.surfaceAlt,
            border: `1px solid ${ctx.borderCol}`,
          });
          parent.appendChild(code);
          break;
        }
        case 'kbd': {
          const kbd = document.createElement('kbd');
          kbd.textContent = node.value;
          Object.assign(kbd.style, {
            fontFamily: this.monoFontFamily,
            fontSize: '0.82em',
            padding: '1px 5px',
            borderRadius: '3px',
            background: ctx.surfaceAlt,
            border: `1px solid ${ctx.borderCol}`,
            boxShadow: `inset 0 -1px 0 ${ctx.borderCol}`,
          });
          parent.appendChild(kbd);
          break;
        }
        case 'math': {
          const span = document.createElement('span');
          span.className = 'mono-md-math-inline';
          this.renderMathNode(span, node.value, false);
          parent.appendChild(span);
          break;
        }
        case 'strong': {
          const el = document.createElement('strong');
          el.style.fontWeight = '600';
          this.appendInlines(el, node.children, ctx);
          parent.appendChild(el);
          break;
        }
        case 'emphasis': {
          const el = document.createElement('em');
          this.appendInlines(el, node.children, ctx);
          parent.appendChild(el);
          break;
        }
        case 'strike': {
          const el = document.createElement('del');
          this.appendInlines(el, node.children, ctx);
          parent.appendChild(el);
          break;
        }
        case 'highlight': {
          const el = document.createElement('mark');
          Object.assign(el.style, {
            background: ctx.dark ? 'rgba(250, 204, 21, 0.25)' : 'rgba(254, 240, 138, 0.85)',
            color: 'inherit',
            padding: '0 3px',
            borderRadius: '2px',
          });
          this.appendInlines(el, node.children, ctx);
          parent.appendChild(el);
          break;
        }
        case 'superscript': {
          const el = document.createElement('sup');
          this.appendInlines(el, node.children, ctx);
          parent.appendChild(el);
          break;
        }
        case 'subscript': {
          const el = document.createElement('sub');
          this.appendInlines(el, node.children, ctx);
          parent.appendChild(el);
          break;
        }
        case 'footnoteRef': {
          const sup = document.createElement('sup');
          const btn = document.createElement('span');
          btn.textContent = `[${node.id}]`;
          btn.title = `Jump to footnote [^${node.id}]`;
          Object.assign(btn.style, {
            color: ctx.accentCol,
            cursor: 'pointer',
          });
          btn.addEventListener('click', (ev) => {
            const target = this.cachedItems.find(
              (it) => it.kind === 'line' && it.lineKind === 'footnote' && it.footnoteId === node.id,
            );
            if (target && target.kind === 'line') {
              ev.stopPropagation();
              this.focusEditorAt(target.lineNumber, 1);
            }
          });
          sup.appendChild(btn);
          parent.appendChild(sup);
          break;
        }
        case 'link': {
          const span = document.createElement('span');
          span.title = `${node.href} (Ctrl/Cmd+Click to open)`;
          Object.assign(span.style, {
            color: ctx.accentCol,
            textDecoration: 'underline',
            textUnderlineOffset: '2px',
            cursor: 'pointer',
          });
          span.addEventListener('click', (ev) => {
            if (ev.ctrlKey || ev.metaKey || ev.altKey) {
              ev.stopPropagation();
              window.dispatchEvent(new CustomEvent('mono:openExternal', { detail: { url: node.href } }));
            }
          });
          this.appendInlines(span, node.label, ctx);
          parent.appendChild(span);
          break;
        }
        case 'image': {
          const img = document.createElement('img');
          img.src = node.src;
          img.alt = node.alt;
          Object.assign(img.style, {
            maxWidth: '100%',
            height: 'auto',
            borderRadius: '4px',
            border: `1px solid ${ctx.borderCol}`,
            display: 'inline-block',
            verticalAlign: 'middle',
          });
          parent.appendChild(img);
          break;
        }
      }
    }
  }

  private renderMathNode(target: HTMLElement, expression: string, displayMode: boolean): void {
    if (!this.cachedKatex) {
      const code = document.createElement('code');
      code.textContent = displayMode ? `$$${expression}$$` : `$${expression}$`;
      code.style.fontFamily = this.monoFontFamily;
      target.appendChild(code);
      return;
    }
    try {
      this.cachedKatex.render(expression, target, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
    } catch (err) {
      const errEl = document.createElement('span');
      errEl.textContent = `Math error: ${err instanceof Error ? err.message : String(err)}`;
      errEl.style.color = '#f44747';
      errEl.style.fontSize = '12px';
      target.replaceChildren(errEl);
    }
  }

  private async hydrateMermaidDiagrams(
    jobs: Array<{ host: HTMLDivElement; code: string }>,
    dark: boolean,
    borderCol: string,
    seq: number,
  ): Promise<void> {
    let mermaid;
    try {
      mermaid = await loadMermaid(dark);
    } catch (err) {
      if (this.disposed || seq !== this.renderSeq) return;
      for (const job of jobs) {
        this.renderMermaidError(job.host, err instanceof Error ? err.message : String(err), borderCol);
      }
      return;
    }
    if (this.disposed || seq !== this.renderSeq) return;

    for (const job of jobs) {
      if (this.disposed || seq !== this.renderSeq) return;
      const diagramId = `mono-live-mmd-${++liveMermaidSeq}`;
      try {
        const { svg } = await mermaid.render(diagramId, job.code);
        if (this.disposed || seq !== this.renderSeq) return;
        this.mermaidSvgCache.set(job.code, svg);
        if (typeof DOMParser !== 'undefined') {
          const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
          const svgEl = parsed.querySelector('svg');
          if (svgEl && !parsed.querySelector('parsererror')) {
            const imported = document.importNode(svgEl, true);
            imported.style.maxWidth = '100%';
            imported.style.height = 'auto';
            job.host.replaceChildren(imported);
            continue;
          }
        }
        this.renderMermaidError(job.host, 'Unable to parse SVG diagram output.', borderCol);
      } catch (err) {
        if (this.disposed || seq !== this.renderSeq) return;
        this.renderMermaidError(job.host, err instanceof Error ? err.message : String(err), borderCol);
      }
    }
  }

  private renderMermaidError(host: HTMLDivElement, message: string, borderCol: string): void {
    const box = document.createElement('div');
    Object.assign(box.style, {
      textAlign: 'left',
      fontSize: '12px',
      fontFamily: this.monoFontFamily,
      color: '#f48771',
      border: `1px solid ${borderCol}`,
      padding: '8px 10px',
      borderRadius: '3px',
      whiteSpace: 'pre-wrap',
    });
    box.textContent = `Mermaid syntax warning:\n${message}`;
    host.replaceChildren(box);
  }

  private estimateClickColumn(ev: MouseEvent, rawLine: string, gutterW: number): number {
    const rect = this.scrollEl.getBoundingClientRect();
    const relX = Math.max(0, ev.clientX - rect.left - gutterW - 6);
    const { fontSize } = this.getEditorTypography();
    const approxCharW = Math.max(4, fontSize * 0.56);
    const est = Math.round(relX / approxCharW) + 1;
    return Math.max(1, Math.min(rawLine.length + 1, est));
  }

  private focusEditorAt(lineNumber: number, column: number): void {
    if (this.disposed) return;
    const pos: IPosition = { lineNumber, column };
    this.editor.setPosition(pos);
    this.editor.focus();
  }

  private scheduleSlotSync(ensureVisible: boolean): void {
    if (this.disposed || this.mode !== 'live') return;
    if (this.syncRaf !== null) {
      cancelAnimationFrame(this.syncRaf);
    }
    this.syncRaf = requestAnimationFrame(() => {
      this.syncRaf = null;
      if (this.disposed || this.mode !== 'live') return;
      this.syncLiveEditorSlot(ensureVisible);
    });
  }

  private syncLiveEditorSlot(ensureVisible: boolean): void {
    const slot = this.slotEl;
    if (!slot) return;
    const { lineHeight } = this.getEditorTypography();
    const width = Math.max(100, this.scrollEl.clientWidth);
    const docTop = this.editor.getTopForLineNumber(this.activeStartLine);
    const docBottom = this.editor.getBottomForLineNumber(this.activeEndLine);
    const slotHeight = Math.max(Math.max(8, lineHeight), Math.round(docBottom - docTop));

    if (slot.style.height !== `${slotHeight}px`) {
      slot.style.height = `${slotHeight}px`;
    }

    const offsetTop = slot.offsetTop;
    this.editorHostEl.style.top = `${offsetTop}px`;
    this.editorHostEl.style.height = `${slotHeight}px`;
    this.editorHostEl.style.overflow = 'visible';
    this.editor.layout({ width, height: slotHeight });
    this.editor.setScrollTop(docTop);

    const isEmpty = this.cachedText.length === 0;
    if (isEmpty) {
      const info = this.editor.getLayoutInfo();
      this.placeholderEl.style.display = 'block';
      this.placeholderEl.style.top = `${offsetTop + 2}px`;
      this.placeholderEl.style.left = `${Math.round(info.contentLeft) + 10}px`;
    } else {
      this.placeholderEl.style.display = 'none';
    }

    if (ensureVisible) {
      const viewTop = this.scrollEl.scrollTop;
      const viewBottom = viewTop + this.scrollEl.clientHeight;
      if (offsetTop < viewTop + 12) {
        this.scrollEl.scrollTop = Math.max(0, offsetTop - 20);
      } else if (offsetTop + slotHeight > viewBottom - 20) {
        this.scrollEl.scrollTop = Math.max(0, offsetTop + slotHeight - this.scrollEl.clientHeight + 28);
      }
    }
  }
}

export function createLiveMarkdownEditor(
  host: HTMLElement,
  options?: LiveMarkdownEditorOptions,
): LiveMarkdownEditor {
  return new LiveMarkdownEditor(host, options);
}
