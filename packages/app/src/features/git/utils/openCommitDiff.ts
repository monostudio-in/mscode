// src/features/git/utils/openCommitDiff.ts

import { useNotificationStore } from '@/store/notificationStore';
import { useTabStore }          from '@/store/tabStore';
import { t }                    from '@/core/l10n';
import { GitBackend }           from '../core/GitBackend';
import type { GitCommitChangedFile } from '../types';

function toRelPath(cwd: string, filePath: string): string {
  const cleanCwd = cwd.replace(/\/+$/, '');
  if (filePath.startsWith(`${cleanCwd}/`)) {
    return filePath.slice(cleanCwd.length + 1);
  }
  return filePath.replace(/^\/+/, '');
}

/**
 * Opens a read-only DiffEditor tab comparing a commit's first parent (`hash^`)
 * against the commit itself (`hash`) for a changed file.
 */
export async function openCommitFileDiff(
  cwd: string,
  commit: { hash: string; shortHash: string },
  file: GitCommitChangedFile,
): Promise<void> {
  if (!cwd || file.path.endsWith('/')) return;

  try {
    const parentHash = await GitBackend.getCommitParentHash(cwd, commit.hash);
    const parentPath = file.oldPath || file.path;

    const [originalContent, modifiedContent] = await Promise.all([
      parentHash && file.status !== 'added'
        ? GitBackend.getFileContent(cwd, parentHash, parentPath).catch(() => '')
        : Promise.resolve(''),
      file.status !== 'deleted'
        ? GitBackend.getFileContent(cwd, commit.hash, file.path).catch(() => '')
        : Promise.resolve(''),
    ]);

    const parentLabel = parentHash ? parentHash.slice(0, 7) : t('root');
    useTabStore.getState().addTab({
      id: `diff-commit-${commit.shortHash}-${file.path}`,
      type: 'diff' as any,
      title: `${file.name} (${parentLabel} ↔ ${commit.shortHash})`,
      icon: 'git-compare',
      filePath: file.path,
      diffData: {
        originalContent,
        modifiedContent,
        readOnly: true,
        filePath: file.path,
      },
    } as any);
  } catch (e: any) {
    useNotificationStore.getState().addNotification({
      type: 'error',
      title: t('Git Diff'),
      source: t('Git'),
      message: e?.message ?? t('Could not open commit diff.'),
    });
  }
}

/**
 * Opens a read-only DiffEditor tab for a single file at a historical commit vs its parent.
 */
export async function openFileCommitDiff(
  cwd: string,
  filePath: string,
  commit: { hash: string; shortHash: string },
): Promise<void> {
  const rel = toRelPath(cwd, filePath);
  const name = rel.split('/').pop() || rel;
  await openCommitFileDiff(cwd, commit, {
    path: rel,
    name,
    status: 'modified',
  });
}
