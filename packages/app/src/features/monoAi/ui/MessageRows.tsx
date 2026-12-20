// Memoized Copilot-exact rail timeline rows: ThinkingRow, ToolRow, TerminalBlock, DiffCard, WebResultsRow, PlanCard, ApprovalCard, QuestionCard, MarkdownRenderer.

import React, { useState } from 'react';
import type {
  ApprovalDecision,
  ApprovalRequest,
  FileDiffSnapshot,
  PlanState,
  QuestionRequest,
  ToolCallPart,
  ToolResultPart,
} from '../types';
import { computeSimpleDiff } from '../checkpoints/checkpointStore';
import { AiIcon, ToolKindIcon } from './icons';

// ── Safe lightweight markdown renderer (no raw innerHTML) ───────────────────

export const MarkdownText: React.FC<{ text: string; onCopy?: (code: string) => void }> = React.memo(({ text, onCopy }) => {
  if (!text) return null;
  const segments = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="mono-ai-markdown">
      {segments.map((seg, i) => {
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const inner = seg.slice(3, -3);
          const nl = inner.indexOf('\n');
          const lang = nl >= 0 ? inner.slice(0, nl).trim() : '';
          const code = nl >= 0 ? inner.slice(nl + 1) : inner;
          return (
            <div key={i} style={{ position: 'relative', margin: '6px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '10px', color: 'var(--ms-text-faded)', padding: '2px 6px', border: '1px solid var(--ms-border, rgba(255,255,255,0.1))', borderBottom: 'none', borderRadius: '3px 3px 0 0', background: 'var(--ms-bg-2, rgba(255,255,255,0.04))' }}>
                <span>{lang || 'code'}</span>
                <button
                  type="button"
                  className="mono-ai-btn-tiny"
                  onClick={() => {
                    void navigator.clipboard?.writeText(code);
                    onCopy?.(code);
                  }}
                >
                  Copy
                </button>
              </div>
              <pre style={{ margin: 0, borderRadius: '0 0 3px 3px' }}><code>{code}</code></pre>
            </div>
          );
        }

        const paragraphs = seg.split(/\n{2,}/).filter((p) => p.trim().length > 0);
        return (
          <React.Fragment key={i}>
            {paragraphs.map((p, pi) => {
              const inlineParts = p.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
              return (
                <p key={pi}>
                  {inlineParts.map((ip, ii) => {
                    if (ip.startsWith('`') && ip.endsWith('`')) {
                      return <code key={ii}>{ip.slice(1, -1)}</code>;
                    }
                    if (ip.startsWith('**') && ip.endsWith('**')) {
                      return <strong key={ii}>{ip.slice(2, -2)}</strong>;
                    }
                    return <React.Fragment key={ii}>{ip}</React.Fragment>;
                  })}
                </p>
              );
            })}
          </React.Fragment>
        );
      })}
    </div>
  );
});

// ── ThinkingRow ─────────────────────────────────────────────────────────────

export const ThinkingRow: React.FC<{ text: string; durationMs?: number; running?: boolean }> = React.memo(
  ({ text, durationMs, running }) => {
    const [open, setOpen] = useState(Boolean(running));
    if (!text) return null;
    const secs = durationMs ? `${Math.max(1, Math.round(durationMs / 1000))}s` : '';
    return (
      <div className="mono-ai-step-row">
        <button type="button" className="mono-ai-step-header" onClick={() => setOpen((o) => !o)}>
          <AiIcon.brain size={12} />
          <span className="mono-ai-step-title">{running ? 'Thinking…' : `Thought${secs ? ` for ${secs}` : ''}`}</span>
          <span className="mono-ai-step-detail" />
          {open ? <AiIcon.chevronDown size={10} /> : <AiIcon.chevronRight size={10} />}
        </button>
        {open && <div className="mono-ai-step-body" style={{ color: 'var(--ms-text-faded)' }}>{text}</div>}
      </div>
    );
  },
);

// ── TerminalBlock (tight padding, collapsed on success, auto-expanded on error) ──

export const TerminalBlock: React.FC<{
  command: string;
  output: string;
  exitCode?: number;
  durationMs?: number;
  running?: boolean;
}> = React.memo(({ command, output, exitCode, durationMs, running }) => {
  const failed = !running && exitCode !== undefined && exitCode !== 0;
  const [open, setOpen] = useState(Boolean(running || failed));
  const dotClass = running ? 'run' : failed ? 'err' : 'ok';

  return (
    <div className="mono-ai-term">
      <button type="button" className="mono-ai-term-head" onClick={() => setOpen((o) => !o)}>
        <span className={`mono-ai-dot ${dotClass}`} />
        <span style={{ color: 'var(--ms-text-faded)' }}>$</span>
        <span className="mono-ai-term-cmd">{command}</span>
        {durationMs !== undefined && !running && (
          <span style={{ color: 'var(--ms-text-faded)', fontSize: '10px' }}>{(durationMs / 1000).toFixed(1)}s</span>
        )}
        {exitCode !== undefined && !running && (
          <span style={{ color: failed ? '#f85149' : '#3fb950', fontSize: '10px' }}>({exitCode})</span>
        )}
        {open ? <AiIcon.chevronDown size={10} /> : <AiIcon.chevronRight size={10} />}
      </button>
      {open && (
        <div className="mono-ai-term-body">
          {output || (running ? 'Running…' : '(no output)')}
        </div>
      )}
    </div>
  );
});

// ── DiffCard / FileEditRow ──────────────────────────────────────────────────

export const DiffCard: React.FC<{
  snap: FileDiffSnapshot;
  onKeep?: () => void;
  onUndo?: () => void;
}> = React.memo(({ snap, onKeep, onUndo }) => {
  const [open, setOpen] = useState(false);
  const name = snap.filePath.split(/[\\/]/).pop() || snap.filePath;
  const diffLines = open && snap.after !== undefined ? computeSimpleDiff(snap.before, snap.after).lines : [];

  return (
    <div className="mono-ai-diff-card">
      <div className="mono-ai-diff-head" onClick={() => setOpen((o) => !o)}>
        <AiIcon.edit size={12} />
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'var(--ms-font-mono, monospace)', fontSize: '11px' }}>
          {name}
        </span>
        <span className="mono-ai-diff-add">+{snap.added}</span>
        <span className="mono-ai-diff-rem">−{snap.removed}</span>
        {onKeep && !snap.kept && !snap.undone && (
          <button type="button" className="mono-ai-btn-tiny" onClick={(e) => { e.stopPropagation(); onKeep(); }}>Keep</button>
        )}
        {onUndo && !snap.undone && (
          <button type="button" className="mono-ai-btn-tiny" onClick={(e) => { e.stopPropagation(); onUndo(); }}>Undo</button>
        )}
        {snap.kept && <span style={{ fontSize: '10px', color: '#3fb950' }}>kept</span>}
        {snap.undone && <span style={{ fontSize: '10px', color: 'var(--ms-text-faded)' }}>undone</span>}
        {open ? <AiIcon.chevronDown size={10} /> : <AiIcon.chevronRight size={10} />}
      </div>
      {open && diffLines.length > 0 && (
        <div className="mono-ai-diff-lines">
          {diffLines.slice(0, 120).map((ln, idx) => (
            <div key={idx} className={`mono-ai-diff-line ${ln.kind}`}>
              {ln.kind === 'add' ? '+ ' : ln.kind === 'remove' ? '- ' : '  '}
              {ln.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

// ── Generic ToolRow ─────────────────────────────────────────────────────────

export const ToolRow: React.FC<{
  call?: ToolCallPart;
  result?: ToolResultPart;
  running?: boolean;
  progressText?: string;
}> = React.memo(({ call, result, running, progressText }) => {
  const name = call?.name || result?.name || 'tool';
  const [open, setOpen] = useState(false);

  if (name === 'run_command' || result?.meta?.kind === 'terminal') {
    return (
      <TerminalBlock
        command={result?.meta?.command || call?.args?.command || 'command'}
        output={result?.content || progressText || ''}
        exitCode={result?.meta?.exitCode}
        durationMs={result?.meta?.durationMs ?? result?.durationMs}
        running={running}
      />
    );
  }

  if (result?.meta?.kind === 'web' && Array.isArray(result.meta.results)) {
    return (
      <div className="mono-ai-step-row">
        <button type="button" className="mono-ai-step-header" onClick={() => setOpen((o) => !o)}>
          <AiIcon.globe size={12} />
          <span className="mono-ai-step-title">Web search</span>
          <span className="mono-ai-step-detail">{result.meta.query} ({result.meta.results.length})</span>
          {open ? <AiIcon.chevronDown size={10} /> : <AiIcon.chevronRight size={10} />}
        </button>
        {open && (
          <div className="mono-ai-step-body" style={{ fontFamily: 'var(--ms-font-ui, sans-serif)' }}>
            {result.meta.results.map((r: any, idx: number) => (
              <div key={idx} style={{ marginBottom: '4px' }}>
                <div className="mono-ai-web-link">
                  <AiIcon.globe size={10} />
                  <span>{r.title} ({r.domain})</span>
                </div>
                <div style={{ fontSize: '10.5px', color: 'var(--ms-text-faded)' }}>{r.snippet}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const detail = call?.args?.path || call?.args?.query || call?.args?.id || call?.args?.url || '';
  return (
    <div className="mono-ai-step-row">
      <button type="button" className="mono-ai-step-header" onClick={() => setOpen((o) => !o)}>
        {running ? <AiIcon.spinner size={12} /> : <ToolKindIcon name={name} />}
        <span className="mono-ai-step-title">{name}</span>
        <span className="mono-ai-step-detail">{detail}</span>
        {!running && result && (
          result.ok ? <AiIcon.check size={11} /> : <AiIcon.alert size={11} />
        )}
        {open ? <AiIcon.chevronDown size={10} /> : <AiIcon.chevronRight size={10} />}
      </button>
      {open && (
        <div className="mono-ai-step-body">
          {call && <div style={{ color: 'var(--ms-text-faded)', marginBottom: '4px' }}>args: {JSON.stringify(call.args)}</div>}
          {result ? result.content : progressText || 'Running…'}
        </div>
      )}
    </div>
  );
});

// ── PlanCard ────────────────────────────────────────────────────────────────

export const PlanCard: React.FC<{ plan: PlanState; onStart?: () => void }> = ({ plan, onStart }) => {
  const doneCount = plan.steps.filter((s) => s.status === 'done').length;
  return (
    <div className="mono-ai-card">
      <div className="mono-ai-card-title">
        <AiIcon.listTodo size={13} />
        <span style={{ flex: 1 }}>{plan.title || 'Plan'}</span>
        <span style={{ fontSize: '10.5px', color: 'var(--ms-text-faded)' }}>{doneCount}/{plan.steps.length}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
        {plan.steps.map((s) => (
          <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', color: s.status === 'done' ? 'var(--ms-text-faded)' : 'var(--ms-text-main)' }}>
            {s.status === 'done' ? <AiIcon.check size={11} /> : s.status === 'in_progress' ? <AiIcon.spinner size={11} /> : <span className="mono-ai-dot" style={{ background: 'var(--ms-border, #666)' }} />}
            <span style={{ textDecoration: s.status === 'done' ? 'line-through' : 'none' }}>{s.text}</span>
          </div>
        ))}
      </div>
      {!plan.approved && onStart && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="mono-ai-btn primary" onClick={onStart}>Start Plan</button>
        </div>
      )}
    </div>
  );
};

// ── ApprovalCard ────────────────────────────────────────────────────────────

export const ApprovalCard: React.FC<{ req: ApprovalRequest; onDecide: (d: ApprovalDecision) => void }> = ({ req, onDecide }) => {
  const [editedCmd, setEditedCmd] = useState(req.editableCommand || '');
  return (
    <div className="mono-ai-card" style={{ borderColor: 'rgba(210, 153, 34, 0.5)' }}>
      <div className="mono-ai-card-title">
        <AiIcon.alert size={13} />
        <span>Approval required: {req.toolName}</span>
      </div>
      {req.editableCommand !== undefined ? (
        <input className="mono-ai-input" value={editedCmd} onChange={(e) => setEditedCmd(e.target.value)} />
      ) : (
        <div style={{ fontFamily: 'var(--ms-font-mono, monospace)', fontSize: '10.5px', color: 'var(--ms-text-faded)', wordBreak: 'break-word' }}>
          {req.summary}
        </div>
      )}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        <button type="button" className="mono-ai-btn primary" onClick={() => onDecide({ action: 'allow_once', ...(req.editableCommand !== undefined ? { editedCommand: editedCmd } : {}) })}>
          Allow once
        </button>
        <button type="button" className="mono-ai-btn" onClick={() => onDecide({ action: 'allow_session' })}>
          Always (session)
        </button>
        <button type="button" className="mono-ai-btn" onClick={() => onDecide({ action: 'deny' })}>
          Deny
        </button>
      </div>
    </div>
  );
};

// ── QuestionCard ────────────────────────────────────────────────────────────

export const QuestionCard: React.FC<{ req: QuestionRequest; onAnswer: (ans: string) => void }> = ({ req, onAnswer }) => {
  const [freeText, setFreeText] = useState('');
  return (
    <div className="mono-ai-card">
      <div className="mono-ai-card-title">{req.question}</div>
      {req.options && req.options.length > 0 && (
        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
          {req.options.map((opt) => (
            <button key={opt} type="button" className="mono-ai-btn" onClick={() => onAnswer(opt)}>{opt}</button>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: '4px' }}>
        <input
          className="mono-ai-input"
          placeholder="Type answer…"
          value={freeText}
          onChange={(e) => setFreeText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && freeText.trim()) onAnswer(freeText.trim()); }}
        />
        <button type="button" className="mono-ai-btn primary" onClick={() => freeText.trim() && onAnswer(freeText.trim())}>Send</button>
      </div>
    </div>
  );
};
