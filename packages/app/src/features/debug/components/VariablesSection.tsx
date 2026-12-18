// src/features/debug/components/VariablesSection.tsx
import React, { useEffect, useRef, useState } from 'react';
import { debugSessionManager, diffVariables, useDebugStore } from '@/core/debug';
import type { DapScope, DapVariable } from '@/core/debug';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';

interface VariableNodeProps {
  sessionId: string;
  parentRef: number;
  variable: DapVariable;
  depth: number;
  changedKeys: Set<string>;
  canSetVariable: boolean;
}

const VariableNode: React.FC<VariableNodeProps> = ({
  sessionId,
  parentRef,
  variable,
  depth,
  changedKeys,
  canSetVariable,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<DapVariable[]>([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editVal, setEditVal] = useState(variable.value);
  const [localValue, setLocalValue] = useState(variable.value);

  useEffect(() => {
    setLocalValue(variable.value);
    setEditVal(variable.value);
  }, [variable.value]);

  const hasChildren = variable.variablesReference > 0;
  const isChanged = changedKeys.has(variable.name);

  const toggleExpand = async () => {
    if (!hasChildren) return;
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    setLoading(true);
    try {
      const vars = await debugSessionManager.fetchVariables(sessionId, variable.variablesReference);
      setChildren(vars);
    } finally {
      setLoading(false);
    }
  };

  const commitEdit = async () => {
    setEditing(false);
    if (editVal === localValue) return;
    const session = debugSessionManager.getSession(sessionId);
    if (!session) return;
    try {
      const res = await session.setVariable(parentRef, variable.name, editVal);
      setLocalValue(res.value);
    } catch {
      setEditVal(localValue);
    }
  };

  const copyText = (text: string) => {
    void navigator.clipboard?.writeText(text).catch(() => {});
  };

  const expr = variable.evaluateName || variable.name;

  return (
    <>
      <div
        className={`ms-debug-row${isChanged ? ' is-changed' : ''}`}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        onClick={() => void toggleExpand()}
      >
        <span className="ms-debug-chevron">
          {hasChildren ? (
            <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={12} />
          ) : null}
        </span>
        <span className="ms-debug-var-name" title={variable.name}>
          {variable.name}
        </span>
        <span style={{ color: 'var(--ms-text-faded)' }}>:</span>
        {editing ? (
          <input
            className="ms-debug-inline-input"
            value={editVal}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setEditVal(e.target.value)}
            onBlur={() => void commitEdit()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commitEdit();
              if (e.key === 'Escape') {
                setEditVal(localValue);
                setEditing(false);
              }
            }}
          />
        ) : (
          <span
            className="ms-debug-var-value"
            title={`${localValue}${variable.type ? ` (${variable.type})` : ''}`}
            onDoubleClick={(e) => {
              if (!canSetVariable) return;
              e.stopPropagation();
              setEditing(true);
            }}
          >
            {localValue}
          </span>
        )}
        {variable.type && !editing ? (
          <span className="ms-debug-var-type">{variable.type}</span>
        ) : null}
        <div className="ms-debug-row-actions" onClick={(e) => e.stopPropagation()}>
          {canSetVariable && (
            <button
              type="button"
              className="ms-debug-icon-btn"
              title={t('Set Value')}
              onClick={() => setEditing(true)}
            >
              <Icon name="edit" size={12} />
            </button>
          )}
          <button
            type="button"
            className="ms-debug-icon-btn"
            title={t('Add to Watch')}
            onClick={() => {
              debugSessionManager.watches.add(expr);
              void debugSessionManager.evaluateAllWatches();
            }}
          >
            <Icon name="eye" size={12} />
          </button>
          <button
            type="button"
            className="ms-debug-icon-btn"
            title={t('Copy Value')}
            onClick={() => copyText(localValue)}
          >
            <Icon name="copy" size={12} />
          </button>
        </div>
      </div>
      {expanded && loading && (
        <div className="ms-debug-empty" style={{ paddingLeft: `${22 + depth * 14}px` }}>
          {t('Loading…')}
        </div>
      )}
      {expanded &&
        !loading &&
        children.map((child, idx) => (
          <VariableNode
            key={`${child.name}-${idx}`}
            sessionId={sessionId}
            parentRef={variable.variablesReference}
            variable={child}
            depth={depth + 1}
            changedKeys={changedKeys}
            canSetVariable={canSetVariable}
          />
        ))}
    </>
  );
};

interface ScopeNodeProps {
  sessionId: string;
  scope: DapScope;
  scopesVersion: number;
  defaultOpen: boolean;
  canSetVariable: boolean;
}

const ScopeNode: React.FC<ScopeNodeProps> = ({
  sessionId,
  scope,
  scopesVersion,
  defaultOpen,
  canSetVariable,
}) => {
  const [expanded, setExpanded] = useState(defaultOpen && !scope.expensive);
  const [vars, setVars] = useState<DapVariable[]>([]);
  const [loading, setLoading] = useState(false);
  const prevVarsRef = useRef<DapVariable[]>([]);
  const [changedKeys, setChangedKeys] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!expanded) return;
    let alive = true;
    setLoading(true);
    void debugSessionManager
      .fetchVariables(sessionId, scope.variablesReference)
      .then((next) => {
        if (!alive) return;
        setChangedKeys(diffVariables(prevVarsRef.current, next));
        prevVarsRef.current = next;
        setVars(next);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [sessionId, scope.variablesReference, scopesVersion, expanded]);

  return (
    <div>
      <div className="ms-debug-row" onClick={() => setExpanded((v) => !v)}>
        <span className="ms-debug-chevron">
          <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={12} />
        </span>
        <span style={{ fontWeight: 600 }}>{scope.name}</span>
      </div>
      {expanded && loading && (
        <div className="ms-debug-empty" style={{ paddingLeft: 24 }}>
          {t('Loading…')}
        </div>
      )}
      {expanded && !loading && vars.length === 0 && (
        <div className="ms-debug-empty" style={{ paddingLeft: 24 }}>
          {t('No variables')}
        </div>
      )}
      {expanded &&
        !loading &&
        vars.map((v, idx) => (
          <VariableNode
            key={`${v.name}-${idx}`}
            sessionId={sessionId}
            parentRef={scope.variablesReference}
            variable={v}
            depth={1}
            changedKeys={changedKeys}
            canSetVariable={canSetVariable}
          />
        ))}
    </div>
  );
};

export const VariablesSection: React.FC = () => {
  useLocale();
  const activeSessionId = useDebugStore((s) => s.activeSessionId);
  const activeScopes = useDebugStore((s) => s.activeScopes);
  const scopesVersion = useDebugStore((s) => s.scopesVersion);
  const sessions = useDebugStore((s) => s.sessions);

  const activeSession = sessions.find((s) => s.id === activeSessionId);
  const canSetVariable = Boolean(activeSession?.capabilities.supportsSetVariable);

  if (!activeSessionId || activeScopes.length === 0) {
    return (
      <div className="ms-debug-empty">
        {activeSessionId
          ? t('Pause execution to inspect variables.')
          : t('No active debug session.')}
      </div>
    );
  }

  return (
    <div className="ms-debug-section">
      {activeScopes.map((scope, idx) => (
        <ScopeNode
          key={`${scope.name}-${scope.variablesReference}`}
          sessionId={activeSessionId}
          scope={scope}
          scopesVersion={scopesVersion}
          defaultOpen={idx === 0}
          canSetVariable={canSetVariable}
        />
      ))}
    </div>
  );
};
