// src/features/browser/components/BrowserOverlay.tsx
// Floating draggable & resizable Mono Browser overlay with opacity slider and dock-back action.

import React, { useRef } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import { useTabStore } from '@/store/tabStore';
import { MONO_BROWSER_TAB_ID, useBrowserStore } from '../store/browserStore';
import { BrowserView } from './BrowserView';
import { getZoomedViewportSize, readConfiguredDpiFactor } from '@/core/display/dpiScale';

export const BrowserOverlay: React.FC = () => {
  useLocale();
  const overlay = useBrowserStore((s) => s.overlay);
  const setOverlay = useBrowserStore((s) => s.setOverlay);
  const dragOriginRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeOriginRef = useRef<{ startX: number; startY: number; origW: number; origH: number } | null>(null);

  if (!overlay.open) return null;

  const viewport = typeof window !== 'undefined' ? getZoomedViewportSize() : { width: 1024, height: 768 };
  const vw = viewport.width || 1024;
  const vh = viewport.height || 768;
  const clampedW = Math.min(Math.max(260, overlay.width), vw - 16);
  const clampedH = Math.min(Math.max(240, overlay.height), vh - 32);
  const clampedX = Math.max(8, Math.min(overlay.x, vw - clampedW - 8));
  const clampedY = Math.max(8, Math.min(overlay.y, vh - clampedH - 8));

  return (
    <div
      className="ms-browser-overlay-window"
      style={{
        left: clampedX,
        top: clampedY,
        width: clampedW,
        height: clampedH,
        opacity: overlay.opacity,
      }}
    >
      <div
        className="ms-browser-overlay-dragbar"
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          dragOriginRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origX: clampedX,
            origY: clampedY,
          };
        }}
        onPointerMove={(e) => {
          if (!dragOriginRef.current) return;
          const scale = readConfiguredDpiFactor();
          const dx = (e.clientX - dragOriginRef.current.startX) / scale;
          const dy = (e.clientY - dragOriginRef.current.startY) / scale;
          setOverlay({
            x: dragOriginRef.current.origX + dx,
            y: dragOriginRef.current.origY + dy,
          });
        }}
        onPointerUp={() => {
          dragOriginRef.current = null;
        }}
      >
        <Icon name="globe" size={14} color="var(--ms-accent)" />
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ms-text-bright)' }}>
          {t('Mono Browser')}
        </span>

        <div
          style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <input
            type="range"
            min={10}
            max={100}
            value={Math.round(overlay.opacity * 100)}
            onChange={(e) => setOverlay({ opacity: Number(e.target.value) / 100 })}
            style={{ width: 64 }}
            aria-label={t('Overlay Opacity')}
            title={t('Overlay Opacity')}
          />
          <button
            type="button"
            className="ms-browser-icon-btn"
            style={{ width: 24, height: 24, minWidth: 24 }}
            onClick={() => {
              setOverlay({ open: false });
              useTabStore.getState().addTab({
                id: MONO_BROWSER_TAB_ID,
                type: 'browser',
                title: 'Mono Browser',
                icon: 'globe',
                showStatusBar: false,
                showBreadcrumb: false,
              });
            }}
            title={t('Dock back to tab')}
            aria-label={t('Dock back to tab')}
          >
            <Icon name="screen-full" size={13} />
          </button>
          <button
            type="button"
            className="ms-browser-icon-btn"
            style={{ width: 24, height: 24, minWidth: 24 }}
            onClick={() => setOverlay({ open: false })}
            title={t('Close overlay')}
            aria-label={t('Close overlay')}
          >
            <Icon name="close" size={13} />
          </button>
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', pointerEvents: overlay.clickThrough ? 'none' : 'auto' }}>
        <BrowserView isOverlay />
      </div>

      <div
        className="ms-browser-overlay-resize"
        onPointerDown={(e) => {
          e.stopPropagation();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          resizeOriginRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origW: clampedW,
            origH: clampedH,
          };
        }}
        onPointerMove={(e) => {
          if (!resizeOriginRef.current) return;
          const scale = readConfiguredDpiFactor();
          const dx = (e.clientX - resizeOriginRef.current.startX) / scale;
          const dy = (e.clientY - resizeOriginRef.current.startY) / scale;
          setOverlay({
            width: Math.max(260, resizeOriginRef.current.origW + dx),
            height: Math.max(240, resizeOriginRef.current.origH + dy),
          });
        }}
        onPointerUp={() => {
          resizeOriginRef.current = null;
        }}
        aria-label={t('Resize overlay')}
      />
    </div>
  );
};
