// packages/app/src/features/explorer/components/ExplorerFileOpModal.tsx
// Reusable-component-based progress modal for large Explorer delete / move / copy operations.
// Uses mscode's Modal, Button, product Icon API, and FileIcon (SVG/TTF icon theme) API.

import React, { useEffect } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { useBackButtonStore } from '@/store/backButtonStore';
import { t, useLocale } from '@/core/l10n';
import {
  useExplorerFileOpStore,
  type ExplorerFileOpKind,
} from '../store/explorerFileOpStore';
import './ExplorerFileOpModal.css';

const BACK_HANDLER_ID = 'explorer-file-op-modal';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function getOpIconName(op: ExplorerFileOpKind): string {
  if (op === 'delete') return 'trash';
  if (op === 'move') return 'move';
  return 'copy';
}

export const ExplorerFileOpModal: React.FC = () => {
  useLocale();
  const isOpen = useExplorerFileOpStore((s) => s.isOpen);
  const operation = useExplorerFileOpStore((s) => s.operation);
  const status = useExplorerFileOpStore((s) => s.status);
  const totalCount = useExplorerFileOpStore((s) => s.totalCount);
  const completedCount = useExplorerFileOpStore((s) => s.completedCount);
  const failedCount = useExplorerFileOpStore((s) => s.failedCount);
  const totalBytes = useExplorerFileOpStore((s) => s.totalBytes);
  const processedBytes = useExplorerFileOpStore((s) => s.processedBytes);
  const currentItem = useExplorerFileOpStore((s) => s.currentItem);
  const recentItems = useExplorerFileOpStore((s) => s.recentItems);
  const moreOpen = useExplorerFileOpStore((s) => s.moreOpen);
  const error = useExplorerFileOpStore((s) => s.error);
  const toggleMore = useExplorerFileOpStore((s) => s.toggleMore);
  const requestCancel = useExplorerFileOpStore((s) => s.requestCancel);
  const closeOp = useExplorerFileOpStore((s) => s.closeOp);

  const isBusy = status === 'scanning' || status === 'running' || status === 'cancelling';

  useEffect(() => {
    if (!isOpen) return;
    const { push, remove } = useBackButtonStore.getState();
    push(BACK_HANDLER_ID, () => {
      const st = useExplorerFileOpStore.getState();
      if (st.status === 'done' || st.status === 'cancelled' || st.status === 'error') {
        st.closeOp();
      }
      return true;
    });
    return () => {
      remove(BACK_HANDLER_ID);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const doneTotal = completedCount + failedCount;
  const pct =
    status === 'done'
      ? 100
      : totalCount > 0
        ? Math.max(4, Math.min(100, Math.round((doneTotal / totalCount) * 100)))
        : 0;

  const modalTitle =
    operation === 'delete'
      ? t('Delete Items')
      : operation === 'move'
        ? t('Move Items')
        : t('Copy Items');

  const heading =
    status === 'scanning'
      ? operation === 'delete'
        ? t('Preparing to delete…')
        : operation === 'move'
          ? t('Preparing to move…')
          : t('Preparing to copy…')
      : status === 'cancelling'
        ? t('Cancelling…')
        : status === 'cancelled'
          ? operation === 'delete'
            ? t('Delete cancelled')
            : operation === 'move'
              ? t('Move cancelled')
              : t('Copy cancelled')
          : status === 'done'
            ? operation === 'delete'
              ? t('Delete complete')
              : operation === 'move'
                ? t('Move complete')
                : t('Copy complete')
            : status === 'error'
              ? operation === 'delete'
                ? t('Delete failed')
                : operation === 'move'
                  ? t('Move failed')
                  : t('Copy failed')
              : operation === 'delete'
                ? t('Deleting…')
                : operation === 'move'
                  ? t('Moving…')
                  : t('Copying…');

  const sizeLabel =
    totalBytes > 0
      ? processedBytes > 0 && processedBytes < totalBytes
        ? `${formatBytes(processedBytes)} / ${formatBytes(totalBytes)}`
        : formatBytes(totalBytes)
      : '';

  const subtitleParts: string[] = [];
  if (totalCount > 0) {
    subtitleParts.push(`${doneTotal} / ${totalCount} ${t('items')}`);
  }
  if (sizeLabel) {
    subtitleParts.push(sizeLabel);
  }
  if (failedCount > 0) {
    subtitleParts.push(`${failedCount} ${t('failed')}`);
  }
  if (status === 'error' && error) {
    subtitleParts.push(error);
  }
  const subtitle = subtitleParts.join(' · ') || t('Working…');

  const badgeClass = [
    'ms-fileop-badge',
    `ms-fileop-badge--${operation}`,
    status === 'done' && failedCount === 0 ? 'ms-fileop-badge--done' : '',
    status === 'cancelled' ? 'ms-fileop-badge--cancelled' : '',
    isBusy ? 'ms-fileop-badge--active' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const badgeIconName =
    status === 'done' && failedCount === 0
      ? 'check'
      : status === 'cancelled'
        ? 'warning'
        : status === 'error'
          ? 'error'
          : getOpIconName(operation);

  const barClass = [
    'ms-fileop-progress-fill',
    operation === 'delete' ? 'ms-fileop-progress-fill--delete' : '',
    status === 'done' && failedCount === 0 ? 'ms-fileop-progress-fill--done' : '',
    status === 'cancelled' ? 'ms-fileop-progress-fill--cancelled' : '',
    isBusy ? 'ms-fileop-progress-fill--active' : '',
    status === 'scanning' || (isBusy && totalCount === 0)
      ? 'ms-fileop-progress-fill--indeterminate'
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Modal
      isOpen={isOpen}
      title={modalTitle}
      iconName={getOpIconName(operation)}
      onClose={closeOp}
      closeOnBackdrop={!isBusy}
      closeOnEscape={!isBusy}
      hideCloseButton={isBusy}
      className="ms-fileop-modal"
      footerActions={
        <div className="ms-fileop-footer">
          {isBusy ? (
            <Button
              variant="type2"
              radius="4px"
              disabled={status === 'cancelling'}
              onClick={requestCancel}
            >
              {status === 'cancelling' ? t('Cancelling…') : t('Cancel')}
            </Button>
          ) : (
            <Button variant="type2" radius="4px" onClick={closeOp}>
              {t('Close')}
            </Button>
          )}
        </div>
      }
    >
      <div className="ms-fileop-wrap" role="status" aria-live="polite">
        <div className="ms-fileop-header">
          <div className={badgeClass}>
            <Icon name={badgeIconName as any} size={18} />
          </div>
          <div className="ms-fileop-meta">
            <div className="ms-fileop-title">{heading}</div>
            <div className="ms-fileop-sub">{subtitle}</div>
          </div>
        </div>

        <div
          className="ms-fileop-progress-track"
          role="progressbar"
          aria-label={heading}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={totalCount > 0 ? pct : undefined}
        >
          <div className={barClass} style={{ width: `${pct}%` }} />
        </div>

        {currentItem && isBusy && (
          <div className="ms-fileop-current">
            <div className="ms-fileop-current-icon">
              <FileIcon
                name={currentItem.name}
                isDir={currentItem.isDirectory}
                filePath={currentItem.path}
              />
            </div>
            <div className="ms-fileop-current-text">
              <div className="ms-fileop-current-name">{currentItem.name}</div>
              {currentItem.parentDisplay && (
                <div className="ms-fileop-current-path">{currentItem.parentDisplay}</div>
              )}
            </div>
          </div>
        )}

        <button
          type="button"
          className="ms-fileop-more-toggle"
          onClick={toggleMore}
          aria-expanded={moreOpen}
        >
          <Icon name={moreOpen ? 'chevron-up' : 'chevron-down'} size={14} />
          <span>{moreOpen ? t('Less') : t('More')}</span>
        </button>

        {moreOpen && (
          <div className="ms-fileop-details">
            <div className="ms-fileop-stats">
              <span>
                {t('Done')}: <span className="ms-fileop-stat-val">{completedCount}</span>
              </span>
              <span>
                {t('Failed')}:{' '}
                <span
                  className={`ms-fileop-stat-val${
                    failedCount > 0 ? ' ms-fileop-stat-val--err' : ''
                  }`}
                >
                  {failedCount}
                </span>
              </span>
              {totalBytes > 0 && (
                <span>
                  {t('Size')}:{' '}
                  <span className="ms-fileop-stat-val">{formatBytes(totalBytes)}</span>
                </span>
              )}
            </div>

            {recentItems.length > 0 && (
              <div className="ms-fileop-list">
                {recentItems.map((entry, idx) => (
                  <div className="ms-fileop-row" key={`${entry.path}-${idx}`}>
                    <div className="ms-fileop-current-icon">
                      <FileIcon
                        name={entry.name}
                        isDir={entry.isDirectory}
                        filePath={entry.path}
                      />
                    </div>
                    <span className="ms-fileop-row-name" title={entry.parentDisplay || entry.name}>
                      {entry.name}
                    </span>
                    <span
                      className={`ms-fileop-row-status${
                        entry.status === 'failed' ? ' ms-fileop-row-status--failed' : ''
                      }`}
                    >
                      <Icon name={entry.status === 'failed' ? 'error' : 'check'} size={13} />
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};
