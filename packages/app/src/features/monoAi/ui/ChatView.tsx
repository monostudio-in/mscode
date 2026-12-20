// Full Mono AI ChatView shell with Copilot-exact rail timeline, History/Keys/About overlays,
// ChangedFilesBar, UsageMeter, and Composer (mode/model/tools pickers, slash commands, Send/Stop/Steer).

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMonoAiStore } from '../store';
import { mergeModelCatalog } from '../providers/catalog';
import { defaultCheckpointManager } from '../checkpoints/checkpointStore';
import { LAZY_TOOLSET_DESCRIPTIONS } from '../tools/toolRegistry';
import { MONO_AI_EXT_ID, MONO_AI_TERMS_VERSION } from '../manifest';
import type { AgentMode, NeutralMessage, ToolCallPart, ToolResultPart } from '../types';
import { AiIcon } from './icons';
import { AboutModal } from './AboutModal';
import {
  ApprovalCard,
  DiffCard,
  MarkdownText,
  PlanCard,
  QuestionCard,
  ThinkingRow,
  ToolRow,
} from './MessageRows';
import './monoAi.css';

const STARTER_PROMPTS = [
  'Explain this workspace structure',
  'Search for bugs or TODOs in the project',
  'Run tests and fix any failures',
  'Search the web for latest React 19 docs',
];

export const MonoAiChatView: React.FC = () => {
  const {
    apiRef,
    sessions,
    activeSessionId,
    mode,
    selectedModelId,
    enabledToolsets,
    isRunning,
    streamingText,
    streamingThinking,
    streamingSteps,
    pendingApproval,
    pendingQuestion,
    lastError,
    termsAcceptedVersion,
    showAbout,
    showHistory,
    showKeyModal,
    keys,
    steeringQueue,
    followupQueue,
    setShowAbout,
    setShowHistory,
    setShowKeyModal,
    setMode,
    setSelectedModelId,
    toggleToolset,
    setApiKey,
    setTavilyKeysText,
    acceptTerms,
    newSession,
    selectSession,
    deleteSession,
    clearHistory,
    compactActive,
    exportActive,
    sendMessage,
    stop,
    resolveApproval,
    resolveQuestion,
    approvePlanAndStart,
    undoCheckpointFile,
    keepCheckpointFile,
    restoreCheckpoint,
    getSettings,
  } = useMonoAiStore();

  const [draft, setDraft] = useState('');
  const [showToolsPicker, setShowToolsPicker] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [dockSide, setDockSide] = useState<'left' | 'right'>(() =>
    apiRef?.window?.sidebar?.getLocation?.(MONO_AI_EXT_ID, 'left') || 'left',
  );
  const scrollRef = useRef<HTMLDivElement>(null);

  const session = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? sessions[0]!,
    [sessions, activeSessionId],
  );
  const settings = getSettings();
  const catalog = useMemo(() => mergeModelCatalog(settings['mono-ai.customModels']), [settings['mono-ai.customModels']]);
  const checkpoints = defaultCheckpointManager.listForSession(session.id);

  // Changed files summary across checkpoints for sticky ChangedFilesBar
  const changedFiles = useMemo(() => {
    const out: Array<{ cpId: string; snap: any }> = [];
    for (const cp of checkpoints) {
      for (const snap of Object.values(cp.files)) {
        if (!snap.undone && snap.after !== undefined) out.push({ cpId: cp.id, snap });
      }
    }
    return out;
  }, [checkpoints, session.updatedAt, session.messages.length, streamingSteps.length]);

  // Tool result lookup map
  const toolResultById = useMemo(() => {
    const m = new Map<string, ToolResultPart>();
    for (const msg of session.messages) {
      if (msg.role === 'tool') {
        for (const p of msg.parts) {
          if (p.type === 'toolResult') m.set(p.id, p);
        }
      }
    }
    return m;
  }, [session.messages]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session.messages.length, streamingText, streamingSteps.length]);

  const handleToggleDock = () => {
    const next: 'left' | 'right' = dockSide === 'left' ? 'right' : 'left';
    setDockSide(next);
    apiRef?.window?.sidebar?.setLocation?.(MONO_AI_EXT_ID, next, true);
  };

  const handleSubmit = (steer = false) => {
    const clean = draft.trim();
    if (!clean) return;

    // Built-in slash commands
    if (clean === '/new' || clean === '/clear') {
      setDraft('');
      newSession();
      return;
    }
    if (clean === '/compact') {
      setDraft('');
      compactActive();
      return;
    }
    if (clean === '/about') {
      setDraft('');
      setShowAbout(true);
      return;
    }
    if (clean === '/keys' || clean === '/key') {
      setDraft('');
      setShowKeyModal(true);
      return;
    }
    if (clean.startsWith('/mode ')) {
      const m = clean.slice(6).trim().toLowerCase() as AgentMode;
      if (m === 'ask' || m === 'plan' || m === 'agent') setMode(m);
      setDraft('');
      return;
    }

    setDraft('');
    void sendMessage(clean, { steer });
  };

  const activeModel = catalog.find((m) => m.id === selectedModelId) ?? catalog[0]!;
  const totalTokens = (session.usage.inputTokens || 0) + (session.usage.outputTokens || 0);
  const ctxPct = Math.min(100, Math.round((totalTokens / Math.max(1, activeModel.contextWindow)) * 100));
  const needsKey = !keys[String(activeModel.provider)];
  const densityClass = settings['mono-ai.density'] === 'comfortable' ? 'density-comfortable' : '';

  const filteredSessions = sessions.filter(
    (s) => !historyQuery.trim() || s.title.toLowerCase().includes(historyQuery.trim().toLowerCase()),
  );

  const renderMessage = (msg: NeutralMessage) => {
    if (msg.role === 'tool') return null; // rendered inline on the assistant rail
    if (msg.role === 'user') {
      const text = msg.parts.filter((p) => p.type === 'text').map((p) => (p as any).text).join('\n');
      const cpId = msg.meta.checkpointId;
      const cp = cpId ? defaultCheckpointManager.get(cpId) : undefined;
      const hasEdits = cp && Object.keys(cp.files).length > 0;
      return (
        <div key={msg.id} className="mono-ai-user-msg">
          <div>{text}</div>
          {hasEdits && (
            <div className="mono-ai-user-meta">
              <span>{Object.keys(cp!.files).length} file(s) touched</span>
              <button
                type="button"
                className="mono-ai-btn-tiny"
                onClick={() => void restoreCheckpoint(cpId!)}
              >
                <AiIcon.undo size={10} /> Restore
              </button>
            </div>
          )}
        </div>
      );
    }

    // Assistant turn rendered on vertical rail
    const thinkingPart = msg.parts.find((p) => p.type === 'thinking') as any;
    const toolCalls = msg.parts.filter((p) => p.type === 'toolCall') as ToolCallPart[];
    const answerText = msg.parts.filter((p) => p.type === 'text').map((p) => (p as any).text).join('');
    const hasRail = Boolean((thinkingPart?.text && settings['mono-ai.showThinking'] !== false) || toolCalls.length > 0);

    return (
      <div key={msg.id} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {hasRail && (
          <div className="mono-ai-rail">
            {thinkingPart?.text && settings['mono-ai.showThinking'] !== false && (
              <ThinkingRow text={thinkingPart.text} durationMs={thinkingPart.durationMs} />
            )}
            {toolCalls.map((tc) => (
              <ToolRow key={tc.id} call={tc} result={toolResultById.get(tc.id)} />
            ))}
          </div>
        )}
        {answerText && <MarkdownText text={answerText} />}
      </div>
    );
  };

  return (
    <div className={`mono-ai-root ${densityClass}`} style={{ position: 'relative' }}>
      {/* Header */}
      <div className="mono-ai-header">
        <div className="mono-ai-header-title">
          <AiIcon.sparkle size={13} />
          <span>Mono AI</span>
          {settings['mono-ai.showUsage'] !== false && (
            <span style={{ fontSize: '10px', color: 'var(--ms-text-faded)', fontWeight: 400 }}>
              {ctxPct}% · ${(session.usage.estimatedCostUsd ?? 0).toFixed(3)}
            </span>
          )}
        </div>
        <div className="mono-ai-header-actions">
          <button type="button" className="mono-ai-icon-btn" title="New Chat" onClick={newSession}>
            <AiIcon.plus size={14} />
          </button>
          <button type="button" className="mono-ai-icon-btn" title="History" onClick={() => setShowHistory(!showHistory)}>
            <AiIcon.history size={13} />
          </button>
          <button type="button" className="mono-ai-icon-btn" title="API Keys" onClick={() => setShowKeyModal(!showKeyModal)}>
            <AiIcon.key size={13} />
          </button>
          <button
            type="button"
            className="mono-ai-icon-btn"
            title={dockSide === 'left' ? 'Move to Right Sidebar' : 'Move to Left Sidebar'}
            onClick={handleToggleDock}
          >
            {dockSide === 'left' ? <AiIcon.dockRight size={13} /> : <AiIcon.dockLeft size={13} />}
          </button>
          <button type="button" className="mono-ai-icon-btn" title="About & Terms" onClick={() => setShowAbout(true)}>
            <AiIcon.info size={13} />
          </button>
          <button
            type="button"
            className="mono-ai-icon-btn"
            title="Mono AI Settings"
            onClick={() => apiRef?.commands?.executeCommand?.('workbench.action.openSettings', 'mono-ai')}
          >
            <AiIcon.settings size={13} />
          </button>
        </div>
      </div>

      {/* Messages Stream */}
      <div ref={scrollRef} className="mono-ai-messages">
        {session.messages.length === 0 && !isRunning ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, gap: '12px', padding: '16px 8px', textAlign: 'center' }}>
            <AiIcon.sparkle size={26} />
            <div style={{ fontWeight: 600, fontSize: '13px' }}>Mono AI</div>
            <div style={{ fontSize: '11px', color: 'var(--ms-text-faded)', maxWidth: '220px' }}>
              Multi-provider coding agent with patches, terminal blocks, web search, and undo checkpoints.
            </div>
            {needsKey && (
              <button type="button" className="mono-ai-btn primary" onClick={() => setShowKeyModal(true)}>
                <AiIcon.key size={12} /> Add API key
              </button>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '100%', maxWidth: '260px', marginTop: '4px' }}>
              {STARTER_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  className="mono-ai-btn"
                  style={{ justifyContent: 'flex-start', textAlign: 'left', color: 'var(--ms-text-faded)' }}
                  onClick={() => { setDraft(p); }}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {session.messages.map(renderMessage)}

            {/* Plan card */}
            {session.plan && session.plan.steps.length > 0 && (
              <PlanCard plan={session.plan} onStart={approvePlanAndStart} />
            )}

            {/* Active Streaming Turn */}
            {isRunning && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div className="mono-ai-rail">
                  {streamingThinking && <ThinkingRow text={streamingThinking} running />}
                  {streamingSteps.map((st) => (
                    <ToolRow
                      key={st.id}
                      call={st.call}
                      result={st.result}
                      running={st.status === 'running'}
                      progressText={st.progressText}
                    />
                  ))}
                  {!streamingThinking && streamingSteps.length === 0 && !streamingText && (
                    <div className="mono-ai-step-header">
                      <AiIcon.spinner size={12} />
                      <span>Thinking…</span>
                    </div>
                  )}
                </div>
                {streamingText && <MarkdownText text={streamingText} />}
              </div>
            )}

            {pendingApproval && (
              <ApprovalCard req={pendingApproval.req} onDecide={resolveApproval} />
            )}
            {pendingQuestion && (
              <QuestionCard req={pendingQuestion.req} onAnswer={resolveQuestion} />
            )}
            {lastError && !isRunning && (
              <div className="mono-ai-card" style={{ borderColor: 'rgba(248,81,73,0.45)', color: '#ffa198', fontSize: '11px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontWeight: 600 }}>
                  <AiIcon.alert size={12} /> Error
                </div>
                <div>{lastError}</div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Changed files sticky bar */}
      {changedFiles.length > 0 && (
        <div style={{ flexShrink: 0, borderTop: '1px solid var(--ms-border, rgba(255,255,255,0.08))', padding: '4px 8px', display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '130px', overflowY: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '10.5px', color: 'var(--ms-text-faded)' }}>
            <span>{changedFiles.length} file(s) changed</span>
            <div style={{ display: 'flex', gap: '4px' }}>
              <button
                type="button"
                className="mono-ai-btn-tiny"
                onClick={() => changedFiles.forEach((f) => keepCheckpointFile(f.cpId, f.snap.filePath))}
              >
                Keep all
              </button>
              <button
                type="button"
                className="mono-ai-btn-tiny"
                onClick={() => changedFiles.forEach((f) => void undoCheckpointFile(f.cpId, f.snap.filePath))}
              >
                Undo all
              </button>
            </div>
          </div>
          {changedFiles.map(({ cpId, snap }) => (
            <DiffCard
              key={`${cpId}:${snap.filePath}`}
              snap={snap}
              onKeep={() => keepCheckpointFile(cpId, snap.filePath)}
              onUndo={() => void undoCheckpointFile(cpId, snap.filePath)}
            />
          ))}
        </div>
      )}

      {/* Composer */}
      <div className="mono-ai-composer-wrap">
        {(steeringQueue.length > 0 || followupQueue.length > 0) && (
          <div style={{ fontSize: '10px', color: 'var(--ms-text-faded)', marginBottom: '4px' }}>
            {steeringQueue.length > 0 && `${steeringQueue.length} steering queued · `}
            {followupQueue.length > 0 && `${followupQueue.length} follow-up queued`}
          </div>
        )}

        {showToolsPicker && (
          <div className="mono-ai-card" style={{ marginBottom: '6px', padding: '6px' }}>
            <div style={{ fontSize: '10.5px', fontWeight: 600 }}>Lazy Toolsets</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
              {Object.keys(LAZY_TOOLSET_DESCRIPTIONS).map((id) => {
                const active = enabledToolsets.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    className={`mono-ai-btn-tiny ${active ? 'primary' : ''}`}
                    style={active ? { background: 'var(--ms-accent)', color: '#fff', borderColor: 'var(--ms-accent)' } : undefined}
                    onClick={() => toggleToolset(id)}
                  >
                    {id}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="mono-ai-composer-box">
          <textarea
            className="mono-ai-textarea"
            placeholder={isRunning ? 'Type to steer or queue next message…' : 'Ask Mono AI… (/new, /compact, /keys, /about)'}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && settings['mono-ai.sendWithEnter'] !== false) {
                e.preventDefault();
                handleSubmit(isRunning);
              }
            }}
          />
          <div className="mono-ai-composer-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', minWidth: 0 }}>
              <select
                className="mono-ai-select"
                value={mode}
                aria-label="Agent mode"
                onChange={(e) => setMode(e.target.value as AgentMode)}
              >
                <option value="agent">Agent</option>
                <option value="plan">Plan</option>
                <option value="ask">Ask</option>
              </select>
              <select
                className="mono-ai-select"
                value={selectedModelId}
                aria-label="Model"
                onChange={(e) => setSelectedModelId(e.target.value)}
              >
                {catalog.map((m) => (
                  <option key={`${m.provider}:${m.id}`} value={m.id}>{m.label}</option>
                ))}
              </select>
              <button
                type="button"
                className="mono-ai-btn-tiny"
                title="Toggle Toolsets"
                onClick={() => setShowToolsPicker((v) => !v)}
              >
                <AiIcon.tool size={11} />
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              {isRunning ? (
                <>
                  {draft.trim() && (
                    <button type="button" className="mono-ai-btn-tiny" onClick={() => handleSubmit(true)}>
                      Steer
                    </button>
                  )}
                  <button type="button" className="mono-ai-icon-btn" title="Stop" onClick={stop} style={{ color: '#f85149' }}>
                    <AiIcon.stop size={13} />
                  </button>
                </>
              ) : (
                <button type="button" className="mono-ai-icon-btn" title="Send" onClick={() => handleSubmit(false)}>
                  <AiIcon.send size={13} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* History overlay */}
      {showHistory && (
        <div className="mono-ai-overlay">
          <div className="mono-ai-header">
            <div className="mono-ai-header-title">
              <AiIcon.history size={13} />
              <span>Chat History</span>
            </div>
            <div className="mono-ai-header-actions">
              <button
                type="button"
                className="mono-ai-btn-tiny"
                onClick={() => {
                  const md = exportActive('md');
                  void navigator.clipboard?.writeText(md);
                }}
              >
                Copy MD
              </button>
              <button type="button" className="mono-ai-btn-tiny" onClick={clearHistory}>Clear</button>
              <button type="button" className="mono-ai-icon-btn" onClick={() => setShowHistory(false)}>
                <AiIcon.x size={13} />
              </button>
            </div>
          </div>
          <div className="mono-ai-overlay-body">
            <input
              className="mono-ai-input"
              placeholder="Search chats…"
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
            />
            {filteredSessions.map((s) => (
              <div
                key={s.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                  padding: '6px 8px',
                  borderRadius: '3px',
                  border: `1px solid ${s.id === session.id ? 'var(--ms-accent)' : 'var(--ms-border, rgba(255,255,255,0.08))'}`,
                  cursor: 'pointer',
                }}
                onClick={() => selectSession(s.id)}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: '11.5px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.title}</div>
                  <div style={{ fontSize: '10px', color: 'var(--ms-text-faded)' }}>{s.messages.length} msgs · {s.mode}</div>
                </div>
                <button
                  type="button"
                  className="mono-ai-icon-btn"
                  onClick={(e) => { e.stopPropagation(); deleteSession(s.id); }}
                >
                  <AiIcon.trash size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* API Keys overlay */}
      {showKeyModal && (
        <div className="mono-ai-overlay">
          <div className="mono-ai-header">
            <div className="mono-ai-header-title">
              <AiIcon.key size={13} />
              <span>API Keys (Local Device)</span>
            </div>
            <button type="button" className="mono-ai-icon-btn" onClick={() => setShowKeyModal(false)}>
              <AiIcon.x size={13} />
            </button>
          </div>
          <div className="mono-ai-overlay-body">
            <div style={{ fontSize: '10.5px', color: 'var(--ms-text-faded)' }}>
              Stored locally with lightweight obfuscation only (see About for details). Never committed to git or sent anywhere except your selected provider.
            </div>
            {(['openai', 'anthropic', 'gemini', 'openai-compat'] as const).map((prov) => (
              <label key={prov} style={{ display: 'flex', flexDirection: 'column', gap: '3px', fontSize: '11px' }}>
                <span style={{ fontWeight: 600 }}>{prov}</span>
                <input
                  type="password"
                  className="mono-ai-input"
                  placeholder={`Enter ${prov} API key…`}
                  value={keys[prov] || ''}
                  onChange={(e) => setApiKey(prov, e.target.value)}
                />
              </label>
            ))}
            <label style={{ display: 'flex', flexDirection: 'column', gap: '3px', fontSize: '11px' }}>
              <span style={{ fontWeight: 600 }}>Tavily Web Search Key Pool (one key per line)</span>
              <textarea
                className="mono-ai-input"
                style={{ minHeight: '64px', resize: 'vertical' }}
                placeholder={'tvly-key-1\ntvly-key-2'}
                value={keys.tavily || ''}
                onChange={(e) => setTavilyKeysText(e.target.value)}
              />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="mono-ai-btn primary" onClick={() => setShowKeyModal(false)}>Done</button>
            </div>
          </div>
        </div>
      )}

      {/* About / Terms Consent Gate */}
      {(showAbout || termsAcceptedVersion !== MONO_AI_TERMS_VERSION) && (
        <AboutModal
          acceptedVersion={termsAcceptedVersion}
          onAccept={acceptTerms}
          onClose={() => setShowAbout(false)}
        />
      )}
    </div>
  );
};
