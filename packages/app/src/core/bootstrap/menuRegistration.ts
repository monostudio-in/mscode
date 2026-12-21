// src/core/bootstrap/menuRegistration.ts

import { useMenuStore } from '@/store/menuStore';
import { commands }     from '@/core/extensionAPI/registry/commandRegistry';
import { useNotificationStore } from '@/store/notificationStore';
import { onDidChangeLocale, t } from '@/core/l10n';
// import { contextKeyService } from '@/core/keybindings/contextKeyService';

// Guard flags to prevent double subscription
let coreMenusRegistered = false;
let localeListenerAttached = false;

// ─────────────────────────────────────────────────────────────────────────────
// Core menus – registered during app bootstrap & refreshed on locale switch
// ─────────────────────────────────────────────────────────────────────────────
export const registerCoreMenus = (forceRefresh = false): void => {
  if (coreMenusRegistered && !forceRefresh) return;
  coreMenusRegistered = true;

  if (!localeListenerAttached) {
    localeListenerAttached = true;
    onDidChangeLocale(() => {
      registerCoreMenus(true);
    });
  }

  const { registerMenuItem, registerMenuItems } = useMenuStore.getState();
  
    // registerMenuItems example : takes array - group of menu's items 
  // registerMenuItems('editor/title', [
  // {
  //   id:    'run',
  //   label: 'Run Code',
  //   icon:  'play',
  //   order: -10,
  //   showOnlyWhenSubOptionAvailable: true,
  //   // push via extension like : code-runner
  //   children: [
  //     { 
  //       id: 'run-terminal',  label: 'Run in Terminal',  icon: 'terminal',  order: -10, onClick: () => commands.executeCommand('extension.runInTerminal')  
  //     },
  //     // pushing via new registeration
  //     // {
  //     //   id: 'run-runner',    label: 'Run via Runner',   icon: 'zap',       order: 1, onClick: () => commands.executeCommand('extension.runCodeRunner')   
  //     // },
  // //   { 
  // //   id: 'run-debug',     label: 'Run and Debug',    icon: 'debug',     order: 2, onClick: () => commands.executeCommand('extension.debug'), shortcut: 'F5' 
    
  // // },
  //   ],
  // },
  // { id:    'sep-overflow', type:  'separator', order: 99, }
  // ]);
  
  
  // example
  // registerMenuItems('sidebar/files/tree', [
  // {
  //   id:    'new',
  //   label: 'New Code',
  //   icon:  'play',
  //   order: 10,
  //   showOnlyWhenSubOptionAvailable: true,
  //   when: "clickedFile&isRoot == true",
  //   // push via extension like : code-runner
  //   children: [
  //     { 
  //       id: 'new-code',  label: 'New Code',  icon: 'play',  order: -10, onClick: () => console.log('HELLO !')  
  //     },
  //   ],
  // },
  // { id:    'sep-overflow', type:  'separator', order: 99, }
  // ]);
  
  
  
  // ── §1  Editor Title Bar ────────────────────────────────────────────────────

  registerMenuItem('editor/title', {
    id:    'run',
    label: t('Run'),
    icon:  'play',
    order: -10,
    showOnlyWhenSubOptionAvailable: true,
    children: [
      {
        id: 'run-debug',
        label: t('Run and Debug'),
        icon: 'debug-alt',
        shortcut: 'F5',
        order: 20,
        when: 'debuggersAvailable',
        onClick: () => commands.executeCommand('workbench.action.debug.start'),
      },
    ],
  });

  registerMenuItem('editor/title', {
    id:    'run-preview',
    label: t('Preview in Mono Browser'),
    icon:  'play',
    order: 5,
    when:  "(activeTabExt == '.html' || activeTabExt == '.htm' || activeTabExt == '.xhtml' || activeTabExt == '.svg') && config.browser.preview.runButton.visible != false",
    onClick: () => commands.executeCommand('mscode.browser.previewActiveFile'),
    children: [
      {
        id: 'run-preview-tab',
        label: t('Preview in Mono Browser'),
        icon: 'globe',
        order: 1,
        onClick: () => commands.executeCommand('mscode.browser.previewActiveFile', 'tab'),
      },
      {
        id: 'run-preview-overlay',
        label: t('Preview as overlay'),
        icon: 'layers',
        order: 2,
        onClick: () => commands.executeCommand('mscode.browser.previewActiveFile', 'overlay'),
      },
      {
        id: 'run-open-browser',
        label: t('Open Mono Browser'),
        icon: 'globe',
        order: 3,
        onClick: () => commands.executeCommand('mscode.browser.open'),
      },
    ],
  });
  
  // ── Overflow-only items (no icon needed) ───
  registerMenuItem('editor/title', {
    id:       'notifications',
    label:    t('Notifications'),
    icon:     'bell',
    order:    990,
    onClick:  () => useNotificationStore.getState().toggleCenter(),
  });

  registerMenuItem('editor/title', {
    id:       'close-all',
    label:    t('Close All Tabs'),
    shortcut: 'Ctrl+K W',
    icon:     'clear-all',
    order:    1000,
    onClick:  () => commands.executeCommand('workbench.action.closeAllEditors'),
  });

  registerMenuItem('editor/title', {
    id:      'reload-window',
    label:   t('Reload'),
    icon:    'refresh',
    order:   1005,
    when:    '',
    onClick: () => window.location.reload(),
  });
   
  registerMenuItem('editor/title', {
    id:      'exit',
    label:   t('Exit'),
    icon:    'close',
    order:   1010,
    when: '',
    onClick: () => commands.executeCommand('workbench.action.quit'),
  });
  
  
  registerMenuItems('activitybar/settings', [
    { id: 's0', label: t('Command Palette'),    icon: 'terminal', shortcut: 'Ctrl+Shift+P', onClick: () => commands.executeCommand('workbench.action.showCommands'), order: 10 },
    { id: 's0-tpl', label: t('New Project from Template…'), icon: 'new-folder', onClick: () => commands.executeCommand('workbench.action.openTemplates'), order: 15 },
    { id: 'sep1', type: 'separator', order: 20 },
    { id: 's1', label: t('Settings'),           icon: 'settings', shortcut: 'Ctrl+,',       onClick: () => commands.executeCommand('workbench.action.openSettings'), order: 30 },
    { id: 's2', label: t('Keyboard Shortcuts'), icon: 'keyboard', shortcut: 'Ctrl+K Ctrl+S',onClick: () => commands.executeCommand('workbench.action.openGlobalKeybindings'), order: 40 },
    { id: 's3', label: t('User Snippets'),      icon: 'json',                               onClick: () => commands.executeCommand('workbench.action.openSnippets'), order: 50 },
    { id: 's-inspector', label: t('Menu Inspector'), icon: 'list-tree',                     onClick: () => commands.executeCommand('workbench.action.openMenuInspector'), order: 60 },
    { id: 'sep2', type: 'separator', order: 70 },
    {
      id: 's4', label: t('Themes'), icon: 'symbol-color', order: 80,
      children: [
        { id: 's4-1', label: t('Color Theme'),        shortcut: 'Ctrl+K Ctrl+T', onClick: () => commands.executeCommand('workbench.action.selectTheme'), order: 1 },
        { id: 's4-2', label: t('File Icon Theme'),                               onClick: () => commands.executeCommand('workbench.action.selectIconTheme'), order: 2 },
        { id: 's4-3', label: t('Product Icon Theme'),                            onClick: () => commands.executeCommand('workbench.action.selectProductIconTheme'), order: 3 },
      ],
    },
  ]);
  
  
  
  
  
}