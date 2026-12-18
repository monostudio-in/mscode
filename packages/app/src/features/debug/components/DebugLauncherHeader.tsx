// src/features/debug/components/DebugLauncherHeader.tsx
import React from 'react';
import {
  configurationUsesFileVariables,
  selectBestDefaultLaunchConfig,
  useDebugStore,
  type DebugCompoundConfiguration,
  type DebugConfiguration,
} from '@/core/debug';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useTabStore, type Tab } from '@/store/tabStore';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Button } from '@/ui/components/Button/Button';
import { Select } from '@/ui/components/Select/Select';
import { t, useLocale } from '@/core/l10n';

export interface DebugLauncherHeaderViewModel {
  hasActiveCodeFile: boolean;
  isZeroConfigDisabled: boolean;
  zeroConfigHelperText: string;
  options: Array<{ value: string; label: string }>;
  selectedValue: string;
}

export function computeDebugLauncherHeaderState(params: {
  tabs: Tab[];
  activeTabId: string | null;
  launchConfigurations: DebugConfiguration[];
  launchCompounds: DebugCompoundConfiguration[];
  selectedConfigName: string;
  selectedConfigIsExplicit: boolean;
}): DebugLauncherHeaderViewModel {
  const activeTab = params.tabs.find((tab) => tab.id === params.activeTabId);
  const hasActiveCodeFile = Boolean(activeTab?.type === 'code' && activeTab.filePath);

  const options = [
    ...params.launchConfigurations.map((c) => ({
      value: c.name,
      label:
        !hasActiveCodeFile && configurationUsesFileVariables(c)
          ? `${c.name} ⚠ ${t('needs open file')}`
          : c.name,
    })),
    ...params.launchCompounds.map((c) => ({
      value: c.name,
      label: `${c.name} (${t('Compound')})`,
    })),
  ];

  const selectedValue =
    !params.selectedConfigIsExplicit && !hasActiveCodeFile
      ? selectBestDefaultLaunchConfig(
          params.launchConfigurations,
          params.selectedConfigName,
          false,
          false,
        )?.name || options[0]?.value || ''
      : params.selectedConfigName || options[0]?.value || '';

  return {
    hasActiveCodeFile,
    isZeroConfigDisabled: options.length === 0 && !hasActiveCodeFile,
    zeroConfigHelperText: hasActiveCodeFile
      ? t('Debug the active file directly, or')
      : t('Open a file to debug the active file, or'),
    options,
    selectedValue,
  };
}

export const DebugLauncherHeader: React.FC = () => {
  useLocale();
  const launchConfigurations = useDebugStore((s) => s.launchConfigurations);
  const launchCompounds = useDebugStore((s) => s.launchCompounds);
  const selectedConfigName = useDebugStore((s) => s.selectedConfigName);
  const selectedConfigIsExplicit = useDebugStore((s) => s.selectedConfigIsExplicit);
  const setSelectedConfigName = useDebugStore((s) => s.setSelectedConfigName);
  const tabs = useTabStore((s) => s.tabs);
  const activeTabId = useTabStore((s) => s.activeTabId);

  const vm = computeDebugLauncherHeaderState({
    tabs,
    activeTabId,
    launchConfigurations,
    launchCompounds,
    selectedConfigName,
    selectedConfigIsExplicit,
  });

  if (vm.options.length === 0) {
    return (
      <div className="ms-debug-launcher">
        <Button
          variant="type2"
          fullWidth
          radius="2px"
          disabled={vm.isZeroConfigDisabled}
          title={
            vm.hasActiveCodeFile
              ? t('Run and Debug')
              : t('Open a file to debug the active file')
          }
          className="ms-debug-start-btn ms-debug-start-btn--full"
          customStyle={{ height: '30px', padding: '0 8px' }}
          icon={<Icon name="debug-start" size={14} color="currentColor" />}
          onClick={() => void commands.executeCommand('workbench.action.debug.start')}
        >
          <span>{t('Run and Debug')}</span>
        </Button>
        <div style={{ fontSize: 11.5, color: 'var(--ms-text-faded)', lineHeight: 1.45 }}>
          {vm.zeroConfigHelperText}{' '}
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
        <Button
          variant="type2"
          radius="2px"
          className="ms-debug-start-btn"
          customStyle={{ height: '30px', padding: '0 8px' }}
          title={t('Start Debugging (F5)')}
          onClick={() => void commands.executeCommand('workbench.action.debug.start')}
        >
          <Icon name="play" size={14} color="currentColor" />
        </Button>
        <div className="ms-debug-config-select">
          <Select
            value={vm.selectedValue}
            options={vm.options}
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


