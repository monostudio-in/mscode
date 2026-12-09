// src/core/bootstrap/actions/termisActions.ts
// Terminal / Output / Problems panel
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useTermisStore, type TermisLocation, type TermisView } from '@/features/termis/store/termisStore';

const openTermisView = (view: TermisView, location: TermisLocation | 'auto' = 'auto'): void => {
  useTermisStore.getState().openTermis(view, location);
};

export function registerTermisActions(): void {
  commands.registerCommand(
    'termis.open.terminal',
    (location?: TermisLocation | 'auto') => openTermisView('terminal', location ?? 'auto'),
    { title: 'View: Open Terminal', category: 'View', icon: 'terminal', shortcut: 'Ctrl+`' },
  );

  commands.registerCommand(
    'termis.open.output',
    (location?: TermisLocation | 'auto') => openTermisView('output', location ?? 'auto'),
    { title: 'View: Open Output', category: 'View', icon: 'output', shortcut: 'Ctrl+Shift+U' },
  );

  commands.registerCommand(
    'termis.open.problems',
    (location?: TermisLocation | 'auto') => openTermisView('problems', location ?? 'auto'),
    { title: 'View: Open Problems', category: 'View', icon: 'error', shortcut: 'Ctrl+Shift+M' },
  );

  commands.registerCommand(
    'termis.openInTab',
    (view?: TermisView) => useTermisStore.getState().openInTab(view),
    { title: 'Termis: Open in Editor Tab', category: 'View', icon: 'screen-full' },
  );

  commands.registerCommand(
    'termis.openInBottomFloating',
    (view?: TermisView) => useTermisStore.getState().openInBottomFloating(view),
    { title: 'Termis: Open in Bottom Floating Overlay', category: 'View', icon: 'layout-panel' },
  );

  commands.registerCommand(
    'termis.openInBottomBar',
    (view?: TermisView) => useTermisStore.getState().openInBottomBar(view),
    { title: 'Termis: Open in Bottom Docked (Resize Editor)', category: 'View', icon: 'layout-panel' },
  );

  commands.registerCommand(
    'termis.openInTopBar',
    (view?: TermisView) => useTermisStore.getState().openInTopBar(view),
    { title: 'Termis: Open in Top Docked (Resize Editor)', category: 'View', icon: 'layout-panel' },
  );

  commands.registerCommand(
    'termis.openInLeftPanel',
    (view?: TermisView) => useTermisStore.getState().openTermis(view ?? useTermisStore.getState().activeView, 'left'),
    { title: 'Termis: Open in Left Side Panel', category: 'View', icon: 'layout-sidebar-left' },
  );

  commands.registerCommand(
    'termis.openInRightPanel',
    (view?: TermisView) => useTermisStore.getState().openInRightPanel(view),
    { title: 'Termis: Open in Right Side Panel', category: 'View', icon: 'layout-sidebar-right' },
  );

  commands.registerCommand(
    'termis.toggleBottomBar',
    (view?: TermisView) => useTermisStore.getState().toggleBottomBar(view),
    { title: 'Termis: Toggle Docked Panel', category: 'View', icon: 'layout-panel', shortcut: 'Ctrl+J' },
  );

  commands.registerCommand(
    'termis.open.terminal.tab',
    () => openTermisView('terminal', 'tab'),
    { title: 'Terminal: Open in Editor Tab', category: 'Terminal', icon: 'terminal' },
  );

  commands.registerCommand(
    'termis.open.terminal.bottomFloating',
    () => openTermisView('terminal', 'bottom-floating'),
    { title: 'Terminal: Open in Bottom Floating Overlay', category: 'Terminal', icon: 'layout-panel' },
  );

  commands.registerCommand(
    'termis.open.terminal.bottom',
    () => openTermisView('terminal', 'bottom'),
    { title: 'Terminal: Open in Bottom Docked', category: 'Terminal', icon: 'layout-panel' },
  );

  commands.registerCommand(
    'termis.open.terminal.top',
    () => openTermisView('terminal', 'top'),
    { title: 'Terminal: Open in Top Docked', category: 'Terminal', icon: 'layout-panel' },
  );

  commands.registerCommand(
    'termis.open.terminal.left',
    () => openTermisView('terminal', 'left'),
    { title: 'Terminal: Open in Left Side Panel', category: 'Terminal', icon: 'layout-sidebar-left' },
  );

  commands.registerCommand(
    'termis.open.terminal.right',
    () => openTermisView('terminal', 'right'),
    { title: 'Terminal: Open in Right Side Panel', category: 'Terminal', icon: 'layout-sidebar-right' },
  );

  commands.registerCommand(
    'termis.open.problems.tab',
    () => openTermisView('problems', 'tab'),
    { title: 'Problems: Open in Editor Tab', category: 'View', icon: 'error' },
  );

  commands.registerCommand(
    'termis.open.problems.bottom',
    () => openTermisView('problems', 'bottom'),
    { title: 'Problems: Open in Bottom Docked', category: 'View', icon: 'layout-panel' },
  );

  commands.registerCommand(
    'termis.open.output.tab',
    () => openTermisView('output', 'tab'),
    { title: 'Output: Open in Editor Tab', category: 'View', icon: 'output' },
  );

  commands.registerCommand(
    'termis.open.output.bottom',
    () => openTermisView('output', 'bottom'),
    { title: 'Output: Open in Bottom Docked', category: 'View', icon: 'layout-panel' },
  );
}
