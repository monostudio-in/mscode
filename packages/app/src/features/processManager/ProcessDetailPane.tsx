// src/features/processManager/ProcessDetailPane.tsx
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Button } from '@/ui/components/Button/Button';
import { t, formatNumber } from '@/core/l10n';
import { toast } from '@/store/toastStore';
import {
  getProcessLogText,
  subscribeProcessLog,
  useProcessRegistryStore,
} from '@/core/processes/processRegistryStore';
import { maskEnvRecord } from '@/core/processes/secretMasker';
import type { ProcessInfo } from '@/core/processes/types';

interface ProcessDetailPaneProps {
  process: ProcessInfo | null;
  showBackButton?: boolean;
  onBack?: () => void;
}

export const ProcessDetailPane: React.FC<ProcessDetailPaneProps> = ({
  process,
  showBackButton,
  onBack,
}) => {
  const clearLogs = useProcessRegistryStore((s) => s.clearLogs);
  const [logText, setLogText] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [wordWrap, setWordWrap] = useState(true);
  const [infoOpen, setInfoOpen] = useState(false);
  const preRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (!process) {
      setLogText('');
      return;
    }
    setLogText(getProcessLogText(process.id));
    const unsub = subscribeProcessLog(process.id, () => {
      setLogText(getProcessLogText(process.id));
    });
    return unsub;
  }, [process?.id]);

  useEffect(() => {
    if (!autoScroll || !preRef.current) return;
    preRef.current.scrollTop = preRef.current.scrollHeight;
  }, [logText, autoScroll]);

  if (!process) {
    return (
      <div className="ms-pm-detail-empty">
        <Icon name="output" size={28} />
        <p>{t('Select a process to inspect logs and metadata')}</p>
      </div>
    );
  }

  const maskedEnv = maskEnvRecord(process.env);
  const envKeys = Array.from(
    new Set([...(process.envKeys ?? []), ...Object.keys(maskedEnv)]),
  );

  return (
    <div className="ms-pm-detail-pane">
      <div className="ms-pm-detail-header">
        <div className="ms-pm-detail-title">
          {showBackButton && (
            <Button
              variant="ghost"
              iconOnly
              radius="2px"
              className="ms-pm-compact-icon-btn"
              onClick={onBack}
              aria-label={t('Back')}
              title={t('Back')}
            >
              <Icon name="arrow-left" size={15} />
            </Button>
          )}
          <span className="ms-pm-detail-name">{process.name}</span>
          {process.pid > 0 && <span className="ms-pm-pid">PID {process.pid}</span>}
        </div>

        <div className="ms-pm-detail-tools">
          <Button
            variant={autoScroll ? 'type1' : 'ghost'}
            narrow
            radius="2px"
            className={`ms-pm-tool-btn ${autoScroll ? 'is-active' : ''}`}
            title={t('Auto-scroll logs')}
            aria-pressed={autoScroll}
            icon={<Icon name="arrow-down" size={12} />}
            onClick={() => setAutoScroll((v) => !v)}
          >
            {t('Tail')}
          </Button>
          <Button
            variant={wordWrap ? 'type1' : 'ghost'}
            iconOnly
            radius="2px"
            className={`ms-pm-compact-icon-btn ms-pm-tool-btn ${wordWrap ? 'is-active' : ''}`}
            title={t('Toggle word wrap')}
            aria-label={t('Toggle word wrap')}
            aria-pressed={wordWrap}
            onClick={() => setWordWrap((v) => !v)}
          >
            <Icon name="word-wrap" size={13} />
          </Button>
          <Button
            variant="ghost"
            iconOnly
            radius="2px"
            className="ms-pm-compact-icon-btn ms-pm-tool-btn"
            title={t('Copy logs')}
            aria-label={t('Copy logs')}
            onClick={() => {
              navigator.clipboard?.writeText(logText).then(() => {
                toast.info(t('Logs copied to clipboard'));
              }).catch(() => {});
            }}
          >
            <Icon name="copy" size={13} />
          </Button>
          <Button
            variant="ghost"
            iconOnly
            radius="2px"
            className="ms-pm-compact-icon-btn ms-pm-tool-btn"
            title={t('Clear logs')}
            aria-label={t('Clear logs')}
            onClick={() => {
              clearLogs(process.id);
              setLogText('');
            }}
          >
            <Icon name="clear-all" size={13} />
          </Button>
        </div>
      </div>

      <div className="ms-pm-detail-meta-toggle">
        <button
          type="button"
          className="ms-pm-meta-btn"
          onClick={() => setInfoOpen((v) => !v)}
        >
          <Icon name={infoOpen ? 'chevron-down' : 'chevron-right'} size={13} />
          <span>{t('Details, Environment & Restart History')}</span>
        </button>
        {infoOpen && (
          <div className="ms-pm-detail-meta">
            <div>
              <strong>{t('Command')}:</strong> <code>{process.command}</code>
            </div>
            <div>
              <strong>{t('Working Dir')}:</strong> <code>{process.cwd || '/'}</code>
            </div>
            <div>
              <strong>{t('Ports')}:</strong>{' '}
              {process.ports.length > 0
                ? `${process.ports.join(', ')} (${process.portsSource})`
                : t('None')}
            </div>
            <div>
              <strong>{t('Environment Keys')}:</strong>{' '}
              {envKeys.length > 0 ? envKeys.join(', ') : t('Inherited default')}
            </div>
            {process.exit && (
              <div>
                <strong>{t('Exit Info')}:</strong>{' '}
                {t(
                  'code={0}, signal={1}',
                  process.exit.code ?? 'null',
                  process.exit.signal ?? 'null',
                )}
                {process.exit.hint ? ` (${process.exit.hint})` : ''}
              </div>
            )}
            {process.restartHistory && process.restartHistory.length > 0 && (
              <div>
                <strong>{t('Restarts')}:</strong>{' '}
                {formatNumber(process.restartHistory.length)} (
                {process.restartHistory
                  .map((r) => new Date(r.at).toLocaleTimeString())
                  .join(', ')}
                )
              </div>
            )}
          </div>
        )}
      </div>

      <pre
        ref={preRef}
        className={`ms-pm-log-view ${wordWrap ? 'ms-pm-log-view--wrap' : ''}`}
      >
        {logText || t('No log output recorded yet.')}
      </pre>
    </div>
  );
};
