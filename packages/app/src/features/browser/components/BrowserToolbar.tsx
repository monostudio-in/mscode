// src/features/browser/components/BrowserToolbar.tsx

import React, { useRef, useState } from 'react';
import { haptic } from '@monostudio/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import type { BrowserTab } from '../types';
import { getSecurityBadgeState } from '../utils/urlUtils';

interface BrowserToolbarProps {
  tab: BrowserTab;
  isBookmarked: boolean;
  fullscreen: boolean;
  isOverlay?: boolean;
  compact: boolean;
  showProgressBar: boolean;
  showSecurityIcon: boolean;
  showBookmarkStar: boolean;
  showHomeBtn: boolean;
  showDeviceBtn: boolean;
  addressInputRef?: React.RefObject<HTMLInputElement | null>;
  onGoBack: () => void;
  onGoForward: () => void;
  onReloadOrStop: () => void;
  onHome: () => void;
  onSubmitUrl: (raw: string) => void;
  onToggleBookmark: () => void;
  onToggleFullscreen: () => void;
  onToggleDeviceMode: () => void;
  onOpenMenu: () => void;
  onSwipeTopNav?: (show: boolean) => void;
}

export const BrowserToolbar: React.FC<BrowserToolbarProps> = ({
  tab,
  isBookmarked,
  fullscreen,
  isOverlay,
  compact,
  showProgressBar,
  showSecurityIcon,
  showBookmarkStar,
  showHomeBtn,
  showDeviceBtn,
  addressInputRef,
  onGoBack,
  onGoForward,
  onReloadOrStop,
  onHome,
  onSubmitUrl,
  onToggleBookmark,
  onToggleFullscreen,
  onToggleDeviceMode,
  onOpenMenu,
  onSwipeTopNav,
}) => {
  useLocale();
  const [draft, setDraft] = useState(tab.url);
  const [prevKey, setPrevKey] = useState(`${tab.id}\0${tab.url}`);
  const [siteInfoOpen, setSiteInfoOpen] = useState(false);
  const localRef = useRef<HTMLInputElement | null>(null);
  const inputRef = addressInputRef || localRef;
  const suppressClickRef = useRef(false);
  const swipeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    triggered: boolean;
  } | null>(null);

  const currentKey = `${tab.id}\0${tab.url}`;
  if (currentKey !== prevKey) {
    setPrevKey(currentKey);
    setDraft(tab.url);
  }

  const security = getSecurityBadgeState(tab.url);
  const securityLabel =
    security === 'local'
      ? t('Local origin (trusted)')
      : security === 'secure'
        ? t('Secure connection (HTTPS)')
        : security === 'internal'
          ? t('Mono Browser internal page')
          : t('Not secure (HTTP)');

  const securityIcon =
    security === 'secure'
      ? 'lock'
      : security === 'local'
        ? 'server'
        : security === 'internal'
          ? 'globe'
          : 'info';

  const triggerAction = (fn: () => void) => {
    if (suppressClickRef.current) return;
    haptic('light');
    fn();
  };

  const activeZoomDisplay = tab.deviceMode.enabled
    ? (tab.deviceMode.deviceZoom ?? 100)
    : tab.zoom;

  return (
    <div
      data-spotlight-id="browser-toolbar"
      className={`ms-browser-toolbar ${compact ? 'is-compact' : ''}`}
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
        if (Math.abs(dy) >= 18 && Math.abs(dy) > Math.abs(dx) * 1.15) {
          s.triggered = true;
          suppressClickRef.current = true;
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 260);
          haptic('selection');
          onSwipeTopNav?.(dy > 0);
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
      <button
        type="button"
        className="ms-browser-icon-btn ms-browser-touch"
        disabled={!tab.canGoBack}
        onClick={() => triggerAction(onGoBack)}
        aria-label={t('Back')}
        title={t('Back')}
      >
        <Icon name="chevron-left" size={18} />
      </button>

      <button
        type="button"
        className="ms-browser-icon-btn ms-browser-touch"
        disabled={!tab.canGoForward}
        onClick={() => triggerAction(onGoForward)}
        aria-label={t('Forward')}
        title={t('Forward')}
      >
        <Icon name="chevron-right" size={18} />
      </button>

      <button
        type="button"
        className="ms-browser-icon-btn ms-browser-touch"
        onClick={() => triggerAction(onReloadOrStop)}
        aria-label={tab.loading ? t('Stop loading') : t('Reload')}
        title={tab.loading ? t('Stop loading') : t('Reload')}
      >
        <Icon name={tab.loading ? 'close' : 'refresh'} size={16} />
      </button>

      {showHomeBtn && (
        <button
          type="button"
          className="ms-browser-icon-btn ms-browser-touch"
          onClick={() => triggerAction(onHome)}
          aria-label={t('Home')}
          title={t('Home')}
        >
          <Icon name="home" size={16} />
        </button>
      )}

      <form
        className="ms-browser-address-wrap"
        onSubmit={(e) => {
          e.preventDefault();
          haptic('light');
          onSubmitUrl(draft);
          inputRef.current?.blur();
        }}
      >
        {showSecurityIcon && (
          <button
            type="button"
            className="ms-browser-icon-btn ms-browser-touch"
            style={{ width: 26, height: 26, minWidth: 26 }}
            onClick={() => triggerAction(() => setSiteInfoOpen((v) => !v))}
            aria-label={t('Site information')}
            title={securityLabel}
          >
            <Icon
              name={securityIcon}
              size={14}
              color={security === 'insecure' ? 'var(--ms-error)' : undefined}
            />
          </button>
        )}

        <input
          ref={inputRef}
          type="text"
          className="ms-browser-address-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => {
            setSiteInfoOpen(false);
            e.currentTarget.select();
          }}
          placeholder={t('Search or enter address')}
          aria-label={t('Address bar')}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
        />

        {showBookmarkStar && (
          <button
            type="button"
            className={`ms-browser-icon-btn ms-browser-touch ${isBookmarked ? 'is-active' : ''}`}
            style={{ width: 26, height: 26, minWidth: 26 }}
            onClick={() => triggerAction(onToggleBookmark)}
            aria-label={isBookmarked ? t('Remove bookmark') : t('Bookmark this page')}
            title={isBookmarked ? t('Remove bookmark') : t('Bookmark this page')}
          >
            <Icon name={isBookmarked ? 'star-full' : 'star-empty'} size={14} />
          </button>
        )}
      </form>

      {!isOverlay && (
        <button
          type="button"
          className={`ms-browser-icon-btn ms-browser-touch ${fullscreen ? 'is-active' : ''}`}
          onClick={() => triggerAction(onToggleFullscreen)}
          aria-label={fullscreen ? t('Exit fullscreen') : t('Fullscreen')}
          title={fullscreen ? t('Exit fullscreen') : t('Fullscreen')}
        >
          <Icon name={fullscreen ? 'screen-normal' : 'screen-full'} size={16} />
        </button>
      )}

      {showDeviceBtn && (
        <button
          type="button"
          className={`ms-browser-icon-btn ms-browser-touch ${tab.deviceMode.enabled ? 'is-active' : ''}`}
          onClick={() => triggerAction(onToggleDeviceMode)}
          aria-label={t('Device mode')}
          title={t('Device mode')}
        >
          <Icon name="device-mobile" size={16} />
        </button>
      )}

      <button
        type="button"
        className="ms-browser-icon-btn ms-browser-touch"
        onClick={() => triggerAction(onOpenMenu)}
        aria-label={t('Browser menu')}
        title={t('Browser menu')}
      >
        <Icon name="ellipsis" size={18} />
      </button>

      {siteInfoOpen && (
        <div className="ms-browser-siteinfo-popover" role="dialog" aria-label={t('Site information')}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <strong style={{ color: 'var(--ms-text-bright)' }}>{securityLabel}</strong>
            <button
              type="button"
              className="ms-browser-icon-btn ms-browser-touch"
              style={{ width: 22, height: 22, minWidth: 22 }}
              onClick={() => triggerAction(() => setSiteInfoOpen(false))}
              aria-label={t('Close')}
            >
              <Icon name="close" size={12} />
            </button>
          </div>
          <div style={{ color: 'var(--ms-text-faded)', wordBreak: 'break-all' }}>{tab.url}</div>
          {tab.sourceFilePath && (
            <div style={{ color: 'var(--ms-text-muted)' }}>
              {t('Local file')}: {tab.sourceFilePath}
            </div>
          )}
          <div style={{ color: 'var(--ms-text-muted)' }}>
            {t('Zoom')}: {activeZoomDisplay}%
          </div>
        </div>
      )}

      {showProgressBar && tab.loading && (
        <div className="ms-browser-progress-track">
          <div
            className="ms-browser-progress-bar"
            style={{ width: `${Math.max(12, Math.min(96, tab.progress))}%` }}
          />
        </div>
      )}
    </div>
  );
};
