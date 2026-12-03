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
import { formatNumber, t, tn, useLocale } from '@/core/l10n';

export const AnalyticsStorageControl: React.FC = () => {
  useLocale();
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
    let cancelled = false;
    void (async () => {
      try {
        const next = await projectAnalyticsService.getStorageUsage(workspacePath ?? undefined);
        if (!cancelled) setReport(next);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspacePath]);

  const confirmAndClear = useCallback(
    async (label: string, options: ClearAnalyticsOptions) => {
      const clearBtnLabel = t('Clear Data');
      const choice = await useModalStore.getState().showModal({
        title: t('Clear Analytics Data'),
        message: t(
          'Are you sure you want to clear {0}?\n\nThis removes the selected analytics records from IndexedDB and cannot be undone.',
          label,
        ),
        iconName: 'warning',
        buttons: [clearBtnLabel, t('Cancel')],
      });
      if (choice !== clearBtnLabel) return;

      setBusyAction(label);
      try {
        const { deletedRecords } = await projectAnalyticsService.clearAnalytics(options);
        toast(t('Cleared {0} analytics record(s) ({1})', deletedRecords, label), { icon: 'trash' });
        await refresh();
      } finally {
        setBusyAction(null);
      }
    },
    [refresh],
  );

  const handleScanNow = useCallback(async () => {
    if (!projectAnalyticsService.isEnabled()) {
      toast(t('Enable "Project Analytics" above first.'), { icon: 'info' });
      return;
    }
    if (!workspacePath) {
      toast(t('Open a workspace folder to scan project metrics.'), {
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
        toast(t('Scanned {0} files ({1} LOC)', snap.totalFiles, formatNumber(snap.totalLines)), {
          icon: 'check',
        });
      }
      await refresh();
    } finally {
      setBusyAction(null);
    }
  }, [workspacePath, refresh]);

  const projectLabel = workspacePath ? workspacePath.split('/').pop() || workspacePath : t('Global (No folder)');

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
            {t('Total Analytics Storage:')}{' '}
            <span style={{ color: 'var(--ms-accent)' }}>
              {report ? formatBytes(report.totalEstimatedBytes) : loading ? t('Calculating…') : '0 B'}
            </span>{' '}
            <span style={{ fontWeight: 400, color: 'var(--ms-text-faded)', fontSize: '12px' }}>
              ({tn('{0} record', '{0} records', report?.totalRecords ?? 0)})
            </span>
          </div>
          <div style={{ fontSize: '11.5px', color: 'var(--ms-text-faded)' }}>
            {t('Current Project ({0}):', projectLabel)}{' '}
            <strong style={{ color: 'var(--ms-text-main)' }}>
              {report ? formatBytes(report.projectEstimatedBytes) : '0 B'}
            </strong>{' '}
            ({tn('{0} record', '{0} records', report?.projectTotalRecords ?? 0)})
          </div>
        </div>

        <div style={{ display: 'flex', gap: '6px' }}>
          <Button
            variant="type2"
            onClick={() => void refresh()}
            icon={<Icon name="refresh" size={13} />}
          >
            {t('Refresh')}
          </Button>
          <Button
            variant="type2"
            onClick={() => void handleScanNow()}
            icon={<Icon name="graph" size={13} />}
          >
            {busyAction === 'scan' ? t('Scanning…') : t('Scan LOC')}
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
          <span style={{ fontWeight: 600, color: 'var(--ms-text-faded)' }}>{t('Signal Store')}</span>
          <span style={{ fontWeight: 600, color: 'var(--ms-text-faded)', textAlign: 'end' }}>
            {t('Records')}
          </span>
          <span style={{ fontWeight: 600, color: 'var(--ms-text-faded)', textAlign: 'end' }}>
            {t('Size')}
          </span>
          {report.bySignal.map((row) => (
            <React.Fragment key={row.store}>
              <span style={{ color: 'var(--ms-text-main)' }}>{t(row.label)}</span>
              <span style={{ color: 'var(--ms-text-faded)', textAlign: 'end' }}>
                {row.projectRecordCount}/{row.recordCount}
              </span>
              <span style={{ color: 'var(--ms-text-main)', textAlign: 'end', fontFamily: 'monospace' }}>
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
            void confirmAndClear(t('the last 24 hours of analytics'), {
              scope: 'lastDays',
              days: 1,
            })
          }
        >
          {t('Clear Last 24h')}
        </Button>
        <Button
          variant="type2"
          onClick={() =>
            void confirmAndClear(t('the last 7 days of analytics'), {
              scope: 'lastDays',
              days: 7,
            })
          }
        >
          {t('Clear Last 7 Days')}
        </Button>
        <Button
          variant="type2"
          onClick={() =>
            void confirmAndClear(t('the last 30 days of analytics'), {
              scope: 'lastDays',
              days: 30,
            })
          }
        >
          {t('Clear Last 30 Days')}
        </Button>
        {workspacePath && (
          <Button
            variant="type2"
            onClick={() =>
              void confirmAndClear(t('all analytics for "{0}"', projectLabel), {
                scope: 'project',
                projectKey: workspacePath,
              })
            }
          >
            {t('Clear Current Project')}
          </Button>
        )}
        <Button
          variant="type1"
          onClick={() =>
            void confirmAndClear(t('ALL analytics data across all projects'), {
              scope: 'all',
            })
          }
          icon={<Icon name="trash" size={13} />}
        >
          {t('Clear All Analytics')}
        </Button>
      </div>
    </div>
  );
};
