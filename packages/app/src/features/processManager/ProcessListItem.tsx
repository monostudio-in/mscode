// src/features/processManager/ProcessListItem.tsx
import React, { useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, formatNumber } from '@/core/l10n';
import { toast } from '@/store/toastStore';
import { openPortInBrowser } from '@/core/processes/portDetector';
import { isProcessActiveStatus, type ProcessInfo } from '@/core/processes/types';

interface ProcessListItemProps {
  process: ProcessInfo;
  selected: boolean;
  onSelect: (id: string) => void;
  onStop: (id: string) => void;
  onKill: (id: string) => void;
  onRestart: (id: string) => void;
  onOpenLogs: (id: string) => void;
}

export function formatUptime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  if (s < 60) return `${formatNumber(s)}s`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  if (m < 60) return `${formatNumber(m)}m ${formatNumber(remS)}s`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return `${formatNumber(h)}h ${formatNumber(remM)}m`;
}

export const ProcessListItem: React.FC<ProcessListItemProps> = ({
  process,
  selected,
  onSelect,
  onStop,
  onKill,
  onRestart,
  onOpenLogs,
}) => {
  const [copied, setCopied] = useState(false);
  const active = isProcessActiveStatus(process.status);
  const isUnresponsive = process.status === 'unresponsive';
  const ramPrefix = process.ramKind === 'rss' ? '~' : '';
  const ramText = `${ramPrefix}${formatNumber(Math.round((process.ramMB || 0) * 10) / 10)} MB`;
  const cpuText = process.hasCpuSample ? `${formatNumber(process.cpuPercent)}%` : '—';

  const handleCopyCmd = (e: React.MouseEvent) => {
    e.stopPropagation();
    const cmd = process.command || '';
    if (!cmd) return;
    navigator.clipboard?.writeText(cmd).then(() => {
      setCopied(true);
      toast.info(t('Command copied to clipboard'));
      setTimeout(() => setCopied(false), 1200);
    }).catch(() => {});
  };

  return (
    <article
      className={`ms-pm-card ${selected ? 'ms-pm-card--selected' : ''} ${
        isUnresponsive ? 'ms-pm-card--unresponsive' : ''
      }`}
      onClick={() => onSelect(process.id)}
    >
      <div className="ms-pm-card-top">
        <div className="ms-pm-card-title-wrap">
          <span className="ms-pm-card-name">{process.name}</span>
          {process.pid > 0 && (
            <span className="ms-pm-pid">PID {process.pid}</span>
          )}
        </div>
        <div className="ms-pm-badges">
          <span className={`ms-pm-badge ms-pm-cat--${process.category.toLowerCase()}`}>
            {process.category.replace('_', ' ')}
          </span>
          <span className={`ms-pm-badge ms-pm-env--${process.environment}`}>
            {process.environment === 'alpine' ? 'Alpine' : 'Native'}
          </span>
          <span className={`ms-pm-badge ms-pm-status--${process.status}`}>
            {t(process.status)}
          </span>
          {process.extensionId && (
            <span className="ms-pm-badge ms-pm-badge--ext" title={process.extensionId}>
              {process.extensionId}
            </span>
          )}
        </div>
      </div>

      <div className="ms-pm-metrics-row">
        <span className="ms-pm-metric">
          <strong>{t('RAM')}:</strong> {ramText}
        </span>
        <span className="ms-pm-metric">
          <strong>{t('CPU')}:</strong> {cpuText}
        </span>
        <span className="ms-pm-metric">
          <strong>{t('Uptime')}:</strong> {formatUptime(process.uptimeSeconds)}
        </span>
      </div>

      {process.ports.length > 0 && (
        <div
          className="ms-pm-ports-row"
          title={t('Ports source: {0}', process.portsSource)}
        >
          {process.ports.map((port) => (
            <button
              key={port}
              type="button"
              className="ms-pm-port-chip"
              title={t('Open :{0} in Mono Browser (source: {1})', port, process.portsSource)}
              onClick={(e) => {
                e.stopPropagation();
                openPortInBrowser(port);
              }}
            >
              <Icon name="globe" size={12} />
              <span>:{port}</span>
              <Icon name="link-external" size={11} />
            </button>
          ))}
        </div>
      )}

      {process.command && (
        <div className="ms-pm-cmd-box" onClick={(e) => e.stopPropagation()}>
          <code className="ms-pm-cmd-text">{process.command}</code>
          <button
            type="button"
            className="ms-pm-icon-btn"
            title={t('Copy Command')}
            aria-label={t('Copy Command')}
            onClick={handleCopyCmd}
          >
            <Icon name={copied ? 'check' : 'copy'} size={13} />
          </button>
        </div>
      )}

      {isUnresponsive && (
        <div className="ms-pm-unresponsive-hint">
          <Icon name="warning" size={13} />
          <span>{t('Stop did not respond — Force Kill recommended')}</span>
        </div>
      )}

      {process.exit && !active && (
        <div className="ms-pm-exit-line">
          <span>
            {process.exit.signal
              ? t('Exited via {0} (code {1})', process.exit.signal, process.exit.code ?? '?')
              : t('Exited with code {0}', process.exit.code ?? 0)}
          </span>
          {process.exit.hint === 'android-phantom-killer' && (
            <span className="ms-pm-chip ms-pm-chip--warn">
              {t('Android Phantom Process Killer')}
            </span>
          )}
        </div>
      )}

      <div className="ms-pm-card-actions" onClick={(e) => e.stopPropagation()}>
        {process.restartable !== 'no' && (
          <button
            type="button"
            className="ms-pm-btn ms-pm-btn--ghost"
            onClick={() => onRestart(process.id)}
          >
            <Icon name="debug-restart" size={13} />
            <span>{t('Restart')}</span>
          </button>
        )}

        {active && (
          <button
            type="button"
            className="ms-pm-btn ms-pm-btn--secondary"
            disabled={process.status === 'stopping'}
            onClick={() => onStop(process.id)}
          >
            <Icon name="stop" size={13} />
            <span>{process.status === 'stopping' ? t('Stopping…') : t('Stop')}</span>
          </button>
        )}

        {active && (
          <button
            type="button"
            className={`ms-pm-btn ${
              isUnresponsive ? 'ms-pm-btn--danger-strong' : 'ms-pm-btn--danger'
            }`}
            onClick={() => onKill(process.id)}
          >
            <Icon name="debug-stop" size={13} />
            <span>{t('Kill')}</span>
          </button>
        )}

        <button
          type="button"
          className="ms-pm-btn ms-pm-btn--ghost ms-pm-btn--logs"
          onClick={() => onOpenLogs(process.id)}
        >
          <Icon name="output" size={13} />
          <span>{t('Logs')}</span>
        </button>
      </div>
    </article>
  );
};
