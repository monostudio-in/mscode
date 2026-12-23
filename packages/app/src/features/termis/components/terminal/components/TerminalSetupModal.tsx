// packages/app/src/features/termis/components/terminal/components/TerminalSetupModal.tsx
// Global progress modal shown whenever Alpine Linux (proot) or Android Native terminal
// is actively downloading/installing in the background.

import React, { useEffect } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { useBackButtonStore } from '@/store/backButtonStore';
import { t, useLocale } from '@/core/l10n';
import type { ExecMode } from '../common/config';
import { useTerminalSetupModalStore } from '../core/terminalSetupModalStore';
import './TerminalSetupModal.css';

const BACK_HANDLER_ID = 'terminal-setup-progress-modal';

const TerminalRuntimeLogo: React.FC<{ runtime: ExecMode }> = ({ runtime }) => {
  if (runtime === 'native') {
    return (
      <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <circle cx="60" cy="60" r="46" fill="#3DDC84" opacity="0.12" />
        <line x1="44" y1="31" x2="49.5" y2="40.5" stroke="#3DDC84" strokeWidth="4" strokeLinecap="round" />
        <line x1="76" y1="31" x2="70.5" y2="40.5" stroke="#3DDC84" strokeWidth="4" strokeLinecap="round" />
        <path
          d="M32 69 C32 51.5 44.5 39 60 39 C75.5 39 88 51.5 88 69 L88 74 C88 76.2 86.2 78 84 78 L36 78 C33.8 78 32 76.2 32 74 Z"
          fill="#3DDC84"
        />
        <circle cx="48" cy="59" r="4" fill="var(--ms-bg-main, #1e1e1e)" />
        <circle cx="72" cy="59" r="4" fill="var(--ms-bg-main, #1e1e1e)" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <polygon
        points="60,16 98,38 98,82 60,104 22,82 22,38"
        fill="#0D597F"
        stroke="#38BDF8"
        strokeWidth="2.4"
      />
      <path d="M30 76 L51 44 L64 64 L74 50 L90 76 Z" fill="#FFFFFF" opacity="0.96" />
      <path d="M51 44 L64 64 L56 76 L44 76 Z" fill="#7DD3FC" opacity="0.55" />
      <path d="M74 50 L81 76 L70 76 Z" fill="#38BDF8" opacity="0.45" />
    </svg>
  );
};

export const TerminalSetupModal: React.FC = () => {
  useLocale();
  const isOpen = useTerminalSetupModalStore((s) => s.isOpen);
  const runtime = useTerminalSetupModalStore((s) => s.runtime);
  const status = useTerminalSetupModalStore((s) => s.status);
  const message = useTerminalSetupModalStore((s) => s.message);
  const lastLog = useTerminalSetupModalStore((s) => s.lastLog);
  const closeSetupModal = useTerminalSetupModalStore((s) => s.closeSetupModal);

  const isRunning = status === 'running';
  const isDone = status === 'done';
  const isError = status === 'error';

  useEffect(() => {
    if (!isOpen) return;
    const { push, remove } = useBackButtonStore.getState();
    push(BACK_HANDLER_ID, () => {
      if (useTerminalSetupModalStore.getState().status !== 'running') {
        useTerminalSetupModalStore.getState().closeSetupModal();
      }
      return true;
    });
    return () => {
      remove(BACK_HANDLER_ID);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const isProot = runtime === 'proot';
  const runtimeName = isProot ? t('Alpine Linux') : t('Android Terminal');

  const modalTitle = isRunning
    ? t('Setting Up Terminal')
    : isDone
      ? t('Terminal Ready')
      : t('Terminal Setup Failed');

  const headingText = isRunning
    ? t('Setting up {0}…', runtimeName)
    : isDone
      ? t('{0} is ready', runtimeName)
      : t('{0} setup failed', runtimeName);

  const barClasses = [
    'ms-term-setup-bar-fill',
    isProot ? 'ms-term-setup-bar-fill--proot' : 'ms-term-setup-bar-fill--native',
    isRunning
      ? 'ms-term-setup-bar-fill--running'
      : isDone
        ? 'ms-term-setup-bar-fill--done'
        : 'ms-term-setup-bar-fill--error',
  ].join(' ');

  return (
    <Modal
      isOpen={isOpen}
      title={modalTitle}
      iconName="terminal"
      onClose={closeSetupModal}
      closeOnBackdrop={!isRunning}
      closeOnEscape={!isRunning}
      hideCloseButton={isRunning}
      className="ms-term-setup-modal"
      footerActions={
        !isRunning ? (
          <div className="ms-term-setup-footer">
            <Button variant="type2" radius="4px" onClick={closeSetupModal}>
              {t('Close')}
            </Button>
          </div>
        ) : null
      }
    >
      <div className="ms-term-setup-wrap" role="status" aria-live="polite">
        <div className="ms-term-setup-head">
          <div
            className={`ms-term-setup-logo ${
              isProot ? 'ms-term-setup-logo--proot' : 'ms-term-setup-logo--native'
            }`}
          >
            <TerminalRuntimeLogo runtime={runtime} />
          </div>
          <div className="ms-term-setup-meta">
            <div className="ms-term-setup-title">{headingText}</div>
            <div
              className={`ms-term-setup-sub${
                isDone ? ' ms-term-setup-sub--done' : isError ? ' ms-term-setup-sub--error' : ''
              }`}
            >
              {message}
            </div>
          </div>
        </div>

        <div
          className="ms-term-setup-bar-track"
          role="progressbar"
          aria-label={headingText}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={isRunning ? undefined : 100}
        >
          <div className={barClasses} />
        </div>

        {isRunning && lastLog && <div className="ms-term-setup-log">{lastLog}</div>}

        {isRunning && (
          <div className="ms-term-setup-note">
            {t('Please wait — this happens only once and may take a minute on slower connections.')}
          </div>
        )}
      </div>
    </Modal>
  );
};
