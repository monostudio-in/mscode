// src/features/debug/components/DebugOverlays.tsx
import React, { useEffect, useState } from 'react';
import { useDebugStore } from '@/core/debug';
import { Modal } from '@/ui/components/Modal/Modal';
import { t, useLocale } from '@/core/l10n';

export const DebugOverlays: React.FC = () => {
  useLocale();
  const pendingConfirm = useDebugStore((s) => s.pendingConfirm);
  const resolveCommandConfirm = useDebugStore((s) => s.resolveCommandConfirm);
  const [commandExpanded, setCommandExpanded] = useState(false);

  useEffect(() => {
    setCommandExpanded(false);
  }, [pendingConfirm]);

  if (!pendingConfirm) return null;

  const isLongCommand =
    pendingConfirm.command.length > 140 || pendingConfirm.command.includes('\n');
  const displayedCommand =
    isLongCommand && !commandExpanded
      ? `${pendingConfirm.command.slice(0, 140)}…`
      : pendingConfirm.command;

  const cancel = () => resolveCommandConfirm({ allowed: false });
  const allowOnce = () =>
    resolveCommandConfirm({ allowed: true, alwaysAllowForExtension: false });
  const allowAlways = () =>
    resolveCommandConfirm({ allowed: true, alwaysAllowForExtension: true });

  const extensionSummary = pendingConfirm.extensionId
    ? pendingConfirm.extensionVersion
      ? `${pendingConfirm.extensionId} v${pendingConfirm.extensionVersion}`
      : pendingConfirm.extensionId
    : undefined;

  return (
    <Modal
      isOpen={Boolean(pendingConfirm)}
      title={pendingConfirm.title || t('Allow Debug Command')}
      iconName="shield"
      onClose={cancel}
      footerActions={
        <>
          <button
            type="button"
            className="ms-termis-modal-btn secondary"
            onClick={cancel}
          >
            {t('Cancel')}
          </button>
          <button
            type="button"
            className="ms-termis-modal-btn secondary"
            onClick={allowOnce}
          >
            {t('Allow once')}
          </button>
          {pendingConfirm.canAlwaysAllow && pendingConfirm.extensionId ? (
            <button
              type="button"
              className="ms-termis-modal-btn primary"
              onClick={allowAlways}
            >
              {t('Always allow for this extension')}
            </button>
          ) : null}
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12.5 }}>
        <p style={{ margin: 0, color: 'var(--ms-text-main)', lineHeight: 1.5 }}>
          {pendingConfirm.reason === 'runInTerminal'
            ? t('The debug adapter requested to run the following command in the integrated terminal:')
            : t('Start the debug adapter using the following local command?')}
        </p>

        {(pendingConfirm.configName ||
          pendingConfirm.resolvedProgram ||
          pendingConfirm.cwd ||
          extensionSummary) && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'auto 1fr',
              gap: '4px 10px',
              padding: '8px 10px',
              borderRadius: 4,
              background: 'var(--ms-bg-secondary, rgba(128,128,128,0.08))',
              fontSize: 11.5,
              lineHeight: 1.4,
            }}
          >
            {pendingConfirm.configName ? (
              <>
                <span style={{ color: 'var(--ms-text-faded)' }}>{t('Configuration')}:</span>
                <span style={{ color: 'var(--ms-text-main)', wordBreak: 'break-word' }}>
                  {pendingConfirm.configName}
                  {pendingConfirm.debugType ? ` (${pendingConfirm.debugType})` : ''}
                </span>
              </>
            ) : null}
            {pendingConfirm.resolvedProgram ? (
              <>
                <span style={{ color: 'var(--ms-text-faded)' }}>{t('Program')}:</span>
                <span
                  style={{
                    color: 'var(--ms-text-main)',
                    fontFamily: 'var(--ms-editor-font-family)',
                    wordBreak: 'break-all',
                  }}
                >
                  {pendingConfirm.resolvedProgram}
                </span>
              </>
            ) : null}
            {pendingConfirm.cwd ? (
              <>
                <span style={{ color: 'var(--ms-text-faded)' }}>{t('Working directory')}:</span>
                <span
                  style={{
                    color: 'var(--ms-text-main)',
                    fontFamily: 'var(--ms-editor-font-family)',
                    wordBreak: 'break-all',
                  }}
                >
                  {pendingConfirm.cwd}
                </span>
              </>
            ) : null}
            {extensionSummary ? (
              <>
                <span style={{ color: 'var(--ms-text-faded)' }}>{t('Extension')}:</span>
                <span style={{ color: 'var(--ms-text-main)', wordBreak: 'break-all' }}>
                  {extensionSummary}
                </span>
              </>
            ) : null}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <pre
            style={{
              margin: 0,
              padding: '8px 10px',
              borderRadius: 4,
              background: 'var(--ms-code-bg)',
              color: 'var(--ms-code-fg)',
              fontFamily: 'var(--ms-editor-font-family)',
              fontSize: 11.5,
              overflowX: 'auto',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
            }}
          >
            {displayedCommand}
          </pre>
          {isLongCommand ? (
            <button
              type="button"
              className="ms-debug-link-btn"
              style={{ alignSelf: 'flex-start', fontSize: 11 }}
              onClick={() => setCommandExpanded((prev) => !prev)}
            >
              {commandExpanded ? t('Hide full command') : t('Show full command')}
            </button>
          ) : null}
        </div>
      </div>
    </Modal>
  );
};

