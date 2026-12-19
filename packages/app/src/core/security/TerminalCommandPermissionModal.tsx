// src/core/security/TerminalCommandPermissionModal.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import type { DangerSpan } from './commandRiskParser';
import {
  useCommandPermissionStore,
  type CommandPermissionDecision,
  type PendingCommandPrompt,
} from './terminalCommandPermissionStore';
import './TerminalCommandPermissionModal.css';

function renderHighlightedCommand(command: string, dangerSpans: DangerSpan[], isCritical: boolean): React.ReactNode {
  if (!isCritical || !dangerSpans || dangerSpans.length === 0) {
    return command;
  }

  const nodes: React.ReactNode[] = [];
  let cursor = 0;

  for (let i = 0; i < dangerSpans.length; i++) {
    const span = dangerSpans[i]!;
    const start = Math.max(cursor, Math.min(command.length, span.start));
    const end = Math.max(start, Math.min(command.length, span.end));
    if (start > cursor) {
      nodes.push(<React.Fragment key={`t-${i}-${cursor}`}>{command.slice(cursor, start)}</React.Fragment>);
    }
    if (end > start) {
      nodes.push(
        <span key={`d-${i}-${start}`} className="ms-cmd-perm-danger-highlight">
          {command.slice(start, end)}
        </span>,
      );
    }
    cursor = end;
  }

  if (cursor < command.length) {
    nodes.push(<React.Fragment key={`tail-${cursor}`}>{command.slice(cursor)}</React.Fragment>);
  }

  return nodes;
}

interface PromptDialogProps {
  prompt: PendingCommandPrompt;
  onRespond: (decision: CommandPermissionDecision, askAlwaysNextTime?: boolean) => void;
}

const PermissionPromptDialog: React.FC<PromptDialogProps> = ({ prompt, onRespond }) => {
  const isCritical = prompt.parsed.overallRisk === 'critical';
  const hasReason = Boolean(prompt.reason && prompt.reason.trim());

  const [askAlways, setAskAlways] = useState(true);
  const [docsExpanded, setDocsExpanded] = useState(true);
  // Security guard: critical commands always show raw highlighted command automatically
  const [rawExpanded, setRawExpanded] = useState(isCritical || !hasReason);
  const [countdown, setCountdown] = useState(isCritical ? 2 : 0);

  useEffect(() => {
    if (!isCritical) return undefined;
    const t1 = window.setTimeout(() => setCountdown(1), 1000);
    const t2 = window.setTimeout(() => setCountdown(0), 2000);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [isCritical]);

  // Strictly show built-in documented commands only (omit shell syntax / undocumented tokens)
  const documentedSegments = useMemo(() => {
    const seen = new Set<string>();
    return prompt.parsed.segments.filter((seg) => {
      if (!seg.baseCommand || !seg.doc.isDocumented) return false;
      if (seen.has(seg.baseCommand)) return false;
      seen.add(seg.baseCommand);
      return true;
    });
  }, [prompt]);

  const { parsed, source, sourceLabel, reason } = prompt;
  const sourceTitle =
    source === 'extension'
      ? t('Extension: {0}', sourceLabel || 'Extension')
      : source === 'installer'
        ? t('Runtime Installer: {0}', sourceLabel || 'Installer')
        : t('Background Task: {0}', sourceLabel || 'Task');

  const allowOnceDisabled = isCritical && countdown > 0;

  return (
    <Modal
      isOpen
      title={t('Command Security Approval')}
      iconName={isCritical ? 'error' : 'warning'}
      onClose={() => onRespond('deny', true)}
      closeOnBackdrop={false}
      className="ms-cmd-perm-modal"
      footerActions={
        <div className="ms-cmd-perm-footer">
          <button
            type="button"
            className="ms-cmd-perm-btn deny"
            onClick={() => onRespond('deny', true)}
          >
            {t('Deny')}
          </button>
          <button
            type="button"
            className="ms-cmd-perm-btn session"
            disabled={allowOnceDisabled}
            onClick={() => onRespond('allow-once', askAlways)}
          >
            {allowOnceDisabled
              ? t('Once ({0}s)', countdown)
              : t('Once')}
          </button>
          <button
            type="button"
            className="ms-cmd-perm-btn session"
            disabled={allowOnceDisabled}
            onClick={() => onRespond('allow-session', askAlways)}
          >
            {t('Allow this session')}
          </button>
          {prompt.sourceLabel && (
            <button
              type="button"
              className={`ms-cmd-perm-btn primary${isCritical ? ' is-critical' : ''}`}
              disabled={allowOnceDisabled}
              onClick={() => onRespond('allow-always', askAlways)}
            >
              {t('Allow always')}
            </button>
          )}
        </div>
      }
    >
      <div className="ms-cmd-perm-top">
        <span className={`ms-cmd-perm-badge ${isCritical ? 'is-critical' : 'is-moderate'}`}>
          <Icon name={isCritical ? 'error' : 'warning'} size={13} />
          {isCritical ? t('CRITICAL') : t('MODERATE')}
        </span>
        <span className="ms-cmd-perm-source">{sourceTitle}</span>
      </div>

      {hasReason && (
        <div className={`ms-cmd-perm-reason${isCritical ? ' is-critical' : ''}`}>
          <Icon name={isCritical ? 'error' : 'info'} size={14} />
          <span>{reason}</span>
        </div>
      )}

      {isCritical && hasReason && (
        <div className="ms-cmd-perm-critical-alert">
          {t('Critical operation detected in command — inspect highlighted tokens carefully before allowing.')}
        </div>
      )}

      {hasReason && !isCritical && (
        <button
          type="button"
          className="ms-cmd-perm-raw-toggle"
          onClick={() => setRawExpanded((v) => !v)}
        >
          <Icon name={rawExpanded ? 'chevron-down' : 'chevron-right'} size={13} />
          <span>{rawExpanded ? t('Hide raw command') : t('Show raw command')}</span>
        </button>
      )}

      {rawExpanded && (
        <div className="ms-cmd-perm-preview">
          {renderHighlightedCommand(parsed.rawCommand, parsed.dangerSpans, isCritical)}
        </div>
      )}

      {documentedSegments.length > 0 && (
        <div className="ms-cmd-perm-docs">
          <button
            type="button"
            className="ms-cmd-perm-docs-head"
            onClick={() => setDocsExpanded((v) => !v)}
          >
            <span>{t('Command Documentation & Flags')}</span>
            <Icon name={docsExpanded ? 'chevron-down' : 'chevron-right'} size={14} />
          </button>

          {docsExpanded && (
            <div className="ms-cmd-perm-docs-body">
              {documentedSegments.map((seg) => (
                <div key={seg.baseCommand} className="ms-cmd-perm-doc-item">
                  <div>
                    <span className="ms-cmd-perm-doc-cmd">{seg.baseCommand}</span>
                    <span> — {seg.doc.summary}</span>
                  </div>
                  {seg.doc.matchedFlags.length > 0 && (
                    <div className="ms-cmd-perm-flag-list">
                      {seg.doc.matchedFlags.map((fl) => (
                        <div key={fl.flag}>
                          <span className="ms-cmd-perm-flag-code">{fl.flag}</span>
                          <span>{fl.description}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {seg.reasons.map((r) => (
                    <div key={r} style={{ color: isCritical ? '#ff8080' : '#e5b822' }}>
                      • {t(r)}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <label className="ms-cmd-perm-check">
        <input
          type="checkbox"
          checked={askAlways}
          onChange={(e) => setAskAlways(e.target.checked)}
        />
        <span>{t('Ask always for sensitive commands')}</span>
      </label>
    </Modal>
  );
};

export const TerminalCommandPermissionModal: React.FC = () => {
  useLocale();
  const activePrompt = useCommandPermissionStore((s) => s.activePrompt);
  const respondActive = useCommandPermissionStore((s) => s.respondActive);

  if (!activePrompt) return null;
  return <PermissionPromptDialog key={activePrompt.id} prompt={activePrompt} onRespond={respondActive} />;
};
