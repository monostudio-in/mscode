// src/features/git/components/GitEmptyState.tsx

import React from 'react';
import { Icon }   from '@/ui/components/Icon/IconRegistry';
import { Button } from '@/ui/components/Button/Button';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { t, useLocale } from '@/core/l10n';
import { useGitStore } from '../store/gitStore';
import {
  getDisplayBaseName,
  isGitSupportedPath,
} from '@/features/workspace/workspacePathResolver';

export const GitEmptyState: React.FC = () => {
  useLocale();
  const workspacePath = useExplorerStore((s) => s.workspacePath);
  const {
    initRepo,
    cloneRepo,
    detectedParentRepoPath,
    openParentRepoForSession,
    busyActions,
  } = useGitStore();
  const isInitializing = Boolean(busyActions['init']);
  const isCloning = Boolean(busyActions['clone']);

  // No folder open: never show Initialize Repository or parent-repo buttons
  if (!workspacePath) {
    return (
      <div style={{
        padding: '24px',
        textAlign: 'center',
        color: 'var(--ms-text-faded)',
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
      }}>
        <Icon name="git-branch" size={56} style={{ opacity: 0.15, marginBottom: '20px' }} />
        <p style={{ fontSize: '13px', marginBottom: '20px', lineHeight: 1.5, color: 'var(--ms-text-bright)' }}>
          {t('No folder is currently open. Open a folder or clone a repository to use Source Control.')}
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%', maxWidth: '220px' }}>
          <Button
            variant="type1"
            fullWidth
            onClick={() => commands.executeCommand('workbench.action.files.openFolder')}
          >
            {t('Open Folder')}
          </Button>
          <Button variant="type2" fullWidth loading={isCloning} onClick={cloneRepo}>
            {t('Clone Repository')}
          </Button>
          <Button
            variant="type2"
            fullWidth
            onClick={() => commands.executeCommand('workbench.action.connectRemote')}
          >
            {t('Connect to Cloud')}
          </Button>
        </div>
      </div>
    );
  }

  if (!isGitSupportedPath(workspacePath)) {
    const folderLabel = getDisplayBaseName(workspacePath, 'Termux / SAF');
    return (
      <div style={{
        padding: '24px 16px',
        textAlign: 'center',
        color: 'var(--ms-text-faded)',
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
      }}>
        <Icon name="git-branch" size={56} style={{ opacity: 0.15, marginBottom: '20px' }} />
        <p style={{ fontSize: '13px', marginBottom: '12px', lineHeight: 1.5, color: 'var(--ms-text-bright)' }}>
          {t('Source Control is not supported directly on Termux/SAF storage ("{0}").', folderLabel)}
        </p>
        <p style={{ fontSize: '12px', marginBottom: '20px', lineHeight: 1.5 }}>
          {t('Open a folder on device storage or app storage to use Git features.')}
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%', maxWidth: '240px' }}>
          <Button
            variant="type1"
            fullWidth
            onClick={() => commands.executeCommand('workbench.action.files.openFolder')}
          >
            {t('Open Folder')}
          </Button>
        </div>
      </div>
    );
  }

  const parentName = detectedParentRepoPath
    ? getDisplayBaseName(detectedParentRepoPath, detectedParentRepoPath)
    : null;

  return (
    <div style={{
      padding: '24px 16px',
      textAlign: 'center',
      color: 'var(--ms-text-faded)',
      flex: 1,
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'center',
      alignItems: 'center',
    }}>
      <Icon name="git-branch" size={56} style={{ opacity: 0.15, marginBottom: '20px' }} />
      <p style={{ fontSize: '13px', marginBottom: '20px', lineHeight: 1.5, color: 'var(--ms-text-bright)' }}>
        {parentName
          ? t('The folder currently open doesn\'t have a Git repository. A parent repository was found at …/{0}.', parentName)
          : t('The folder currently open doesn\'t have a Git repository.')}
      </p>

      {/* Responsive primary action bar: side-by-side when sidebar has space, stacked when narrow */}
      <div style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '8px',
        width: '100%',
        maxWidth: '340px',
        justifyContent: 'center',
      }}>
        <Button
          variant="type1"
          loading={isInitializing}
          onClick={initRepo}
          style={{ flex: '1 1 140px', minWidth: '132px' }}
        >
          {isInitializing ? t('Initializing…') : t('Initialize Repository')}
        </Button>

        {detectedParentRepoPath && parentName && (
          <Button
            variant="type2"
            title={detectedParentRepoPath}
            disabled={isInitializing}
            onClick={() => openParentRepoForSession(detectedParentRepoPath)}
            style={{ flex: '1 1 140px', minWidth: '132px' }}
          >
            {t('Open Parent (…/{0})', parentName)}
          </Button>
        )}
      </div>

      <div style={{ marginTop: '10px', width: '100%', maxWidth: '340px' }}>
        <Button variant="type2" fullWidth loading={isCloning} onClick={cloneRepo}>
          {t('Clone Repository')}
        </Button>
      </div>
    </div>
  );
};