// src/features/processManager/ClearCacheDialog.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, formatNumber } from '@/core/l10n';
import { toast } from '@/store/toastStore';
import { useProcessRegistryStore } from '@/core/processes/processRegistryStore';
import { isProcessActiveStatus } from '@/core/processes/types';

export const ClearCacheDialog: React.FC = () => {
  const open = useProcessRegistryStore((s) => s.cacheDialogOpen);
  const setOpen = useProcessRegistryStore((s) => s.setCacheDialogOpen);
  const storage = useProcessRegistryStore((s) => s.storageSummary);
  const byId = useProcessRegistryStore((s) => s.byId);
  const progress = useProcessRegistryStore((s) => s.cacheClearProgress);
  const clearCacheFolders = useProcessRegistryStore((s) => s.clearCacheFolders);
  const cancelClearCache = useProcessRegistryStore((s) => s.cancelClearCache);

  const folders = useMemo(() => storage?.folders ?? [], [storage]);
  const [selectedPaths, setSelectedPaths] = useState<Record<string, boolean>>({});
  const [clearing, setClearing] = useState(false);

  const activeCwds = useMemo(() => {
    return Object.values(byId)
      .filter((p) => isProcessActiveStatus(p.status) && p.cwd)
      .map((p) => p.cwd);
  }, [byId]);

  useEffect(() => {
    if (!open) return;
    const next: Record<string, boolean> = {};
    for (const f of folders) {
      const blocked = activeCwds.some((cwd) => cwd === f.path || f.path.startsWith(cwd));
      next[f.path] = !blocked && f.sizeMB > 0;
    }
    setSelectedPaths(next);
  }, [open, folders, activeCwds]);

  if (!open) return null;

  const selectedList = folders.filter((f) => selectedPaths[f.path]);
  const totalSelectedMB = Math.round(
    selectedList.reduce((acc, f) => acc + f.sizeMB, 0) * 10,
  ) / 10;

  return (
    <div
      className="ms-pm-dialog-backdrop"
      onClick={() => {
        if (!clearing) setOpen(false);
      }}
    >
      <div
        className="ms-pm-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('Clear Cache')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ms-pm-dialog-header">
          <div className="ms-pm-dialog-title">
            <Icon name="trash" size={16} />
            <span>{t('Clear Cache')}</span>
          </div>
          <button
            type="button"
            className="ms-pm-icon-btn"
            aria-label={t('Close')}
            disabled={clearing}
            onClick={() => setOpen(false)}
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="ms-pm-dialog-body">
          <p className="ms-pm-dialog-note">
            {t('Select cache folders to remove. Active working directories are automatically skipped.')}
          </p>

          {folders.length === 0 ? (
            <div className="ms-pm-empty-small">
              {t('No removable cache folders detected.')}
            </div>
          ) : (
            <div className="ms-pm-cache-list">
              {folders.map((folder) => {
                const blocked = activeCwds.some(
                  (cwd) => cwd === folder.path || folder.path.startsWith(cwd),
                );
                const checked = Boolean(selectedPaths[folder.path]) && !blocked;
                return (
                  <label
                    key={folder.path}
                    className={`ms-pm-cache-row ${blocked ? 'ms-pm-cache-row--disabled' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={blocked || clearing}
                      onChange={(e) =>
                        setSelectedPaths((prev) => ({
                          ...prev,
                          [folder.path]: e.target.checked,
                        }))
                      }
                    />
                    <div className="ms-pm-cache-meta">
                      <span className="ms-pm-cache-name">{folder.name}</span>
                      <span className="ms-pm-cache-path">{folder.path}</span>
                      {blocked && (
                        <span className="ms-pm-cache-skip">
                          {t('In use by running process — skipped')}
                        </span>
                      )}
                    </div>
                    <span className="ms-pm-cache-size">
                      {formatNumber(folder.sizeMB)} MB
                    </span>
                  </label>
                );
              })}
            </div>
          )}

          {clearing && progress && (
            <div className="ms-pm-cache-progress">
              <div className="ms-pm-progress-track">
                <div
                  className="ms-pm-progress-fill"
                  style={{ width: `${Math.min(100, Math.max(0, progress.percent || 0))}%` }}
                />
              </div>
              <div className="ms-pm-progress-caption">
                <span>{progress.folder || t('Cleaning…')}</span>
                <span>
                  {formatNumber(progress.percent || 0)}% ({formatNumber(progress.freedMB || 0)} MB)
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="ms-pm-dialog-footer">
          {clearing ? (
            <button
              type="button"
              className="ms-pm-btn ms-pm-btn--danger"
              onClick={() => void cancelClearCache()}
            >
              {t('Cancel')}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="ms-pm-btn ms-pm-btn--ghost"
                onClick={() => setOpen(false)}
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                className="ms-pm-btn ms-pm-btn--primary"
                disabled={selectedList.length === 0}
                onClick={async () => {
                  setClearing(true);
                  try {
                    const res = await clearCacheFolders(selectedList.map((f) => f.path));
                    if (res.cancelled) {
                      toast.info(t('Cache cleanup cancelled. Freed {0} MB.', res.clearedMB));
                    } else {
                      toast.success(t('Freed {0} MB of cache.', res.clearedMB));
                    }
                    setOpen(false);
                  } finally {
                    setClearing(false);
                  }
                }}
              >
                {t('Clear ({0} MB)', formatNumber(totalSelectedMB))}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
