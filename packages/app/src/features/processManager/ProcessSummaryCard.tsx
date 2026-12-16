// src/features/processManager/ProcessSummaryCard.tsx
import React, { useRef } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Button } from '@/ui/components/Button/Button';
import { t, formatNumber } from '@/core/l10n';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useModalStore } from '@/store/modalStore';
import { rectToMenuAnchor, useMenuStore, type MenuItem } from '@/store/menuStore';
import type {
  KillAllMode,
  PerformanceTier,
  StorageSummary,
  SystemSummary,
} from '@/core/processes/types';

interface ProcessSummaryCardProps {
  systemSummary: SystemSummary;
  storageSummary: StorageSummary | null;
  storageLoading: boolean;
  currentTier: PerformanceTier;
  activeCount: number;
  terminalCount: number;
  lspCount: number;
  onRefreshStorage: () => void;
  onOpenClearCache: () => void;
  onKillAll: (mode: KillAllMode) => Promise<number>;
}

function formatMBorGB(mb: number): string {
  const safe = Math.max(0, Number(mb) || 0);
  if (safe >= 1024) {
    return `${formatNumber(Math.round((safe / 1024) * 10) / 10)} GB`;
  }
  return `${formatNumber(Math.round(safe))} MB`;
}

export const ProcessSummaryCard: React.FC<ProcessSummaryCardProps> = ({
  systemSummary,
  storageSummary,
  storageLoading,
  currentTier,
  activeCount,
  terminalCount,
  lspCount,
  onRefreshStorage,
  onOpenClearCache,
  onKillAll,
}) => {
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const confirmBeforeKill = useSettingsStore(
    (s) => s.settings?.['mscode.processes.confirmBeforeKill'] !== false,
  );
  const showModal = useModalStore((s) => s.showModal);

  const totalDevice = Math.max(1, systemSummary.deviceTotalRamMB || 4096);
  const appRam = Math.max(0, systemSummary.totalAppRamMB || 0);
  const pct = Math.min(100, Math.round((appRam / totalDevice) * 100));

  const storage = storageSummary ?? systemSummary.storage;

  const handleKillMode = async (mode: KillAllMode) => {
    if (mode === 'with-terminals' && confirmBeforeKill && terminalCount > 0) {
      const choice = await showModal({
        title: t('Stop Tasks & Terminals?'),
        message: t(
          'Stopping {0} open terminal session(s) will lose any unsaved shell work.',
          formatNumber(terminalCount),
        ),
        iconName: 'warning',
        buttons: [t('Stop All'), t('Cancel')],
      });
      if (choice !== t('Stop All')) return;
    } else if (mode === 'everything' && confirmBeforeKill && (terminalCount > 0 || lspCount > 0)) {
      const choice = await showModal({
        title: t('Stop Everything?'),
        message: t(
          'This will stop all background tasks, {0} terminal(s), and {1} language server(s). LSP will lazily restart when you open a file.',
          formatNumber(terminalCount),
          formatNumber(lspCount),
        ),
        iconName: 'warning',
        buttons: [t('Stop Everything'), t('Cancel')],
      });
      if (choice !== t('Stop Everything')) return;
    }
    await onKillAll(mode);
  };

  const openKillMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const anchorEl = splitContainerRef.current ?? e.currentTarget;
    const rect = anchorEl.getBoundingClientRect();
    const items: MenuItem[] = [
      {
        id: 'pm-kill-user-tasks',
        label: t('User tasks only'),
        description: t('Servers, DAP, Builds, Tools'),
        icon: 'debug-stop',
        onClick: () => void handleKillMode('user-tasks'),
      },
      {
        id: 'pm-kill-with-terminals',
        label: t('+ Terminals'),
        description: t('Also closes open shells'),
        icon: 'terminal',
        onClick: () => void handleKillMode('with-terminals'),
      },
      {
        id: 'pm-kill-everything',
        label: t('Everything (+ LSP)'),
        description: t('Stops all servers until file open'),
        icon: 'warning',
        onClick: () => void handleKillMode('everything'),
      },
    ];
    useMenuStore
      .getState()
      .openMenuDirect(rect.right, rect.bottom + 2, items, 'top-right', {
        anchorRect: rectToMenuAnchor(rect),
      });
  };

  return (
    <section className="ms-pm-summary-card">
      <div className="ms-pm-summary-left">
        <div className="ms-pm-summary-head">
          <span
            className="ms-pm-summary-label"
            title={t(
              'App PSS: {0} MB + Children (~approx): {1} MB',
              formatNumber(Math.round(systemSummary.appPssMB)),
              formatNumber(Math.round(systemSummary.childrenMB)),
            )}
          >
            {t('~Total App RAM')}
          </span>
          <div className="ms-pm-summary-badges">
            {(systemSummary.lowMemory || currentTier === 'LOW') && (
              <span className="ms-pm-chip ms-pm-chip--warn">
                <Icon name="warning" size={12} />
                {t('Low Memory')}
              </span>
            )}
            <span className={`ms-pm-chip ms-pm-tier--${currentTier.toLowerCase()}`}>
              {currentTier}
            </span>
          </div>
        </div>

        <div
          className="ms-pm-ram-bar"
          title={t(
            'App PSS {0} MB + Children {1} MB (approx)',
            formatNumber(Math.round(systemSummary.appPssMB)),
            formatNumber(Math.round(systemSummary.childrenMB)),
          )}
        >
          <div
            className={`ms-pm-ram-fill ${
              systemSummary.lowMemory || currentTier === 'LOW' ? 'ms-pm-ram-fill--low' : ''
            }`}
            style={{ width: `${Math.max(4, pct)}%` }}
          />
        </div>

        <div className="ms-pm-summary-figures">
          <span>
            ~{formatMBorGB(appRam)} / {formatMBorGB(totalDevice)}
          </span>
          <span className="ms-pm-faded">
            {t('{0} MB free', formatNumber(Math.round(systemSummary.availableDeviceRamMB)))}
          </span>
        </div>
      </div>

      <div className="ms-pm-summary-right">
        <div className="ms-pm-storage-row">
          <span className="ms-pm-storage-item">
            <strong>$PREFIX:</strong> {formatNumber(storage.prefixMB)} MB
          </span>
          <span className="ms-pm-storage-item">
            <strong>{t('Alpine')}:</strong> {formatNumber(storage.alpineMB)} MB
          </span>
          <span className="ms-pm-storage-item">
            <strong>{t('Cache')}:</strong> {formatNumber(storage.cacheMB)} MB
          </span>
          <Button
            variant="ghost"
            iconOnly
            radius="2px"
            className="ms-pm-compact-icon-btn"
            onClick={onRefreshStorage}
            disabled={storageLoading}
            title={t('Refresh Storage')}
            aria-label={t('Refresh Storage')}
          >
            <Icon
              name={storageLoading ? 'loading' : 'refresh'}
              size={14}
              className={storageLoading ? 'ms-pm-spin' : ''}
            />
          </Button>
        </div>

        <div className="ms-pm-summary-actions">
          <Button
            variant="type1"
            narrow
            radius="2px"
            icon={<Icon name="trash" size={13} />}
            onClick={onOpenClearCache}
          >
            {t('Clear Cache')}
          </Button>

          <div ref={splitContainerRef} className="ms-pm-split-host">
            <Button
              variant="type1"
              radius="2px"
              className="ms-pm-kill-split"
              splitRatios={[4, 1]}
              splitGap="1px"
              disabled={activeCount === 0}
              splits={[
                {
                  icon: <Icon name="debug-stop" size={13} />,
                  label: t('Kill All'),
                  title: t('Stop Dev Servers, DAP, Tasks & Tools'),
                  className: 'ms-pm-kill-split-main',
                  onClick: () => void handleKillMode('user-tasks'),
                },
                {
                  icon: <Icon name="chevron-down" size={12} />,
                  title: t('Kill All Options'),
                  'aria-label': t('Kill All Options'),
                  className: 'ms-pm-kill-split-caret',
                  onClick: openKillMenu,
                },
              ]}
            />
          </div>
        </div>
      </div>
    </section>
  );
};
