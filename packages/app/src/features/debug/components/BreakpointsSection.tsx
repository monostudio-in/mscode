// src/features/debug/components/BreakpointsSection.tsx
import React, { useState } from 'react';
import { debugPathsEqual, debugSessionManager, useDebugStore } from '@/core/debug';
import type { ManagedSourceBreakpoint } from '@/core/debug';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { useTabStore } from '@/store/tabStore';
import { t, useLocale } from '@/core/l10n';

export const BreakpointsSection: React.FC = () => {
  useLocale();
  const breakpoints = useDebugStore((s) => s.breakpoints);
  const exceptionFilters = useDebugStore((s) => s.exceptionFilters);
  const allMuted = useDebugStore((s) => s.allBreakpointsMuted);
  const [addingFunc, setAddingFunc] = useState(false);
  const [funcName, setFuncName] = useState('');

  const jumpToBreakpoint = (bp: ManagedSourceBreakpoint) => {
    const fileName = bp.filePath.split('/').pop() || bp.filePath;
    const tabStore = useTabStore.getState();
    const existing = tabStore.tabs.find(
      (tab) =>
        tab.id === bp.filePath ||
        tab.id === `code-${bp.filePath}` ||
        debugPathsEqual(tab.filePath, bp.filePath),
    );
    tabStore.addTab({
      id: existing?.id ?? bp.filePath,
      type: 'code',
      title: existing?.title ?? fileName,
      filePath: existing?.filePath ?? bp.filePath,
    });
    setTimeout(() => {
      const editor = (window as any).__monoEditor;
      editor?.revealLineInCenter?.(bp.line);
      editor?.setPosition?.({ lineNumber: bp.line, column: bp.column ?? 1 });
    }, 80);
  };

  const commitFunctionBp = () => {
    const trimmed = funcName.trim();
    if (trimmed) {
      debugSessionManager.breakpoints.addFunctionBreakpoint({ functionName: trimmed });
    }
    setFuncName('');
    setAddingFunc(false);
  };

  return (
    <div className="ms-debug-section">
      {/* Toolbar */}
      <div
        className="ms-debug-watch-add"
        style={{ justifyContent: 'flex-end', borderBottom: '1px solid var(--ms-border-light)' }}
      >
        <button
          type="button"
          className="ms-debug-icon-btn"
          title={t('Add Function Breakpoint')}
          onClick={() => setAddingFunc(true)}
        >
          <Icon name="add" size={13} />
        </button>
        <button
          type="button"
          className="ms-debug-icon-btn"
          title={allMuted ? t('Activate Breakpoints') : t('Deactivate Breakpoints')}
          onClick={() => debugSessionManager.breakpoints.setAllMuted(!allMuted)}
        >
          <Icon name="activate-breakpoints" size={13} color={allMuted ? 'var(--ms-text-faded)' : undefined} />
        </button>
        <button
          type="button"
          className="ms-debug-icon-btn"
          title={t('Remove All Breakpoints')}
          disabled={breakpoints.length === 0}
          onClick={() => debugSessionManager.breakpoints.removeAllBreakpoints()}
        >
          <Icon name="close-all" size={13} />
        </button>
      </div>

      {addingFunc && (
        <div className="ms-debug-watch-add">
          <input
            className="ms-debug-inline-input"
            placeholder={t('Function name to break on…')}
            value={funcName}
            autoFocus
            onChange={(e) => setFuncName(e.target.value)}
            onBlur={commitFunctionBp}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitFunctionBp();
              if (e.key === 'Escape') {
                setFuncName('');
                setAddingFunc(false);
              }
            }}
          />
        </div>
      )}

      {/* Exception Filters */}
      {exceptionFilters.map((ef) => (
        <label key={ef.filter} className="ms-debug-row">
          <input
            type="checkbox"
            checked={ef.enabled}
            onChange={() =>
              debugSessionManager.breakpoints.setExceptionFilterEnabled(ef.filter, !ef.enabled)
            }
          />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {ef.label}
          </span>
        </label>
      ))}

      {/* Source / Function / Data Breakpoints */}
      {breakpoints.length === 0 && exceptionFilters.length === 0 ? (
        <div className="ms-debug-empty">{t('No breakpoints set. Tap the editor gutter to add one.')}</div>
      ) : (
        breakpoints.map((bp) => {
          const disabled = allMuted || !bp.enabled;
          if (bp.kind === 'source') {
            const name = bp.filePath.split('/').pop() || bp.filePath;
            const isLog = Boolean(bp.logMessage);
            const dotClass = [
              'ms-debug-bp-dot',
              disabled ? 'is-disabled' : '',
              bp.verified === false ? 'is-unverified' : '',
              isLog ? 'is-logpoint' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <div
                key={bp.id}
                className={`ms-debug-row${disabled ? ' is-subtle' : ''}`}
                onClick={() => jumpToBreakpoint(bp)}
                title={bp.message || `${bp.filePath}:${bp.line}`}
              >
                <input
                  type="checkbox"
                  checked={bp.enabled}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() =>
                    debugSessionManager.breakpoints.updateBreakpoint(bp.id, { enabled: !bp.enabled })
                  }
                />
                <span className={dotClass} />
                <FileIcon name={name} isDir={false} filePath={bp.filePath} scale={0.85} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {name}
                </span>
                {bp.condition && (
                  <span className="ms-debug-badge" title={bp.condition}>
                    ?
                  </span>
                )}
                {bp.logMessage && (
                  <span className="ms-debug-badge" title={bp.logMessage}>
                    log
                  </span>
                )}
                <span className="ms-debug-bp-line">{bp.line}</span>
                <div className="ms-debug-row-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="ms-debug-icon-btn"
                    title={t('Remove Breakpoint')}
                    onClick={() => debugSessionManager.breakpoints.removeBreakpoints([bp.id])}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              </div>
            );
          }

          if (bp.kind === 'function') {
            return (
              <div key={bp.id} className={`ms-debug-row${disabled ? ' is-subtle' : ''}`}>
                <input
                  type="checkbox"
                  checked={bp.enabled}
                  onChange={() =>
                    debugSessionManager.breakpoints.updateBreakpoint(bp.id, { enabled: !bp.enabled })
                  }
                />
                <span className={`ms-debug-bp-dot${disabled ? ' is-disabled' : ''}`} />
                <span style={{ fontFamily: 'var(--ms-editor-font-family)' }}>{bp.functionName}</span>
                <span className="ms-debug-badge" style={{ marginLeft: 'auto' }}>
                  fn
                </span>
                <div className="ms-debug-row-actions">
                  <button
                    type="button"
                    className="ms-debug-icon-btn"
                    title={t('Remove Breakpoint')}
                    onClick={() => debugSessionManager.breakpoints.removeBreakpoints([bp.id])}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              </div>
            );
          }

          return (
            <div key={bp.id} className={`ms-debug-row${disabled ? ' is-subtle' : ''}`}>
              <input
                type="checkbox"
                checked={bp.enabled}
                onChange={() =>
                  debugSessionManager.breakpoints.updateBreakpoint(bp.id, { enabled: !bp.enabled })
                }
              />
              <span className={`ms-debug-bp-dot${disabled ? ' is-disabled' : ''}`} />
              <span>{bp.label}</span>
              <div className="ms-debug-row-actions" style={{ marginLeft: 'auto' }}>
                <button
                  type="button"
                  className="ms-debug-icon-btn"
                  title={t('Remove Breakpoint')}
                  onClick={() => debugSessionManager.breakpoints.removeBreakpoints([bp.id])}
                >
                  <Icon name="close" size={12} />
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
};
