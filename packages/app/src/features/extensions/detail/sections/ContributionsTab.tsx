// src/features/extensions/detail/sections/ContributionsTab.tsx
import React from 'react';
import { Collapsible } from '@/ui/components/Collapsible/Collapsible';
import type { ExtensionContributions } from '../../types';
import { resolveNlsForExtension } from '../../services/extensionNls';
import { t, useLocale } from '@/core/l10n';

interface ContributionsTabProps {
  extensionId?: string;
  contributions: ExtensionContributions;
  manifestNls?: Record<string, Record<string, string>>;
}

export const ContributionsTab: React.FC<ContributionsTabProps> = ({
  extensionId,
  contributions,
  manifestNls,
}) => {
  useLocale();
  const resolved = resolveNlsForExtension(extensionId, contributions, manifestNls);
  const {
    languages = [],
    commands = [],
    configuration,
    themes = [],
    iconThemes = [],
    productIconThemes = [],
    menus,
  } = resolved;

  const parsedLanguages = Array.isArray(languages) ? languages : [];
  const parsedCommands = Array.isArray(commands) ? commands : [];
  const parsedThemes = Array.isArray(themes) ? themes : [];
  const parsedIconThemes = Array.isArray(iconThemes) ? iconThemes : [];
  const parsedProductIconThemes = Array.isArray(productIconThemes) ? productIconThemes : [];
  const configKeys =
    configuration && typeof configuration === 'object' ? Object.entries(configuration) : [];
  const menuGroups =
    menus && typeof menus === 'object'
      ? Object.entries(menus).filter(([, list]) => Array.isArray(list) && list.length > 0)
      : [];

  const totalCount =
    parsedLanguages.length +
    parsedCommands.length +
    configKeys.length +
    parsedThemes.length +
    parsedIconThemes.length +
    parsedProductIconThemes.length +
    menuGroups.length;

  if (totalCount === 0) {
    return (
      <div
        style={{
          padding: '24px 12px',
          textAlign: 'center',
          fontSize: '13px',
          color: 'var(--ms-text-faded)',
        }}
      >
        {t('No declarative contributions listed for this extension.')}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {/* ── 1. Languages ── */}
      {parsedLanguages.length > 0 && (
        <Collapsible title={t('Languages ({0})', parsedLanguages.length)} defaultExpanded showGuideLine>
          {parsedLanguages.map((lang) => (
            <div
              key={lang.id}
              style={{
                display: 'flex',
                gap: '10px',
                padding: '7px 10px',
                fontSize: '13px',
                borderBottom: '1px solid var(--ms-border-light, rgba(128,128,128,0.16))',
              }}
            >
              <strong style={{ minWidth: '120px', color: 'var(--ms-text-bright)' }}>{lang.id}</strong>
              <span style={{ color: 'var(--ms-text-faded)' }}>
                {lang.aliases?.length ? `${lang.aliases.join(', ')} · ` : ''}
                {lang.extensions?.join(', ') || ''}
              </span>
            </div>
          ))}
        </Collapsible>
      )}

      {/* ── 2. Commands ── */}
      {parsedCommands.length > 0 && (
        <Collapsible title={t('Commands ({0})', parsedCommands.length)} defaultExpanded showGuideLine>
          {parsedCommands.map((cmd) => {
            const titleText = resolveNlsForExtension(extensionId, cmd.title, manifestNls);
            const categoryText = cmd.category
              ? resolveNlsForExtension(extensionId, cmd.category, manifestNls)
              : '';
            return (
              <div
                key={cmd.id}
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'baseline',
                  gap: '8px',
                  padding: '7px 10px',
                  fontSize: '13px',
                  borderBottom: '1px solid var(--ms-border-light, rgba(128,128,128,0.16))',
                }}
              >
                <code
                  style={{
                    color: 'var(--ms-accent)',
                    background: 'var(--ms-bg-active, rgba(128,128,128,0.12))',
                    padding: '2px 6px',
                    borderRadius: '4px',
                    fontSize: '12px',
                  }}
                >
                  {cmd.id}
                </code>
                <span style={{ color: 'var(--ms-text-main)' }}>
                  {categoryText ? `${categoryText}: ` : ''}
                  {titleText}
                </span>
              </div>
            );
          })}
        </Collapsible>
      )}

      {/* ── 3. Configuration (Settings) ── */}
      {configKeys.length > 0 && (
        <Collapsible title={t('Settings ({0})', configKeys.length)} defaultExpanded showGuideLine>
          {configKeys.map(([key, setting]: [string, any]) => {
            const descText = resolveNlsForExtension(extensionId, setting?.description || '', manifestNls);
            return (
              <div
                key={key}
                style={{
                  padding: '10px',
                  fontSize: '13px',
                  borderBottom: '1px solid var(--ms-border-light, rgba(128,128,128,0.16))',
                }}
              >
                <div style={{ fontWeight: 600, color: 'var(--ms-accent)', fontFamily: 'monospace', fontSize: '12px' }}>
                  {key}
                </div>
                {descText && (
                  <div style={{ color: 'var(--ms-text-main)', marginTop: '4px', lineHeight: 1.45 }}>
                    {descText}
                  </div>
                )}
                <div style={{ color: 'var(--ms-text-faded)', marginTop: '6px', fontSize: '11px' }}>
                  {t('Type:')}{' '}
                  <code
                    style={{
                      color: 'var(--ms-text-bright)',
                      padding: '1px 5px',
                      background: 'var(--ms-bg-active, rgba(128,128,128,0.14))',
                      borderRadius: '3px',
                    }}
                  >
                    {setting?.type || 'any'}
                  </code>
                  {' · '}
                  {t('Default:')} <code>{String(setting?.default ?? '')}</code>
                </div>
              </div>
            );
          })}
        </Collapsible>
      )}

      {/* ── 4. Themes & Icon Packs ── */}
      {(parsedThemes.length > 0 || parsedIconThemes.length > 0 || parsedProductIconThemes.length > 0) && (
        <Collapsible
          title={t('Themes ({0})', parsedThemes.length + parsedIconThemes.length + parsedProductIconThemes.length)}
          defaultExpanded
          showGuideLine
        >
          {parsedThemes.map((th, idx) => (
            <div key={`theme-${idx}`} style={{ padding: '7px 10px', fontSize: '13px', color: 'var(--ms-text-main)' }}>
              <strong style={{ color: 'var(--ms-text-bright)' }}>
                {resolveNlsForExtension(extensionId, th.label, manifestNls)}
              </strong>{' '}
              <span style={{ color: 'var(--ms-text-faded)' }}>· {t('Color Theme')} ({th.uiTheme})</span>
            </div>
          ))}
          {parsedIconThemes.map((ic) => (
            <div key={`icon-${ic.id}`} style={{ padding: '7px 10px', fontSize: '13px', color: 'var(--ms-text-main)' }}>
              <strong style={{ color: 'var(--ms-text-bright)' }}>
                {resolveNlsForExtension(extensionId, ic.label, manifestNls)}
              </strong>{' '}
              <span style={{ color: 'var(--ms-text-faded)' }}>· {t('File Icon Theme')}</span>
            </div>
          ))}
          {parsedProductIconThemes.map((pi) => (
            <div key={`picon-${pi.id}`} style={{ padding: '7px 10px', fontSize: '13px', color: 'var(--ms-text-main)' }}>
              <strong style={{ color: 'var(--ms-text-bright)' }}>
                {resolveNlsForExtension(extensionId, pi.label, manifestNls)}
              </strong>{' '}
              <span style={{ color: 'var(--ms-text-faded)' }}>· {t('Product Icon Theme')}</span>
            </div>
          ))}
        </Collapsible>
      )}

      {/* ── 5. Menus ── */}
      {menuGroups.length > 0 && (
        <Collapsible title={t('Menus ({0})', menuGroups.length)} showGuideLine>
          {menuGroups.map(([slot, items]) => (
            <div
              key={slot}
              style={{
                padding: '8px 10px',
                fontSize: '12px',
                borderBottom: '1px solid var(--ms-border-light, rgba(128,128,128,0.16))',
              }}
            >
              <div style={{ fontWeight: 600, color: 'var(--ms-text-bright)', marginBottom: '4px' }}>{slot}</div>
              {items.map((item, idx) => (
                <div key={`${slot}-${idx}`} style={{ color: 'var(--ms-text-faded)', paddingLeft: '8px' }}>
                  <code>{item.command}</code>
                  {item.label ? ` · ${resolveNlsForExtension(extensionId, item.label, manifestNls)}` : ''}
                </div>
              ))}
            </div>
          ))}
        </Collapsible>
      )}
    </div>
  );
};