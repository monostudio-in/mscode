// src/features/browser/components/BrowserTabStrip.tsx

import React from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t } from '@/core/l10n';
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
}) => {
  return (
    <div className="ms-browser-tabstrip" role="tablist" aria-label={t('Browser tabs')}>
      <div className="ms-browser-tabs-scroll">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              className={`ms-browser-tab ms-touch-item ${active ? 'is-active' : ''}`}
              onClick={() => onSelectTab(tab.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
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
                className="ms-browser-tab-close"
                aria-label={t('Close tab')}
                onClick={(e) => {
                  e.stopPropagation();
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
          className="ms-browser-icon-btn ms-touch-item"
          style={{ width: 28, height: 28, minWidth: 28 }}
          onClick={onNewTab}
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
            className={`ms-browser-icon-btn ms-touch-item ${fullscreen ? 'is-active' : ''}`}
            style={{ width: 28, height: 28, minWidth: 28 }}
            onClick={onToggleFullscreen}
            aria-label={fullscreen ? t('Exit fullscreen') : t('Fullscreen')}
            title={fullscreen ? t('Exit fullscreen') : t('Fullscreen')}
          >
            <Icon name={fullscreen ? 'screen-normal' : 'screen-full'} size={14} />
          </button>
        )}
        <button
          type="button"
          className="ms-browser-icon-btn ms-touch-item"
          style={{ width: 28, height: 28, minWidth: 28 }}
          onClick={onCloseBrowser}
          aria-label={t('Close browser')}
          title={t('Close browser')}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
    </div>
  );
};
