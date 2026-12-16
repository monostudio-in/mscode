// src/features/processManager/OrphanBanner.tsx
import React, { useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, formatNumber } from '@/core/l10n';
import type { OrphanProcessInfo } from '@/core/processes/types';

interface OrphanBannerProps {
  orphans: OrphanProcessInfo[];
  onKillAll: () => Promise<number>;
  onDismiss: () => void;
}

export const OrphanBanner: React.FC<OrphanBannerProps> = ({
  orphans,
  onKillAll,
  onDismiss,
}) => {
  const [killing, setKilling] = useState(false);

  if (orphans.length === 0) return null;

  const totalMB = Math.round(orphans.reduce((acc, o) => acc + (o.ramMB || 0), 0) * 10) / 10;

  return (
    <div className="ms-pm-orphan-banner" role="alert">
      <div className="ms-pm-orphan-info">
        <Icon name="warning" size={16} color="var(--ms-warning, #f59e0b)" />
        <div className="ms-pm-orphan-text">
          <div className="ms-pm-orphan-title">
            {t('{0} leftover process(es) from last session', formatNumber(orphans.length))}
          </div>
          <div className="ms-pm-orphan-sub">
            {orphans
              .slice(0, 3)
              .map((o) => `${o.name} (PID ${o.pid})`)
              .join(', ')}
            {orphans.length > 3 ? ` +${orphans.length - 3}` : ''}
            {totalMB > 0 ? ` · ~${formatNumber(totalMB)} MB` : ''}
          </div>
        </div>
      </div>
      <div className="ms-pm-orphan-actions">
        <button
          type="button"
          className="ms-pm-btn ms-pm-btn--danger"
          disabled={killing}
          onClick={async () => {
            setKilling(true);
            try {
              await onKillAll();
            } finally {
              setKilling(false);
            }
          }}
        >
          {killing ? t('Stopping…') : t('Kill All')}
        </button>
        <button
          type="button"
          className="ms-pm-btn ms-pm-btn--ghost"
          onClick={onDismiss}
        >
          {t('Ignore')}
        </button>
      </div>
    </div>
  );
};
