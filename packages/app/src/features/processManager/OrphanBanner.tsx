// src/features/processManager/OrphanBanner.tsx
import React, { useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Button } from '@/ui/components/Button/Button';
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
        <Icon name="warning" size={15} color="var(--ms-warning, #f59e0b)" />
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
        <Button
          variant="danger"
          narrow
          radius="2px"
          className="ms-pm-danger-outlined"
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
        </Button>
        <Button
          variant="type1"
          narrow
          radius="2px"
          onClick={onDismiss}
        >
          {t('Ignore')}
        </Button>
      </div>
    </div>
  );
};
