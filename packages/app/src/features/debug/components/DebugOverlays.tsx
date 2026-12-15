// src/features/debug/components/DebugOverlays.tsx
import React from 'react';
import { useDebugStore } from '@/core/debug';
import { Modal } from '@/ui/components/Modal/Modal';
import { t, useLocale } from '@/core/l10n';

export const DebugOverlays: React.FC = () => {
  useLocale();
  const pendingConfirm = useDebugStore((s) => s.pendingConfirm);
  const resolveCommandConfirm = useDebugStore((s) => s.resolveCommandConfirm);

  if (!pendingConfirm) return null;

  return (
    <Modal
      isOpen={Boolean(pendingConfirm)}
      title={pendingConfirm.title || t('Allow Debug Command')}
      iconName="shield"
      onClose={() => resolveCommandConfirm(false)}
      footerActions={
        <>
          <button
            type="button"
            className="ms-termis-modal-btn secondary"
            onClick={() => resolveCommandConfirm(false)}
          >
            {t('Cancel')}
          </button>
          <button
            type="button"
            className="ms-termis-modal-btn primary"
            onClick={() => resolveCommandConfirm(true)}
          >
            {t('Allow & Run')}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12.5 }}>
        <p style={{ margin: 0, color: 'var(--ms-text-main)', lineHeight: 1.5 }}>
          {pendingConfirm.reason === 'runInTerminal'
            ? t('The debug adapter requested to run the following command in the integrated terminal:')
            : t('Start the debug adapter using the following local command?')}
        </p>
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
          {pendingConfirm.command}
        </pre>
        {pendingConfirm.cwd ? (
          <div style={{ fontSize: 11, color: 'var(--ms-text-faded)' }}>
            {t('Working directory')}: {pendingConfirm.cwd}
          </div>
        ) : null}
      </div>
    </Modal>
  );
};
