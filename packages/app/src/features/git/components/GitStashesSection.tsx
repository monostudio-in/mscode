// src/features/git/components/GitStashesSection.tsx

import React, { useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useNotificationStore } from '@/store/notificationStore';
import { useGitStore } from '../store/gitStore';
import { GitBackend } from '../core/GitBackend';
import { getCwd } from '../store/_helpers';
import { t, useLocale } from '@/core/l10n';

export const GitStashesSection: React.FC = () => {
  useLocale();
  const stashes = useGitStore(s => s.stashes) || [];
  const refresh = useGitStore(s => s.refresh);

  // ─── Exact VS Code Operations ──────────────────────────────────────────────
  const handleAction = async (action: 'apply' | 'pop' | 'drop', index: number) => {
    const cwd = getCwd();
    if (!cwd) return;
    
    const notif = useNotificationStore.getState();
    const stashRef = `stash@{${index}}`;
    
    // Drop Stash needs a warning confirmation
    if (action === 'drop') {
      const nid = notif.addNotification({
        type: 'confirmation', title: t('Drop Stash'), source: t('Git'),
        message: t('Are you sure you want to drop {0}? This cannot be undone.', stashRef),
        actions: [
          { 
            label: t('Drop'), variant: 'type1', 
            customStyle: { backgroundColor: '#d32f2f', color: '#fff', borderColor: '#d32f2f' },
            onClick: async () => {
              notif.removeNotification(nid);
              try { 
                await GitBackend.stashDrop(cwd, index); 
                notif.addNotification({ type: 'success', title: t('Git'), source: t('Git'), message: t('{0} dropped.', stashRef) });
                await refresh(); 
              } catch(e: any) {
                notif.addNotification({ type: 'error', title: t('Stash Error'), source: t('Git'), message: e?.message || t('Failed to execute stash action.') });
              }
            }
          },
          { label: t('Cancel'), onClick: () => notif.removeNotification(nid) }
        ]
      });
      return;
    }

    // Apply or Pop (Direct execution)
    try {
      if (action === 'apply') await GitBackend.stashApply(cwd, index);
      if (action === 'pop') await GitBackend.stashPop(cwd, index);
      await refresh();
    } catch (e: any) {
      notif.addNotification({ type: 'error', title: t('Stash Error'), source: t('Git'), message: e?.message || t('Failed to execute stash action.') });
    }
  };

  if (stashes.length === 0) {
    return (
      <div style={{ padding: '10px 15px', color: 'var(--ms-text-faded)', fontSize: '11px', textAlign: 'center' }}>
        {t('No stashes found.')}
      </div>
    );
  }

  return (
    <div className="ms-git-stashes-list" style={{ display: 'flex', flexDirection: 'column' }}>
      {stashes.map(stash => (
         <StashItem key={stash.index} stash={stash} onAction={handleAction} />
      ))}
    </div>
  );
};

// ─── Individual Stash Item (With VS Code Hover UX) ───────────────────────────
const StashItem: React.FC<{ stash: any, onAction: (a: 'apply' | 'pop' | 'drop', i: number) => void }> = ({ stash, onAction }) => {
  useLocale();
  const [isHovered, setIsHovered] = useState(false);

  return (
    <div
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      style={{
        display: 'flex', alignItems: 'center', padding: '4px 15px',
        cursor: 'pointer', fontSize: '12px', color: 'var(--ms-text-main)',
        backgroundColor: isHovered ? 'var(--ms-bg-hover)' : 'transparent',
        borderBottom: '1px solid transparent'
      }}
      title={stash.description}
    >
      <Icon name="archive" size={14} style={{ marginRight: '6px', color: 'var(--ms-text-faded)' }} />
      
      <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        <span style={{ color: 'var(--ms-text-faded)', marginRight: '4px' }}>stash@&#123;{stash.index}&#125;:</span>
        {stash.description}
      </span>
      
      {/* Reveal Actions on Hover */}
      {isHovered && (
        <div style={{ display: 'flex', gap: '8px', marginLeft: '8px' }}>
          <span onClick={(e) => { e.stopPropagation(); onAction('apply', stash.index); }} title={t('Apply Stash')} style={{ color: 'var(--ms-text-bright)' }}>
            <Icon name="check" size={14} />
          </span>
          <span onClick={(e) => { e.stopPropagation(); onAction('pop', stash.index); }} title={t('Pop Stash')} style={{ color: 'var(--ms-text-bright)' }}>
            <Icon name="arrow-up" size={14} />
          </span>
          <span onClick={(e) => { e.stopPropagation(); onAction('drop', stash.index); }} title={t('Drop Stash')} style={{ color: 'var(--ms-text-bright)' }}>
            <Icon name="trash" size={14} />
          </span>
        </div>
      )}
    </div>
  );
};