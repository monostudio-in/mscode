// src/features/processManager/ClearCacheDialog.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Checkbox } from '@/ui/components/Checkbox/Checkbox';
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

  const selectedList = folders.filter((f) => selectedPaths[f.path]);
  const totalSelectedMB = Math.round(
    selectedList.reduce((acc, f) => acc + f.sizeMB, 0) * 10,
  ) / 10;

  const footerActions = clearing ? (
    <Button
      variant="danger"
      radius="2px"
      className="ms-pm-danger-outlined"
      onClick={() => void cancelClearCache()}
    >
      {t('Cancel')}
    </Button>
  ) : (
    <>
      <Button
        variant="type1"
        radius="2px"
        onClick={() => setOpen(false)}
      >
        {t('Cancel')}
      </Button>
      <Button
        variant="type2"
        radius="2px"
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
      </Button>
    </>
  );

  return (
    <Modal
      isOpen={open}
      onClose={() => {
        if (!clearing) setOpen(false);
      }}
      title={t('Clear Cache')}
      iconName="trash"
      closeOnBackdrop={!clearing}
      closeOnEscape={!clearing}
      hideCloseButton={clearing}
      className="ms-pm-modal ms-pm-cache-modal"
      bodyClassName="ms-pm-cache-modal-body"
      footerActions={footerActions}
    >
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
            const isDisabled = blocked || clearing;
            const checked = Boolean(selectedPaths[folder.path]) && !blocked;

            const toggleRow = () => {
              if (isDisabled) return;
              setSelectedPaths((prev) => ({
                ...prev,
                [folder.path]: !prev[folder.path],
              }));
            };

            return (
              <div
                key={folder.path}
                role="checkbox"
                aria-checked={checked}
                aria-disabled={isDisabled}
                tabIndex={isDisabled ? -1 : 0}
                className={`ms-pm-cache-row ${blocked ? 'ms-pm-cache-row--disabled' : ''}`}
                onClick={toggleRow}
                onKeyDown={(e) => {
                  if (isDisabled) return;
                  if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    toggleRow();
                  }
                }}
              >
                <span
                  className="ms-pm-checkbox-slot"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Checkbox
                    checked={checked}
                    onChange={(nextChecked) => {
                      if (isDisabled) return;
                      setSelectedPaths((prev) => ({
                        ...prev,
                        [folder.path]: nextChecked,
                      }));
                    }}
                  />
                </span>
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
              </div>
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
    </Modal>
  );
};
