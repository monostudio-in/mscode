// src/features/browser/components/BrowserDevTools.tsx

import React, { useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Select } from '@/ui/components/Select/Select';
import { t, useLocale } from '@/core/l10n';
import type {
  BrowserConsoleEntry,
  BrowserDevToolsPanel,
  BrowserDomNode,
  BrowserNetworkEntry,
} from '../types';

interface BrowserDevToolsProps {
  open: boolean;
  height: number;
  activePanel: BrowserDevToolsPanel;
  consoleEntries: BrowserConsoleEntry[];
  networkEntries: BrowserNetworkEntry[];
  domTree: BrowserDomNode | null;
  onSelectPanel: (panel: BrowserDevToolsPanel) => void;
  onClearConsole: () => void;
  onClearNetwork: () => void;
  onRefreshDom: () => void;
  onEval: (code: string) => void;
  onClose: () => void;
}

const DomTreeView: React.FC<{ node: BrowserDomNode; depth?: number }> = ({ node, depth = 0 }) => (
  <div style={{ paddingLeft: depth * 12, lineHeight: 1.5 }}>
    <span style={{ color: 'var(--ms-accent)' }}>&lt;{node.tag}</span>
    {node.id && <span style={{ color: 'var(--ms-text-bright)' }}> id=&quot;{node.id}&quot;</span>}
    {node.classes && node.classes.length > 0 && (
      <span style={{ color: 'var(--ms-text-faded)' }}> class=&quot;{node.classes.join(' ')}&quot;</span>
    )}
    <span style={{ color: 'var(--ms-accent)' }}>&gt;</span>
    {node.text && <span style={{ color: 'var(--ms-text-main)', marginLeft: 4 }}>{node.text}</span>}
    {node.children?.map((child, idx) => (
      <DomTreeView key={`${child.tag}-${idx}`} node={child} depth={depth + 1} />
    ))}
  </div>
);

export const BrowserDevTools: React.FC<BrowserDevToolsProps> = ({
  open,
  height,
  activePanel,
  consoleEntries,
  networkEntries,
  domTree,
  onSelectPanel,
  onClearConsole,
  onClearNetwork,
  onRefreshDom,
  onEval,
  onClose,
}) => {
  useLocale();
  const [consoleFilter, setConsoleFilter] = useState<'all' | 'error' | 'warn'>('all');
  const [replInput, setReplInput] = useState('');

  if (!open) return null;

  const filteredConsole = consoleEntries.filter(
    (entry) => consoleFilter === 'all' || entry.level === consoleFilter,
  );

  return (
    <div className="ms-browser-devtools" style={{ height }} role="region" aria-label={t('Developer tools')}>
      <div className="ms-browser-devtools-header">
        <button
          type="button"
          className={`ms-browser-devtools-tab ${activePanel === 'console' ? 'is-active' : ''}`}
          onClick={() => onSelectPanel('console')}
        >
          {t('Console')} ({consoleEntries.length})
        </button>
        <button
          type="button"
          className={`ms-browser-devtools-tab ${activePanel === 'elements' ? 'is-active' : ''}`}
          onClick={() => {
            onSelectPanel('elements');
            onRefreshDom();
          }}
        >
          {t('Elements')}
        </button>
        <button
          type="button"
          className={`ms-browser-devtools-tab ${activePanel === 'network' ? 'is-active' : ''}`}
          onClick={() => onSelectPanel('network')}
        >
          {t('Network')} ({networkEntries.length})
        </button>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
          {activePanel === 'console' && (
            <>
              <Select
                compact
                portal
                ariaLabel={t('Filter console')}
                value={consoleFilter}
                onChange={(val) => setConsoleFilter(val as 'all' | 'error' | 'warn')}
                options={[
                  { value: 'all', label: t('All') },
                  { value: 'warn', label: t('Warnings') },
                  { value: 'error', label: t('Errors') },
                ]}
                style={{ minWidth: '88px' }}
              />
              <button
                type="button"
                className="ms-browser-icon-btn"
                style={{ width: 24, height: 24, minWidth: 24 }}
                onClick={onClearConsole}
                title={t('Clear console')}
                aria-label={t('Clear console')}
              >
                <Icon name="clear-all" size={13} />
              </button>
            </>
          )}
          {activePanel === 'elements' && (
            <button
              type="button"
              className="ms-browser-icon-btn"
              style={{ width: 24, height: 24, minWidth: 24 }}
              onClick={onRefreshDom}
              title={t('Refresh DOM')}
              aria-label={t('Refresh DOM')}
            >
              <Icon name="refresh" size={13} />
            </button>
          )}
          {activePanel === 'network' && (
            <button
              type="button"
              className="ms-browser-icon-btn"
              style={{ width: 24, height: 24, minWidth: 24 }}
              onClick={onClearNetwork}
              title={t('Clear network')}
              aria-label={t('Clear network')}
            >
              <Icon name="clear-all" size={13} />
            </button>
          )}
          <button
            type="button"
            className="ms-browser-icon-btn"
            style={{ width: 24, height: 24, minWidth: 24 }}
            onClick={onClose}
            title={t('Close DevTools')}
            aria-label={t('Close DevTools')}
          >
            <Icon name="close" size={13} />
          </button>
        </div>
      </div>

      <div className="ms-browser-devtools-body">
        {activePanel === 'console' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {filteredConsole.map((entry) => (
              <div
                key={entry.id}
                style={{
                  padding: '3px 6px',
                  borderBottom: '1px solid var(--ms-border-dark)',
                  color:
                    entry.level === 'error'
                      ? 'var(--ms-error)'
                      : entry.level === 'warn'
                        ? 'var(--ms-warning, #cca700)'
                        : 'var(--ms-text-main)',
                  wordBreak: 'break-word',
                }}
              >
                <span style={{ opacity: 0.55, marginRight: 6 }}>
                  [{new Date(entry.timestamp).toLocaleTimeString()}]
                </span>
                <span>{entry.args.join(' ')}</span>
                {entry.source && <span style={{ opacity: 0.6, marginLeft: 8 }}>{entry.source}</span>}
              </div>
            ))}
            {filteredConsole.length === 0 && (
              <div style={{ color: 'var(--ms-text-faded)', padding: '6px 4px' }}>
                {t('No console messages yet.')}
              </div>
            )}
          </div>
        )}

        {activePanel === 'elements' && (
          <div>
            {domTree ? (
              <DomTreeView node={domTree} />
            ) : (
              <div style={{ color: 'var(--ms-text-faded)', padding: '6px 4px' }}>
                {t('DOM inspection is available for local files and same-origin pages.')}
              </div>
            )}
          </div>
        )}

        {activePanel === 'network' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {networkEntries.map((req) => (
              <div
                key={req.id}
                style={{
                  display: 'flex',
                  gap: 8,
                  padding: '3px 6px',
                  borderBottom: '1px solid var(--ms-border-dark)',
                  alignItems: 'center',
                }}
              >
                <span style={{ fontWeight: 600, minWidth: 42 }}>{req.method}</span>
                <span
                  style={{
                    minWidth: 34,
                    color: req.status >= 400 || req.status === 0 ? 'var(--ms-error)' : 'var(--ms-accent)',
                  }}
                >
                  {req.status || 'ERR'}
                </span>
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {req.url}
                </span>
                <span style={{ color: 'var(--ms-text-faded)' }}>{req.durationMs}ms</span>
              </div>
            ))}
            {networkEntries.length === 0 && (
              <div style={{ color: 'var(--ms-text-faded)', padding: '6px 4px' }}>
                {t('No network requests captured yet.')}
              </div>
            )}
          </div>
        )}
      </div>

      {activePanel === 'console' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!replInput.trim()) return;
            onEval(replInput);
            setReplInput('');
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 8px',
            borderTop: '1px solid var(--ms-border-dark)',
            background: 'var(--ms-bg-surface)',
          }}
        >
          <span style={{ color: 'var(--ms-accent)', fontFamily: 'monospace' }}>&gt;</span>
          <input
            type="text"
            className="ms-browser-address-input"
            style={{ fontSize: 12, fontFamily: 'var(--ms-editor-font-family, monospace)' }}
            value={replInput}
            onChange={(e) => setReplInput(e.target.value)}
            placeholder={t('Evaluate JavaScript in page…')}
          />
        </form>
      )}
    </div>
  );
};
