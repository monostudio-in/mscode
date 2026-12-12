// src/features/extensions/detail/ExtensionDetailPage.tsx
import React, { useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useExtensionDetail } from './hooks/useExtensionDetail';

import { HeroSection }        from './sections/HeroSection';
import { DetailsTab }         from './sections/DetailsTab';
import { ContributionsTab }   from './sections/ContributionsTab';
import { ReviewTab }          from './sections/ReviewTab'

import type { DetailTab }     from '../types';
import { t, useLocale } from '@/core/l10n';
import './ExtensionDetailPage.css';

interface ExtensionDetailPageProps {
  extensionId: string;
}

// Added 'reviews' to the tabs
const TABS: { id: DetailTab | 'reviews'; label: string }[] = [
  { id: 'details',       label: 'Details' },
  { id: 'contributions', label: 'Contributions' },
  { id: 'changelog',     label: 'Changelog' },
  { id: 'reviews',       label: 'Ratings & Reviews' },
];

export const ExtensionDetailPage: React.FC<ExtensionDetailPageProps> = ({ extensionId }) => {
  useLocale();
  const { data, isLoading, error } = useExtensionDetail(extensionId);
  const [activeTab, setActiveTab] = useState<DetailTab | 'reviews'>('details');

  if (isLoading) {
    return (
      <div className="ms-ext-detail-loading">
        <Icon name="refresh" size={24} className="ms-ext-spin" />
        <span>{t('Loading extension details…')}</span>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="ms-ext-detail-error">
        <Icon name="warning" size={24} color="#ff4d4d" />
        <span>{error ?? t('Extension not found.')}</span>
      </div>
    );
  }

  return (
    <div className="ms-ext-detail-container">

      {/* ── 1. Hero Section ── */}
      <HeroSection manifest={data.manifest} contributions={data.contributions} />

      {/* ── 2. Tab Bar ── */}
      <div className="ms-ext-detail-tabs">
        {TABS.map(tab => (
          <button
            key={tab.id}
            className={`ms-ext-detail-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {t(tab.label)}
            {tab.id === 'contributions' && (
              <span className="ms-ext-detail-tab-badge">
                {(Array.isArray(data.contributions.languages) ? data.contributions.languages.length : 0) +
                 (Array.isArray(data.contributions.commands) ? data.contributions.commands.length : 0) +
                 (data.contributions.configuration && typeof data.contributions.configuration === 'object'
                   ? Object.keys(data.contributions.configuration).length
                   : 0)}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ── 3. Tab Content Area ── */}
      <div className="ms-ext-detail-content">
        {activeTab === 'details'       && <DetailsTab readme={data.readme} manifest={data.manifest} license={data.license} />}
        {activeTab === 'contributions' && (
          <ContributionsTab
            extensionId={extensionId}
            contributions={data.contributions}
            manifestNls={data.manifest.manifestNls}
          />
        )}
        {activeTab === 'changelog'     && <DetailsTab readme={data.changelog} />}
        {activeTab === 'reviews'       && (
          <ReviewTab
            extensionId={extensionId}
            extensionVersion={data.manifest.version}
            avgRating={data.manifest.rating}
            ratingCount={data.manifest.ratingCount}
            isPublisherVerified={data.manifest.isVerified}
            ownerId={data.ownerId || data.manifest.ownerId}
          />
        )}
      </div>

    </div>
  );
};