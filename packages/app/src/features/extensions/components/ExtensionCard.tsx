// src/features/extensions/components/ExtensionCard.tsx
import React from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Button } from '@/ui/components/Button/Button';
import type { Extension, ExtensionRecord } from '../types';
import { formatDownloads } from '../store/selectors';
import { ExtensionIcon } from './ExtensionIcon';
import { resolveNlsForExtension } from '../services/extensionNls';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { t, useLocale } from '@/core/l10n';

import type { ExtensionInstallProgress } from '../store/extensionStore';

interface ExtensionCardProps {
  ext:              Extension;
  record:           ExtensionRecord | undefined;
  installProgress?: ExtensionInstallProgress;
  onInstall:        (id: string) => void;
  onCancelInstall?: (id: string) => void;
  onUninstall:      (id: string) => void;
  onEnable:         (id: string) => void;
  onDisable:        (id: string) => void;
  onOpenDetail:     (id: string) => void;
  onUpdate:         (id: string) => void;
  hasUpdate:        boolean;
}

export const ExtensionCard: React.FC<ExtensionCardProps> = ({
  ext,
  record,
  installProgress,
  onInstall,
  onCancelInstall,
  onUninstall,
  onEnable,
  onDisable,
  onOpenDetail,
  onUpdate,
  hasUpdate,
}) => {
  useLocale();
  const state = record?.state ?? 'not-installed';
  const isDisabled = state === 'installed-disabled';
  const isInstalling = Boolean(installProgress);
  const displayName = resolveNlsForExtension(ext.id, ext.name, ext.manifestNls) || ext.id;
  const displayDesc = resolveNlsForExtension(ext.id, ext.description, ext.manifestNls);

  return (
    <div
      className={`ms-ext-card ms-touch-item ${isDisabled ? 'ms-ext-card--disabled' : ''}`}
      onClick={() => onOpenDetail(ext.id)}
    >
      {/* Smart Icon */}
      <ExtensionIcon
        icon={ext.icon}
        storeDir={ext.storeDir}
        name={displayName}
        iconColor={ext.iconColor}
        iconLetter={ext.iconLetter}
        size={42}
      />

      {/* ── Body ── */}
      <div className="ms-ext-card__body">
        <div className="ms-ext-card__name-row">
          <span className="ms-ext-card__name">{displayName}</span>
          {ext.isVerified && (
            <span className="ms-ext-card__badge ms-ext-card__badge--verified" title={t('Verified Publisher')}>
              <Icon name="check" size={10} />
            </span>
          )}
          {ext.isBuiltIn && <span className="ms-ext-card__badge ms-ext-card__badge--builtin">{t('built-in')}</span>}
          {state === 'installed-dev' && <span className="ms-ext-card__badge ms-ext-card__badge--builtin">{t('linked')}</span>}
          {isDisabled && <span className="ms-ext-card__badge ms-ext-card__badge--disabled">{t('disabled')}</span>}
        </div>

        <div className="ms-ext-card__desc">{displayDesc}</div>

        <div className="ms-ext-card__meta">
          <span className="ms-ext-card__publisher">{ext.publisher}</span>
          <span className="ms-ext-card__dot">·</span>
          <Icon name="cloud-download" size={11} style={{ opacity: 0.6 }} />
          <span className="ms-ext-card__stat">{formatDownloads(ext.downloads)}</span>
          <span className="ms-ext-card__dot">·</span>
          <span className="ms-ext-card__rating" title={t('{0} / 5', ext.rating)}>
            {'★'.repeat(Math.round(ext.rating))}
          </span>
          <span className="ms-ext-card__stat">{ext.rating.toFixed(1)}</span>
        </div>

        {isInstalling && installProgress && (
          <div
            className="ms-ext-card__progress-wrap"
            onClick={(e) => e.stopPropagation()}
            title={`${installProgress.stage} (${installProgress.progress}%)`}
          >
            <div className="ms-ext-card__progress-track">
              <div
                className="ms-ext-card__progress-fill"
                style={{ width: `${Math.max(10, Math.min(100, installProgress.progress))}%` }}
              />
              <button
                type="button"
                className="ms-ext-card__progress-cancel"
                aria-label={t('Cancel installation')}
                title={t('Cancel installation')}
                onClick={(e) => {
                  e.stopPropagation();
                  onCancelInstall?.(ext.id);
                }}
              >
                ⊗
              </button>
            </div>
            <span className="ms-ext-card__progress-label">
              {installProgress.stage} · {installProgress.progress}%
            </span>
          </div>
        )}
      </div>

      {/* ── Actions ── */}
      {!isInstalling && (
        <div
          className="ms-ext-card__actions"
          onClick={(e) => e.stopPropagation()}
        >
          {hasUpdate ? (
            <Button
              variant="type1"
              narrow
              onClick={() => onUpdate(ext.id)}
              className="ms-ext-btn-install"
            >
              {t('Update')}
            </Button>
          ) : (
            <>
              {/* NOT INSTALLED → Install button */}
              {state === 'not-installed' && (
                <Button
                  variant="type1"
                  narrow
                  onClick={() => onInstall(ext.id)}
                  className="ms-ext-btn-install"
                >
                  {t('Install')}
                </Button>
              )}

              {/* INSTALLED ENABLED / DEV LINKED → settings + disable + uninstall */}
              {(state === 'installed-enabled' || state === 'installed-dev') && (
                <div className="ms-ext-card__installed-actions">
                  <Icon
                    name="settings"
                    size={14}
                    className="ms-ext-action-icon"
                    title={t('Extension Settings')}
                    onClick={(e: React.MouseEvent) => {
                      e.stopPropagation();
                      commands.executeCommand('workbench.action.openSettings', `@ext:${ext.id}`);
                    }}
                  />
                  {!ext.isBuiltIn && (
                    <>
                      <Icon
                        name="circle-slash"
                        size={14}
                        className="ms-ext-action-icon"
                        title={t('Disable')}
                        onClick={() => onDisable(ext.id)}
                      />
                      <Icon
                        name="trash"
                        size={14}
                        className="ms-ext-action-icon ms-ext-action-icon--danger"
                        title={t('Uninstall')}
                        onClick={() => onUninstall(ext.id)}
                      />
                    </>
                  )}
                </div>
              )}

              {/* INSTALLED DISABLED → Enable + Uninstall */}
              {state === 'installed-disabled' && (
                <div className="ms-ext-card__installed-actions">
                  <Button
                    variant="type2"
                    narrow
                    onClick={() => onEnable(ext.id)}
                  >
                    {t('Enable')}
                  </Button>
                  <Icon
                    name="trash"
                    size={14}
                    className="ms-ext-action-icon ms-ext-action-icon--danger"
                    title={t('Uninstall')}
                    onClick={() => onUninstall(ext.id)}
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};