// src/core/security/TerminalCommandPermissionModal.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { taskManager } from '@/core/extensionAPI/tasks/taskManager';
import { t, useLocale } from '@/core/l10n';
import { useCommandPermissionStore } from './terminalCommandPermissionStore';
import './TerminalCommandPermissionModal.css';

function renderHighlightedCommand(command: string, dangerTokens: string[], isCritical: boolean): React.ReactNode {
  if (!isCritical || dangerTokens.length === 0) {
    return command;
  }
  const escaped = dangerTokens
    .filter((tok) => tok.length >= 2)
    .sort((a, b) => b.length - a.length)
    .map((tok) => tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escaped.length === 0) return command;

  const regex = new RegExp(`(${escaped.join('|')})`, 'g');
  const parts = command.split(regex);
  return parts.map((part, idx) =>
    dangerTokens.includes(part) ? (
      <span key={idx} className="ms-cmd-perm-danger-highlight">
        {part}
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
}

export const TerminalCommandPermissionModal: React.FC = () => {
  useLocale();
  const activePrompt = useCommandPermissionStore((s) => s.activePrompt);
  const respondActive = useCommandPermissionStore((s) => s.respondActive);

  const [askAlways, setAskAlways] = useState(true);
  const [docsExpanded, setDocsExpanded] = useState(true);
  const [countdown, setCountdown] = useState(0);
  const [helpText, setHelpText] = useState<string | null>(null);
  const [loadingHelp, setLoadingHelp] = useState(false);

  const isCritical = activePrompt?.parsed.overallRisk === 'critical';

  // Reset modal transient state on each prompt and enforce 2s safety delay on critical commands
  useEffect(() => {
    if (!activePrompt) return;
    setAskAlways(true);
    setDocsExpanded(true);
    setHelpText(null);
    setLoadingHelp(false);

    if (activePrompt.parsed.overallRisk === 'critical') {
      setCountdown(2);
      const t1 = window.setTimeout(() => setCountdown(1), 1000);
      const t2 = window.setTimeout(() => setCountdown(0), 2000);
      return () => {
        window.clearTimeout(t1);
        window.clearTimeout(t2);
      };
    }
    setCountdown(0);
    return undefined;
  }, [activePrompt?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const undocumentedBaseCmd = useMemo(() => {
    if (!activePrompt) return null;
    const missing = activePrompt.parsed.segments.find((s) => !s.doc.isDocumented && s.baseCommand);
    return missing?.baseCommand ?? null;
  }, [activePrompt]);

  const handleViewHelp = async () => {
    if (!undocumentedBaseCmd || loadingHelp) return;
    setLoadingHelp(true);
    let out = '';
    try {
      const cmdSafe = undocumentedBaseCmd.replace(/[^a-zA-Z0-9._-]/g, '');
      const job = taskManager.execute(
        `${cmdSafe} --help 2>&1 | head -n 40`,
        '/',
        (chunk) => {
          out += chunk;
        },
        false,
        activePrompt?.execType ?? 'proot',
      );
      await job.result;
      setHelpText(out.trim() || t('No --help output available for "{0}".', cmdSafe));
    } catch (err: any) {
      setHelpText(String(err?.message || err));
    } finally {
      setLoadingHelp(false);
    }
  };

  if (!activePrompt) return null;

  const { parsed, source, sourceLabel } = activePrompt;
  const sourceTitle =
    source === 'extension'
      ? t('Extension: {0}', sourceLabel || 'Extension')
      : source === 'installer'
        ? t('Runtime Installer: {0}', sourceLabel || 'Installer')
        : t('Background Task: {0}', sourceLabel || 'Task');

  const allowOnceDisabled = isCritical && countdown > 0;

  return (
    <Modal
      isOpen={Boolean(activePrompt)}
      title={t('Command Security Approval')}
      iconName={isCritical ? 'error' : 'warning'}
      onClose={() => respondActive('deny', true)}
      closeOnBackdrop={false}
      className="ms-cmd-perm-modal"
      footerActions={
        <div className="ms-cmd-perm-footer">
          <button
            type="button"
            className="ms-cmd-perm-btn deny"
            onClick={() => respondActive('deny', true)}
          >
            {t('Deny')}
          </button>
          <button
            type="button"
            className="ms-cmd-perm-btn session"
            disabled={allowOnceDisabled}
            onClick={() => respondActive('allow-session', askAlways)}
          >
            {t('Allow this session')}
          </button>
          <button
            type="button"
            className={`ms-cmd-perm-btn primary${isCritical ? ' is-critical' : ''}`}
            disabled={allowOnceDisabled}
            onClick={() => respondActive('allow-once', askAlways)}
          >
            {allowOnceDisabled
              ? t('Allow once ({0}s)', countdown)
              : t('Allow once')}
          </button>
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

      <div className="ms-cmd-perm-preview">
        {renderHighlightedCommand(parsed.rawCommand, parsed.dangerTokens, isCritical)}
      </div>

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
            {parsed.segments
              .filter((seg, idx, arr) => seg.baseCommand && arr.findIndex((x) => x.baseCommand === seg.baseCommand) === idx)
              .map((seg) => (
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

            {undocumentedBaseCmd && (
              <div>
                <button
                  type="button"
                  className="ms-cmd-perm-help-btn"
                  disabled={loadingHelp}
                  onClick={() => void handleViewHelp()}
                >
                  <Icon name="question" size={13} />
                  <span>
                    {loadingHelp ? t('Loading --help...') : t('View --help')}
                  </span>
                </button>
                {helpText && <pre className="ms-cmd-perm-help-pre">{helpText}</pre>}
              </div>
            )}
          </div>
        )}
      </div>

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
