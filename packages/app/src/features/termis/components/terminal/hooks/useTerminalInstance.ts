// src/features/termis/components/terminal/hooks/useTerminalInstance.ts

import { useEffect, useRef, useCallback, useState } from 'react';
import { TerminalProcess }  from '../core/TerminalProcess';
import { XtermAdapter, LIGHT_XTERM_THEME, resolveTerminalTheme } from '../core/XtermAdapter';
import { useTerminalStore } from '../store/terminalStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { terminalProcessRegistry } from '../core/TerminalRegistry';
import { Clipboard } from '@capacitor/clipboard';

interface UseTerminalInstanceOptions {
  terminalId: string;
}

/** Buffer-space selection anchors (absolute buffer rows, not viewport). */
interface SelAnchor {
  startCol: number;
  startRow: number; // buffer row
  endCol: number;
  endRow: number;   // buffer row
}

interface SelectionUI {
  text: string;
  /** Handle pixel positions (container-local), at bottom of start/end cells */
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

export function useTerminalInstance({ terminalId }: UseTerminalInstanceOptions) {
  const containerRef = useRef<HTMLDivElement>(null);
  const processRef   = useRef<TerminalProcess | null>(null);
  const adapterRef   = useRef<XtermAdapter | null>(null);

  const [selection, setSelection] = useState<SelectionUI | null>(null);
  const [blankMenu, setBlankMenu] = useState<{ x: number; y: number } | null>(null);

  // Live buffer anchors — used while dragging handles
  const anchorRef = useRef<SelAnchor | null>(null);
  const dragWhichRef = useRef<'start' | 'end' | null>(null);
  /** True while user is still adjusting selection (finger down / handle drag). */
  const isSelectingRef = useRef(false);
  const [menuReady, setMenuReady] = useState(false);

  const { instances, updateInstance } = useTerminalStore();
  const settings = useSettingsStore(s => s.settings);

  const instance = instances.find(t => t.id === terminalId);

  // ── Helpers: metrics → UI + apply selection to xterm ────────────────────

  const metricsToUI = useCallback((
    text: string,
    startCol: number,
    startRowBuf: number,
    endCol: number,
    endRowBuf: number,
  ): SelectionUI | null => {
    const adapter = adapterRef.current;
    if (!adapter?.xtermInstance) return null;

    const xterm = adapter.xtermInstance;
    const cell = adapter.getCellMetrics?.() || adapter.getSelectionMetrics();
    const cellW = cell?.cellW || (containerRef.current
      ? containerRef.current.clientWidth / Math.max(1, xterm.cols)
      : 8);
    const cellH = cell?.cellH || (containerRef.current
      ? containerRef.current.clientHeight / Math.max(1, xterm.rows)
      : 16);
    const padX = (cell as any)?.padX ?? 0;
    const padY = (cell as any)?.padY ?? 0;

    const viewportY = xterm.buffer.active.viewportY;

    let sc = startCol, sr = startRowBuf, ec = endCol, er = endRowBuf;
    if (sr > er || (sr === er && sc > ec)) {
      sc = endCol; sr = endRowBuf;
      ec = startCol; er = startRowBuf;
    }

    const startRowVP = sr - viewportY;
    const endRowVP   = er - viewportY;

    // Exact selection edges: start = left edge of first cell; end = right edge of last cell
    // (end col is exclusive in xterm). StartDropSVG tip is at right edge (-DROP_W),
    // EndDropSVG tip is at left edge (0), matching the editor's TeardropsOverlay.
    const startX = padX + sc * cellW;
    const startY = padY + (startRowVP + 1) * cellH;
    const endX   = padX + ec * cellW;
    const endY   = padY + (endRowVP + 1) * cellH;

    const viewH = containerRef.current?.clientHeight ?? 0;
    if (endY < 0 || startY - cellH > viewH) return null;

    return {
      text,
      startX: Math.max(0, startX),
      startY: Math.max(0, startY),
      endX: Math.max(0, endX),
      endY: Math.max(0, endY),
    };
  }, []);

  const applyBufferSelection = useCallback((
    startCol: number,
    startRow: number,
    endCol: number,
    endRow: number,
  ) => {
    const adapter = adapterRef.current;
    const xterm = adapter?.xtermInstance;
    if (!xterm || !adapter) return;

    let sc = startCol, sr = startRow, ec = endCol, er = endRow;
    if (sr > er || (sr === er && sc > ec)) {
      sc = endCol; sr = endRow;
      ec = startCol; er = startRow;
    }

    sc = Math.max(0, Math.min(xterm.cols - 1, sc));
    ec = Math.max(0, Math.min(xterm.cols, ec));
    sr = Math.max(0, sr);
    er = Math.max(0, er);

    // Always use setSelectionRange — handles single + multi-line via SelectionService
    if (typeof (adapter as any).setSelectionRange === 'function') {
      (adapter as any).setSelectionRange(sc, sr, ec, er);
    } else {
      try {
        if (sr === er) xterm.select(sc, sr, Math.max(1, ec - sc));
        else xterm.selectLines(sr, er);
      } catch (e) {
        console.warn('[terminal] applyBufferSelection failed', e);
      }
    }

    anchorRef.current = { startCol: sc, startRow: sr, endCol: ec, endRow: er };

    // Read text after selection is applied
    const selectedText = adapter.getSelection() || '';
    const ui = metricsToUI(selectedText, sc, sr, ec, er);
    if (ui) setSelection(ui);
    else setSelection(selectedText ? { text: selectedText, startX: 16, startY: 16, endX: 80, endY: 40 } : null);
  }, [metricsToUI]);

  const clientToBuffer = useCallback((clientX: number, clientY: number) => {
    const adapter = adapterRef.current;
    const xterm = adapter?.xtermInstance;
    const el = containerRef.current;
    if (!xterm || !el || !adapter) return null;

    const rect = el.getBoundingClientRect();
    const cell = adapter.getCellMetrics?.() || { cellW: 8, cellH: 16, padX: 0, padY: 0 };
    const cellW = cell.cellW || el.clientWidth / Math.max(1, xterm.cols);
    const cellH = cell.cellH || el.clientHeight / Math.max(1, xterm.rows);
    const padX = (cell as any).padX || 0;
    const padY = (cell as any).padY || 0;

    // Subtract screen padding so coords match cell grid
    const localX = clientX - rect.left - padX;
    const localY = clientY - rect.top - padY;

    const col = Math.max(0, Math.min(
      xterm.cols,
      Math.floor(localX / cellW)
    ));
    const rowVP = Math.max(0, Math.min(
      xterm.rows - 1,
      Math.floor(localY / cellH)
    ));
    const row = rowVP + xterm.buffer.active.viewportY;

    return { col, row };
  }, []);

  const beginHandleDrag = useCallback((_which: 'start' | 'end', _cx: number, _cy: number) => {
    dragWhichRef.current = _which;
    isSelectingRef.current = true;
    setMenuReady(false);
    if (!anchorRef.current && adapterRef.current) {
      const m = adapterRef.current.getSelectionMetrics();
      const xterm = adapterRef.current.xtermInstance;
      if (m && xterm) {
        const viewportY = xterm.buffer.active.viewportY;
        anchorRef.current = {
          startCol: m.startColumn,
          startRow: m.startRow + viewportY,
          endCol: m.endColumn,
          endRow: m.endRow + viewportY,
        };
      }
    }
  }, []);

  const moveHandleDrag = useCallback((which: 'start' | 'end', clientX: number, clientY: number) => {
    const pos = clientToBuffer(clientX, clientY);
    const anchor = anchorRef.current;
    if (!pos || !anchor) return;

    if (which === 'start') {
      applyBufferSelection(pos.col, pos.row, anchor.endCol, anchor.endRow);
    } else {
      applyBufferSelection(anchor.startCol, anchor.startRow, pos.col, pos.row);
    }
  }, [clientToBuffer, applyBufferSelection]);

  const endHandleDrag = useCallback(() => {
    dragWhichRef.current = null;
    isSelectingRef.current = false;
    // Menu only after selection is released
    setTimeout(() => setMenuReady(true), 40);
  }, []);

  /** Recompute handle pixel positions from buffer anchors (e.g. after scroll). */
  const refreshSelectionUI = useCallback(() => {
    const anchor = anchorRef.current;
    const adapter = adapterRef.current;
    if (!anchor || !adapter) return;
    const text = adapter.getSelection() || selection?.text || '';
    if (!text) {
      setSelection(null);
      setMenuReady(false);
      return;
    }
    const ui = metricsToUI(
      text,
      anchor.startCol,
      anchor.startRow,
      anchor.endCol,
      anchor.endRow,
    );
    if (ui) setSelection(ui);
    else setSelection(null);
  }, [metricsToUI, selection?.text]);

  // ── Mount / Unmount ───────────────────────────────────────────────────────

  useEffect(() => {
    if (!containerRef.current || !instance) return;

    let alive = true;
    let selTimeout: ReturnType<typeof setTimeout> | undefined;
    let syncTimers: Array<ReturnType<typeof setTimeout>> = [];
    let selectionDisposable: { dispose(): void } | undefined;
    let scrollDisposable: { dispose(): void } | undefined;
    let cleanupDomListeners: (() => void) | undefined;

    const boot = async () => {
      const proc = new TerminalProcess({
        id: terminalId,
        shell:  instance.shell,
        cwd:    instance.workingDir,
        cols:   80,
        rows:   24,
        execType: (instance.execMode || instance.runtime || 'native') as 'native' | 'proot',
      });
      processRef.current = proc;
      terminalProcessRegistry.register(instance.id, {
        write: (data: string) => { proc.write(data).catch(() => {}); },
        kill: () => { proc.kill(); },
        clear: () => { adapterRef.current?.clear(); },
      });

      const themeId = settings['terminal.integrated.theme'] as string | undefined;
      const isLight = settings['workbench.theme'] === 'vs-light';
      const theme   = themeId
        ? resolveTerminalTheme(themeId)
        : (isLight ? LIGHT_XTERM_THEME : resolveTerminalTheme('mscode'));

      const adapter = new XtermAdapter(
        containerRef.current!,
        proc,
        theme,
        {
          fontFamily:      settings['terminal.integrated.fontFamily'] as string || settings['editor.fontFamily'] as string || "'Fira Code', monospace",
          fontSize:        settings['terminal.integrated.fontSize'] as number ?? settings['editor.fontSize'] as number ?? 13,
          fontWeight:      settings['terminal.integrated.fontWeight'] as any || 'normal',
          letterSpacing:   settings['terminal.integrated.letterSpacing'] as number ?? 0,
          cursorStyle:     settings['terminal.integrated.cursorStyle'] as any || 'bar',
          tabStopWidth:    settings['terminal.integrated.tabStopWidth'] as number ?? 8,
          fontLigatures:   settings['terminal.integrated.fontLigatures'] as boolean ?? false,
          mouseWheelZoom:  settings['terminal.integrated.mouseWheelZoom'] as boolean ?? false,
          cursorBlink:     settings['terminal.integrated.cursorBlink'] as boolean ?? true,
          cursorWidth:     settings['terminal.integrated.cursorWidth'] as number ?? 2,
          scrollback:      settings['terminal.integrated.scrollback'] as number ?? 10000,
          macOptionIsMeta: settings['terminal.integrated.macOptionIsMeta'] as boolean ?? true,
          rightClickSelectsWord: settings['terminal.integrated.rightClickSelectsWord'] as boolean ?? false,
          fastScrollModifier:    settings['terminal.integrated.fastScrollModifier'] as 'alt' | 'ctrl' | 'shift' ?? 'alt',
        }
      );
      adapterRef.current = adapter;

      proc.on(event => {
        if (event.type === 'ready') {
          updateInstance(terminalId, { status: 'ready' });
          terminalProcessRegistry.markReady(instance.id);
        }
        if (event.type === 'exit') updateInstance(terminalId, { status: 'exited', exitCode: event.code });
        if (event.type === 'error') updateInstance(terminalId, { status: 'error' });
      });

      // Init xterm + fitAddon FIRST so we measure the real terminal cols/rows
      // before spawning the PTY (and attach data listeners before early shell output).
      await adapter.init();
      if (!alive) { adapter.dispose(); return; }

      await proc.start();
      if (!alive) { proc.kill(); adapter.dispose(); return; }

      // Push PTY size once the session is live, and again after bash finishes rc init
      adapter.syncPtySize(true);
      syncTimers.push(
        setTimeout(() => { if (alive) adapter.syncPtySize(true); }, 200),
        setTimeout(() => { if (alive) adapter.syncPtySize(true); }, 700),
      );
      terminalProcessRegistry.markReady(instance.id);

      const containerEl = containerRef.current;
      const onContextMenu = (e: Event) => e.preventDefault();
      const onDismissBlank = (e: Event) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-terminal-menu="true"]')) return;
        setBlankMenu(null);
      };
      containerEl?.addEventListener('contextmenu', onContextMenu);
      containerEl?.addEventListener('pointerdown', onDismissBlank, true);
      cleanupDomListeners = () => {
        containerEl?.removeEventListener('contextmenu', onContextMenu);
        containerEl?.removeEventListener('pointerdown', onDismissBlank, true);
      };

      adapter.setOnBlankPress((clientX: number, clientY: number) => {
        const el = containerRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        anchorRef.current = null;
        setSelection(null);
        setMenuReady(false);
        setBlankMenu({
          x: Math.max(0, Math.min(el.clientWidth, clientX - rect.left)),
          y: Math.max(0, Math.min(el.clientHeight, clientY - rect.top)),
        });
      });

      const xterm = adapter.xtermInstance;
      if (xterm?.onSelectionChange) {
        selectionDisposable = xterm.onSelectionChange(() => {
          // While dragging handles, applyBufferSelection already updates UI
          if (dragWhichRef.current) return;
          // Ignore transient events triggered immediately by handleSelectAll
          if ((containerEl as any)?.__msSuppressSelResetUntil > performance.now()) return;

          // Selecting in progress — hide menu until finger lifts / selection settles
          setMenuReady(false);
          setBlankMenu(null);
          isSelectingRef.current = true;

          clearTimeout(selTimeout);
          selTimeout = setTimeout(() => {
            if ((containerEl as any)?.__msSuppressSelResetUntil > performance.now()) return;
            const text = adapter.getSelection();
            if (text == null || text.length === 0) {
              anchorRef.current = null;
              setSelection(null);
              isSelectingRef.current = false;
              setMenuReady(false);
              return;
            }

            const m = adapter.getSelectionMetrics();
            const viewportY = xterm.buffer.active.viewportY;
            if (m && m.cellW > 0) {
              anchorRef.current = {
                startCol: m.startColumn,
                startRow: m.startRow + viewportY,
                endCol: m.endColumn,
                endRow: m.endRow + viewportY,
              };
            }

            const a = anchorRef.current;
            if (a) {
              const ui = metricsToUI(text, a.startCol, a.startRow, a.endCol, a.endRow);
              if (ui) setSelection(ui);
              else setSelection(null);
            }

            // Treat selection as released after a short idle (no more changes)
            isSelectingRef.current = false;
            setMenuReady(true);
          }, 180);
        });
      }

      // Scroll: selection highlight moves with buffer; sync teardrops + menu
      if (xterm?.onScroll) {
        scrollDisposable = xterm.onScroll(() => {
          setBlankMenu(null);
          if (!anchorRef.current) return;
          const text = adapter.getSelection() || '';
          if (!text) return;
          const a = anchorRef.current;
          const ui = metricsToUI(text, a.startCol, a.startRow, a.endCol, a.endRow);
          if (ui) setSelection(ui);
          else setSelection(null); // scrolled out of view
        });
      }

      updateInstance(terminalId, { pid: proc.pid });
    };

    boot().catch(err => {
      console.error('[useTerminalInstance] boot failed:', err);
      updateInstance(terminalId, { status: 'error' });
    });

    return () => {
      alive = false;
      clearTimeout(selTimeout);
      syncTimers.forEach(t => clearTimeout(t));
      syncTimers = [];
      cleanupDomListeners?.();
      selectionDisposable?.dispose();
      try { scrollDisposable?.dispose(); } catch {}
      adapterRef.current?.setOnBlankPress(undefined);
      terminalProcessRegistry.unregister(instance.id);
      processRef.current?.kill();
      processRef.current = null;
      adapterRef.current?.dispose();
      adapterRef.current = null;
      if (containerRef.current) containerRef.current.innerHTML = '';
    };
  }, []);

  useEffect(() => {
    if (!adapterRef.current) return;
    const themeId = settings['terminal.integrated.theme'] as string | undefined;
    const isLight = settings['workbench.theme'] === 'vs-light';
    const theme = themeId
      ? resolveTerminalTheme(themeId)
      : (isLight ? LIGHT_XTERM_THEME : resolveTerminalTheme('mscode'));
    adapterRef.current.setTheme(theme);
  }, [settings['workbench.theme'], settings['terminal.integrated.theme']]);

  useEffect(() => {
    adapterRef.current?.updateSettings({
      fontSize:        settings['terminal.integrated.fontSize'] as number ?? settings['editor.fontSize'] as number,
      fontFamily:      settings['terminal.integrated.fontFamily'] as string || settings['editor.fontFamily'] as string,
      fontWeight:      settings['terminal.integrated.fontWeight'] as any,
      letterSpacing:   settings['terminal.integrated.letterSpacing'] as number,
      cursorStyle:     settings['terminal.integrated.cursorStyle'] as any,
      tabStopWidth:    settings['terminal.integrated.tabStopWidth'] as number,
      fontLigatures:   settings['terminal.integrated.fontLigatures'] as boolean,
      mouseWheelZoom:  settings['terminal.integrated.mouseWheelZoom'] as boolean,
      cursorBlink:     settings['terminal.integrated.cursorBlink'] as boolean,
      cursorWidth:     settings['terminal.integrated.cursorWidth'] as number,
      scrollback:      settings['terminal.integrated.scrollback'] as number,
      macOptionIsMeta: settings['terminal.integrated.macOptionIsMeta'] as boolean,
      rightClickSelectsWord: settings['terminal.integrated.rightClickSelectsWord'] as boolean,
      fastScrollModifier:    settings['terminal.integrated.fastScrollModifier'] as 'alt' | 'ctrl' | 'shift',
    });
  }, [
    settings['terminal.integrated.fontSize'],
    settings['editor.fontSize'],
    settings['terminal.integrated.fontFamily'],
    settings['editor.fontFamily'],
    settings['terminal.integrated.fontWeight'],
    settings['terminal.integrated.letterSpacing'],
    settings['terminal.integrated.cursorStyle'],
    settings['terminal.integrated.tabStopWidth'],
    settings['terminal.integrated.fontLigatures'],
    settings['terminal.integrated.mouseWheelZoom'],
    settings['terminal.integrated.cursorBlink'],
    settings['terminal.integrated.cursorWidth'],
    settings['terminal.integrated.scrollback'],
    settings['terminal.integrated.macOptionIsMeta'],
    settings['terminal.integrated.rightClickSelectsWord'],
    settings['terminal.integrated.fastScrollModifier'],
  ]);

  const handleCopy = useCallback(async () => {
    if (selection?.text) {
      await Clipboard.write({ string: selection.text });
      adapterRef.current?.clearSelection();
      anchorRef.current = null;
      setSelection(null);
      setBlankMenu(null);
    }
  }, [selection]);

  const handlePaste = useCallback(async () => {
    try {
      const { value } = await Clipboard.read();
      if (value) {
        if (adapterRef.current) {
          adapterRef.current.paste(value);
        } else if (processRef.current) {
          processRef.current.write(value);
        }
      }
      adapterRef.current?.clearSelection();
      anchorRef.current = null;
      setSelection(null);
      setBlankMenu(null);
      adapterRef.current?.focus();
    } catch (err) {
      console.error('Paste failed', err);
    }
  }, []);

  const handleSelectAll = useCallback(() => {
    const adapter = adapterRef.current;
    const xterm = adapter?.xtermInstance;
    const containerEl = containerRef.current;
    if (!xterm || !adapter) return;
    setBlankMenu(null);
    if (containerEl) {
      (containerEl as any).__msSuppressSelResetUntil = performance.now() + 450;
    }
    try {
      xterm.selectAll();
      const text = adapter.getSelection() || '';
      if (!text.trim()) return;
      const viewportY = xterm.buffer.active.viewportY;
      anchorRef.current = {
        startCol: 0,
        startRow: viewportY,
        endCol: xterm.cols,
        endRow: viewportY + xterm.rows - 1,
      };
      const ui = metricsToUI(text, 0, viewportY, xterm.cols, viewportY + xterm.rows - 1);
      if (ui) {
        isSelectingRef.current = false;
        setSelection(ui);
        setMenuReady(true);
      }
    } catch {
      /* ignore */
    }
  }, [metricsToUI]);

  const dismissSelection = useCallback(() => {
    adapterRef.current?.clearSelection();
    anchorRef.current = null;
    setSelection(null);
    setBlankMenu(null);
    setMenuReady(false);
  }, []);

  const focus = useCallback(() => adapterRef.current?.focus(), []);
  const clear = useCallback(() => {
    adapterRef.current?.clear();
    setBlankMenu(null);
    setSelection(null);
    setMenuReady(false);
  }, []);
  const fit   = useCallback(() => adapterRef.current?.fit(),   []);
  const findNext     = useCallback((t: string) => adapterRef.current?.findNext(t) ?? false, []);
  const findPrevious = useCallback((t: string) => adapterRef.current?.findPrevious(t) ?? false, []);

  return {
    containerRef,
    focus,
    clear,
    fit,
    findNext,
    findPrevious,
    selection,
    blankMenu,
    menuReady,
    handleCopy,
    handlePaste,
    handleSelectAll,
    dismissSelection,
    beginHandleDrag,
    moveHandleDrag,
    endHandleDrag,
    refreshSelectionUI,
  };
}