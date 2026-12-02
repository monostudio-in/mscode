// src/features/settings/components/AnalyticsStorageControl.tsx
// Live IndexedDB storage inspector & selective cleanup control inside Project Analytics settings.

import React, { useEffect, useState, useCallback } from 'react';
import {
  projectAnalyticsService,
  formatBytes,
  type AnalyticsStorageReport,
  type ClearAnalyticsOptions,
} from '@/core/services/projectAnalyticsService';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useModalStore } from '@/store/modalStore';
import { toast } from '@/store/toastStore';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { formatNumber } from '@/core/l10n';

export const AnalyticsStorageControl: React.FC = () => {
  const workspacePath = useExplorerStore((s) => s.workspacePath);
  const [report, setReport] = useState<AnalyticsStorageReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await projectAnalyticsService.getStorageUsage(workspacePath ?? undefined);
      setReport(next);
    } finally {
      setLoading(false);
    }
  }, [workspacePath]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const confirmAndClear = useCallback(
    async (label: string, options: ClearAnalyticsOptions) => {
      const choice = await useModalStore.getState().showModal({
        title: 'Clear Analytics Data',
        message: `Are you sure you want to clear ${label}?\n\nThis removes the selected analytics records from IndexedDB and cannot be undone.`,
        iconName: 'warning',
        buttons: ['Clear Data', 'Cancel'],
      });
      if (choice !== 'Clear Data') return;

      setBusyAction(label);
      try {
        const { deletedRecords } = await projectAnalyticsService.clearAnalytics(options);
        toast(`Cleared ${deletedRecords} analytics record(s) (${label})`, { icon: 'trash' });
        await refresh();
      } finally {
        setBusyAction(null);
      }
    },
    [refresh],
  );

  const handleScanNow = useCallback(async () => {
    if (!projectAnalyticsService.isEnabled()) {
      toast('Enable "Project Analytics" above first.', { icon: 'info' });
      return;
    }
    if (!workspacePath) {
      toast('Open a workspace folder to scan project metrics.', {
        icon: 'warning',
      });
      return;
    }
    setBusyAction('scan');
    try {
      const snap = await projectAnalyticsService.scanAndRecordProjectMetrics(workspacePath, {
        force: true,
      });
      if (snap) {
        toast(`Scanned ${snap.totalFiles} files (${formatNumber(snap.totalLines)} LOC)`, {
          icon: 'check',
        });
      }
      await refresh();
    } finally {
      setBusyAction(null);
    }
  }, [workspacePath, refresh]);

  const projectLabel = workspacePath ? workspacePath.split('/').pop() || workspacePath : 'Global (No folder)';

  return (
    <div
      style={{
        marginTop: '10px',
        padding: '12px',
        border: '1px solid var(--ms-border-light)',
        background: 'var(--ms-bg-main)',
        borderRadius: '4px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        maxWidth: '560px',
      }}
    >
      {/* Top summary row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ms-text-main)' }}>
            Total Analytics Storage:{' '}
            <span style={{ color: 'var(--ms-accent)' }}>
              {report ? formatBytes(report.totalEstimatedBytes) : loading ? 'Calculating…' : '0 B'}
            </span>{' '}
            <span style={{ fontWeight: 400, color: 'var(--ms-text-faded)', fontSize: '12px' }}>
              ({report?.totalRecords ?? 0} records)
            </span>
          </div>
          <div style={{ fontSize: '11.5px', color: 'var(--ms-text-faded)' }}>
            Current Project ({projectLabel}):{' '}
            <strong style={{ color: 'var(--ms-text-main)' }}>
              {report ? formatBytes(report.projectEstimatedBytes) : '0 B'}
            </strong>{' '}
            ({report?.projectTotalRecords ?? 0} records)
          </div>
        </div>

        <div style={{ display: 'flex', gap: '6px' }}>
          <Button
            variant="type2"
            onClick={() => void refresh()}
            icon={<Icon name="refresh" size={13} />}
          >
            Refresh
          </Button>
          <Button
            variant="type2"
            onClick={() => void handleScanNow()}
            icon={<Icon name="graph" size={13} />}
          >
            {busyAction === 'scan' ? 'Scanning…' : 'Scan LOC'}
          </Button>
        </div>
      </div>

      {/* Signal-wise breakdown table */}
      {report && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr auto auto',
            gap: '4px 12px',
            fontSize: '11.5px',
            padding: '8px 10px',
            background: 'var(--ms-bg-side)',
            border: '1px solid var(--ms-border-light)',
            borderRadius: '3px',
          }}
        >
          <span style={{ fontWeight: 600, color: 'var(--ms-text-faded)' }}>Signal Store</span>
          <span style={{ fontWeight: 600, color: 'var(--ms-text-faded)', textAlign: 'right' }}>
            Records
          </span>
          <span style={{ fontWeight: 600, color: 'var(--ms-text-faded)', textAlign: 'right' }}>
            Size
          </span>
          {report.bySignal.map((row) => (
            <React.Fragment key={row.store}>
              <span style={{ color: 'var(--ms-text-main)' }}>{row.label}</span>
              <span style={{ color: 'var(--ms-text-faded)', textAlign: 'right' }}>
                {row.projectRecordCount}/{row.recordCount}
              </span>
              <span style={{ color: 'var(--ms-text-main)', textAlign: 'right', fontFamily: 'monospace' }}>
                {formatBytes(row.estimatedBytes)}
              </span>
            </React.Fragment>
          ))}
        </div>
      )}

      {/* Selective cleanup actions */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
        <Button
          variant="type2"
          onClick={() =>
            void confirmAndClear('the last 24 hours of analytics', {
              scope: 'lastDays',
              days: 1,
            })
          }
        >
          Clear Last 24h
        </Button>
        <Button
          variant="type2"
          onClick={() =>
            void confirmAndClear('the last 7 days of analytics', {
              scope: 'lastDays',
              days: 7,
            })
          }
        >
          Clear Last 7 Days
        </Button>
        <Button
          variant="type2"
          onClick={() =>
            void confirmAndClear('the last 30 days of analytics', {
              scope: 'lastDays',
              days: 30,
            })
          }
        >
          Clear Last 30 Days
        </Button>
        {workspacePath && (
          <Button
            variant="type2"
            onClick={() =>
              void confirmAndClear(`all analytics for "${projectLabel}"`, {
                scope: 'project',
                projectKey: workspacePath,
              })
            }
          >
            Clear Current Project
          </Button>
        )}
        <Button
          variant="type1"
          onClick={() =>
            void confirmAndClear('ALL analytics data across all projects', {
              scope: 'all',
            })
          }
          icon={<Icon name="trash" size={13} />}
        >
          Clear All Analytics
        </Button>
      </div>
    </div>
  );
};
