// src/features/extensions/detail/sections/DetailsTab.tsx
import React, { useState } from 'react';
import { RichText } from '@/ui/components/RichText/RichText';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import type { Extension } from '../../types';

interface DetailsTabProps {
  readme: string;
  manifest?: Extension;
  license?: string;
}

function summarizeLicense(raw?: string): string {
  if (!raw) return '—';
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'No license provided.') return '—';
  const firstLine = trimmed.split('\n').map((l) => l.trim()).find(Boolean) || '';
  if (/mit\s+license/i.test(firstLine) || /\bmit\b/i.test(firstLine)) return 'MIT License';
  if (/apache\s+license/i.test(firstLine)) return 'Apache License';
  if (/gnu\s+general\s+public/i.test(firstLine)) return 'GNU GPL';
  if (/bsd/i.test(firstLine)) return 'BSD License';
  if (/isc/i.test(firstLine)) return 'ISC License';
  return firstLine.length > 48 ? `${firstLine.slice(0, 48)}…` : firstLine;
}

export const DetailsTab: React.FC<DetailsTabProps> = ({ readme, manifest, license }) => {
  useLocale();
  const [copiedSha, setCopiedSha] = useState(false);

  const handleCopySha = async () => {
    if (!manifest?.sha256) return;
    try {
      await navigator.clipboard.writeText(manifest.sha256);
      setCopiedSha(true);
      setTimeout(() => setCopiedSha(false), 1600);
    } catch {
      /* ignore clipboard restrictions */
    }
  };

  return (
    <div style={{ fontSize: '14px', lineHeight: '1.6' }}>
      <RichText text={readme} />

      {manifest && (
        <>
          <hr className="ms-ext-detail-divider" />

          <section className="ms-ext-detail-metadata" aria-label={t('Extension Metadata')}>
            <h3 className="ms-ext-detail-metadata__title">{t('Metadata')}</h3>

            <dl className="ms-ext-detail-metadata__grid">
              <div className="ms-ext-detail-metadata__row">
                <dt>{t('Identifier')}</dt>
                <dd className="ms-ext-detail-metadata__mono">{manifest.id}</dd>
              </div>
              <div className="ms-ext-detail-metadata__row">
                <dt>{t('Version')}</dt>
                <dd>v{manifest.version}</dd>
              </div>
              <div className="ms-ext-detail-metadata__row">
                <dt>{t('Publisher')}</dt>
                <dd>{manifest.publisher || '—'}</dd>
              </div>
              <div className="ms-ext-detail-metadata__row">
                <dt>{t('Category')}</dt>
                <dd>{manifest.category || 'Other'}</dd>
              </div>
              {manifest.zipSize && (
                <div className="ms-ext-detail-metadata__row">
                  <dt>{t('Package Size')}</dt>
                  <dd>{manifest.zipSize}</dd>
                </div>
              )}
              {manifest.minAppVersion && (
                <div className="ms-ext-detail-metadata__row">
                  <dt>{t('Min App Version')}</dt>
                  <dd>v{manifest.minAppVersion}</dd>
                </div>
              )}
              <div className="ms-ext-detail-metadata__row">
                <dt>{t('Downloads')}</dt>
                <dd>{(manifest.downloads ?? 0).toLocaleString()}</dd>
              </div>
              <div className="ms-ext-detail-metadata__row">
                <dt>{t('Rating')}</dt>
                <dd>
                  ★ {(manifest.rating ?? 0).toFixed(1)}
                  {typeof manifest.ratingCount === 'number' && manifest.ratingCount > 0
                    ? ` (${manifest.ratingCount})`
                    : ''}
                </dd>
              </div>
              <div className="ms-ext-detail-metadata__row">
                <dt>{t('License')}</dt>
                <dd>{summarizeLicense(license)}</dd>
              </div>
              {manifest.sha256 && (
                <div className="ms-ext-detail-metadata__row ms-ext-detail-metadata__row--wide">
                  <dt>SHA-256</dt>
                  <dd className="ms-ext-detail-metadata__sha">
                    <span className="ms-ext-detail-metadata__mono" title={manifest.sha256}>
                      {manifest.sha256}
                    </span>
                    <button
                      type="button"
                      className="ms-ext-detail-metadata__copy"
                      onClick={handleCopySha}
                      title={copiedSha ? t('Copied') : t('Copy SHA-256')}
                    >
                      <Icon name={copiedSha ? 'check' : 'copy'} size={12} />
                      <span>{copiedSha ? t('Copied') : t('Copy')}</span>
                    </button>
                  </dd>
                </div>
              )}
              {Array.isArray(manifest.activates) && manifest.activates.length > 0 && (
                <div className="ms-ext-detail-metadata__row ms-ext-detail-metadata__row--wide">
                  <dt>{t('Activation Events')}</dt>
                  <dd className="ms-ext-detail-metadata__list">
                    {manifest.activates.slice(0, 12).map((evt) => (
                      <code key={evt} className="ms-ext-detail-metadata__code">{evt}</code>
                    ))}
                    {manifest.activates.length > 12 && (
                      <span className="ms-ext-detail-metadata__more">
                        +{manifest.activates.length - 12} {t('more')}
                      </span>
                    )}
                  </dd>
                </div>
              )}
              {Array.isArray(manifest.tags) && manifest.tags.length > 0 && (
                <div className="ms-ext-detail-metadata__row ms-ext-detail-metadata__row--wide">
                  <dt>{t('Tags')}</dt>
                  <dd className="ms-ext-detail-metadata__list">
                    {manifest.tags.map((tag) => (
                      <code key={tag} className="ms-ext-detail-metadata__code">{tag}</code>
                    ))}
                  </dd>
                </div>
              )}
            </dl>
          </section>
        </>
      )}
    </div>
  );
};