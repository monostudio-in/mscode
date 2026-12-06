// src/features/browser/components/BrowserMenu.tsx

import React, { useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t } from '@/core/l10n';
import type { BrowserBookmark, BrowserHistoryEntry, BrowserTab } from '../types';

type MenuSubView = 'main' | 'more' | 'history' | 'bookmarks' | 'opacity';

interface BrowserMenuProps {
  open: boolean;
  tab: BrowserTab;
  history: BrowserHistoryEntry[];
  bookmarks: BrowserBookmark[];
  pinchZoom: boolean;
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
  const [subView, setSubView] = useState<MenuSubView>('main');

  if (!open) return null;

  const isPhonePortrait =
    typeof window !== 'undefined' && window.innerWidth < 680 && window.innerHeight > window.innerWidth;
  const useSheet = menuStyle === 'sheet' || (menuStyle === 'auto' && isPhonePortrait);

  const closeAndReset = () => {
    setSubView('main');
    onClose();
  };

  const runAndClose = (fn: () => void) => {
    fn();
    closeAndReset();
  };

  const renderBackHeader = (title: string) => (
    <>
      <button
        type="button"
        className="ms-browser-menu-row ms-touch-item"
        onClick={() => setSubView('main')}
        style={{ fontWeight: 600 }}
      >
        <Icon name="chevron-left" size={16} />
        <span className="ms-browser-menu-row-label">{title}</span>
      </button>
      <div className="ms-browser-menu-sep" />
    </>
  );

  return (
    <>
      <div className="ms-browser-menu-backdrop" onClick={closeAndReset} />
      <div
        className={useSheet ? 'ms-browser-menu-sheet' : 'ms-browser-menu-dropdown'}
        role="menu"
        aria-label={t('Browser menu')}
      >
        {useSheet && <div className="ms-browser-sheet-handle" />}

        {subView === 'main' && (
          <>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onNewTab)}>
              <Icon name="add" size={16} />
              <span className="ms-browser-menu-row-label">{t('New tab')}</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onDuplicateTab)}>
              <Icon name="files" size={16} />
              <span className="ms-browser-menu-row-label">{t('Duplicate tab')}</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => setSubView('history')}>
              <Icon name="history" size={16} />
              <span className="ms-browser-menu-row-label">{t('History')}</span>
              <Icon name="chevron-right" size={14} />
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => setSubView('bookmarks')}>
              <Icon name="star-empty" size={16} />
              <span className="ms-browser-menu-row-label">{t('Bookmarks')}</span>
              <Icon name="chevron-right" size={14} />
            </button>

            <div className="ms-browser-menu-sep" />

            <div className="ms-browser-menu-zoom-row">
              <Icon name="zoom-in" size={16} />
              <span>{t('Zoom')}</span>
              <div className="ms-browser-zoom-controls">
                <button type="button" className="ms-browser-zoom-btn" onClick={onZoomOut} aria-label={t('Zoom out')}>
                  −
                </button>
                <button type="button" className="ms-browser-zoom-btn" onClick={onZoomReset} aria-label={t('Reset zoom')}>
                  {tab.zoom}%
                </button>
                <button type="button" className="ms-browser-zoom-btn" onClick={onZoomIn} aria-label={t('Zoom in')}>
                  +
                </button>
                <button
                  type="button"
                  className="ms-browser-zoom-btn"
                  onClick={() => runAndClose(onToggleFullscreen)}
                  aria-label={t('Fullscreen')}
                >
                  <Icon name={fullscreen ? 'screen-normal' : 'screen-full'} size={13} />
                </button>
              </div>
            </div>

            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={onTogglePinchZoom}>
              <Icon name="zoom-in" size={16} />
              <span className="ms-browser-menu-row-label">{t('Pinch to zoom')}</span>
              <Icon name={pinchZoom ? 'check' : 'circle-large-outline'} size={14} />
            </button>

            <div className="ms-browser-menu-sep" />

            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onPrint)}>
              <Icon name="file" size={16} />
              <span className="ms-browser-menu-row-label">{t('Print…')}</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onOpenFind)}>
              <Icon name="search" size={16} />
              <span className="ms-browser-menu-row-label">{t('Find…')}</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onToggleDevtools)}>
              <Icon name="inspect" size={16} />
              <span className="ms-browser-menu-row-label">{t('Developer tools')}</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => setSubView('more')}>
              <Icon name="tools" size={16} />
              <span className="ms-browser-menu-row-label">{t('More tools')}</span>
              <Icon name="chevron-right" size={14} />
            </button>

            <div className="ms-browser-menu-sep" />

            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => setSubView('opacity')}>
              <Icon name="eye" size={16} />
              <span className="ms-browser-menu-row-label">{t('Opacity…')}</span>
              <span style={{ fontSize: 11, color: 'var(--ms-text-faded)' }}>{Math.round(overlayOpacity * 100)}%</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onToggleOverlay)}>
              <Icon name="layers" size={16} />
              <span className="ms-browser-menu-row-label">
                {overlayOpen ? t('Dock back to tab') : t('Preview as overlay')}
              </span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onOpenSettings)}>
              <Icon name="settings" size={16} />
              <span className="ms-browser-menu-row-label">{t('Settings')}</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onExitBrowser)}>
              <Icon name="close" size={16} />
              <span className="ms-browser-menu-row-label">{t('Exit')}</span>
            </button>
          </>
        )}

        {subView === 'more' && (
          <>
            {renderBackHeader(t('More tools'))}
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onToggleDeviceMode)}>
              <Icon name="device-mobile" size={16} />
              <span className="ms-browser-menu-row-label">{t('Device mode (responsive)')}</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onViewSource)}>
              <Icon name="code" size={16} />
              <span className="ms-browser-menu-row-label">{t('View page source')}</span>
            </button>
            <div className="ms-browser-menu-sep" />
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={onZoomIn}>
              <Icon name="zoom-in" size={16} />
              <span className="ms-browser-menu-row-label">{t('Zoom in')}</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={onZoomOut}>
              <Icon name="zoom-out" size={16} />
              <span className="ms-browser-menu-row-label">{t('Zoom out')}</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={onZoomReset}>
              <Icon name="refresh" size={16} />
              <span className="ms-browser-menu-row-label">{t('Reset zoom')}</span>
            </button>
            <div className="ms-browser-menu-sep" />
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onOpenServerRoot)}>
              <Icon name="server" size={16} />
              <span className="ms-browser-menu-row-label">{t('Open server root')}</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onCopyUrl)}>
              <Icon name="copy" size={16} />
              <span className="ms-browser-menu-row-label">{t('Copy current URL')}</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onOpenExternal)}>
              <Icon name="link-external" size={16} />
              <span className="ms-browser-menu-row-label">{t('Open in external browser')}</span>
            </button>
            <div className="ms-browser-menu-sep" />
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onCloseOtherTabs)}>
              <Icon name="clear-all" size={16} />
              <span className="ms-browser-menu-row-label">{t('Close other tabs')}</span>
            </button>
            <button type="button" className="ms-browser-menu-row ms-touch-item" onClick={() => runAndClose(onCloseCurrentTab)}>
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
              className="ms-browser-menu-row ms-touch-item"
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
                className="ms-browser-menu-row ms-touch-item"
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
              className="ms-browser-menu-row ms-touch-item"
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
                className="ms-browser-menu-row ms-touch-item"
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
                  className="ms-browser-accent-btn"
                  onClick={() => runAndClose(onToggleOverlay)}
                >
                  <Icon name="layers" size={14} />
                  <span>{t('Preview as overlay')}</span>
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
};
