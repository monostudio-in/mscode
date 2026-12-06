// src/features/browser/components/BrowserToolbar.tsx

import React, { useRef, useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t } from '@/core/l10n';
import type { BrowserTab } from '../types';
import { getSecurityBadgeState } from '../utils/urlUtils';

interface BrowserToolbarProps {
  tab: BrowserTab;
  isBookmarked: boolean;
  devtoolsOpen: boolean;
  compact: boolean;
  showProgressBar: boolean;
  showSecurityIcon: boolean;
  showBookmarkStar: boolean;
  showHomeBtn: boolean;
  showDeviceBtn: boolean;
  showInspectBtn: boolean;
  addressInputRef?: React.RefObject<HTMLInputElement | null>;
  onGoBack: () => void;
  onGoForward: () => void;
  onReloadOrStop: () => void;
  onHome: () => void;
  onSubmitUrl: (raw: string) => void;
  onToggleBookmark: () => void;
  onToggleDeviceMode: () => void;
  onToggleDevtools: () => void;
  onOpenMenu: () => void;
}

export const BrowserToolbar: React.FC<BrowserToolbarProps> = ({
  tab,
  isBookmarked,
  devtoolsOpen,
  compact,
  showProgressBar,
  showSecurityIcon,
  showBookmarkStar,
  showHomeBtn,
  showDeviceBtn,
  showInspectBtn,
  addressInputRef,
  onGoBack,
  onGoForward,
  onReloadOrStop,
  onHome,
  onSubmitUrl,
  onToggleBookmark,
  onToggleDeviceMode,
  onToggleDevtools,
  onOpenMenu,
}) => {
  const [draft, setDraft] = useState(tab.url);
  const [prevKey, setPrevKey] = useState(`${tab.id}\0${tab.url}`);
  const [siteInfoOpen, setSiteInfoOpen] = useState(false);
  const localRef = useRef<HTMLInputElement | null>(null);
  const inputRef = addressInputRef || localRef;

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

  return (
    <div className={`ms-browser-toolbar ${compact ? 'is-compact' : ''}`}>
      <button
        type="button"
        className="ms-browser-icon-btn ms-touch-item"
        disabled={!tab.canGoBack}
        onClick={onGoBack}
        aria-label={t('Back')}
        title={t('Back')}
      >
        <Icon name="chevron-left" size={18} />
      </button>

      <button
        type="button"
        className="ms-browser-icon-btn ms-touch-item"
        disabled={!tab.canGoForward}
        onClick={onGoForward}
        aria-label={t('Forward')}
        title={t('Forward')}
      >
        <Icon name="chevron-right" size={18} />
      </button>

      <button
        type="button"
        className="ms-browser-icon-btn ms-touch-item"
        onClick={onReloadOrStop}
        aria-label={tab.loading ? t('Stop loading') : t('Reload')}
        title={tab.loading ? t('Stop loading') : t('Reload')}
      >
        <Icon name={tab.loading ? 'close' : 'refresh'} size={16} />
      </button>

      {showHomeBtn && (
        <button
          type="button"
          className="ms-browser-icon-btn ms-touch-item"
          onClick={onHome}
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
          onSubmitUrl(draft);
          inputRef.current?.blur();
        }}
      >
        {showSecurityIcon && (
          <button
            type="button"
            className="ms-browser-icon-btn"
            style={{ width: 26, height: 26, minWidth: 26 }}
            onClick={() => setSiteInfoOpen((v) => !v)}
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
            className={`ms-browser-icon-btn ${isBookmarked ? 'is-active' : ''}`}
            style={{ width: 26, height: 26, minWidth: 26 }}
            onClick={onToggleBookmark}
            aria-label={isBookmarked ? t('Remove bookmark') : t('Bookmark this page')}
            title={isBookmarked ? t('Remove bookmark') : t('Bookmark this page')}
          >
            <Icon name={isBookmarked ? 'star-full' : 'star-empty'} size={14} />
          </button>
        )}
      </form>

      {showInspectBtn && (
        <button
          type="button"
          className={`ms-browser-icon-btn ms-touch-item ${devtoolsOpen ? 'is-active' : ''}`}
          onClick={onToggleDevtools}
          aria-label={t('Developer tools')}
          title={t('Developer tools')}
        >
          <Icon name="inspect" size={16} />
        </button>
      )}

      {showDeviceBtn && (
        <button
          type="button"
          className={`ms-browser-icon-btn ms-touch-item ${tab.deviceMode.enabled ? 'is-active' : ''}`}
          onClick={onToggleDeviceMode}
          aria-label={t('Device mode')}
          title={t('Device mode')}
        >
          <Icon name="device-mobile" size={16} />
        </button>
      )}

      <button
        type="button"
        className="ms-browser-icon-btn ms-touch-item"
        onClick={onOpenMenu}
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
              className="ms-browser-icon-btn"
              style={{ width: 22, height: 22, minWidth: 22 }}
              onClick={() => setSiteInfoOpen(false)}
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
            {t('Zoom')}: {tab.zoom}%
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
