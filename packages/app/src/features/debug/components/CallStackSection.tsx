// src/features/debug/components/CallStackSection.tsx
import React, { useState } from 'react';
import { debugSessionManager, useDebugStore } from '@/core/debug';
import type { DapStackFrame, DebugSessionSnapshot } from '@/core/debug';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';

const SessionCallStack: React.FC<{ session: DebugSessionSnapshot; depth: number }> = ({
  session,
  depth,
}) => {
  const activeStackItem = useDebugStore((s) => s.activeStackItem);
  const [expandedThreads, setExpandedThreads] = useState<Record<number, boolean>>({});
  const [loadingMore, setLoadingMore] = useState<Record<number, boolean>>({});

  const toggleThread = async (threadId: number) => {
    const isCurrentlyOpen =
      expandedThreads[threadId] ?? (session.stoppedThreadId === threadId || session.threads.length === 1);
    const nextOpen = !isCurrentlyOpen;
    setExpandedThreads((prev) => ({ ...prev, [threadId]: nextOpen }));
    if (nextOpen) {
      const cached = debugSessionManager.getCachedStackTrace(session.id, threadId);
      if (cached.frames.length === 0) {
        await debugSessionManager.loadMoreStackFrames(session.id, threadId, 20);
      }
    }
  };

  const loadMore = async (threadId: number) => {
    setLoadingMore((p) => ({ ...p, [threadId]: true }));
    try {
      await debugSessionManager.loadMoreStackFrames(session.id, threadId, 20);
    } finally {
      setLoadingMore((p) => ({ ...p, [threadId]: false }));
    }
  };

  const onSelectFrame = (threadId: number, frame: DapStackFrame) => {
    void debugSessionManager.selectStackFrame(session.id, threadId, frame);
  };

  return (
    <div>
      <div
        className="ms-debug-row"
        style={{ paddingLeft: `${8 + depth * 12}px`, fontWeight: 600 }}
        onClick={() => debugSessionManager.setActiveSession(session.id)}
      >
        <Icon name="debug-alt" size={13} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {session.name}
        </span>
        <span
          className={`ms-debug-badge${session.state === 'stopped' ? ' is-stopped' : session.state === 'running' ? ' is-running' : ''}`}
          style={{ marginLeft: 'auto' }}
        >
          {session.state === 'stopped'
            ? session.stoppedReason || t('Paused')
            : session.state === 'running'
              ? t('Running')
              : t('Starting')}
        </span>
      </div>

      {session.threads.map((thread) => {
        const isOpen =
          expandedThreads[thread.id] ??
          (session.stoppedThreadId === thread.id || session.threads.length === 1);
        const cached = debugSessionManager.getCachedStackTrace(session.id, thread.id);
        const hasMore =
          cached.totalFrames !== undefined && cached.frames.length < cached.totalFrames;

        return (
          <div key={thread.id}>
            <div
              className="ms-debug-row"
              style={{ paddingLeft: `${16 + depth * 12}px` }}
              onClick={() => void toggleThread(thread.id)}
            >
              <span className="ms-debug-chevron">
                <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size={12} />
              </span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {thread.name || `Thread ${thread.id}`}
              </span>
            </div>

            {isOpen &&
              cached.frames.map((frame) => {
                const isActive =
                  activeStackItem?.sessionId === session.id &&
                  activeStackItem?.threadId === thread.id &&
                  activeStackItem?.frameId === frame.id;
                const isSubtle =
                  frame.presentationHint === 'subtle' ||
                  frame.source?.presentationHint === 'deemphasize';
                const sourceName =
                  frame.source?.name ||
                  frame.source?.path?.split('/').pop() ||
                  t('unknown');

                return (
                  <div
                    key={frame.id}
                    className={`ms-debug-row${isActive ? ' is-active' : ''}${isSubtle ? ' is-subtle' : ''}`}
                    style={{ paddingLeft: `${30 + depth * 12}px` }}
                    onClick={() => onSelectFrame(thread.id, frame)}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        fontFamily: 'var(--ms-editor-font-family)',
                        fontSize: '11.5px',
                      }}
                      title={`${frame.name} — ${frame.source?.path || sourceName}:${frame.line}`}
                    >
                      {frame.name}
                    </span>
                    <span className="ms-debug-bp-line">
                      {sourceName}:{frame.line}
                    </span>
                    {session.capabilities.supportsRestartFrame && frame.canRestart !== false && (
                      <div className="ms-debug-row-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="ms-debug-icon-btn"
                          title={t('Restart Frame')}
                          onClick={() =>
                            void debugSessionManager.getSession(session.id)?.restartFrame(frame.id)
                          }
                        >
                          <Icon name="debug-restart-frame" size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

            {isOpen && hasMore && (
              <div style={{ padding: `2px 8px 4px ${34 + depth * 12}px` }}>
                <button
                  type="button"
                  className="ms-debug-link-btn"
                  disabled={loadingMore[thread.id]}
                  onClick={() => void loadMore(thread.id)}
                >
                  {loadingMore[thread.id] ? t('Loading…') : t('Load More Frames')}
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

export const CallStackSection: React.FC = () => {
  useLocale();
  const sessions = useDebugStore((s) => s.sessions);

  if (sessions.length === 0) {
    return <div className="ms-debug-empty">{t('No active debug sessions.')}</div>;
  }

  const rootSessions = sessions.filter((s) => !s.parentSessionId);
  const childrenOf = (id: string) => sessions.filter((s) => s.parentSessionId === id);

  const renderTree = (sess: DebugSessionSnapshot, depth: number): React.ReactNode => (
    <React.Fragment key={sess.id}>
      <SessionCallStack session={sess} depth={depth} />
      {childrenOf(sess.id).map((child) => renderTree(child, depth + 1))}
    </React.Fragment>
  );

  return (
    <div className="ms-debug-section">
      {rootSessions.map((s) => renderTree(s, 0))}
    </div>
  );
};
