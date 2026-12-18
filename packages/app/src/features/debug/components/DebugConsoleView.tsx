// src/features/debug/components/DebugConsoleView.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { debugPathsEqual, debugSessionManager, useDebugStore } from '@/core/debug';
import type { DapVariable, ReplEntry } from '@/core/debug';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useTabStore } from '@/store/tabStore';
import { t, useLocale } from '@/core/l10n';

const ReplObjectTree: React.FC<{ sessionId: string; variablesReference: number; label: string }> = ({
  sessionId,
  variablesReference,
  label,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<DapVariable[]>([]);

  const toggle = async () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    const vars = await debugSessionManager.fetchVariables(sessionId, variablesReference);
    setChildren(vars);
  };

  return (
    <div>
      <div
        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}
        onClick={() => void toggle()}
      >
        <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={12} />
        <span>{label}</span>
      </div>
      {expanded && (
        <div style={{ paddingLeft: 16 }}>
          {children.map((c, idx) => (
            <div key={`${c.name}-${idx}`}>
              <span className="ms-debug-var-name">{c.name}</span>
              <span style={{ color: 'var(--ms-text-faded)' }}>: </span>
              <span>{c.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const DebugConsoleView: React.FC = () => {
  useLocale();
  const entries = useDebugStore((s) => s.replEntries);
  const filter = useDebugStore((s) => s.replFilter);
  const setReplFilter = useDebugStore((s) => s.setReplFilter);
  const activeSessionId = useDebugStore((s) => s.activeSessionId);
  const [input, setInput] = useState('');
  const logRef = useRef<HTMLDivElement>(null);

  const filteredEntries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.text.toLowerCase().includes(q));
  }, [entries, filter]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [filteredEntries.length]);

  const submit = async () => {
    const expr = input.trim();
    if (!expr) return;
    setInput('');
    await debugSessionManager.evaluateRepl(expr);
  };

  const openSourceLocation = (entry: ReplEntry) => {
    const filePath = entry.source?.path;
    if (!filePath) return;
    const title = entry.source?.name || filePath.split('/').pop() || filePath;
    const tabStore = useTabStore.getState();
    const existing = tabStore.tabs.find(
      (tab) =>
        tab.id === filePath ||
        tab.id === `code-${filePath}` ||
        debugPathsEqual(tab.filePath, filePath),
    );
    tabStore.addTab({
      id: existing?.id ?? filePath,
      type: 'code',
      title: existing?.title ?? title,
      filePath: existing?.filePath ?? filePath,
    });
    if (entry.line && entry.line > 0) {
      setTimeout(() => {
        const ed = (window as any).__monoEditor;
        ed?.revealLineInCenter?.(entry.line);
        ed?.setPosition?.({ lineNumber: entry.line, column: entry.column ?? 1 });
      }, 80);
    }
  };

  return (
    <div className="ms-debug-console">
      <div className="ms-debug-console-toolbar">
        <input
          className="ms-debug-console-filter"
          placeholder={t('Filter debug console output…')}
          value={filter}
          onChange={(e) => setReplFilter(e.target.value)}
        />
        <button
          type="button"
          className="ms-debug-icon-btn"
          title={t('Clear Console')}
          onClick={() => debugSessionManager.repl.clear()}
        >
          <Icon name="clear-all" size={14} />
        </button>
      </div>

      <div ref={logRef} className="ms-debug-console-log">
        {filteredEntries.length === 0 ? (
          <div className="ms-debug-empty">
            {activeSessionId
              ? t('Debug Console ready. Evaluate expressions below.')
              : t('Start a debug session to evaluate expressions in the Debug Console.')}
          </div>
        ) : (
          filteredEntries.map((entry) => (
            <div key={entry.id} className={`ms-debug-console-entry is-${entry.kind}`}>
              <div>
                {entry.kind === 'input' ? (
                  <span style={{ opacity: 0.7, marginRight: 6 }}>&gt;</span>
                ) : null}
                {entry.variablesReference && entry.variablesReference > 0 && entry.sessionId ? (
                  <ReplObjectTree
                    sessionId={entry.sessionId}
                    variablesReference={entry.variablesReference}
                    label={entry.text || 'Object'}
                  />
                ) : (
                  <span>{entry.text}</span>
                )}
                {entry.source?.path ? (
                  <span
                    className="ms-debug-console-source-link"
                    onClick={() => openSourceLocation(entry)}
                  >
                    {(entry.source.name || entry.source.path.split('/').pop()) ?? ''}
                    {entry.line ? `:${entry.line}` : ''}
                  </span>
                ) : null}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="ms-debug-console-prompt">
        <Icon name="chevron-right" size={14} color="var(--ms-accent)" />
        <input
          className="ms-debug-console-input"
          placeholder={
            activeSessionId
              ? t('Evaluate expression…')
              : t('Start debugging to evaluate expressions')
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void submit();
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              const prev = debugSessionManager.repl.historyUp(input);
              setInput(prev);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              const next = debugSessionManager.repl.historyDown();
              setInput(next);
            }
          }}
        />
        <button
          type="button"
          className="ms-debug-icon-btn"
          title={t('Evaluate')}
          disabled={!input.trim()}
          onClick={() => void submit()}
        >
          <Icon name="play" size={13} />
        </button>
      </div>
    </div>
  );
};
