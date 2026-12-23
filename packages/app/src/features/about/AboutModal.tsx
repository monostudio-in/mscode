// src/features/about/AboutModal.tsx
import React from 'react';
import { APP_VERSION } from '@/core/constants/paths';
import { t } from '@/core/l10n';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { APP_INFO, openAboutExternalUrl } from './aboutLinks';
import { useAboutModalStore } from './aboutModalStore';
import './AboutModal.css';

export const AboutModal: React.FC = () => {
  const isOpen = useAboutModalStore((s) => s.isOpen);
  const close = useAboutModalStore((s) => s.close);

  const handleOpenChangelog = () => {
    close();
    void import('@/ui/components/Modal/AboutDialog').then((m) => m.openChangelogTab());
  };

  const handleOpenNotices = () => {
    close();
    void import('@/ui/components/Modal/AboutDialog').then((m) => m.openThirdPartyNoticesTab());
  };

  const metaItems = [
    { icon: 'person', label: t('Developer'), value: APP_INFO.DEVELOPER },
    { icon: 'tag', label: t('Version'), value: `v${APP_VERSION}` },
    { icon: 'history', label: t('Project Age'), value: APP_INFO.AGE },
    { icon: 'globe', label: t('Location'), value: APP_INFO.LOCATION },
  ];

  const socialLinks = [
    { id: 'telegram', icon: 'send', label: 'Telegram', url: APP_INFO.TELEGRAM_URL },
    { id: 'website', icon: 'globe', label: 'Website', url: APP_INFO.WEBSITE_URL },
    { id: 'github', icon: 'github', label: 'GitHub', url: APP_INFO.GITHUB_URL },
  ];

  return (
    <Modal
      isOpen={isOpen}
      title={t('About MS Code')}
      iconName="info"
      onClose={close}
      footerActions={
        <Button variant="type1" onClick={close}>
          {t('Close')}
        </Button>
      }
    >
      <div className="ms-about-content">
        <div className="ms-about-hero">
          <div className="ms-about-title-group">
            <h2 className="ms-about-name">{APP_INFO.NAME}</h2>
            <span className="ms-about-subtitle">
              {t('Mobile Code Editor by')} {APP_INFO.DEVELOPER}
            </span>
          </div>
          <span className="ms-about-version">v{APP_VERSION}</span>
        </div>

        <p className="ms-about-desc">{APP_INFO.DESCRIPTION}</p>

        <div className="ms-about-meta-grid">
          {metaItems.map((item) => (
            <div key={item.label} className="ms-about-meta-item">
              <span className="ms-about-meta-icon">
                <Icon name={item.icon} size={16} />
              </span>
              <div className="ms-about-meta-text">
                <span className="ms-about-meta-label">{item.label}</span>
                <span className="ms-about-meta-value">{item.value}</span>
              </div>
            </div>
          ))}
        </div>

        <div className="ms-about-links-section">
          <span className="ms-about-section-label">{t('Community & Links')}</span>
          <div className="ms-about-links-row">
            {socialLinks.map((link) => (
              <button
                key={link.id}
                type="button"
                className="ms-about-link-btn"
                onClick={() => void openAboutExternalUrl(link.url)}
              >
                <Icon name={link.icon} size={14} />
                <span>{link.label}</span>
                <Icon name="link-external" size={12} />
              </button>
            ))}
          </div>
        </div>

        <div className="ms-about-doc-links">
          <Button
            variant="type2"
            icon={<Icon name="book" size={14} />}
            onClick={handleOpenChangelog}
          >
            {t('Release Notes')}
          </Button>
          <Button
            variant="type2"
            icon={<Icon name="law" size={14} />}
            onClick={handleOpenNotices}
          >
            {t('Third-Party Notices')}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
