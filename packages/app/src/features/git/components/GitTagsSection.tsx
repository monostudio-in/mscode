// src/features/git/components/GitTagsSection.tsx

import React from 'react';
import { Icon }        from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import { useGitStore } from '../store/gitStore';

export const GitTagsSection: React.FC = () => {
  useLocale();
  const { tags, checkout, createTag, isLoading } = useGitStore();

  if (tags.length === 0) {
    return (
      <div
        style={{
          padding: '10px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          fontSize: '12px',
          color: 'var(--ms-text-faded)',
        }}
      >
        <span>{t('No tags in repository.')}</span>
        <button
          type="button"
          onClick={() => void createTag()}
          style={{
            background: 'transparent',
            border: '1px solid var(--ms-border-dark, #3a3a3a)',
            color: 'var(--ms-text-bright)',
            borderRadius: '3px',
            padding: '2px 8px',
            fontSize: '11px',
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          {t('Create Tag')}
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: '2px 0' }}>
      {tags.map((tag) => (
        <div
          key={tag}
          onClick={() => !isLoading && void checkout(tag)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 12px',
            fontSize: '12.5px',
            cursor: isLoading ? 'wait' : 'pointer',
            borderBottom: '1px solid var(--ms-border-dark, #242424)',
          }}
          onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ms-menu-hover-bg)')}
          onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          title={t('Tap to checkout tag "{0}"', tag)}
        >
          <Icon name="tag" size={13} style={{ flexShrink: 0, color: 'var(--ms-accent)' }} />
          <span
            style={{
              flex: 1,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              color: 'var(--ms-text-bright)',
            }}
          >
            {tag}
          </span>
        </div>
      ))}
    </div>
  );
};
