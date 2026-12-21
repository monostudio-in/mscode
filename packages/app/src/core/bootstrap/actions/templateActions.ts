// packages/app/src/core/bootstrap/actions/templateActions.ts
// Registers Template Page, Labs, Install Store Extension, and Reset First Run commands.

import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useTemplateStore } from '@/features/templates/templateStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import { usePaletteStore } from '@/store/paletteStore';
import { toast } from '@/store/toastStore';
import { t } from '@/core/l10n';

export function registerTemplateActions(): void {
  const openTemplates = (templateId?: string) => {
    useTemplateStore.getState().openTemplates({
      tab: 'templates',
      templateId: typeof templateId === 'string' ? templateId : null,
    });
  };

  commands.registerCommand('templates.open', openTemplates, {
    title: 'Templates: Open',
    category: 'Templates',
    icon: 'new-folder',
  });

  commands.registerCommand('workbench.action.openTemplates', openTemplates, {
    title: 'New Project from Template…',
    category: 'File',
    icon: 'new-folder',
  });

  commands.registerCommand(
    'templates.openLabs',
    () => {
      useTemplateStore.getState().openTemplates({ tab: 'labs' });
    },
    {
      title: 'Templates: Open Labs',
      category: 'Templates',
      icon: 'beaker',
    },
  );

  commands.registerCommand(
    'templates.installStoreExtension',
    (directId?: string) => {
      const runInstall = async (rawId: string) => {
        const extId = rawId.trim();
        if (!extId) return;
        toast.info(t('Installing extension "{0}"…', extId));
        const res = await useExtensionStore.getState().installFromId(extId);
        if (res.ok) {
          toast.success(t('Installed "{0}".', res.id));
        } else {
          toast.error(res.error || t('Failed to install "{0}".', extId));
        }
      };

      if (typeof directId === 'string' && directId.trim()) {
        void runInstall(directId);
        return;
      }

      usePaletteStore
        .getState()
        .openInputBox(t('Extension ID (e.g. publisher.id or id)'), (val) => {
          void runInstall(val);
        });
    },
    {
      title: 'Install Store Extension',
      category: 'Templates',
      icon: 'extensions',
    },
  );

  commands.registerCommand(
    'templates.resetFirstRun',
    () => {
      useTemplateStore.getState().resetFirstRun();
      toast.info(t('Template first-run state reset.'));
    },
    {
      title: 'Templates: Reset First Run',
      category: 'Templates',
      icon: 'refresh',
    },
  );
}
