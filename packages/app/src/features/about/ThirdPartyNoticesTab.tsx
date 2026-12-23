// src/features/about/ThirdPartyNoticesTab.tsx
import React, { useCallback } from 'react';
import noticesMarkdown from '@/core/constants/THIRD_PARTY_NOTICES.md?raw';
import { t } from '@/core/l10n';
import { RichText } from '@/ui/components/RichText/RichText';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { openAboutExternalUrl } from './aboutLinks';
import './AboutMarkdownTab.css';

export const ThirdPartyNoticesTab: React.FC = () => {
  const handleLinkClick = useCallback((target: string) => {
    if (/^https?:\/\//i.test(target)) {
      void openAboutExternalUrl(target);
    }
  }, []);

  return (
    <div className="ms-about-tab">
      <div className="ms-about-tab-toolbar">
        <div className="ms-about-tab-meta">
          <span className="ms-about-tab-badge">
            <Icon name="law" size={12} />
            THIRD_PARTY_NOTICES.md
          </span>
          <span className="ms-about-tab-source">
            {t('Open Source Licenses & Attributions')}
          </span>
        </div>
      </div>

      <div className="ms-about-tab-scroll">
        <div className="ms-about-tab-inner">
          <RichText text={noticesMarkdown} onLinkClick={handleLinkClick} />
        </div>
      </div>
    </div>
  );
};
