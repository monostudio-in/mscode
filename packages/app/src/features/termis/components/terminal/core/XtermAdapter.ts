// src/features/termis/components/terminal/core/XtermAdapter.ts
//
// Sets up an xterm.js Terminal instance with addons and connects it
// to a TerminalProcess.
//
// Why a separate adapter?
//   - xterm.js is an optional dependency (may not be installed yet)
//   - Addon loading is async and messy — centralize it here
//   - Swap to AnsiParser fallback cleanly if xterm unavailable
//
// Usage:
//   const adapter = new XtermAdapter(containerEl, process, theme);
//   await adapter.init();
//   // later:
//   adapter.dispose();

import type { TerminalProcess } from './TerminalProcess';
import { registerTracebackLinkProvider } from './tracebackLinkProvider';
import { openTerminalLinkChoiceMenu } from './terminalLinkMenu';
import { encodeTerminalKeyEvent } from './terminalKeyEncoding';
import { readEffectiveElementScale } from '@/core/display/dpiScale';

// ─── Theme Type ───────────────────────────────────────────────────────────────

export interface XtermTheme {
  background:   string;
  foreground:   string;
  cursor:       string;
  selectionBg:  string;
  black:        string;  red:   string;  green:  string;  yellow: string;
  blue:         string;  magenta: string; cyan:  string;  white:  string;
  brightBlack:  string;  brightRed: string;  brightGreen: string;
  brightYellow: string;  brightBlue: string; brightMagenta: string;
  brightCyan:   string;  brightWhite: string;
}

export const DARK_XTERM_THEME: XtermTheme = {
  background:     '#1e1e1e',  foreground:     '#d4d4d4',
  cursor:         '#d4d4d4',  selectionBg:    '#264f78',
  black:          '#1e1e1e',  red:          '#f44747',
  green:          '#4ec9b0',  yellow:       '#dcdcaa',
  blue:           '#569cd6',  magenta:      '#c586c0',
  cyan:           '#9cdcfe',  white:        '#d4d4d4',
  brightBlack:    '#808080',  brightRed:    '#f44747',
  brightGreen:    '#4ec9b0',  brightYellow: '#dcdcaa',
  brightBlue:     '#569cd6',  brightMagenta:'#c586c0',
  brightCyan:     '#9cdcfe',  brightWhite:  '#ffffff',
};

export const LIGHT_XTERM_THEME: XtermTheme = {
  background:     '#ffffff',  foreground:     '#1e1e1e',
  cursor:         '#1e1e1e',  selectionBg:    '#add6ff',
  black:          '#000000',  red:          '#cd3131',
  green:          '#107c10',  yellow:       '#949800',
  blue:           '#0070c1',  magenta:      '#bc05bc',
  cyan:           '#0070c1',  white:        '#555555',
  brightBlack:    '#666666',  brightRed:    '#f14c4c',
  brightGreen:    '#23d18b',  brightYellow: '#f5f543',
  brightBlue:     '#3b8eea',  brightMagenta:'#d670d6',
  brightCyan:     '#29b8db',  brightWhite:  '#e5e5e5',
};

/** Default polished dark theme (MS Code terminal). */
export const MSCODE_DARK_THEME: XtermTheme = {
  background:     '#0d1117',  foreground:     '#e6edf3',
  cursor:         '#58a6ff',  selectionBg:    '#1f6feb55',
  black:          '#484f58',  red:          '#ff7b72',
  green:          '#3fb950',  yellow:       '#d29922',
  blue:           '#58a6ff',  magenta:      '#bc8cff',
  cyan:           '#39c5cf',  white:        '#b1bac4',
  brightBlack:    '#6e7681',  brightRed:    '#ffa198',
  brightGreen:    '#56d364',  brightYellow: '#e3b341',
  brightBlue:     '#79c0ff',  brightMagenta:'#d2a8ff',
  brightCyan:     '#56d4dd',  brightWhite:  '#f0f6fc',
};

export const DRACULA_THEME: XtermTheme = {
  background:     '#282a36',  foreground:     '#f8f8f2',
  cursor:         '#f8f8f2',  selectionBg:    '#44475a',
  black:          '#21222c',  red:          '#ff5555',
  green:          '#50fa7b',  yellow:       '#f1fa8c',
  blue:           '#bd93f9',  magenta:      '#ff79c6',
  cyan:           '#8be9fd',  white:        '#f8f8f2',
  brightBlack:    '#6272a4',  brightRed:    '#ff6e6e',
  brightGreen:    '#69ff94',  brightYellow: '#ffffa5',
  brightBlue:     '#d6acff',  brightMagenta:'#ff92df',
  brightCyan:     '#a4ffff',  brightWhite:  '#ffffff',
};

export const NORD_THEME: XtermTheme = {
  background:     '#2e3440',  foreground:     '#d8dee9',
  cursor:         '#d8dee9',  selectionBg:    '#434c5e',
  black:          '#3b4252',  red:          '#bf616a',
  green:          '#a3be8c',  yellow:       '#ebcb8b',
  blue:           '#81a1c1',  magenta:      '#b48ead',
  cyan:           '#88c0d0',  white:        '#e5e9f0',
  brightBlack:    '#4c566a',  brightRed:    '#bf616a',
  brightGreen:    '#a3be8c',  brightYellow: '#ebcb8b',
  brightBlue:     '#81a1c1',  brightMagenta:'#b48ead',
  brightCyan:     '#8fbcbb',  brightWhite:  '#eceff4',
};

export const ONE_DARK_THEME: XtermTheme = {
  background:     '#282c34',  foreground:     '#abb2bf',
  cursor:         '#528bff',  selectionBg:    '#3e4451',
  black:          '#282c34',  red:          '#e06c75',
  green:          '#98c379',  yellow:       '#e5c07b',
  blue:           '#61afef',  magenta:      '#c678dd',
  cyan:           '#56b6c2',  white:        '#abb2bf',
  brightBlack:    '#5c6370',  brightRed:    '#e06c75',
  brightGreen:    '#98c379',  brightYellow: '#e5c07b',
  brightBlue:     '#61afef',  brightMagenta:'#c678dd',
  brightCyan:     '#56b6c2',  brightWhite:  '#ffffff',
};

export const SOLARIZED_DARK_THEME: XtermTheme = {
  background:     '#002b36',  foreground:     '#839496',
  cursor:         '#93a1a1',  selectionBg:    '#073642',
  black:          '#073642',  red:          '#dc322f',
  green:          '#859900',  yellow:       '#b58900',
  blue:           '#268bd2',  magenta:      '#d33682',
  cyan:           '#2aa198',  white:        '#eee8d5',
  brightBlack:    '#002b36',  brightRed:    '#cb4b16',
  brightGreen:    '#586e75',  brightYellow: '#657b83',
  brightBlue:     '#839496',  brightMagenta:'#6c71c4',
  brightCyan:     '#93a1a1',  brightWhite:  '#fdf6e3',
};

export const TERMINAL_THEME_PRESETS: Record<string, XtermTheme> = {
  mscode:    MSCODE_DARK_THEME,
  vscode:    DARK_XTERM_THEME,
  light:     LIGHT_XTERM_THEME,
  dracula:   DRACULA_THEME,
  nord:      NORD_THEME,
  onedark:   ONE_DARK_THEME,
  solarized: SOLARIZED_DARK_THEME,
};

export function resolveTerminalTheme(id: string | undefined | null): XtermTheme {
  if (id && TERMINAL_THEME_PRESETS[id]) return TERMINAL_THEME_PRESETS[id];
  return MSCODE_DARK_THEME;
}

// ─── Settings Options Type ────────────────────────────────────────────────────
export interface TerminalOptions {
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: 'normal' | 'bold' | '100' | '200' | '300' | '400' | '500' | '600' | '700' | '800' | '900' | number;
  letterSpacing?: number;
  tabStopWidth?: number;
  cursorStyle?: 'block' | 'underline' | 'bar';
  fontLigatures?: boolean;
  mouseWheelZoom?: boolean;

  cursorBlink?: boolean;
  cursorWidth?: number;
  scrollback?: number;
  macOptionIsMeta?: boolean;
  rightClickSelectsWord?: boolean;
  fastScrollModifier?: 'alt' | 'ctrl' | 'shift';
}

// ─── XtermAdapter ─────────────────────────────────────────────────────────────

export class XtermAdapter {
  private xterm:          any = null; // xterm.Terminal
  private fitAddon:       any = null;
  private webglAddon:     any = null;
  private searchAddon:    any = null;
  private webLinksAddon:  any = null;
  private ligaturesAddon: any = null;

  private disposables: Array<{ dispose(): void }> = [];
  private resizeObserver?: ResizeObserver;
  private _fitTimer: any = null;
  private _lastSentCols = 0;
  private _lastSentRows = 0;
  private _onBlankPress?: (clientX: number, clientY: number) => void;

  public setOnBlankPress(cb?: (clientX: number, clientY: number) => void): void {
    this._onBlankPress = cb;
  }

  private container: HTMLElement;
  private process:   TerminalProcess;
  private theme:     XtermTheme;
  public  options:   TerminalOptions;

  constructor(
    container: HTMLElement,
    process:   TerminalProcess,
    theme:     XtermTheme = DARK_XTERM_THEME,
    options:   TerminalOptions = {}
  ) {
    this.container = container;
    this.process   = process;
    this.theme     = theme;
    this.options   = {
      fontSize: 13,
      fontFamily: "'Fira Code', 'Cascadia Code', Consolas, monospace",
      fontWeight: 'normal',
      letterSpacing: 0,
      cursorStyle: 'bar',
      tabStopWidth: 8,
      fontLigatures: false,
      mouseWheelZoom: false,
      cursorBlink: true,
      cursorWidth: 2,
      scrollback: 10000,
      macOptionIsMeta: true,
      rightClickSelectsWord: false,
      fastScrollModifier: 'alt',
      ...options
    };
  }

  // ── init ───────────────────────────────────────────────────────────────────

  async init(): Promise<void> {
    let TerminalClass: any;
    try {
      const mod = await import('@xterm/xterm');
      TerminalClass = mod.Terminal;
    } catch {
      console.warn('[XtermAdapter] @xterm/xterm not installed — using fallback renderer');
      this._initFallback();
      return;
    }

    this.xterm = new TerminalClass({
      theme:          this._mapTheme(),
      fontFamily:     this.options.fontFamily,
      fontSize:       this.options.fontSize,
      fontWeight:     this.options.fontWeight,
      letterSpacing:  this.options.letterSpacing,
      tabStopWidth:   this.options.tabStopWidth,
      cursorStyle:    this.options.cursorStyle,
      cursorBlink:    this.options.cursorBlink,
      cursorWidth:    this.options.cursorWidth,
      scrollback:     this.options.scrollback,
      macOptionIsMeta:       this.options.macOptionIsMeta,
      rightClickSelectsWord: this.options.rightClickSelectsWord,
      fastScrollModifier:    this.options.fastScrollModifier,

      allowProposedApi:      true,
      allowTransparency:     false,
      // Real Linux PTYs handle ONLCR in the kernel; convertEol=true corrupts
      // bare-LF cursor positioning (cud1/ind) during readline wrapping and TUIs.
      convertEol:            !this.process.isNativePty,
      disableStdin:          false,
      // Match Termux: long lines wrap to next row instead of horizontal scroll
      windowsMode:           false,
      scrollOnUserInput:     true,
      logLevel: 'off',
    });

    await this._loadAddons();

    this.container.style.backgroundColor = this.theme.background;
    this.xterm.open(this.container);
    this._connectProcess();

    // Measure actual cols/rows immediately so the PTY starts at the real screen size
    this._fitAndSyncPty(true);
    this._ensureAutowrap();

    // Re-fit after layout settles (fonts/flex panels)
    setTimeout(() => {
      this._fitAndSyncPty(true);
      this._ensureAutowrap();
    }, 50);

    this._setupResizeObserver();
    this._setupKeyEncodingHandler();
    this._setupPasteHandler();
    this._setupMouseWheelZoom();
    this._setupTouchScrolling();
    this._setupMobileSelection();
  }

  /** Enable DEC auto-wrap mode so lines wrap like Termux (no '<' overflow marker). */
  private _ensureAutowrap(): void {
    try {
      // CSI ? 7 h = DECAWM on (auto-wrap)
      this.xterm?.write('\x1b[?7h');
    } catch {}
  }

  private _computeFittedDimensions(): { cols: number; rows: number } | null {
    if (!this.xterm) return null;
    const dpiScale = readEffectiveElementScale(this.container);
    const rect = this.container.getBoundingClientRect();
    const cw = this.container.clientWidth > 0 ? this.container.clientWidth : rect.width / dpiScale;
    const ch = this.container.clientHeight > 0 ? this.container.clientHeight : rect.height / dpiScale;
    if (!Number.isFinite(cw) || !Number.isFinite(ch) || cw <= 0 || ch <= 0) return null;

    const core = (this.xterm as any)._core;
    const cell = core?._renderService?.dimensions?.css?.cell;
    const cellW = cell?.width > 0 ? cell.width : 0;
    const cellH = cell?.height > 0 ? cell.height : 0;
    if (cellW <= 0 || cellH <= 0) return null;

    const termEl = this.xterm.element as HTMLElement | null;
    const cs = termEl ? window.getComputedStyle(termEl) : null;
    const padTop = cs ? parseFloat(cs.paddingTop) || 0 : 0;
    const padBottom = cs ? parseFloat(cs.paddingBottom) || 0 : 0;
    const padLeft = cs ? parseFloat(cs.paddingLeft) || 0 : 0;
    const padRight = cs ? parseFloat(cs.paddingRight) || 0 : 0;
    const scrollbarW =
      this.xterm.options.scrollback === 0
        ? 0
        : (this.xterm.options.overviewRuler?.width || 14);

    const cols = Math.max(2, Math.floor((cw - padLeft - padRight - scrollbarW) / cellW));
    const rows = Math.max(1, Math.floor((ch - padTop - padBottom) / cellH));
    return { cols, rows };
  }

  private _fitAndSyncPty(force = false): void {
    try {
      const dims = this._computeFittedDimensions();
      if (dims && this.xterm) {
        if (this.xterm.cols !== dims.cols || this.xterm.rows !== dims.rows) {
          try { (this.xterm as any)._core?._renderService?.clear?.(); } catch {}
          this.xterm.resize(dims.cols, dims.rows);
        }
      } else {
        this.fitAddon?.fit();
      }
      const cols = this.xterm?.cols;
      const rows = this.xterm?.rows;
      if (cols && rows && (force || cols !== this._lastSentCols || rows !== this._lastSentRows)) {
        this._lastSentCols = cols;
        this._lastSentRows = rows;
        this.process.resize(cols, rows);
      }
    } catch {}
  }

  private async _loadAddons(): Promise<void> {
    const results = await Promise.allSettled([
      import('@xterm/addon-fit'),
      import('@xterm/addon-webgl'),
      import('@xterm/addon-search'),
      import('@xterm/addon-web-links'),
    ]);

    if (results[0].status === 'fulfilled') {
      this.fitAddon = new results[0].value.FitAddon();
      this.xterm.loadAddon(this.fitAddon);
    }

    if (results[1].status === 'fulfilled') {
      const dpiScale = readEffectiveElementScale(this.container);
      // @xterm/addon-webgl sizes its canvas backing store via devicePixelContentBoxSize
      // while computing cell height with raw devicePixelRatio, which clips the top rows
      // when CSS body zoom != 1. Use crisp DomRenderer whenever DPI scale != 1.
      if (Math.abs(dpiScale - 1) <= 0.01) {
        try {
          this.webglAddon = new results[1].value.WebglAddon();
          this.webglAddon.onContextLoss(() => {
            this.webglAddon?.dispose();
            this.webglAddon = null;
          });
          this.xterm.loadAddon(this.webglAddon);
        } catch {}
      }
    }

    if (results[2].status === 'fulfilled') {
      this.searchAddon = new results[2].value.SearchAddon();
      this.xterm.loadAddon(this.searchAddon);
    }

    if (results[3].status === 'fulfilled') {
      this.webLinksAddon = new results[3].value.WebLinksAddon((event: MouseEvent, uri: string) => {
        openTerminalLinkChoiceMenu(event, uri);
      });
      this.xterm.loadAddon(this.webLinksAddon);
    }

    const tracebackDisposable = registerTracebackLinkProvider(this.xterm);
    if (tracebackDisposable) {
      this.disposables.push(tracebackDisposable);
    }

    if (this.options.fontLigatures) {
      await this._enableLigatures();
    }
  }

  private async _enableLigatures() {
    try {
      if (!this.ligaturesAddon) {
        const mod = await import('@xterm/addon-ligatures');
        this.ligaturesAddon = new mod.LigaturesAddon();
        this.xterm.loadAddon(this.ligaturesAddon);
      }
    } catch (e) {
      console.warn('[XtermAdapter] Failed to load font ligatures addon', e);
    }
  }

  private _disableLigatures() {
    if (this.ligaturesAddon) {
      this.ligaturesAddon.dispose();
      this.ligaturesAddon = null;
    }
  }

  private _connectProcess(): void {
    const offData = this.process.on((event) => {
      if (event.type === 'data') this.xterm.write(event.data);
      if (event.type === 'exit') {
        this.xterm.write(`\r\n\x1b[2m[Process exited with code ${event.code}]\x1b[0m\r\n`);
      }
    });
    this.disposables.push({ dispose: offData });

    const onData = this.xterm.onData((data: string) => {
      // Android IMEs (e.g. Gboard clipboard chips) can commit multi-line strings directly
      // into xterm's hidden textarea without firing a DOM paste event. Wrap them using
      // bracketed paste so bash stages all lines and waits for Enter before running.
      if (
        data.length > 1 &&
        !data.startsWith('\x1b') &&
        /[\r\n]/.test(data) &&
        this.xterm?.modes?.bracketedPasteMode
      ) {
        this.paste(data);
        return;
      }
      this.process.write(data);
    });
    this.disposables.push(onData);

    const onResize = this.xterm.onResize(({ cols, rows }: { cols: number; rows: number }) => {
      this._lastSentCols = cols;
      this._lastSentRows = rows;
      this.process.resize(cols, rows);
    });
    this.disposables.push(onResize);
  }

  private _setupKeyEncodingHandler(): void {
    // Track last handled timestamp+seq to prevent double-writing when both the
    // capture-phase DOM listener and xterm's custom key handler observe a key.
    let lastHandledAt = 0;
    let lastHandledSeq = '';

    const handleEncodedKey = (e: KeyboardEvent): boolean => {
      const seq = encodeTerminalKeyEvent(e);
      if (!seq) return false;

      const now = performance.now();
      if (seq === lastHandledSeq && now - lastHandledAt < 12) {
        e.preventDefault();
        e.stopPropagation();
        return true;
      }

      lastHandledAt = now;
      lastHandledSeq = seq;
      e.preventDefault();
      e.stopPropagation();
      this.process.write(seq);
      return true;
    };

    if (typeof this.xterm?.attachCustomKeyEventHandler === 'function') {
      this.xterm.attachCustomKeyEventHandler((e: KeyboardEvent) => {
        if (handleEncodedKey(e)) return false;
        return true;
      });
    }

    // Capture-phase listener guarantees Android soft keyboards (Unexpected
    // Keyboard, Hacker's Keyboard) and global workbench shortcuts never swallow
    // Ctrl+C / Ctrl+X / Alt+<key> before they reach the PTY.
    const onCaptureKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      handleEncodedKey(e);
    };
    this.container.addEventListener('keydown', onCaptureKeyDown, true);
    this.disposables.push({
      dispose: () => this.container.removeEventListener('keydown', onCaptureKeyDown, true),
    });
  }

  private _setupPasteHandler(): void {
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData('text/plain') ?? e.clipboardData?.getData('text');
      if (!text) return;
      e.preventDefault();
      e.stopPropagation();
      this.paste(text);
    };
    this.container.addEventListener('paste', onPaste, true);
    this.disposables.push({
      dispose: () => this.container.removeEventListener('paste', onPaste, true),
    });
  }

  private _setupResizeObserver(): void {
    if (!this.fitAddon && !this.xterm) return;

    const doFit = () => {
      clearTimeout(this._fitTimer);
      this._fitTimer = setTimeout(() => {
        this._fitAndSyncPty();
        this._ensureAutowrap();
      }, 40);
    };

    const doDpiRefit = () => {
      clearTimeout(this._fitTimer);
      this._fitTimer = setTimeout(() => {
        try {
          const dpiScale = readEffectiveElementScale(this.container);
          const isScaled = Math.abs(dpiScale - 1) > 0.01;
          if (isScaled && this.webglAddon) {
            this.webglAddon.dispose();
            this.webglAddon = null;
          } else if (!isScaled && !this.webglAddon && this.xterm) {
            import('@xterm/addon-webgl')
              .then((mod) => {
                if (!this.xterm || this.webglAddon) return;
                if (Math.abs(readEffectiveElementScale(this.container) - 1) > 0.01) return;
                try {
                  this.webglAddon = new mod.WebglAddon();
                  this.webglAddon.onContextLoss(() => {
                    this.webglAddon?.dispose();
                    this.webglAddon = null;
                  });
                  this.xterm.loadAddon(this.webglAddon);
                } catch {}
              })
              .catch(() => {});
          }
          const core = (this.xterm as any)?._core;
          core?._charSizeService?.measure?.();
          this.webglAddon?.clearTextureAtlas?.();
          core?._renderService?.clear?.();
        } catch {}
        this._fitAndSyncPty(true);
        this._ensureAutowrap();
        try {
          if (this.xterm && typeof this.xterm.refresh === 'function') {
            this.xterm.refresh(0, Math.max(0, (this.xterm.rows || 1) - 1));
          }
          this.xterm?.scrollToBottom?.();
        } catch {}
      }, 40);
    };

    this.resizeObserver = new ResizeObserver(doFit);
    this.resizeObserver.observe(this.container);

    const dpiObserver = new MutationObserver(doDpiRefit);
    dpiObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'data-dpi-scaled'],
    });
    this.disposables.push({ dispose: () => dpiObserver.disconnect() });

    const onWindowResize = () => {
      doFit();
      setTimeout(doFit, 150);
      setTimeout(doFit, 300);
      setTimeout(doFit, 500);
    };

    window.addEventListener('resize', onWindowResize);
    this.disposables.push({ dispose: () => window.removeEventListener('resize', onWindowResize) });
  }

  private _onWheel = (e: WheelEvent) => {
    if (!this.options.mouseWheelZoom) return;

    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const currentSize = this.options.fontSize || 13;
      const newSize = e.deltaY > 0 ? Math.max(6, currentSize - 1) : Math.min(100, currentSize + 1);

      this.updateSettings({ fontSize: newSize });
    }
  };

  private _setupMouseWheelZoom() {
    this.container.addEventListener('wheel', this._onWheel, { passive: false });
    this.disposables.push({
      dispose: () => this.container.removeEventListener('wheel', this._onWheel)
    });
  }

  // Programmatic Touch Scrolling for Web/Mobile
  private _setupTouchScrolling() {
    let lastY = 0;
    let scrolling = false;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        lastY = e.touches[0].clientY;
        scrolling = false;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 1 && this.xterm) {
        const dpiScale = readEffectiveElementScale(this.container);
        const currentY = e.touches[0].clientY;
        const deltaY = (lastY - currentY) / dpiScale;

        const lineHeight = (this.options.fontSize || 14) * 1.2;

        if (Math.abs(deltaY) >= lineHeight) {
          // Mark as scroll so long-press selection cancels
          scrolling = true;
          e.preventDefault();

          const linesToScroll = Math.trunc(deltaY / lineHeight);

          this.xterm.scrollLines(linesToScroll);
          lastY -= linesToScroll * lineHeight * dpiScale;
        }
      }
    };

    this.container.addEventListener('touchstart', onTouchStart, { passive: true });
    this.container.addEventListener('touchmove', onTouchMove, { passive: false });

    this.disposables.push({
      dispose: () => {
        this.container.removeEventListener('touchstart', onTouchStart);
        this.container.removeEventListener('touchmove', onTouchMove);
      }
    });

    // Expose scrolling flag for mobile selection (shared via closure on instance)
    (this as any)._touchScrolling = () => scrolling;
    (this as any)._resetTouchScrolling = () => { scrolling = false; };
  }

  /**
   * Long-press (~480ms) selects the word under the finger, or opens the
   * blank-area menu if the pressed cell/line is empty.
   * Double-tap / double-click on a blank area also opens the blank-area menu.
   * Cancels long-press if the finger moves more than ~12px (scroll / drag).
   */
  private _setupMobileSelection() {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let startX = 0;
    let startY = 0;
    let moved = false;
    let longPressed = false;
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const getCellAtClient = (clientX: number, clientY: number) => {
      if (!this.xterm) return null;
      const dpiScale = readEffectiveElementScale(this.container);
      const rect = this.container.getBoundingClientRect();
      const { cellW, cellH, padX, padY } = this._getCellSize();
      if (cellW <= 0 || cellH <= 0) return null;
      const col = Math.max(0, Math.min(
        this.xterm.cols - 1,
        Math.floor(((clientX - rect.left) / dpiScale - padX) / cellW)
      ));
      const rowInViewport = Math.max(0, Math.min(
        this.xterm.rows - 1,
        Math.floor(((clientY - rect.top) / dpiScale - padY) / cellH)
      ));
      const bufferRow = rowInViewport + this.xterm.buffer.active.viewportY;
      return { col, bufferRow };
    };

    const isWordChar = (ch: string) => ch.length > 0 && !/[\s"'`()[\]{}<>,;|]/.test(ch);

    const selectWordOrTriggerBlank = (clientX: number, clientY: number) => {
      if (!this.xterm) return;
      const pos = getCellAtClient(clientX, clientY);
      if (!pos) return;
      const line = this.xterm.buffer.active.getLine(pos.bufferRow);
      const lineStr = line ? line.translateToString(true) : '';

      // Blank row or tap past end of visible text on this line → show blank-area menu
      if (!lineStr.trim() || pos.col >= lineStr.length || !lineStr[pos.col]?.trim()) {
        try { this.xterm.clearSelection(); } catch {}
        this._onBlankPress?.(clientX, clientY);
        return;
      }

      // Select the contiguous token/word under the finger
      let s = pos.col;
      let e = pos.col;
      if (isWordChar(lineStr[pos.col])) {
        while (s > 0 && isWordChar(lineStr[s - 1])) s--;
        while (e + 1 < lineStr.length && isWordChar(lineStr[e + 1])) e++;
      } else {
        while (e + 1 < lineStr.length && lineStr[e + 1] === lineStr[pos.col]) e++;
      }
      const len = Math.max(1, e - s + 1);
      try {
        this.xterm.select(s, pos.bufferRow, len);
      } catch {
        this._onBlankPress?.(clientX, clientY);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || !this.xterm) return;
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      moved = false;
      longPressed = false;
      (this as any)._resetTouchScrolling?.();

      clearTimer();
      timer = setTimeout(() => {
        if ((this as any)._touchScrolling?.()) return;
        longPressed = true;
        // Prevent Android WebView from popping up the soft keyboard on long-press
        try {
          const ta = this.container.querySelector('textarea') as HTMLTextAreaElement | null;
          if (ta && document.activeElement === ta) ta.blur();
          this.xterm?.blur?.();
        } catch {}
        selectWordOrTriggerBlank(startX, startY);
      }, 480);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (Math.abs(t.clientX - startX) > 12 || Math.abs(t.clientY - startY) > 12) {
        moved = true;
        clearTimer();
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      clearTimer();
      if (longPressed) {
        // Swallow synthetic click/focus so long-press never opens the keyboard
        if (e.cancelable) e.preventDefault();
        lastTapTime = 0;
        longPressed = false;
        return;
      }
      if (moved || (this as any)._touchScrolling?.()) {
        lastTapTime = 0;
        return;
      }
      const now = Date.now();
      const dt = now - lastTapTime;
      const dist = Math.hypot(startX - lastTapX, startY - lastTapY);
      if (dt > 0 && dt < 350 && dist < 28) {
        lastTapTime = 0;
        const cx = startX;
        const cy = startY;
        // Let xterm process any native selection first; if nothing got selected (blank cell), open menu
        setTimeout(() => {
          const selText = this.getSelection();
          if (!selText || selText.trim().length === 0) {
            selectWordOrTriggerBlank(cx, cy);
          }
        }, 40);
      } else {
        lastTapTime = now;
        lastTapX = startX;
        lastTapY = startY;
      }
    };

    const onDblClick = (e: MouseEvent) => {
      const cx = e.clientX;
      const cy = e.clientY;
      setTimeout(() => {
        const selText = this.getSelection();
        if (!selText || selText.trim().length === 0) {
          selectWordOrTriggerBlank(cx, cy);
        }
      }, 30);
    };

    this.container.addEventListener('touchstart', onTouchStart, { passive: true });
    this.container.addEventListener('touchmove', onTouchMove, { passive: true });
    this.container.addEventListener('touchend', onTouchEnd, { passive: false });
    this.container.addEventListener('touchcancel', onTouchEnd);
    this.container.addEventListener('dblclick', onDblClick);

    this.disposables.push({
      dispose: () => {
        clearTimer();
        this.container.removeEventListener('touchstart', onTouchStart);
        this.container.removeEventListener('touchmove', onTouchMove);
        this.container.removeEventListener('touchend', onTouchEnd);
        this.container.removeEventListener('touchcancel', onTouchEnd);
        this.container.removeEventListener('dblclick', onDblClick);
      },
    });
  }

  /**
   * Cell size + render padding inside the xterm screen element.
   * Padding is why handles looked ~6–8px inset from the blue selection.
   */
  private _getCellSize(): { cellW: number; cellH: number; padX: number; padY: number } {
    let cellW = 8;
    let cellH = 16;
    let padX = 0;
    let padY = 0;
    if (!this.xterm) return { cellW, cellH, padX, padY };

    try {
      const core = (this.xterm as any)._core;
      const dim = core?._renderService?.dimensions;
      if (dim?.css?.cell?.width && dim.css.cell.width > 0) {
        cellW = dim.css.cell.width;
        cellH = dim.css.cell.height;
      } else if (dim?.actualCellWidth && dim.actualCellWidth > 0) {
        cellW = dim.actualCellWidth;
        cellH = dim.actualCellHeight;
      } else if (this.container.clientWidth && this.xterm.cols) {
        cellW = this.container.clientWidth / this.xterm.cols;
        cellH = this.container.clientHeight / Math.max(1, this.xterm.rows);
      }

      // xterm screen padding (canvas is inset inside the container)
      if (dim?.css?.pad) {
        padX = dim.css.pad.left || 0;
        padY = dim.css.pad.top || 0;
      } else if (dim?.css?.padding) {
        padX = dim.css.padding.left || dim.css.padding || 0;
        padY = dim.css.padding.top || dim.css.padding || 0;
      } else {
        // Fallback: measure .xterm-screen or canvas offset within container
        const screen = this.container.querySelector('.xterm-screen, canvas') as HTMLElement | null;
        if (screen) {
          const dpiScale = readEffectiveElementScale(this.container);
          const cr = this.container.getBoundingClientRect();
          const sr = screen.getBoundingClientRect();
          padX = Math.max(0, (sr.left - cr.left) / dpiScale);
          padY = Math.max(0, (sr.top - cr.top) / dpiScale);
        }
      }
    } catch {}

    return { cellW, cellH, padX, padY };
  }

  /**
   * Set an exact buffer-range selection (works for multi-line).
   * Prefer SelectionService model; fall back to public select APIs.
   */
  public setSelectionRange(
    startCol: number,
    startRow: number,
    endCol: number,
    endRow: number,
  ): void {
    if (!this.xterm) return;

    let sc = startCol, sr = startRow, ec = endCol, er = endRow;
    if (sr > er || (sr === er && sc > ec)) {
      sc = endCol; sr = endRow;
      ec = startCol; er = startRow;
    }

    sc = Math.max(0, Math.min(this.xterm.cols - 1, sc));
    ec = Math.max(0, Math.min(this.xterm.cols, ec));
    sr = Math.max(0, sr);
    er = Math.max(0, er);

    const core = (this.xterm as any)._core;
    const sel = core?._selectionService || core?.selectionService;

    try {
      if (sel?._model) {
        // Clear then set model — this is the reliable multi-line path.
        //
        // IMPORTANT: we do NOT also call sel.setSelection(sc, sr, ec, er) here.
        // SelectionService#setSelection is actually a single-row API with the
        // signature (col, row, length) — it's what Terminal#select() calls
        // internally. Calling it with 4 args doesn't throw (JS ignores extra
        // args), but it silently reinterprets `ec` as a cell-count `length`,
        // completely ignores `er`, and internally calls clearSelection() —
        // wiping out the multi-row selectionStart/selectionEnd we just set
        // above and collapsing everything back to one row. That's what was
        // causing multi-line drag to visually stay on a single line.
        if (typeof sel.clearSelection === 'function') sel.clearSelection();
        sel._model.selectionStart = [sc, sr];
        sel._model.selectionEnd = [ec, er];
        // hasSelection flag on some versions
        if ('hasSelection' in sel._model) sel._model.hasSelection = true;

        // Force redraw
        if (typeof sel.refresh === 'function') sel.refresh();
        else if (typeof sel._refreshSelection === 'function') sel._refreshSelection();
        else if (typeof sel.refreshSelection === 'function') sel.refreshSelection();
        // Notify listeners
        try { (this.xterm as any)._onSelectionChange?.fire?.(); } catch {}
        return;
      }

      // Public API fallback
      if (sr === er) {
        this.xterm.select(sc, sr, Math.max(1, ec - sc));
      } else {
        this.xterm.selectLines(sr, er);
      }
    } catch (e) {
      console.warn('[XtermAdapter] setSelectionRange failed', e);
      try {
        if (sr === er) this.xterm.select(sc, sr, Math.max(1, ec - sc));
        else this.xterm.selectLines(sr, er);
      } catch {}
    }
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  focus(): void { this.xterm?.focus(); }
  blur():  void { this.xterm?.blur(); }

  fit(): void {
    this._fitAndSyncPty();
    this._ensureAutowrap();
  }

  /** Force-push current xterm cols/rows to the PTY (e.g. right after shell spawn). */
  syncPtySize(force = true): void {
    this._fitAndSyncPty(force);
    this._ensureAutowrap();
  }

  /** Re-sync renderer, texture atlas, and PTY size after re-attaching host to a new view container. */
  refreshAfterAttach(): void {
    try {
      this.webglAddon?.clearTextureAtlas?.();
    } catch { /* ignore if WebGL context lost */ }
    this._fitAndSyncPty(true);
    this._ensureAutowrap();
    try {
      if (this.xterm && typeof this.xterm.refresh === 'function') {
        this.xterm.refresh(0, Math.max(0, (this.xterm.rows || 1) - 1));
      }
    } catch { /* ignore */ }
  }

  /**
   * Paste text safely into the terminal using Bracketed Paste Mode (\x1b[200~ ... \x1b[201~)
   * whenever the active shell/app supports it, stripping trailing newlines in normal shell
   * buffer so multi-line pastes stage cleanly and wait for Enter instead of auto-running.
   */
  paste(rawText: string): void {
    if (!rawText) return;
    let text = rawText
      .replace(/\x1b\[20[01]~/g, '')
      .replace(/\r\n/g, '\r')
      .replace(/\n/g, '\r');

    const isAltBuffer = this.xterm?.buffer?.active?.type === 'alternate';
    if (!isAltBuffer) {
      text = text.replace(/\r+$/, '');
    }
    if (!text) return;

    const bracketed = !!this.xterm?.modes?.bracketedPasteMode;
    if (bracketed) {
      this.process.write(`\x1b[200~${text}\x1b[201~`);
    } else {
      this.process.write(text);
    }
  }

  findNext(term: string): boolean {
    return this.searchAddon?.findNext(term, { incremental: true }) ?? false;
  }

  findPrevious(term: string): boolean {
    return this.searchAddon?.findPrevious(term) ?? false;
  }

  /**
   * Clears viewport AND scrollback buffer.
   * xterm.clear() alone only clears the visible area — history remains on scroll-up.
   */
  clear(): void {
    if (!this.xterm) return;
    // CSI 2J = erase display, CSI 3J = erase scrollback, CSI H = cursor home
    this.xterm.write('\x1b[2J\x1b[3J\x1b[H');
    this.xterm.clear();
    try {
      this.xterm.scrollToBottom();
    } catch {}
  }

  setTheme(theme: XtermTheme): void {
    this.theme = theme;
    this.container.style.backgroundColor = theme.background;
    if (this.xterm?.options) {
      // xterm v5+ uses options.theme assignment
      try {
        this.xterm.options.theme = this._mapTheme();
      } catch {
        try {
          this.xterm.options.setOption?.('theme', this._mapTheme());
        } catch {}
      }
    }
  }

  // Update Settings Dynamically
  public async updateSettings(settings: Partial<TerminalOptions>) {
    if (!this.xterm) return;

    this.options = { ...this.options, ...settings };

    if (settings.fontSize !== undefined) this.xterm.options.fontSize = settings.fontSize;
    if (settings.fontFamily !== undefined) this.xterm.options.fontFamily = settings.fontFamily;
    if (settings.fontWeight !== undefined) this.xterm.options.fontWeight = settings.fontWeight;
    if (settings.letterSpacing !== undefined) this.xterm.options.letterSpacing = settings.letterSpacing;
    if (settings.cursorStyle !== undefined) this.xterm.options.cursorStyle = settings.cursorStyle;
    if (settings.tabStopWidth !== undefined) this.xterm.options.tabStopWidth = settings.tabStopWidth;
    if (settings.cursorBlink !== undefined) this.xterm.options.cursorBlink = settings.cursorBlink;
    if (settings.cursorWidth !== undefined) this.xterm.options.cursorWidth = settings.cursorWidth;
    if (settings.scrollback !== undefined) this.xterm.options.scrollback = settings.scrollback;
    if (settings.macOptionIsMeta !== undefined) this.xterm.options.macOptionIsMeta = settings.macOptionIsMeta;
    if (settings.rightClickSelectsWord !== undefined) this.xterm.options.rightClickSelectsWord = settings.rightClickSelectsWord;
    if (settings.fastScrollModifier !== undefined) this.xterm.options.fastScrollModifier = settings.fastScrollModifier;

    if (settings.fontLigatures !== undefined) {
      if (settings.fontLigatures) {
        await this._enableLigatures();
      } else {
        this._disableLigatures();
      }
    }

    this.fit();
  }

  public get xtermInstance() {
    return this.xterm;
  }

  public getSelection(): string {
    return this.xterm?.getSelection() || '';
  }

  public clearSelection(): void {
    this.xterm?.clearSelection();
  }

  /**
   * Selection metrics in container-local CSS pixels (viewport-relative rows).
   * Handles both xterm selection position shapes:
   *   - { startColumn, startRow, endColumn, endRow }
   *   - { start: {x,y}, end: {x,y} }
   */
  public getSelectionMetrics() {
    if (!this.xterm) return null;

    const pos = this.xterm.getSelectionPosition?.();
    if (!pos) return null;

    let startColumn: number;
    let startRow: number;
    let endColumn: number;
    let endRow: number;

    if (pos.start && typeof pos.start === 'object') {
      startColumn = pos.start.x;
      startRow    = pos.start.y;
      endColumn   = pos.end.x;
      endRow      = pos.end.y;
    } else {
      startColumn = pos.startColumn;
      startRow    = pos.startRow;
      endColumn   = pos.endColumn;
      endRow      = pos.endRow;
    }

    if (
      startColumn == null || startRow == null ||
      endColumn == null || endRow == null
    ) {
      return null;
    }

    const { cellW, cellH, padX, padY } = this._getCellSize();
    if (cellW <= 0 || cellH <= 0) return null;

    const viewportY = this.xterm.buffer.active.viewportY;

    return {
      startColumn,
      startRow: startRow - viewportY,
      endColumn,
      endRow: endRow - viewportY,
      cellW,
      cellH,
      padX,
      padY,
    };
  }

  /** Public cell metrics for drag math outside the adapter. */
  public getCellMetrics() {
    return this._getCellSize();
  }

  dispose(): void {
    clearTimeout(this._fitTimer);
    this.resizeObserver?.disconnect();
    this.disposables.forEach(d => d.dispose());

    this._disableLigatures();
    this.webglAddon?.dispose();
    this.searchAddon?.dispose();
    this.webLinksAddon?.dispose();
    this.fitAddon?.dispose();
    this.xterm?.dispose();

    this.xterm = null;
  }

  private _initFallback(): void {
    const fontFam = this.options.fontFamily || "'Fira Code', 'Cascadia Code', Consolas, monospace";
    const fontSz  = this.options.fontSize || 13;

    this.container.style.cssText = `
      background: ${this.theme.background};
      color:      ${this.theme.foreground};
      font-family: ${fontFam};
      font-size:   ${fontSz}px;
      padding:     10px;
      overflow-y:  auto;
      height:      100%;
      box-sizing:  border-box;
      white-space: pre-wrap;
    `;

    const offData = this.process.on((event) => {
      if (event.type === 'data') {
        const clean = event.data
          .replace(/\x1b\[[0-9;]*m/g, '')
          .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
        this.container.textContent += clean;
        this.container.scrollTop = this.container.scrollHeight;
      }
    });
    this.disposables.push({ dispose: offData });
  }

  private _mapTheme() {
    return {
      background: this.theme.background,
      foreground: this.theme.foreground,
      cursor: this.theme.cursor,
      selectionBackground: this.theme.selectionBg,
      black: this.theme.black,
      red: this.theme.red,
      green: this.theme.green,
      yellow: this.theme.yellow,
      blue: this.theme.blue,
      magenta: this.theme.magenta,
      cyan: this.theme.cyan,
      white: this.theme.white,
      brightBlack: this.theme.brightBlack,
      brightRed: this.theme.brightRed,
      brightGreen: this.theme.brightGreen,
      brightYellow: this.theme.brightYellow,
      brightBlue: this.theme.brightBlue,
      brightMagenta: this.theme.brightMagenta,
      brightCyan: this.theme.brightCyan,
      brightWhite: this.theme.brightWhite,
    };
  }
}