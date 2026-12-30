// src/features/browser/components/BrowserInternalPages.tsx

import React, { useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import type {
  BrowserBookmark,
  BrowserErrorAction,
  BrowserErrorInfo,
  BrowserHistoryEntry,
  BrowserHomeWidget,
} from '../types';

interface InternalPageProps {
  url: string;
  errorPage?: BrowserErrorInfo;
  bookmarks: BrowserBookmark[];
  history: BrowserHistoryEntry[];
  errorActions: BrowserErrorAction[];
  homeWidgets: BrowserHomeWidget[];
  onNavigate: (url: string) => void;
  onReload: () => void;
  onOpenExternal: (url: string) => void;
  onRemoveBookmark: (id: string) => void;
  onRemoveHistory: (id: string) => void;
  onClearHistory: () => void;
}

export const BrowserInternalPages: React.FC<InternalPageProps> = ({
  url,
  errorPage,
  bookmarks,
  history,
  errorActions,
  homeWidgets,
  onNavigate,
  onReload,
  onOpenExternal,
  onRemoveBookmark,
  onRemoveHistory,
  onClearHistory,
}) => {
  useLocale();
  const [quickInput, setQuickInput] = useState('');
  const [filterQuery, setFilterQuery] = useState('');
  const [showErrorDetails, setShowErrorDetails] = useState(false);

  if (errorPage || url.startsWith('mono://error')) {
    const info: BrowserErrorInfo = errorPage ?? {
      code: 'LOAD_ERROR',
      title: t('Unable to load page'),
      description: t('The requested address could not be displayed inside Mono Browser.'),
      url,
    };
    const matchingActions = errorActions.filter((action) => {
      const target = `${info.code} ${info.description} ${info.url}`;
      if (action.match instanceof RegExp) return action.match.test(target);
      return target.toLowerCase().includes(String(action.match).toLowerCase());
    });

    return (
      <div className="ms-browser-internal">
        <div className="ms-browser-internal-inner" style={{ paddingTop: 32 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Icon name="warning" size={32} color="var(--ms-error)" />
            <div>
              <h2 style={{ margin: 0, fontSize: 18, color: 'var(--ms-text-bright)' }}>{info.title}</h2>
              <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--ms-text-faded)' }}>{info.description}</p>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className="ms-browser-accent-btn" onClick={onReload}>
              <Icon name="refresh" size={14} />
              <span>{t('Reload')}</span>
            </button>
            <button type="button" className="ms-browser-secondary-btn" onClick={() => onOpenExternal(info.url)}>
              <Icon name="link-external" size={14} />
              <span>{t('Open externally')}</span>
            </button>
            {matchingActions.map((act) => (
              <button
                key={act.id}
                type="button"
                className="ms-browser-secondary-btn"
                onClick={() => void commands.executeCommand(act.command, ...(act.args || []))}
              >
                <Icon name="play" size={14} />
                <span>{act.label}</span>
              </button>
            ))}
          </div>

          <div>
            <button
              type="button"
              className="ms-browser-secondary-btn"
              onClick={() => setShowErrorDetails((v) => !v)}
            >
              <span>{showErrorDetails ? t('Hide details') : t('Show details')}</span>
            </button>
            {showErrorDetails && (
              <pre
                style={{
                  marginTop: 10,
                  padding: 12,
                  borderRadius: 2,
                  background: 'var(--ms-bg-surface)',
                  border: '1px solid var(--ms-border-dark)',
                  fontSize: 12,
                  overflowX: 'auto',
                  color: 'var(--ms-text-faded)',
                }}
              >
                {`Code: ${info.code}\nURL: ${info.url}`}
              </pre>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (url === 'mono://history') {
    const q = filterQuery.trim().toLowerCase();
    const filtered = history.filter(
      (h) => !q || h.title.toLowerCase().includes(q) || h.url.toLowerCase().includes(q),
    );
    return (
      <div className="ms-browser-internal">
        <div className="ms-browser-internal-inner">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <h2 style={{ margin: 0, fontSize: 17, color: 'var(--ms-text-bright)' }}>{t('Browsing History')}</h2>
            {history.length > 0 && (
              <button type="button" className="ms-browser-secondary-btn" onClick={onClearHistory}>
                <Icon name="trash" size={14} />
                <span>{t('Clear history')}</span>
              </button>
            )}
          </div>
          <input
            type="text"
            className="ms-browser-find-input"
            style={{ height: 34 }}
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder={t('Search history…')}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {filtered.map((item) => (
              <div
                key={item.id}
                className="ms-browser-list-row ms-touch-item"
                onClick={() => onNavigate(item.url)}
              >
                <Icon name="globe" size={15} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, color: 'var(--ms-text-bright)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.title}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ms-text-faded)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.url}
                  </div>
                </div>
                <button
                  type="button"
                  className="ms-browser-icon-btn"
                  style={{ width: 26, height: 26, minWidth: 26 }}
                  aria-label={t('Delete history entry')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveHistory(item.id);
                  }}
                >
                  <Icon name="close" size={13} />
                </button>
              </div>
            ))}
            {filtered.length === 0 && (
              <div style={{ color: 'var(--ms-text-faded)', fontSize: 13 }}>{t('No matching history entries.')}</div>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (url === 'mono://bookmarks') {
    const q = filterQuery.trim().toLowerCase();
    const filtered = bookmarks.filter(
      (b) => !q || b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q),
    );
    return (
      <div className="ms-browser-internal">
        <div className="ms-browser-internal-inner">
          <h2 style={{ margin: 0, fontSize: 17, color: 'var(--ms-text-bright)' }}>{t('Bookmarks')}</h2>
          <input
            type="text"
            className="ms-browser-find-input"
            style={{ height: 34 }}
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder={t('Search bookmarks…')}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {filtered.map((bm) => (
              <div
                key={bm.id}
                className="ms-browser-list-row ms-touch-item"
                onClick={() => onNavigate(bm.url)}
              >
                <Icon name="star-full" size={15} color="var(--ms-accent)" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, color: 'var(--ms-text-bright)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {bm.title}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ms-text-faded)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {bm.url}
                  </div>
                </div>
                <button
                  type="button"
                  className="ms-browser-icon-btn"
                  style={{ width: 26, height: 26, minWidth: 26 }}
                  aria-label={t('Remove bookmark')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveBookmark(bm.id);
                  }}
                >
                  <Icon name="trash" size={13} />
                </button>
              </div>
            ))}
            {filtered.length === 0 && (
              <div style={{ color: 'var(--ms-text-faded)', fontSize: 13 }}>{t('No bookmarks yet.')}</div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Default: mono://newtab speed-dial
  return (
    <div className="ms-browser-internal">
      <div className="ms-browser-internal-inner">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Icon name="globe" size={24} color="var(--ms-accent)" />
          <h2 style={{ margin: 0, fontSize: 19, color: 'var(--ms-text-bright)' }}>{t('Mono Browser')}</h2>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (quickInput.trim()) onNavigate(quickInput.trim());
          }}
          style={{ display: 'flex', gap: 8 }}
        >
          <input
            type="text"
            className="ms-browser-find-input"
            style={{ height: 38, fontSize: 14 }}
            value={quickInput}
            onChange={(e) => setQuickInput(e.target.value)}
            placeholder={t('Enter URL (e.g. localhost:8080) or search…')}
          />
          <button type="submit" className="ms-browser-accent-btn">
            {t('Go')}
          </button>
        </form>

        <div>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--ms-text-faded)', marginBottom: 8 }}>
            {t('Quick Local Servers')}
          </div>
          <div className="ms-browser-speed-grid">
            {[
              { label: 'Apache / LAMP', url: 'http://127.0.0.1:8080/' },
              { label: 'Live Server', url: 'http://127.0.0.1:5500/' },
              { label: 'Dev Server :3000', url: 'http://localhost:3000/' },
              { label: 'Vite :5173', url: 'http://localhost:5173/' },
            ].map((item) => (
              <button
                key={item.url}
                type="button"
                className="ms-browser-tile ms-touch-item"
                onClick={() => onNavigate(item.url)}
              >
                <Icon name="server" size={16} color="var(--ms-accent)" />
                <strong style={{ fontSize: 13, color: 'var(--ms-text-bright)' }}>{item.label}</strong>
                <span style={{ fontSize: 11, color: 'var(--ms-text-faded)' }}>{item.url}</span>
              </button>
            ))}
            {homeWidgets.map((w) => (
              <button
                key={w.id}
                type="button"
                className="ms-browser-tile ms-touch-item"
                onClick={() => {
                  if (w.url) onNavigate(w.url);
                  else if (w.command) void commands.executeCommand(w.command);
                }}
              >
                <Icon name={w.icon || 'globe'} size={16} color="var(--ms-accent)" />
                <strong style={{ fontSize: 13, color: 'var(--ms-text-bright)' }}>{w.label}</strong>
                {w.description && <span style={{ fontSize: 11, color: 'var(--ms-text-faded)' }}>{w.description}</span>}
              </button>
            ))}
          </div>
        </div>

        {bookmarks.length > 0 && (
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--ms-text-faded)', marginBottom: 8 }}>
              {t('Bookmarks')}
            </div>
            <div className="ms-browser-speed-grid">
              {bookmarks.slice(0, 8).map((bm) => (
                <button
                  key={bm.id}
                  type="button"
                  className="ms-browser-tile ms-touch-item"
                  onClick={() => onNavigate(bm.url)}
                >
                  <Icon name="star-full" size={14} color="var(--ms-accent)" />
                  <span style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {bm.title}
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--ms-text-faded)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {bm.url}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {history.length > 0 && (
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--ms-text-faded)', marginBottom: 8 }}>
              {t('Recently Visited')}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {history.slice(0, 6).map((h) => (
                <div key={h.id} className="ms-browser-list-row ms-touch-item" onClick={() => onNavigate(h.url)}>
                  <Icon name="history" size={14} />
                  <span style={{ fontSize: 13, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {h.title}
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--ms-text-faded)', maxWidth: '45%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {h.url}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
