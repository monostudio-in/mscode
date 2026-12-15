// src/features/debug/components/WatchSection.tsx
import React, { useState } from 'react';
import { debugSessionManager, useDebugStore } from '@/core/debug';
import type { DapVariable, WatchExpressionItem } from '@/core/debug';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';

const WatchRow: React.FC<{ item: WatchExpressionItem; sessionId: string | null }> = ({
  item,
  sessionId,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.expression);
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<DapVariable[]>([]);

  const hasChildren = Boolean(sessionId && item.variablesReference && item.variablesReference > 0);

  const toggleExpand = async () => {
    if (!hasChildren || !sessionId || !item.variablesReference) return;
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    const vars = await debugSessionManager.fetchVariables(sessionId, item.variablesReference);
    setChildren(vars);
  };

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (!trimmed) {
      debugSessionManager.watches.remove(item.id);
      return;
    }
    if (trimmed !== item.expression) {
      debugSessionManager.watches.updateExpression(item.id, trimmed);
      void debugSessionManager.evaluateAllWatches();
    }
  };

  return (
    <div>
      <div className="ms-debug-row" onClick={() => void toggleExpand()}>
        <span className="ms-debug-chevron">
          {hasChildren ? (
            <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={12} />
          ) : null}
        </span>
        {editing ? (
          <input
            className="ms-debug-inline-input"
            value={draft}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') {
                setDraft(item.expression);
                setEditing(false);
              }
            }}
          />
        ) : (
          <>
            <span
              className="ms-debug-var-name"
              title={item.expression}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setDraft(item.expression);
                setEditing(true);
              }}
            >
              {item.expression}
            </span>
            <span style={{ color: 'var(--ms-text-faded)' }}>:</span>
            <span
              className={`ms-debug-var-value${item.error ? ' is-error' : ''}`}
              title={item.error ?? item.value ?? t('not available')}
            >
              {item.error ?? item.value ?? t('not available')}
            </span>
          </>
        )}
        <div className="ms-debug-row-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="ms-debug-icon-btn"
            title={t('Edit Expression')}
            onClick={() => {
              setDraft(item.expression);
              setEditing(true);
            }}
          >
            <Icon name="edit" size={12} />
          </button>
          <button
            type="button"
            className="ms-debug-icon-btn"
            title={t('Remove Expression')}
            onClick={() => debugSessionManager.watches.remove(item.id)}
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      </div>
      {expanded &&
        children.map((c, idx) => (
          <div key={`${c.name}-${idx}`} className="ms-debug-row" style={{ paddingLeft: 26 }}>
            <span className="ms-debug-var-name">{c.name}</span>
            <span style={{ color: 'var(--ms-text-faded)' }}>:</span>
            <span className="ms-debug-var-value">{c.value}</span>
          </div>
        ))}
    </div>
  );
};

export const WatchSection: React.FC = () => {
  useLocale();
  const watches = useDebugStore((s) => s.watches);
  const activeSessionId = useDebugStore((s) => s.activeSessionId);
  const [newExpr, setNewExpr] = useState('');

  const addExpression = () => {
    const trimmed = newExpr.trim();
    if (!trimmed) return;
    debugSessionManager.watches.add(trimmed);
    setNewExpr('');
    void debugSessionManager.evaluateAllWatches();
  };

  return (
    <div className="ms-debug-section">
      <div className="ms-debug-watch-add">
        <input
          className="ms-debug-inline-input"
          placeholder={t('Expression to watch…')}
          value={newExpr}
          onChange={(e) => setNewExpr(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') addExpression();
          }}
        />
        <button
          type="button"
          className="ms-debug-icon-btn"
          title={t('Add Expression')}
          onClick={addExpression}
        >
          <Icon name="add" size={14} />
        </button>
        <button
          type="button"
          className="ms-debug-icon-btn"
          title={t('Refresh Watch Expressions')}
          onClick={() => void debugSessionManager.evaluateAllWatches()}
        >
          <Icon name="refresh" size={13} />
        </button>
      </div>

      {watches.length === 0 ? (
        <div className="ms-debug-empty">{t('No watch expressions yet.')}</div>
      ) : (
        watches.map((w) => <WatchRow key={w.id} item={w} sessionId={activeSessionId} />)
      )}
    </div>
  );
};
