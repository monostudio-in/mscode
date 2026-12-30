// src/features/browser/components/BrowserMenu.tsx

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { haptic } from '@monostudio/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useBackButtonStore } from '@/store/backButtonStore';
import { spawnClickShield } from '@/ui/utils/clickShield';
import { t, useLocale } from '@/core/l10n';
import { getZoomedViewportSize, readConfiguredDpiFactor } from '@/core/display/dpiScale';
import type { BrowserBookmark, BrowserHistoryEntry, BrowserTab } from '../types';

type MenuSubView = 'main' | 'more' | 'history' | 'bookmarks' | 'opacity';

const MIN_SHEET_HEIGHT = 150;
const CLOSE_THRESHOLD_PX = 20;
const CLOSE_ANIM_MS = 200;

function getMinSheetHeight(viewportHeight: number): number {
  return Math.max(120, Math.min(MIN_SHEET_HEIGHT, viewportHeight || 720));
}

function getDefaultSheetHeight(viewportHeight: number): number {
  return Math.max(240, Math.min(Math.round(viewportHeight * 0.62), 560, viewportHeight));
}

interface BrowserMenuProps {
  open: boolean;
  tab: BrowserTab;
  history: BrowserHistoryEntry[];
  bookmarks: BrowserBookmark[];
  pinchZoom: boolean;
  doubleTapZoom: boolean;
  fullscreen: boolean;
  overlayOpen: boolean;
  overlayOpacity: number;
  menuStyle: 'auto' | 'dropdown' | 'sheet';
  onClose: () => void;
  onNewTab: () => void;
  onDuplicateTab: () => void;
  onNavigate: (url: string) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onToggleFullscreen: () => void;
  onTogglePinchZoom: () => void;
  onToggleDoubleTapZoom: () => void;
  onPrint: () => void;
  onOpenFind: () => void;
  onToggleDevtools: () => void;
  onToggleDeviceMode: () => void;
  onViewSource: () => void;
  onOpenServerRoot: () => void;
  onCopyUrl: () => void;
  onOpenExternal: () => void;
  onCloseOtherTabs: () => void;
  onCloseCurrentTab: () => void;
  onSetOverlayOpacity: (opacity: number) => void;
  onToggleOverlay: () => void;
  onOpenSettings: () => void;
  onExitBrowser: () => void;
}

export const BrowserMenu: React.FC<BrowserMenuProps> = ({
  open,
  tab,
  history,
  bookmarks,
  pinchZoom,
  doubleTapZoom,
  fullscreen,
  overlayOpen,
  overlayOpacity,
  menuStyle,
  onClose,
  onNewTab,
  onDuplicateTab,
  onNavigate,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onToggleFullscreen,
  onTogglePinchZoom,
  onToggleDoubleTapZoom,
  onPrint,
  onOpenFind,
  onToggleDevtools,
  onToggleDeviceMode,
  onViewSource,
  onOpenServerRoot,
  onCopyUrl,
  onOpenExternal,
  onCloseOtherTabs,
  onCloseCurrentTab,
  onSetOverlayOpacity,
  onToggleOverlay,
  onOpenSettings,
  onExitBrowser,
}) => {
  useLocale();
  const [subView, setSubView] = useState<MenuSubView>('main');
  const [isClosing, setIsClosing] = useState(false);
  const [sheetHeight, setSheetHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? getDefaultSheetHeight(getZoomedViewportSize().height) : 440,
  );
  const [dragTranslateY, setDragTranslateY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [hasEntered, setHasEntered] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);

  const isMobileViewport = typeof window !== 'undefined' && getZoomedViewportSize().width < 768;
  const useSheet = menuStyle === 'sheet' || (menuStyle === 'auto' && isMobileViewport);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setSubView('main');
      setIsClosing(false);
      setIsDragging(false);
      setHasEntered(false);
      setDragTranslateY(0);
      setSheetHeight(
        typeof window !== 'undefined' ? getDefaultSheetHeight(getZoomedViewportSize().height) : 440,
      );
    }
  }

  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = useRef(false);
  const backdropArmedRef = useRef(false);
  const backdropPressedRef = useRef(false);

  const gestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseHeight: number;
    active: boolean;
    lastY: number;
    lastTime: number;
    velocityY: number;
    currentHeight: number;
    currentTranslateY: number;
  } | null>(null);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const requestClose = useCallback(() => {
    if (!useSheet) {
      setSubView('main');
      onClose();
      return;
    }
    if (isClosing) return;
    setIsClosing(true);
    setIsDragging(false);
    setDragTranslateY(0);
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setIsClosing(false);
      setSubView('main');
      onClose();
    }, CLOSE_ANIM_MS);
  }, [clearCloseTimer, isClosing, onClose, useSheet]);

  useEffect(() => {
    if (!open) {
      backdropArmedRef.current = false;
      backdropPressedRef.current = false;
      return;
    }
    clearCloseTimer();
    backdropArmedRef.current = false;
    backdropPressedRef.current = false;
    let cancelled = false;
    let raf2 = 0;
    let timer = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        timer = window.setTimeout(() => {
          if (!cancelled) backdropArmedRef.current = true;
        }, 60);
      });
    });
    return () => {
      cancelled = true;
      backdropArmedRef.current = false;
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      if (timer) window.clearTimeout(timer);
    };
  }, [open, clearCloseTimer]);

  useEffect(() => clearCloseTimer, [clearCloseTimer]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => {
      setSheetHeight((prev) => Math.min(prev, getZoomedViewportSize().height));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handlerId = 'browser-menu-modal-handler';
    useBackButtonStore.getState().push(handlerId, () => {
      if (subView !== 'main') {
        setSubView('main');
      } else {
        requestClose();
      }
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      useBackButtonStore.getState().remove(handlerId);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, subView, requestClose]);

  const handleSheetPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (!useSheet || isClosing) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if ((e.target as Element | null)?.closest('button, a, input, select, textarea')) {
        return;
      }

      gestureRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        baseHeight: sheetHeight,
        active: false,
        lastY: e.clientY,
        lastTime: performance.now(),
        velocityY: 0,
        currentHeight: sheetHeight,
        currentTranslateY: 0,
      };
    },
    [useSheet, isClosing, sheetHeight],
  );

  const handleSheetPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;

    const scale = readConfiguredDpiFactor();
    const dx = (e.clientX - g.startX) / scale;
    const dy = (e.clientY - g.startY) / scale;
    const vh = getZoomedViewportSize().height || 720;

    if (!g.active) {
      if (Math.abs(dy) < 6 || Math.abs(dy) < Math.abs(dx)) return;
      g.active = true;
      setHasEntered(true);
      setIsDragging(true);
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }

    const now = performance.now();
    const dt = Math.max(1, now - g.lastTime);
    g.velocityY = ((e.clientY - g.lastY) / scale) / dt;
    g.lastY = e.clientY;
    g.lastTime = now;

    const rawHeight = g.baseHeight - dy;
    const minResizeHeight = getMinSheetHeight(vh);

    if (rawHeight >= minResizeHeight) {
      const clampedH = Math.min(vh, rawHeight);
      g.currentHeight = clampedH;
      g.currentTranslateY = 0;
      setSheetHeight(clampedH);
      setDragTranslateY(0);
    } else {
      const translateDown = Math.max(0, minResizeHeight - rawHeight);
      g.currentHeight = minResizeHeight;
      g.currentTranslateY = translateDown;
      setSheetHeight(minResizeHeight);
      setDragTranslateY(translateDown);
    }
  }, []);

  const finishSheetGesture = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const g = gestureRef.current;
      if (!g || g.pointerId !== e.pointerId) return;
      gestureRef.current = null;

      try {
        if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        }
      } catch {
        /* ignore */
      }

      if (!g.active) return;

      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 280);

      setIsDragging(false);
      const vh = getZoomedViewportSize().height || 720;
      const minResizeHeight = getMinSheetHeight(vh);
      const totalDy = (e.clientY - g.startY) / readConfiguredDpiFactor();
      const shouldClose =
        g.currentTranslateY >= CLOSE_THRESHOLD_PX ||
        (g.baseHeight <= minResizeHeight + 16 && totalDy >= CLOSE_THRESHOLD_PX) ||
        (g.velocityY > 0.72 && (g.currentTranslateY > 8 || totalDy > 44));

      if (shouldClose) {
        requestClose();
        return;
      }

      setDragTranslateY(0);
      if (g.currentHeight >= vh * 0.88) {
        setSheetHeight(vh);
      } else {
        setSheetHeight(Math.max(minResizeHeight, Math.min(vh, g.currentHeight)));
      }
    },
    [requestClose],
  );

  if (!open && !isClosing) return null;

  const runAndClose = (fn: () => void) => {
    if (suppressClickRef.current) return;
    haptic('light');
    fn();
    requestClose();
  };

  const renderBackHeader = (title: string) => (
    <>
      <button
        type="button"
        className="ms-browser-menu-row ms-browser-touch"
        onClick={() => {
          if (suppressClickRef.current) return;
          haptic('light');
          setSubView('main');
        }}
        style={{ fontWeight: 600 }}
      >
        <Icon name="chevron-left" size={16} />
        <span className="ms-browser-menu-row-label">{title}</span>
      </button>
      <div className="ms-browser-menu-sep" />
    </>
  );

  const displayedZoom = tab.deviceMode.enabled ? (tab.deviceMode.deviceZoom ?? 100) : tab.zoom;
  const isNearFullscreen =
    typeof window !== 'undefined' && sheetHeight >= getZoomedViewportSize().height - 16 && dragTranslateY === 0;

  const menuBody = (
    <>
      {subView === 'main' && (
        <>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onNewTab)}>
            <Icon name="add" size={16} />
            <span className="ms-browser-menu-row-label">{t('New tab')}</span>
          </button>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onDuplicateTab)}>
            <Icon name="files" size={16} />
            <span className="ms-browser-menu-row-label">{t('Duplicate tab')}</span>
          </button>
          <button
            type="button"
            className="ms-browser-menu-row ms-browser-touch"
            onClick={() => {
              if (suppressClickRef.current) return;
              haptic('light');
              setSubView('history');
            }}
          >
            <Icon name="history" size={16} />
            <span className="ms-browser-menu-row-label">{t('History')}</span>
            <Icon name="chevron-right" size={14} />
          </button>
          <button
            type="button"
            className="ms-browser-menu-row ms-browser-touch"
            onClick={() => {
              if (suppressClickRef.current) return;
              haptic('light');
              setSubView('bookmarks');
            }}
          >
            <Icon name="star-empty" size={16} />
            <span className="ms-browser-menu-row-label">{t('Bookmarks')}</span>
            <Icon name="chevron-right" size={14} />
          </button>

          <div className="ms-browser-menu-sep" />

          <div className="ms-browser-menu-zoom-row">
            <Icon name="zoom-in" size={16} />
            <span>{tab.deviceMode.enabled ? t('Device Zoom') : t('Zoom')}</span>
            <div className="ms-browser-zoom-controls">
              <button
                type="button"
                className="ms-browser-zoom-btn ms-browser-touch"
                onClick={() => {
                  haptic('selection');
                  onZoomOut();
                }}
                aria-label={t('Zoom out')}
              >
                −
              </button>
              <button
                type="button"
                className="ms-browser-zoom-btn ms-browser-touch"
                onClick={() => {
                  haptic('selection');
                  onZoomReset();
                }}
                aria-label={t('Reset zoom')}
              >
                {displayedZoom}%
              </button>
              <button
                type="button"
                className="ms-browser-zoom-btn ms-browser-touch"
                onClick={() => {
                  haptic('selection');
                  onZoomIn();
                }}
                aria-label={t('Zoom in')}
              >
                +
              </button>
              <button
                type="button"
                className="ms-browser-zoom-btn ms-browser-touch"
                onClick={() => runAndClose(onToggleFullscreen)}
                aria-label={t('Fullscreen')}
              >
                <Icon name={fullscreen ? 'screen-normal' : 'screen-full'} size={13} />
              </button>
            </div>
          </div>

          <button
            type="button"
            className="ms-browser-menu-row ms-browser-touch"
            onClick={() => {
              if (suppressClickRef.current) return;
              haptic('selection');
              onTogglePinchZoom();
            }}
          >
            <Icon name="zoom-in" size={16} />
            <span className="ms-browser-menu-row-label">{t('Pinch to zoom')}</span>
            <Icon name={pinchZoom ? 'check' : 'circle-large-outline'} size={14} />
          </button>

          <button
            type="button"
            className="ms-browser-menu-row ms-browser-touch"
            onClick={() => {
              if (suppressClickRef.current) return;
              haptic('selection');
              onToggleDoubleTapZoom();
            }}
          >
            <Icon name="screen-normal" size={16} />
            <span className="ms-browser-menu-row-label">{t('Double-tap to adjust 100%')}</span>
            <Icon name={doubleTapZoom ? 'check' : 'circle-large-outline'} size={14} />
          </button>

          <div className="ms-browser-menu-sep" />

          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onPrint)}>
            <Icon name="file" size={16} />
            <span className="ms-browser-menu-row-label">{t('Print…')}</span>
          </button>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onOpenFind)}>
            <Icon name="search" size={16} />
            <span className="ms-browser-menu-row-label">{t('Find…')}</span>
          </button>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onToggleDevtools)}>
            <Icon name="inspect" size={16} />
            <span className="ms-browser-menu-row-label">{t('Developer tools (Suger)')}</span>
          </button>
          <button
            type="button"
            className="ms-browser-menu-row ms-browser-touch"
            onClick={() => {
              if (suppressClickRef.current) return;
              haptic('light');
              setSubView('more');
            }}
          >
            <Icon name="tools" size={16} />
            <span className="ms-browser-menu-row-label">{t('More tools')}</span>
            <Icon name="chevron-right" size={14} />
          </button>

          <div className="ms-browser-menu-sep" />

          <button
            type="button"
            className="ms-browser-menu-row ms-browser-touch"
            onClick={() => {
              if (suppressClickRef.current) return;
              haptic('light');
              setSubView('opacity');
            }}
          >
            <Icon name="eye" size={16} />
            <span className="ms-browser-menu-row-label">{t('Opacity…')}</span>
            <span style={{ fontSize: 11, color: 'var(--ms-text-faded)' }}>{Math.round(overlayOpacity * 100)}%</span>
          </button>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onToggleOverlay)}>
            <Icon name="layers" size={16} />
            <span className="ms-browser-menu-row-label">
              {overlayOpen ? t('Dock back to tab') : t('Preview as overlay')}
            </span>
          </button>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onOpenSettings)}>
            <Icon name="settings" size={16} />
            <span className="ms-browser-menu-row-label">{t('Settings')}</span>
          </button>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onExitBrowser)}>
            <Icon name="close" size={16} />
            <span className="ms-browser-menu-row-label">{t('Exit')}</span>
          </button>
        </>
      )}

      {subView === 'more' && (
        <>
          {renderBackHeader(t('More tools'))}
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onToggleDeviceMode)}>
            <Icon name="device-mobile" size={16} />
            <span className="ms-browser-menu-row-label">{t('Device mode (responsive)')}</span>
          </button>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onViewSource)}>
            <Icon name="code" size={16} />
            <span className="ms-browser-menu-row-label">{t('View page source')}</span>
          </button>
          <div className="ms-browser-menu-sep" />
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => { haptic('selection'); onZoomIn(); }}>
            <Icon name="zoom-in" size={16} />
            <span className="ms-browser-menu-row-label">{t('Zoom in')}</span>
          </button>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => { haptic('selection'); onZoomOut(); }}>
            <Icon name="zoom-out" size={16} />
            <span className="ms-browser-menu-row-label">{t('Zoom out')}</span>
          </button>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => { haptic('selection'); onZoomReset(); }}>
            <Icon name="refresh" size={16} />
            <span className="ms-browser-menu-row-label">{t('Reset zoom')}</span>
          </button>
          <div className="ms-browser-menu-sep" />
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onOpenServerRoot)}>
            <Icon name="server" size={16} />
            <span className="ms-browser-menu-row-label">{t('Open server root')}</span>
          </button>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onCopyUrl)}>
            <Icon name="copy" size={16} />
            <span className="ms-browser-menu-row-label">{t('Copy current URL')}</span>
          </button>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onOpenExternal)}>
            <Icon name="link-external" size={16} />
            <span className="ms-browser-menu-row-label">{t('Open in external browser')}</span>
          </button>
          <div className="ms-browser-menu-sep" />
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onCloseOtherTabs)}>
            <Icon name="clear-all" size={16} />
            <span className="ms-browser-menu-row-label">{t('Close other tabs')}</span>
          </button>
          <button type="button" className="ms-browser-menu-row ms-browser-touch" onClick={() => runAndClose(onCloseCurrentTab)}>
            <Icon name="close" size={16} />
            <span className="ms-browser-menu-row-label">{t('Close current tab')}</span>
          </button>
        </>
      )}

      {subView === 'history' && (
        <>
          {renderBackHeader(t('History'))}
          <button
            type="button"
            className="ms-browser-menu-row ms-browser-touch"
            onClick={() => runAndClose(() => onNavigate('mono://history'))}
          >
            <Icon name="history" size={16} />
            <span className="ms-browser-menu-row-label">{t('Show all history')}</span>
          </button>
          <div className="ms-browser-menu-sep" />
          {history.slice(0, 10).map((item) => (
            <button
              key={item.id}
              type="button"
              className="ms-browser-menu-row ms-browser-touch"
              onClick={() => runAndClose(() => onNavigate(item.url))}
            >
              <Icon name="globe" size={14} />
              <span className="ms-browser-menu-row-label">{item.title || item.url}</span>
            </button>
          ))}
          {history.length === 0 && (
            <div style={{ padding: '10px 14px', fontSize: 12, color: 'var(--ms-text-faded)' }}>
              {t('No browsing history yet.')}
            </div>
          )}
        </>
      )}

      {subView === 'bookmarks' && (
        <>
          {renderBackHeader(t('Bookmarks'))}
          <button
            type="button"
            className="ms-browser-menu-row ms-browser-touch"
            onClick={() => runAndClose(() => onNavigate('mono://bookmarks'))}
          >
            <Icon name="star-full" size={16} />
            <span className="ms-browser-menu-row-label">{t('Manage bookmarks')}</span>
          </button>
          <div className="ms-browser-menu-sep" />
          {bookmarks.slice(0, 12).map((bm) => (
            <button
              key={bm.id}
              type="button"
              className="ms-browser-menu-row ms-browser-touch"
              onClick={() => runAndClose(() => onNavigate(bm.url))}
            >
              <Icon name="star-full" size={14} />
              <span className="ms-browser-menu-row-label">{bm.title || bm.url}</span>
            </button>
          ))}
          {bookmarks.length === 0 && (
            <div style={{ padding: '10px 14px', fontSize: 12, color: 'var(--ms-text-faded)' }}>
              {t('No bookmarks saved yet.')}
            </div>
          )}
        </>
      )}

      {subView === 'opacity' && (
        <>
          {renderBackHeader(t('Overlay Opacity'))}
          <div style={{ padding: '10px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
              <span>{t('Opacity')}</span>
              <strong>{Math.round(overlayOpacity * 100)}%</strong>
            </div>
            <input
              type="range"
              min={10}
              max={100}
              value={Math.round(overlayOpacity * 100)}
              onChange={(e) => onSetOverlayOpacity(Number(e.target.value) / 100)}
              aria-label={t('Overlay Opacity')}
            />
            {!overlayOpen && (
              <button
                type="button"
                className="ms-browser-accent-btn ms-browser-touch"
                onClick={() => runAndClose(onToggleOverlay)}
              >
                <Icon name="layers" size={14} />
                <span>{t('Preview as overlay')}</span>
              </button>
            )}
          </div>
        </>
      )}
    </>
  );

  if (useSheet) {
    return (
      <div
        className={`ms-browser-sheet-backdrop${isClosing ? ' ms-browser-sheet-backdrop--closing' : ''}`}
        role="presentation"
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (!backdropArmedRef.current) return;
          backdropPressedRef.current = true;
          e.preventDefault();
          e.stopPropagation();
          requestClose();
          spawnClickShield();
        }}
        onClick={(e) => {
          if (e.target !== e.currentTarget) return;
          if (!backdropArmedRef.current) return;
          if (!backdropPressedRef.current && e.detail !== 0) return;
          backdropPressedRef.current = false;
          requestClose();
        }}
      >
        <section
          className={[
            'ms-browser-menu-sheet',
            !hasEntered && !isDragging && !isClosing ? 'ms-browser-menu-sheet--entering' : '',
            isDragging ? 'ms-browser-menu-sheet--dragging' : '',
            isNearFullscreen ? 'ms-browser-menu-sheet--fullscreen' : '',
            isClosing ? 'ms-browser-menu-sheet--closing' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={{
            height: `${sheetHeight}px`,
            transform: dragTranslateY > 0 ? `translate3d(0, ${dragTranslateY}px, 0)` : undefined,
          }}
          role="dialog"
          aria-modal="true"
          aria-label={t('Browser menu')}
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget && !isClosing) {
              setHasEntered(true);
            }
          }}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div
            className="ms-browser-sheet-drag-zone"
            onPointerDown={handleSheetPointerDown}
            onPointerMove={handleSheetPointerMove}
            onPointerUp={finishSheetGesture}
            onPointerCancel={finishSheetGesture}
          >
            <div className="ms-browser-sheet-handle-row" aria-hidden="true">
              <span className="ms-browser-sheet-handle" />
            </div>
            <header className="ms-browser-sheet-header">
              <div className="ms-browser-sheet-title-wrap">
                <span className="ms-browser-sheet-title-icon">
                  <Icon name="globe" size={17} />
                </span>
                <div className="ms-browser-sheet-title-text">
                  <h2 className="ms-browser-sheet-title">{t('Mono Browser')}</h2>
                  <p className="ms-browser-sheet-subtitle">{tab.title || tab.url}</p>
                </div>
              </div>
              <button
                type="button"
                className="ms-browser-icon-btn ms-browser-touch"
                style={{ width: 32, height: 32, minWidth: 32 }}
                title={t('Close')}
                aria-label={t('Close')}
                onClick={() => {
                  haptic('light');
                  requestClose();
                }}
              >
                <Icon name="close" size={16} />
              </button>
            </header>
          </div>

          <div className="ms-browser-sheet-body" role="menu" aria-label={t('Browser menu')}>
            {menuBody}
          </div>
        </section>
      </div>
    );
  }

  return (
    <>
      <div className="ms-browser-menu-backdrop" onClick={requestClose} />
      <div className="ms-browser-menu-dropdown" role="menu" aria-label={t('Browser menu')}>
        {menuBody}
      </div>
    </>
  );
};
