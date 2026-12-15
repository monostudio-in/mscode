// src/features/debug/components/DebugLauncherHeader.tsx
import React from 'react';
import { useDebugStore } from '@/core/debug';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Select } from '@/ui/components/Select/Select';
import { t, useLocale } from '@/core/l10n';

export const DebugLauncherHeader: React.FC = () => {
  useLocale();
  const launchConfigurations = useDebugStore((s) => s.launchConfigurations);
  const launchCompounds = useDebugStore((s) => s.launchCompounds);
  const selectedConfigName = useDebugStore((s) => s.selectedConfigName);
  const setSelectedConfigName = useDebugStore((s) => s.setSelectedConfigName);

  const options = [
    ...launchConfigurations.map((c) => ({ value: c.name, label: c.name })),
    ...launchCompounds.map((c) => ({ value: c.name, label: `${c.name} (${t('Compound')})` })),
  ];

  if (options.length === 0) {
    return (
      <div className="ms-debug-launcher">
        <button
          type="button"
          className="ms-debug-start-btn ms-debug-start-btn--full"
          onClick={() => void commands.executeCommand('workbench.action.debug.start')}
        >
          <Icon name="debug-start" size={14} color="#ffffff" />
          <span>{t('Run and Debug')}</span>
        </button>
        <div style={{ fontSize: 11.5, color: 'var(--ms-text-faded)', lineHeight: 1.45 }}>
          {t('Debug the active file directly, or')}{' '}
          <button
            type="button"
            className="ms-debug-link-btn"
            onClick={() => void commands.executeCommand('workbench.action.debug.configure')}
          >
            {t('create a launch.json file')}
          </button>
          .
        </div>
      </div>
    );
  }

  return (
    <div className="ms-debug-launcher">
      <div className="ms-debug-launcher-row">
        <button
          type="button"
          className="ms-debug-start-btn"
          title={t('Start Debugging (F5)')}
          onClick={() => void commands.executeCommand('workbench.action.debug.start')}
        >
          <Icon name="play" size={14} color="#ffffff" />
        </button>
        <div className="ms-debug-config-select">
          <Select
            value={selectedConfigName || options[0]?.value || ''}
            options={options}
            onChange={(val) => setSelectedConfigName(val)}
          />
        </div>
        <button
          type="button"
          className="ms-debug-icon-btn"
          title={t('Open launch.json')}
          onClick={() => void commands.executeCommand('workbench.action.debug.configure')}
        >
          <Icon name="gear" size={14} />
        </button>
      </div>
    </div>
  );
};
