// src/core/bootstrap/actions/devToolsActions.ts
// Menu inspector & startup boot trace report
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useTabStore } from '@/store/tabStore';
import { useNotificationStore } from '@/store/notificationStore';
import { formatBootReportMarkdown, getBootReport } from '@/core/diagnostics/bootTrace';
import { t } from '@/core/l10n';

export function registerDevToolsActions(): void {
  commands.registerCommand('workbench.action.openMenuInspector', () => {
    useTabStore.getState().addTab({
      id: 'menu-inspector-tab',
      title: 'Menu Inspector',
      icon: 'list-tree',
      type: 'menus',
      showStatusBar: false,
    });
  });

  commands.registerCommand('developer.showBootReport', () => {
    const report = getBootReport();
    useNotificationStore.getState().addNotification({
      type: 'info',
      title: t('Startup Boot Report ({0} ms)', report.totalMs),
      message: formatBootReportMarkdown(report),
      source: t('Developer'),
    });
  });
}
