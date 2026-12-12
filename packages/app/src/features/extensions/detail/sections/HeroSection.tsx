// src/features/extensions/detail/sections/HeroSection.tsx
import React, { useMemo, useState } from 'react';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { themeService } from '@/core/theme/service/themeService';
import { iconThemeService } from '@/core/theme/service/iconThemeService';
import { productIconThemeService } from '@/core/theme/service/productIconThemeService';
import { useThemeStore } from '@/core/theme/store/themeStore';
import { useNotificationStore } from '@/store/notificationStore';
import { APP_VERSION } from '@/core/constants/paths';
import { useExtensionStore } from '../../store/extensionStore';
import { compareAppSemver } from '../../services/extensionInstaller';
import { resolveNlsForExtension } from '../../services/extensionNls';
import type { Extension, ExtensionContributions } from '../../types';
import { ExtensionIcon } from '../../components/ExtensionIcon';
import { t, useLocale } from '@/core/l10n';

interface HeroSectionProps {
  manifest: Extension;
  contributions?: ExtensionContributions;
}

interface ThemeChoice {
  kind: 'color' | 'file-icon' | 'product-icon';
  id: string;
  label: string;
}

const formatDownloads = (n: number) => {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return `${n}`;
};

export const HeroSection: React.FC<HeroSectionProps> = ({ manifest, contributions }) => {
  useLocale();
  const { records, installingMap, updatesAvailable, install, cancelInstall, updateExtension, uninstall, enable, disable } = useExtensionStore();
  const setTheme = useThemeStore((s) => s.setTheme);
  const activeThemeId = useThemeStore((s) => s.activeThemeId);
  const [showThemePicker, setShowThemePicker] = useState(false);

  const record = records[manifest.id];
  const state = record?.state ?? 'not-installed';
  const isInstalledEnabled = state === 'installed-enabled' || state === 'installed-dev';
  const installProgress = installingMap[manifest.id];
  const isInstalling = Boolean(installProgress);
  const hasUpdate = Boolean(updatesAvailable[manifest.id]);

  const displayName = resolveNlsForExtension(manifest.id, manifest.name, manifest.manifestNls) || manifest.id;
  const displayDesc = resolveNlsForExtension(manifest.id, manifest.description, manifest.manifestNls);

  const isYanked = manifest.versionStatus === 'yanked';
  const isIncompatible = Boolean(
    manifest.minAppVersion && compareAppSemver(APP_VERSION, manifest.minAppVersion) < 0,
  );
  const installBlocked = isYanked || isIncompatible;

  // Discover all themes registered or contributed by this extension
  const themeChoices = useMemo<ThemeChoice[]>(() => {
    const out: ThemeChoice[] = [];
    const extId = manifest.id;

    // 1. Registered color themes
    for (const entry of themeService.getAllThemes()) {
      if (entry.extensionId === extId) {
        out.push({ kind: 'color', id: entry.definition.id, label: entry.definition.name });
      }
    }
    // 2. Registered file icon themes
    for (const entry of iconThemeService.getAllThemes() as any[]) {
      if (entry.extensionId === extId || entry.source === extId) {
        out.push({ kind: 'file-icon', id: entry.id, label: entry.name || entry.label || entry.id });
      }
    }
    // 3. Registered product icon themes
    for (const entry of productIconThemeService.getAllThemes() as any[]) {
      if (entry.extensionId === extId || entry.source === extId) {
        out.push({ kind: 'product-icon', id: entry.id, label: entry.name || entry.label || entry.id });
      }
    }

    // Fallback to manifest contributions if theme services haven't populated yet
    if (out.length === 0 && contributions) {
      if (Array.isArray(contributions.themes)) {
        for (const th of contributions.themes) {
          const label = resolveNlsForExtension(extId, th.label || 'Theme', manifest.manifestNls);
          const id = `${extId}-${label}`.replace(/\s+/g, '-').toLowerCase();
          out.push({ kind: 'color', id, label });
        }
      }
      if (Array.isArray(contributions.iconThemes)) {
        for (const ic of contributions.iconThemes) {
          const label = resolveNlsForExtension(extId, ic.label || ic.id, manifest.manifestNls);
          out.push({ kind: 'file-icon', id: ic.id, label });
        }
      }
      if (Array.isArray(contributions.productIconThemes)) {
        for (const pi of contributions.productIconThemes) {
          const label = resolveNlsForExtension(extId, pi.label || pi.id, manifest.manifestNls);
          out.push({ kind: 'product-icon', id: pi.id, label });
        }
      }
    }

    return out;
  }, [manifest.id, manifest.manifestNls, contributions, state, activeThemeId]);

  const applyThemeChoice = (choice: ThemeChoice) => {
    try {
      if (choice.kind === 'color') {
        setTheme(choice.id);
      } else if (choice.kind === 'file-icon') {
        iconThemeService.applyTheme(choice.id, true);
      } else if (choice.kind === 'product-icon') {
        productIconThemeService.applyTheme(choice.id, true);
      }
      setShowThemePicker(false);
      useNotificationStore.getState().addNotification({
        type: 'success',
        title: t('Theme Applied'),
        source: displayName,
        message: t('Activated "{0}".', choice.label),
      });
    } catch (err: any) {
      useNotificationStore.getState().addNotification({
        type: 'error',
        title: t('Theme Activation Failed'),
        source: displayName,
        message: err?.message || t('Could not apply theme.'),
      });
    }
  };

  const handleApplyThemeClick = () => {
    if (themeChoices.length === 1) {
      applyThemeChoice(themeChoices[0]);
    } else if (themeChoices.length > 1) {
      setShowThemePicker((prev) => !prev);
    }
  };

  const handleOpenSettings = () => {
    commands.executeCommand('workbench.action.openSettings', `@ext:${manifest.id}`);
  };

  const applyThemeButtonLabel = useMemo(() => {
    if (themeChoices.length === 0) return t('Apply Theme');
    const kinds = new Set(themeChoices.map((c) => c.kind));
    if (kinds.size === 1) {
      if (kinds.has('file-icon')) return t('Set File Icon Theme');
      if (kinds.has('product-icon')) return t('Set Product Icon Theme');
      return t('Apply Color Theme');
    }
    return t('Apply Theme');
  }, [themeChoices]);

  return (
    <div style={{ display: 'flex', gap: '20px', marginBottom: '20px', flexWrap: 'wrap' }}>
      {/* ── Icon (with built-in letter-avatar fallback) ── */}
      <div
        style={{
          flexShrink: 0,
          borderRadius: '10px',
          overflow: 'hidden',
          width: '80px',
          height: '80px',
          border: '1px solid var(--ms-border, rgba(128,128,128,0.2))',
        }}
      >
        <ExtensionIcon
          icon={manifest.iconUrlLarge || manifest.icon}
          storeDir={manifest.storeDir}
          name={displayName}
          iconColor={manifest.iconColor}
          iconLetter={manifest.iconLetter}
          size={80}
        />
      </div>

      {/* ── Info ── */}
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: '220px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0, fontSize: '21px', fontWeight: 700, color: 'var(--ms-text-bright)' }}>
            {displayName}
          </h1>
          {manifest.isVerified && (
            <span
              title={t('Verified Publisher')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11px',
                fontWeight: 600,
                color: 'var(--ms-accent)',
              }}
            >
              <Icon name="verified" size={14} color="var(--ms-accent)" />
              {t('Verified')}
            </span>
          )}
          {manifest.isBuiltIn && (
            <span style={{ fontSize: '11px', color: 'var(--ms-text-faded)' }}>· {t('Built-in')}</span>
          )}
        </div>

        {/* Clean unboxed metadata row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
            fontSize: '12px',
            color: 'var(--ms-text-faded)',
            margin: '4px 0 8px 0',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <span style={{ color: 'var(--ms-text-main)', fontWeight: 500 }}>{manifest.publisher}</span>
          <span aria-hidden="true">·</span>
          <span style={{ fontFamily: 'monospace', fontSize: '11px' }}>{manifest.id}</span>
          <span aria-hidden="true">·</span>
          <span>v{manifest.version}</span>
          {manifest.zipSize && (
            <>
              <span aria-hidden="true">·</span>
              <span>{manifest.zipSize}</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--ms-text-main)' }}>
            <Icon name="cloud-download" size={12} /> {formatDownloads(manifest.downloads)}
          </span>
          <span aria-hidden="true">·</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--ms-text-main)' }}>
            <span style={{ color: 'var(--ms-warning, #e5c07b)' }}>★</span>
            <span>{manifest.rating.toFixed(1)}</span>
            {typeof manifest.ratingCount === 'number' && manifest.ratingCount > 0 && (
              <span style={{ color: 'var(--ms-text-faded)' }}>({manifest.ratingCount})</span>
            )}
          </span>
        </div>

        {displayDesc && (
          <p style={{ margin: '4px 0 12px', fontSize: '13px', lineHeight: '1.5', color: 'var(--ms-text-main)' }}>
            {displayDesc}
          </p>
        )}

        {/* ── Yanked / Compatibility Notice ── */}
        {isYanked && (
          <div
            style={{
              marginBottom: '10px',
              padding: '8px 12px',
              borderRadius: '6px',
              border: '1px solid rgba(217, 119, 6, 0.45)',
              background: 'rgba(217, 119, 6, 0.1)',
              color: 'var(--ms-text-bright)',
              fontSize: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <Icon name="warning" size={14} color="#d97706" />
            <span>
              {manifest.yankedReason
                ? t('Version v{0} was yanked: {1}', manifest.version, manifest.yankedReason)
                : t('Version v{0} has been yanked and is unavailable for installation.', manifest.version)}
            </span>
          </div>
        )}

        {isIncompatible && !isYanked && (
          <div
            style={{
              marginBottom: '10px',
              padding: '8px 12px',
              borderRadius: '6px',
              border: '1px solid rgba(220, 38, 38, 0.45)',
              background: 'rgba(220, 38, 38, 0.1)',
              color: 'var(--ms-text-bright)',
              fontSize: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <Icon name="error" size={14} color="#dc2626" />
            <span>
              {t(
                'Requires Mono Studio v{0} or newer (current: v{1}).',
                manifest.minAppVersion || '',
                APP_VERSION,
              )}
            </span>
          </div>
        )}

        {/* ── Action Bar (Install / Installing + Cancel / Disable / Uninstall / Apply Theme / Settings Icon) ── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', position: 'relative' }}>
            {isInstalling && installProgress ? (
              <>
                <Button variant="type1" disabled>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <Icon name="refresh" size={13} className="ms-ext-spin" />
                    {installProgress.mode === 'update' ? t('Updating...') : t('Installing...')} ({installProgress.progress}%)
                  </span>
                </Button>
                <Button
                  variant="type2"
                  onClick={() => cancelInstall(manifest.id)}
                  customStyle={{ color: '#f48771' }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <span aria-hidden="true">⊗</span>
                    {t('Cancel')}
                  </span>
                </Button>
              </>
            ) : (
              <>
                {state === 'not-installed' && (
                  <Button
                    variant="type1"
                    disabled={installBlocked}
                    onClick={() => install(manifest.id)}
                  >
                    {isYanked ? t('Yanked') : isIncompatible ? t('Incompatible') : t('Install')}
                  </Button>
                )}

                {hasUpdate && state !== 'not-installed' && (
                  <Button variant="type1" onClick={() => updateExtension(manifest.id)}>
                    {t('Update')}
                  </Button>
                )}

                {isInstalledEnabled && themeChoices.length > 0 && (
                  <div style={{ position: 'relative' }}>
                    <Button variant="type1" onClick={handleApplyThemeClick}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <Icon name="symbol-color" size={14} />
                        {applyThemeButtonLabel}
                      </span>
                    </Button>
                    {showThemePicker && themeChoices.length > 1 && (
                      <div
                        style={{
                          position: 'absolute',
                          top: 'calc(100% + 6px)',
                          left: 0,
                          zIndex: 40,
                          minWidth: '220px',
                          background: 'var(--ms-bg-sidebar, #252526)',
                          border: '1px solid var(--ms-border, #3e3e3e)',
                          borderRadius: '6px',
                          padding: '4px',
                          boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '2px',
                        }}
                      >
                        {themeChoices.map((choice) => (
                          <button
                            key={`${choice.kind}:${choice.id}`}
                            type="button"
                            onClick={() => applyThemeChoice(choice)}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '10px',
                              width: '100%',
                              textAlign: 'left',
                              padding: '7px 10px',
                              borderRadius: '4px',
                              border: 'none',
                              cursor: 'pointer',
                              fontSize: '12px',
                              background: activeThemeId === choice.id ? 'var(--ms-bg-active)' : 'transparent',
                              color: 'var(--ms-text-bright)',
                            }}
                          >
                            <span>{choice.label}</span>
                            <span style={{ fontSize: '10px', color: 'var(--ms-text-faded)' }}>
                              {choice.kind === 'color' ? t('Color') : choice.kind === 'file-icon' ? t('File Icons') : t('UI Icons')}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {isInstalledEnabled && !manifest.isBuiltIn && (
                  <>
                    <Button variant="type2" onClick={() => disable(manifest.id)}>
                      {t('Disable')}
                    </Button>
                    <Button variant="type2" onClick={() => uninstall(manifest.id)} customStyle={{ color: '#ff4d4d' }}>
                      {t('Uninstall')}
                    </Button>
                  </>
                )}

                {isInstalledEnabled && manifest.isBuiltIn && (
                  <span
                    style={{
                      fontSize: '12px',
                      color: 'var(--ms-text-faded)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <Icon name="info" size={12} /> {t('Built-in extension')}
                  </span>
                )}

                {state === 'installed-disabled' && (
                  <>
                    <Button variant="type1" onClick={() => enable(manifest.id)}>
                      {t('Enable')}
                    </Button>
                    {!manifest.isBuiltIn && (
                      <Button variant="type2" onClick={() => uninstall(manifest.id)} customStyle={{ color: '#ff4d4d' }}>
                        {t('Uninstall')}
                      </Button>
                    )}
                  </>
                )}

                {/* Settings Gear Icon Button — strictly shown ONLY when extension is installed */}
                {(isInstalledEnabled || state === 'installed-disabled') && (
                  <button
                    type="button"
                    onClick={handleOpenSettings}
                    title={t('Extension Settings')}
                    aria-label={t('Extension Settings')}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: '32px',
                      height: '32px',
                      borderRadius: '6px',
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--ms-text-main)',
                      cursor: 'pointer',
                    }}
                  >
                    <Icon name="settings-gear" size={15} />
                  </button>
                )}
              </>
            )}
          </div>

          {isInstalling && installProgress && (
            <div className="ms-ext-hero-progress">
              <div className="ms-ext-hero-progress__track">
                <div
                  className="ms-ext-hero-progress__fill"
                  style={{ width: `${Math.max(8, Math.min(100, installProgress.progress))}%` }}
                />
              </div>
              <span className="ms-ext-hero-progress__meta">
                {installProgress.stage} · {installProgress.progress}%
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};