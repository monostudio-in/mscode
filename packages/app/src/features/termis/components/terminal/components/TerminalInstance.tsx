// src/features/termis/components/terminal/components/TerminalInstance.tsx
import React, { useCallback, useRef, useState } from 'react';
import { useTerminalInstance } from '../hooks/useTerminalInstance';
import { StartDropSVG, EndDropSVG, DROP_W } from '@/features/editor/components/Teardrops/components/TeardropsShapes';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { LIGHT_XTERM_THEME, resolveTerminalTheme } from '../core/XtermAdapter';
import { TerminalExtraKeys } from './TerminalExtraKeys';
import { readEffectiveElementScale } from '@/core/display/dpiScale';
import { t, useLocale } from '@/core/l10n';

interface TerminalInstanceProps {
  terminalId: string;
  isActive: boolean;
}

const LENS_W = 120;
const LENS_H = 72;
const LENS_ZOOM = 2.2;

export const TerminalInstance: React.FC<TerminalInstanceProps> = ({ terminalId, isActive }) => {
  useLocale();
  const {
    containerRef,
    focus,
    clear,
    fit,
    selection,
    blankMenu,
    menuReady,
    handleCopy,
    handlePaste,
    handleSelectAll,
    beginHandleDrag,
    moveHandleDrag,
    endHandleDrag,
  } = useTerminalInstance({ terminalId });

  const draggingRef = useRef<'start' | 'end' | null>(null);
  const settings = useSettingsStore((s) => s.settings);
  const showLens = settings?.['terminal.integrated.showLens'] !== false;
  const termTheme = (() => {
    const themeId = settings?.['terminal.integrated.theme'] as string | undefined;
    const isLight = settings?.['workbench.theme'] === 'vs-light';
    return themeId
      ? resolveTerminalTheme(themeId)
      : (isLight ? LIGHT_XTERM_THEME : resolveTerminalTheme('mscode'));
  })();

  const [lens, setLens] = useState<{
    x: number;
    y: number;
    srcX: number;
    srcY: number;
  } | null>(null);
  const lensCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffectFocus(isActive, fit, focus);

  const paintLens = useCallback((clientX: number, clientY: number) => {
    if (!showLens) return;
    const container = containerRef.current;
    if (!container) return;
    const canvas = container.querySelector(
      '.xterm-screen canvas, canvas',
    ) as HTMLCanvasElement | null;
    if (!canvas) {
      setLens({ x: clientX, y: clientY, srcX: 0, srcY: 0 });
      return;
    }

    const dpiScale = readEffectiveElementScale(container);
    const cr = container.getBoundingClientRect();
    const localX = (clientX - cr.left) / dpiScale;
    const localY = (clientY - cr.top) / dpiScale;

    // Map CSS pixels → canvas bitmap pixels
    const scaleX = canvas.width / (canvas.clientWidth || canvas.width || 1);
    const scaleY = canvas.height / (canvas.clientHeight || canvas.height || 1);
    const srcCssW = LENS_W / LENS_ZOOM;
    const srcCssH = LENS_H / LENS_ZOOM;
    const srcX = Math.max(0, localX - srcCssW / 2) * scaleX;
    const srcY = Math.max(0, localY - srcCssH / 2) * scaleY;
    const srcW = srcCssW * scaleX;
    const srcH = srcCssH * scaleY;

    const above = (clientY - cr.top) / dpiScale > 100;
    const lx = clientX / dpiScale;
    const ly = above ? clientY / dpiScale - LENS_H - 28 : clientY / dpiScale + 36;

    setLens({ x: lx, y: ly, srcX, srcY });

    // Paint after state flush
    requestAnimationFrame(() => {
      const lc = lensCanvasRef.current;
      if (!lc) return;
      const ctx = lc.getContext('2d');
      if (!ctx) return;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, LENS_W, LENS_H);
      try {
        ctx.drawImage(canvas, srcX, srcY, srcW, srcH, 0, 0, LENS_W, LENS_H);
      } catch {
        /* cross-origin / empty */
      }
      // Crosshair
      ctx.strokeStyle = 'rgba(88, 166, 255, 0.9)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(LENS_W / 2, 0);
      ctx.lineTo(LENS_W / 2, LENS_H);
      ctx.moveTo(0, LENS_H / 2);
      ctx.lineTo(LENS_W, LENS_H / 2);
      ctx.stroke();
    });
  }, [showLens, containerRef]);

  const onHandlePointerDown = useCallback(
    (which: 'start' | 'end', e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      draggingRef.current = which;
      beginHandleDrag(which, e.clientX, e.clientY);
      paintLens(e.clientX, e.clientY);
    },
    [beginHandleDrag, paintLens],
  );

  const onHandlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!draggingRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      moveHandleDrag(draggingRef.current, e.clientX, e.clientY);
      paintLens(e.clientX, e.clientY);
    },
    [moveHandleDrag, paintLens],
  );

  const onHandlePointerUp = useCallback(
    (e: React.PointerEvent) => {
      if (!draggingRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
      } catch {
        /* */
      }
      endHandleDrag();
      draggingRef.current = null;
      setLens(null);
    },
    [endHandleDrag],
  );

  const viewW =
    containerRef.current?.clientWidth ||
    (typeof window !== 'undefined' ? window.innerWidth : 400);
  const viewH = containerRef.current?.clientHeight ?? 400;
  const menuW = 216;
  const menuH = 36;
  const TEARDROP_CLEARANCE = 38;

  // Smart positioning: prefer above the selection top; if near top edge, place cleanly below
  // the end teardrop with full clearance so the teardrop handle never overlaps menu buttons.
  const anchorCenterX = selection ? (selection.startX + selection.endX) / 2 : 0;
  const menuX = selection
    ? Math.max(8, Math.min(anchorCenterX - menuW / 2, Math.max(8, viewW - menuW - 8)))
    : 0;

  let menuY = 8;
  if (selection) {
    const aboveTopY = selection.startY - menuH - 28;
    const belowEndY = selection.endY + TEARDROP_CLEARANCE;
    if (aboveTopY >= 8) {
      menuY = aboveTopY;
    } else if (belowEndY + menuH <= viewH - 8) {
      menuY = belowEndY;
    } else {
      // Fallback: place in the vertical space with the most room away from end teardrop
      menuY = Math.max(8, Math.min(selection.endY - menuH - 18, viewH - menuH - 8));
    }
  }

  // Anchor teardrops to the outer selection edges (matching editor TeardropsOverlay):
  // StartDropSVG tip is at its right edge (width = DROP_W) → left = startX - DROP_W
  // EndDropSVG tip is at its left edge (x = 0)             → left = endX
  // Clamp slightly inside viewport edges so handles stay easy to grab near screen borders.
  const startHandleLeft = selection ? Math.max(-4, selection.startX - DROP_W) : 0;
  const endHandleLeft = selection ? Math.min(Math.max(0, viewW - DROP_W + 4), selection.endX) : 0;

  const showSelectionMenu = !!(selection && menuReady && !draggingRef.current);
  const showBlankMenu = !!(!selection && blankMenu);
  const blankMenuW = 200;
  const blankMenuX = blankMenu
    ? Math.max(8, Math.min(blankMenu.x - blankMenuW / 2, Math.max(8, viewW - blankMenuW - 8)))
    : 0;
  const blankMenuY = blankMenu
    ? blankMenu.y - menuH - 14 >= 8
      ? blankMenu.y - menuH - 14
      : Math.min(blankMenu.y + 18, Math.max(8, viewH - menuH - 8))
    : 8;

  // Pinch-to-zoom (two-finger) — gated by settings
  const pinchEnabled =
    useSettingsStore.getState().settings?.['terminal.integrated.pinchZoom'] !== false;
  const pinchRef = React.useRef<{ dist: number; font: number } | null>(null);

  React.useEffect(() => {
    if (!isActive || !pinchEnabled) return;
    const el = containerRef.current;
    if (!el) return;

    const dist = (t: TouchList) => {
      if (t.length < 2) return 0;
      const dx = t[0].clientX - t[1].clientX;
      const dy = t[0].clientY - t[1].clientY;
      return Math.hypot(dx, dy);
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const s = useSettingsStore.getState().settings;
        const font =
          Number(s?.['terminal.integrated.fontSize'] ?? s?.['editor.fontSize'] ?? 13) || 13;
        pinchRef.current = { dist: dist(e.touches), font };
      }
    };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !pinchRef.current) return;
      e.preventDefault();
      const d = dist(e.touches);
      if (d < 8) return;
      const scale = d / Math.max(1, pinchRef.current.dist);
      let next = Math.round(pinchRef.current.font * scale);
      next = Math.max(8, Math.min(40, next));
      useSettingsStore.getState().updateSetting?.('terminal.integrated.fontSize', next);
    };
    const onEnd = () => {
      pinchRef.current = null;
    };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [isActive, pinchEnabled, containerRef]);

  React.useEffect(() => {
    if (!isActive) return;
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let rafId = 0;
    const ro = new ResizeObserver(() => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        fit();
      });
    });
    ro.observe(el);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [isActive, fit, containerRef]);

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        visibility: isActive ? 'visible' : 'hidden',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: termTheme.background,
        ['--ms-terminal-bg' as any]: termTheme.background,
        ['--ms-terminal-fg' as any]: termTheme.foreground,
      }}
    >
      <div
        ref={containerRef}
        className="ms-terminal-container"
        style={{
          position: 'relative',
          flex: 1,
          overflow: 'hidden',
          minHeight: 0,
          backgroundColor: termTheme.background,
        }}
      />

      {isActive && selection && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            zIndex: 9999,
            touchAction: 'none',
          }}
        >
          {/* Start teardrop — right tip hugs selection start edge */}
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              transform: `translate3d(${startHandleLeft}px, ${selection.startY}px, 0)`,
              pointerEvents: 'auto',
              touchAction: 'none',
              cursor: 'grab',
              zIndex: 2,
            }}
            onPointerDown={(e) => onHandlePointerDown('start', e)}
            onPointerMove={onHandlePointerMove}
            onPointerUp={onHandlePointerUp}
            onPointerCancel={onHandlePointerUp}
          >
            <StartDropSVG />
          </div>

          {/* End teardrop — left tip hugs selection end edge */}
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              transform: `translate3d(${endHandleLeft}px, ${selection.endY}px, 0)`,
              pointerEvents: 'auto',
              touchAction: 'none',
              cursor: 'grab',
              zIndex: 2,
            }}
            onPointerDown={(e) => onHandlePointerDown('end', e)}
            onPointerMove={onHandlePointerMove}
            onPointerUp={onHandlePointerUp}
            onPointerCancel={onHandlePointerUp}
          >
            <EndDropSVG />
          </div>

          {/* Rectangular magnifier lens with real terminal pixels */}
          {showLens && lens && (
            <div
              style={{
                position: 'fixed',
                left: 0,
                top: 0,
                width: LENS_W,
                height: LENS_H,
                borderRadius: 8,
                border: '2px solid rgba(255,255,255,0.55)',
                boxShadow: '0 6px 20px rgba(0,0,0,0.5)',
                overflow: 'hidden',
                pointerEvents: 'none',
                zIndex: 5,
                transform: `translate3d(${lens.x - LENS_W / 2}px, ${lens.y - LENS_H / 2}px, 0)`,
                background: 'var(--ms-bg-main, #1e1e1e)',
              }}
            >
              <canvas
                ref={lensCanvasRef}
                width={LENS_W}
                height={LENS_H}
                style={{ width: LENS_W, height: LENS_H, display: 'block' }}
              />
            </div>
          )}

          {/* Theme-aware Copy / Paste / Select All menu */}
          {showSelectionMenu && (
            <div
              data-terminal-menu="true"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                transform: `translate3d(${menuX}px, ${menuY}px, 0)`,
                background: 'var(--ms-menu-bg, var(--ms-bg-side))',
                border: '1px solid var(--ms-menu-border, var(--ms-border-light))',
                display: 'flex',
                alignItems: 'center',
                borderRadius: 6,
                boxShadow: '0 6px 18px rgba(0,0,0,0.32)',
                pointerEvents: 'auto',
                zIndex: 4,
                overflow: 'hidden',
              }}
            >
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={handleCopy}
                style={{
                  padding: '8px 13px',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--ms-text-main)',
                  fontSize: 12.5,
                  fontWeight: 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {t('Copy')}
              </button>
              <div
                style={{
                  width: 1,
                  height: 18,
                  background: 'var(--ms-border-light)',
                }}
              />
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={handlePaste}
                style={{
                  padding: '8px 13px',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--ms-text-main)',
                  fontSize: 12.5,
                  fontWeight: 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {t('Paste')}
              </button>
              <div
                style={{
                  width: 1,
                  height: 18,
                  background: 'var(--ms-border-light)',
                }}
              />
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={handleSelectAll}
                style={{
                  padding: '8px 13px',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--ms-text-main)',
                  fontSize: 12.5,
                  fontWeight: 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {t('Select All')}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Blank-area context menu (long-press or double-click/double-tap on empty terminal space) */}
      {isActive && showBlankMenu && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            zIndex: 9999,
          }}
        >
          <div
            data-terminal-menu="true"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              transform: `translate3d(${blankMenuX}px, ${blankMenuY}px, 0)`,
              background: 'var(--ms-menu-bg, var(--ms-bg-side))',
              border: '1px solid var(--ms-menu-border, var(--ms-border-light))',
              display: 'flex',
              alignItems: 'center',
              borderRadius: 6,
              boxShadow: '0 6px 18px rgba(0,0,0,0.32)',
              pointerEvents: 'auto',
              zIndex: 4,
              overflow: 'hidden',
            }}
          >
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={handlePaste}
              style={{
                padding: '8px 13px',
                border: 'none',
                background: 'transparent',
                color: 'var(--ms-text-main)',
                fontSize: 12.5,
                fontWeight: 500,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {t('Paste')}
            </button>
            <div
              style={{
                width: 1,
                height: 18,
                background: 'var(--ms-border-light)',
              }}
            />
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={handleSelectAll}
              style={{
                padding: '8px 13px',
                border: 'none',
                background: 'transparent',
                color: 'var(--ms-text-main)',
                fontSize: 12.5,
                fontWeight: 500,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {t('Select All')}
            </button>
            <div
              style={{
                width: 1,
                height: 18,
                background: 'var(--ms-border-light)',
              }}
            />
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={clear}
              style={{
                padding: '8px 13px',
                border: 'none',
                background: 'transparent',
                color: 'var(--ms-text-main)',
                fontSize: 12.5,
                fontWeight: 500,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {t('Clear')}
            </button>
          </div>
        </div>
      )}

      {isActive && <TerminalExtraKeys terminalId={terminalId} />}
    </div>
  );
};

function useEffectFocus(isActive: boolean, fit: () => void, focus: () => void) {
  React.useEffect(() => {
    if (isActive) {
      const t = setTimeout(() => {
        fit();
        focus();
      }, 30);
      return () => clearTimeout(t);
    }
  }, [isActive, fit, focus]);
}
