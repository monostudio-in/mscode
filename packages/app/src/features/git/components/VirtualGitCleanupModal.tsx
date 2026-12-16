// src/features/git/components/VirtualGitCleanupModal.tsx
// Inspects and cleans up orphaned `.mscode_git_repos/repo_*` folders with explicit confirmation.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Checkbox } from '@/ui/components/Checkbox/Checkbox';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useNotificationStore } from '@/store/notificationStore';
import { t, useLocale } from '@/core/l10n';
import { formatGitSizeBytes } from '../core/modules/virtualGitMigration';
import {
  deleteVirtualGitRepos,
  scanVirtualGitRepositories,
  type VirtualGitOrphanReason,
  type VirtualGitScanReport,
} from '../core/modules/virtualGitOrphanService';
import { useVirtualGitPromptStore } from '../store/virtualGitPromptStore';
import './VirtualGitCleanupModal.css';

function describeReason(reason: VirtualGitOrphanReason): string {
  switch (reason) {
    case 'worktree-missing':
      return t('Project folder no longer exists');
    case 'no-worktree-config':
      return t('No project worktree recorded');
    case 'pointer-missing':
      return t('Missing .mscode/.git link in folder');
    case 'pointer-mismatch':
      return t('Folder points to a different repository');
    default:
      return t('Active linked repository');
  }
}

export const VirtualGitCleanupModal: React.FC = () => {
  useLocale();
  const isOpen = useVirtualGitPromptStore((s) => s.cleanupModalOpen);
  const closeModal = useVirtualGitPromptStore((s) => s.closeCleanupModal);

  const [report, setReport] = useState<VirtualGitScanReport | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const runScan = useCallback(async () => {
    setLoading(true);
    try {
      const next = await scanVirtualGitRepositories();
      setReport(next);
      setSelectedPaths(new Set(next.orphans.map((o) => o.repoPath)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void runScan();
  }, [isOpen, runScan]);

  const selectedEntries = useMemo(() => {
    if (!report) return [];
    return report.orphans.filter((o) => selectedPaths.has(o.repoPath));
  }, [report, selectedPaths]);

  const selectedBytes = useMemo(
    () => selectedEntries.reduce((sum, e) => sum + e.sizeBytes, 0),
    [selectedEntries],
  );

  const toggleRepo = (repoPath: string, checked: boolean) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (checked) next.add(repoPath);
      else next.delete(repoPath);
      return next;
    });
  };

  const handleDeleteSelected = async () => {
    if (selectedEntries.length === 0 || deleting) return;
    setDeleting(true);
    try {
      const { deletedCount, freedBytes } = await deleteVirtualGitRepos(selectedEntries);
      useNotificationStore.getState().addNotification({
        type: 'success',
        title: t('Virtual Git Storage Cleanup'),
        source: t('Git'),
        message: t(
          'Removed {0} unused virtual repository folder(s), freeing {1}.',
          deletedCount,
          formatGitSizeBytes(freedBytes),
        ),
      });
      await runScan();
    } finally {
      setDeleting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      title={t('Virtual Git Storage Cleanup')}
      iconName="trash"
      onClose={deleting ? undefined : closeModal}
      className="ms-vgit-cleanup-modal"
      footerActions={
        <div className="ms-vgit-cleanup-footer">
          <Button
            variant="type2"
            onClick={() => void runScan()}
            disabled={loading || deleting}
            icon={<Icon name="refresh" size={13} />}
          >
            {t('Rescan')}
          </Button>
          <Button variant="type2" onClick={closeModal} disabled={deleting}>
            {t('Close')}
          </Button>
          {selectedEntries.length > 0 && (
            <Button
              variant="type1"
              onClick={() => void handleDeleteSelected()}
              disabled={deleting}
              icon={<Icon name="trash" size={13} />}
            >
              {deleting
                ? t('Cleaning…')
                : t('Delete Selected ({0})', formatGitSizeBytes(selectedBytes))}
            </Button>
          )}
        </div>
      }
    >
      <div className="ms-vgit-cleanup-summary">
        <span>
          {t('Stored Virtual Repos')}: {report?.all.length ?? 0} ·{' '}
          {formatGitSizeBytes(report?.totalBytes ?? 0)}
        </span>
        <span>
          {t('Orphaned')}: {report?.orphans.length ?? 0} ·{' '}
          {formatGitSizeBytes(report?.orphanBytes ?? 0)}
        </span>
      </div>

      {!Capacitor.isNativePlatform() ? (
        <div className="ms-vgit-cleanup-empty">
          {t('Virtual Git storage cleanup scans internal Android app storage on mobile devices.')}
        </div>
      ) : loading && !report ? (
        <div className="ms-vgit-cleanup-empty">{t('Scanning virtual Git repositories…')}</div>
      ) : report && report.orphans.length === 0 ? (
        <div className="ms-vgit-cleanup-empty">
          {report.active.length > 0
            ? t('No orphaned virtual Git repositories found. All stored repositories are actively linked.')
            : t('No virtual Git repositories are stored in internal storage.')}
        </div>
      ) : (
        <div className="ms-vgit-cleanup-list">
          {report && report.orphans.length > 0 && (
            <div className="ms-vgit-cleanup-section-label">
              {t('Unused / Orphaned Repositories (Safe to Remove)')}
            </div>
          )}

          {report?.orphans.map((entry) => (
            <div key={entry.repoPath} className="ms-vgit-cleanup-row">
              <Checkbox
                label=""
                checked={selectedPaths.has(entry.repoPath)}
                onChange={(checked) => toggleRepo(entry.repoPath, checked)}
              />
              <div className="ms-vgit-cleanup-row-main">
                <div className="ms-vgit-cleanup-path">
                  {entry.worktreePath || t('Unknown worktree')}
                </div>
                <div className="ms-vgit-cleanup-sub">
                  {entry.repoId} · {describeReason(entry.status)}
                </div>
              </div>
              <div className="ms-vgit-cleanup-size">{formatGitSizeBytes(entry.sizeBytes)}</div>
            </div>
          ))}

          {report && report.active.length > 0 && (
            <>
              <div className="ms-vgit-cleanup-section-label">
                {t('Active Linked Repositories ({0})', report.active.length)}
              </div>
              {report.active.map((entry) => (
                <div key={entry.repoPath} className="ms-vgit-cleanup-row is-active-repo">
                  <div className="ms-vgit-cleanup-row-main">
                    <div className="ms-vgit-cleanup-path">
                      {entry.linkedWorkspacePath || entry.worktreePath}
                    </div>
                    <div className="ms-vgit-cleanup-sub">
                      {entry.repoId} · {describeReason(entry.status)}
                    </div>
                  </div>
                  <div className="ms-vgit-cleanup-size">{formatGitSizeBytes(entry.sizeBytes)}</div>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </Modal>
  );
};
