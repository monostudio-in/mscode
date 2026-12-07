// src/features/statusbar/StatusHubModal.tsx
import React, { useEffect, useMemo } from 'react';
import { haptic } from '@mono/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { useTabStore } from '@/store/tabStore';
import { useBackButtonStore } from '@/store/backButtonStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useStatusBarStore, type StatusBarItem } from '@/features/statusbar/store/statusBarStore';
import { useStatusHubStore } from '@/features/statusbar/store/statusHubStore';
import { resolveCustomStatusBarItems } from './utils/statusBarLayout';
import { t, useLocale } from '@/core/l10n';
import './StatusHubModal.css';

const GIT_IDS = new Set(['git.branch', 'git.sync', 'git.blame']);
const PROBLEM_IDS = new Set(['problems', 'problems-error', 'problems-warn']);

function getTileMeta(item: StatusBarItem): {
  title: string;
  value: string;
  icon: string;
  accent?: string;
  wide?: boolean;
} {
  switch (item.id) {
    case 'cursor-pos':
      return {
        title: t('Cursor'),
        value: item.label || 'Ln 1, Col 1',
        icon: 'go-to-file',
        wide: true,
      };
    case 'indent':
      return {
        title: t('Indentation'),
        value: item.label || 'Spc: 2',
        icon: 'whitespace',
      };
    case 'encoding':
      return {
        title: t('Encoding'),
        value: item.label || 'UTF-8',
        icon: 'file-binary',
      };
    case 'eol':
      return {
        title: t('Line Ending'),
        value: item.label || 'LF',
        icon: 'newline',
      };
    case 'lang-mode':
      return {
        title: t('Syntax'),
        value: item.label || 'plaintext',
        icon: 'symbol-color',
      };
    case 'quick-keyboard':
      return {
        title: t('Quick Keys'),
        value: t('Toggle Bar'),
        icon: item.icon || 'keyboard',
      };
    case 'notif-bell':
      return {
        title: t('Notifications'),
        value: item.label ? String(item.label) : t('Center'),
        icon: item.icon || 'bell',
      };
    default: {
      const label = item.label ? String(item.label).trim() : '';
      const tooltip = item.tooltip ? String(item.tooltip).trim() : '';
      return {
        title: tooltip && tooltip !== label ? tooltip : t('Action'),
        value: label || tooltip || item.id,
        icon: item.icon || 'extensions',
        accent: item.color,
      };
    }
  }
}

export interface StatusHubModalProps {
  forceOpen?: boolean;
  itemsOverride?: Record<string, StatusBarItem>;
}

export const StatusHubModal: React.FC<StatusHubModalProps> = ({
  forceOpen,
  itemsOverride,
}) => {
  const storeIsOpen = useStatusHubStore((s) => s.isOpen);
  const isOpen = forceOpen ?? storeIsOpen;
  const close = useStatusHubStore((s) => s.close);
  const storeItemsRecord = useStatusBarStore((s) => s.items);
  const itemsRecord = itemsOverride ?? storeItemsRecord;
  const settings = useSettingsStore((s) => s.settings);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const tabs = useTabStore((s) => s.tabs);
  const localeKey = useLocale();

  // Android hardware back button & Escape dismissal
  useEffect(() => {
    if (!isOpen) return;
    const handlerId = 'status-hub-modal-handler';
    useBackButtonStore.getState().push(handlerId, () => {
      close();
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      useBackButtonStore.getState().remove(handlerId);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, close]);

  const { gitItems, problemsItem, errorItem, warnItem, metroItems } = useMemo(() => {
    void localeKey;
    void activeTabId;
    void tabs;

    const customItems = resolveCustomStatusBarItems(
      settings['workbench.statusBar.customItems'],
      (cmd) => {
        void commands.executeCommand(cmd);
      },
    );

    const allItems = [...Object.values(itemsRecord), ...customItems].filter((item) => {
      if (item.hidden) return false;
      if (item.when && !contextKeyService.evaluate(item.when)) return false;
      return true;
    });

    const git = allItems
      .filter((i) => GIT_IDS.has(i.id))
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

    const problems = allItems.find((i) => i.id === 'problems') ?? null;
    const err = allItems.find((i) => i.id === 'problems-error') ?? null;
    const warn = allItems.find((i) => i.id === 'problems-warn') ?? null;

    const rest = allItems
      .filter((i) => !GIT_IDS.has(i.id) && !PROBLEM_IDS.has(i.id))
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

    return { gitItems: git, problemsItem: problems, errorItem: err, warnItem: warn, metroItems: rest };
  }, [itemsRecord, settings, activeTabId, tabs, localeKey]);

  if (!isOpen) return null;

  const invokeItem = (item: StatusBarItem) => {
    haptic('light');
    close();
    if (item.onClick) {
      item.onClick();
    } else if (item.command) {
      void commands.executeCommand(item.command);
    }
  };

  const openProblems = () => {
    haptic('light');
    close();
    if (problemsItem?.onClick) {
      problemsItem.onClick();
    } else if (errorItem?.onClick) {
      errorItem.onClick();
    } else if (warnItem?.onClick) {
      warnItem.onClick();
    } else {
      void commands.executeCommand('termis.open.problems');
    }
  };

  const openTerminal = () => {
    haptic('light');
    close();
    void commands.executeCommand('termis.open.terminal');
  };

  const openStatusBarSettings = () => {
    haptic('light');
    close();
    void commands.executeCommand('workbench.action.openSettings', 'workbench.statusBar');
  };

  const errorCount = problemsItem?.segments?.[0]?.label ?? errorItem?.label ?? '0';
  const warnCount = problemsItem?.segments?.[1]?.label ?? warnItem?.label ?? '0';
  const statusBarHidden = settings['workbench.statusBar.visible'] === false;

  return (
    <div
      className="ms-status-hub-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section
        className="ms-status-hub-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t('Workspace Status')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="ms-status-hub-handle-row" aria-hidden="true">
          <span className="ms-status-hub-handle" />
        </div>

        <header className="ms-status-hub-header">
          <div className="ms-status-hub-title-wrap">
            <span className="ms-status-hub-title-icon">
              <Icon name="pulse" size={18} />
            </span>
            <div className="ms-status-hub-title-text">
              <h2 className="ms-status-hub-title">{t('Status')}</h2>
              <p className="ms-status-hub-subtitle">
                {statusBarHidden
                  ? t('Status bar hidden · Tap any tile to act')
                  : t('Quick controls & live workspace status')}
              </p>
            </div>
          </div>

          <div className="ms-status-hub-header-actions">
            <button
              type="button"
              className="ms-status-hub-icon-btn"
              title={t('Status Bar Settings')}
              aria-label={t('Status Bar Settings')}
              onClick={openStatusBarSettings}
            >
              <Icon name="settings" size={16} />
            </button>
            <button
              type="button"
              className="ms-status-hub-icon-btn"
              title={t('Close')}
              aria-label={t('Close')}
              onClick={close}
            >
              <Icon name="close" size={17} />
            </button>
          </div>
        </header>

        <div className="ms-status-hub-body">
          {/* 1. Git Hero Section (always first when Git info is active) */}
          {gitItems.length > 0 && (
            <div className="ms-status-hub-section">
              <div className="ms-status-hub-section-label">{t('Source Control')}</div>
              <div className="ms-status-hub-git-row">
                {gitItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`ms-status-hub-git-card${item.id === 'git.branch' ? ' ms-status-hub-git-card--primary' : ''}`}
                    title={item.tooltip}
                    onClick={() => invokeItem(item)}
                  >
                    <span
                      className="ms-status-hub-git-icon"
                      style={item.color ? { color: item.color } : undefined}
                    >
                      <Icon
                        name={(item.icon || 'git-branch') as any}
                        size={18}
                        className={item.spin ? 'ms-spin' : ''}
                      />
                    </span>
                    <span className="ms-status-hub-git-meta">
                      <span className="ms-status-hub-git-value">
                        {item.label || (item.id === 'git.sync' ? t('Sync') : t('Git'))}
                      </span>
                      <span className="ms-status-hub-git-caption">
                        {item.id === 'git.branch'
                          ? t('Active Branch')
                          : item.id === 'git.sync'
                            ? t('Sync Remote')
                            : item.tooltip || t('Git')}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 2. Diagnostics (Errors & Warnings) + Medium Terminal Tile */}
          <div className="ms-status-hub-section">
            <div className="ms-status-hub-section-label">{t('Diagnostics & Terminal')}</div>
            <div className="ms-status-hub-priority-grid">
              <button
                type="button"
                className="ms-status-hub-diag-card"
                onClick={openProblems}
              >
                <div className="ms-status-hub-diag-counts">
                  <span className="ms-status-hub-diag-metric ms-status-hub-diag-metric--error">
                    <Icon name="error" size={16} />
                    <span className="ms-status-hub-tabular">{errorCount}</span>
                  </span>
                  <span className="ms-status-hub-diag-metric ms-status-hub-diag-metric--warn">
                    <Icon name="warning" size={16} />
                    <span className="ms-status-hub-tabular">{warnCount}</span>
                  </span>
                </div>
                <span className="ms-status-hub-tile-caption">{t('Problems')}</span>
              </button>

              <button
                type="button"
                className="ms-status-hub-terminal-card"
                onClick={openTerminal}
              >
                <span className="ms-status-hub-terminal-icon">
                  <Icon name="terminal" size={24} />
                </span>
                <span className="ms-status-hub-terminal-meta">
                  <span className="ms-status-hub-terminal-title">{t('Terminal')}</span>
                  <span className="ms-status-hub-tile-caption">{t('Open Shell')}</span>
                </span>
              </button>
            </div>
          </div>

          {/* 3. Windows 8 Metro Tile Grid for all remaining status bar controls */}
          {metroItems.length > 0 && (
            <div className="ms-status-hub-section">
              <div className="ms-status-hub-section-label">{t('Controls & Extensions')}</div>
              <div className="ms-status-hub-metro-grid">
                {metroItems.map((item) => {
                  const meta = getTileMeta(item);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`ms-status-hub-metro-tile${meta.wide ? ' ms-status-hub-metro-tile--wide' : ''}`}
                      title={item.tooltip || meta.value}
                      onClick={() => invokeItem(item)}
                    >
                      <span
                        className="ms-status-hub-metro-icon"
                        style={meta.accent ? { color: meta.accent } : undefined}
                      >
                        <Icon
                          name={meta.icon as any}
                          size={18}
                          className={item.spin ? 'ms-spin' : ''}
                        />
                      </span>
                      <span className="ms-status-hub-metro-value ms-status-hub-tabular">
                        {meta.value}
                      </span>
                      <span className="ms-status-hub-metro-caption">{meta.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
