// src/features/git/ui/scm/MergeChangesSection.tsx
// Merge Changes section shown above Staged Changes whenever conflicted files exist.
// Uses MS Code native UI primitives (Collapsible, Icon, FileIcon).

import React from 'react';
import { Collapsible } from '@/ui/components/Collapsible/Collapsible';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { useGitStore } from '../../store/gitStore';
import { getConflictKindLabel } from '../../core/parse/porcelainV2';
import { openGitDiff } from '../../components/GitChangesSection';
import { t, useLocale } from '@/core/l10n';

export const MergeChangesSection: React.FC = () => {
  useLocale();
  const mergeChanges = useGitStore((s) => s.mergeChanges);
  const expanded = useGitStore((s) => s.mergeSectionExpanded);
  const setExpanded = useGitStore((s) => s.setMergeSectionExpanded);
  const acceptConflictSide = useGitStore((s) => s.acceptConflictSide);
  const markConflictResolved = useGitStore((s) => s.markConflictResolved);
  const openMergeEditor = useGitStore((s) => s.openMergeEditor);
  const isLoading = useGitStore((s) => s.isLoading);

  if (mergeChanges.length === 0) return null;

  return (
    <Collapsible
      headerClassName="ms-git-subsection-header"
      title={
        <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ms-error, #e06c75)' }}>
          {t('Merge Changes')}&nbsp;
          <span
            style={{
              background: 'rgba(224, 108, 117, 0.18)',
              borderRadius: '10px',
              padding: '0 6px',
              fontSize: '10px',
              color: 'var(--ms-error, #e06c75)',
            }}
          >
            {mergeChanges.length}
          </span>
        </span>
      }
      expanded={expanded}
      onToggle={() => setExpanded(!expanded)}
      showGuideLine={true}
    >
      <div style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
        {mergeChanges.map((file) => {
          const kindLabel = t(getConflictKindLabel(file.conflictKind));
          return (
            <div
              key={file.path}
              className="ms-file-item"
              onClick={() => void openGitDiff(file, false)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 6px 4px 12px',
                minHeight: '30px',
                cursor: 'pointer',
              }}
              title={`${file.path} (${kindLabel})`}
            >
              <span style={{ width: 16, height: 16, display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
                <FileIcon name={file.name} isDir={false} />
              </span>
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: '12.5px',
                  color: 'var(--ms-error, #e06c75)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {file.name}
              </span>
              <span
                style={{
                  fontSize: '10px',
                  color: 'var(--ms-text-faded)',
                  flexShrink: 0,
                }}
                title={kindLabel}
              >
                {file.conflictKind || 'UU'}
              </span>
              <div
                style={{ display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}
                onClick={(e) => e.stopPropagation()}
              >
                <span
                  className="git-file-action"
                  title={t('Resolve in 3-Way Merge Editor')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    padding: '3px',
                    color: 'var(--ms-accent, #4fc1ff)',
                    borderRadius: '3px',
                    opacity: isLoading ? 0.5 : 1,
                  }}
                  onClick={() => { if (!isLoading) openMergeEditor(file.path); }}
                >
                  <Icon name="git-merge" size={14} />
                </span>
                <span
                  className="git-file-action"
                  title={t('Accept Current (ours)')}
                  style={{
                    padding: '2px 5px',
                    fontSize: '10px',
                    fontWeight: 600,
                    borderRadius: '3px',
                    color: 'var(--ms-text-bright)',
                    background: 'var(--ms-bg-surface, rgba(255,255,255,0.06))',
                    opacity: isLoading ? 0.5 : 1,
                  }}
                  onClick={() => { if (!isLoading) void acceptConflictSide(file.path, 'ours'); }}
                >
                  {t('Ours')}
                </span>
                <span
                  className="git-file-action"
                  title={t('Accept Incoming (theirs)')}
                  style={{
                    padding: '2px 5px',
                    fontSize: '10px',
                    fontWeight: 600,
                    borderRadius: '3px',
                    color: 'var(--ms-text-bright)',
                    background: 'var(--ms-bg-surface, rgba(255,255,255,0.06))',
                    opacity: isLoading ? 0.5 : 1,
                  }}
                  onClick={() => { if (!isLoading) void acceptConflictSide(file.path, 'theirs'); }}
                >
                  {t('Theirs')}
                </span>
                <span
                  className="git-file-action"
                  title={t('Mark Resolved (Stage)')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    padding: '3px',
                    color: 'var(--ms-text-faded)',
                    borderRadius: '3px',
                    opacity: isLoading ? 0.5 : 1,
                  }}
                  onClick={() => { if (!isLoading) void markConflictResolved(file.path); }}
                >
                  <Icon name="check" size={14} />
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </Collapsible>
  );
};
