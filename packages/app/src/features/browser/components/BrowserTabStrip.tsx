// src/features/browser/components/BrowserTabStrip.tsx

import React, { useRef } from 'react';
import { haptic } from '@monostudio/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import type { BrowserTab } from '../types';

interface BrowserTabStripProps {
  tabs: BrowserTab[];
  activeTabId: string | null;
  fullscreen: boolean;
  isOverlay?: boolean;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewTab: () => void;
  onToggleFullscreen: () => void;
  onCloseBrowser: () => void;
  onHideTopNav?: () => void;
}

export const BrowserTabStrip: React.FC<BrowserTabStripProps> = ({
  tabs,
  activeTabId,
  fullscreen,
  isOverlay,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onToggleFullscreen,
  onCloseBrowser,
  onHideTopNav,
}) => {
  useLocale();
  const suppressClickRef = useRef(false);
  const swipeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    triggered: boolean;
  } | null>(null);

  return (
    <div
      className="ms-browser-tabstrip"
      role="tablist"
      aria-label={t('Browser tabs')}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        swipeRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          triggered: false,
        };
      }}
      onPointerMove={(e) => {
        const s = swipeRef.current;
        if (!s || s.pointerId !== e.pointerId || s.triggered) return;
        const dx = e.clientX - s.startX;
        const dy = e.clientY - s.startY;
        if (dy <= -18 && Math.abs(dy) > Math.abs(dx) * 1.15) {
          s.triggered = true;
          suppressClickRef.current = true;
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 260);
          haptic('selection');
          onHideTopNav?.();
        }
      }}
      onPointerUp={(e) => {
        if (swipeRef.current?.pointerId === e.pointerId) {
          swipeRef.current = null;
        }
      }}
      onPointerCancel={() => {
        swipeRef.current = null;
      }}
    >
      <div className="ms-browser-tabs-scroll">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              className={`ms-browser-tab ms-browser-touch ${active ? 'is-active' : ''}`}
              onClick={() => {
                if (suppressClickRef.current) return;
                haptic('light');
                onSelectTab(tab.id);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  haptic('light');
                  onSelectTab(tab.id);
                }
              }}
              title={tab.url}
            >
              {tab.loading ? (
                <Icon name="loading" size={13} className="codicon-modifier-spin" />
              ) : tab.favicon ? (
                <img
                  src={tab.favicon}
                  alt=""
                  width={14}
                  height={14}
                  style={{ borderRadius: 2, flexShrink: 0 }}
                />
              ) : (
                <Icon name="globe" size={13} />
              )}
              <span className="ms-browser-tab-title">{tab.title || tab.url}</span>
              <button
                type="button"
                className="ms-browser-tab-close ms-browser-touch"
                aria-label={t('Close tab')}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressClickRef.current) return;
                  haptic('light');
                  onCloseTab(tab.id);
                }}
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          className="ms-browser-icon-btn ms-browser-touch"
          style={{ width: 28, height: 28, minWidth: 28 }}
          onClick={() => {
            if (suppressClickRef.current) return;
            haptic('light');
            onNewTab();
          }}
          aria-label={t('New tab')}
          title={t('New tab')}
        >
          <Icon name="add" size={15} />
        </button>
      </div>

      <div className="ms-browser-strip-actions">
        {!isOverlay && (
          <button
            type="button"
            className={`ms-browser-icon-btn ms-browser-touch ${fullscreen ? 'is-active' : ''}`}
            style={{ width: 28, height: 28, minWidth: 28 }}
            onClick={() => {
              if (suppressClickRef.current) return;
              haptic('light');
              onToggleFullscreen();
            }}
            aria-label={fullscreen ? t('Exit fullscreen') : t('Fullscreen')}
            title={fullscreen ? t('Exit fullscreen') : t('Fullscreen')}
          >
            <Icon name={fullscreen ? 'screen-normal' : 'screen-full'} size={14} />
          </button>
        )}
        <button
          type="button"
          className="ms-browser-icon-btn ms-browser-touch"
          style={{ width: 28, height: 28, minWidth: 28 }}
          onClick={() => {
            if (suppressClickRef.current) return;
            haptic('light');
            onCloseBrowser();
          }}
          aria-label={t('Close browser')}
          title={t('Close browser')}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
    </div>
  );
};
