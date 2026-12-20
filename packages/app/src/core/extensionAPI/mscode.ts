// src/core/extensionAPI/mscode.ts

import { createLspModule }       from './modules/lspModule';
import { createCommandsModule }  from './modules/commandsModule';
import { createKeybindingsModule } from './modules/keybindingsModule';
import { createWorkspaceModule } from './modules/workspaceModule';
import { createTasksModule }     from './modules/tasksModule';
import { createTermisModule }    from './modules/termisModule';
import { createWindowModule }    from './modules/windowModule';
import { createLanguagesModule } from './modules/languagesModule';
import { createMenusModule }     from './modules/menusModule';
import { createSearchModule }    from './modules/searchModule';
import { createThemesModule }    from './modules/themesModule';
import { createUIModule }        from './modules/uiModule';
import { createAuthenticationModule } from './modules/authenticationModule';
import { createExtensionsModule }     from './modules/extensionsModule';
import { createGitModule } from './modules/gitModule';
import { createFilesystemModule } from './modules/filesystemModule';
import { createAppModule } from './modules/appModule';
import { createMediaPlayerModule } from './modules/mediaPlayerModule';
import { createTerminalSwitchModule } from './modules/terminalSwitch';
import { createAnalyticsModule } from './modules/analyticsModule';
import { createL10nModule } from './modules/l10nModule';
import { createDebugModule } from './modules/debugModule';
import { createSystemModule } from './modules/systemModule';
import { createProcessesModule } from './modules/processesModule';
import { createSecretsModule } from './modules/secretsModule';
import { createEnvModule } from './modules/envModule';


export interface Disposable {
    dispose(): any;
}

export interface ExtensionContext {
    /**
     * An array to which disposables can be added. When this extension is deactivated,
     * the disposables will be disposed of automatically.
     */
    subscriptions: Disposable[];
    
    /**
     * The unique identifier of the extension.
     */
    extensionId: string;
    
    /**
     * The absolute path of the extension's directory.
     */
    extensionPath: string;
    
    extension: {
        id: string;
        extensionPath: string;
        manifestJSON: any;
        isActive: boolean;
    };
}

export const createMSCodeAPI = (extId: string) => ({
  
  app: createAppModule(extId),
  
  /**
   * LSP server registration.
   * Register language servers so the editor can provide
   * completions, hover, diagnostics, etc. for your language.
   */
  lsp: createLspModule(extId),

  /**
   * Command palette integration.
   * Register & execute commands; users can invoke them via the palette.
   */
  commands: createCommandsModule(extId),

  /**
   * Keybindings registration.
   * Bind shortcuts under central MS Code keybinding control (user-editable/removable).
   */
  keybindings: createKeybindingsModule(extId),
  
  /**
   * Workspace configuration.
   * Read user settings and contribute your extension's setting schema.
   */
  workspace: createWorkspaceModule(extId),

  /**
   * Background task execution.
   * Run shell commands and stream output to the Output panel.
   */
  tasks: createTasksModule(extId),

  /**
   * Terminal backend switch (native ↔ proot / Alpine).
   * Plugins request a backend without their own confirmation UI.
   * Example:
   *   await terminalSwitch.requestBackend({ preferred: 'proot', message: '…' });
   *   await terminalSwitch.run('clang --version', { preferred: 'proot' });
   */
  terminalSwitch: createTerminalSwitchModule(extId),

  /**
   * Termis panel control.
   * Open/close the terminal panel and switch between terminal, output,
   * and problems views.
   */
  termis: createTermisModule(extId),
  
  /**
   * Window UI.
   * Notifications, output channels, terminal creation and management.
   */
  window: createWindowModule(extId),
  
  /**
   * Themes
   */
  themes: createThemesModule(extId) ,

  /**
   * Language feature contributions.
   * Snippets (and future: formatters, code-lens providers, etc.)
   */
  languages: createLanguagesModule(extId),

  /**
   * Dynamic menu contributions.
   * Add context menu items, toolbar buttons, etc.
   */
  menus: createMenusModule(extId),

  /**
   * Search & Replace API.
   *
   * HIGH-LEVEL (UI-integrated):
   *   findInFiles / replaceInFiles / getResults / clearResults
   *   → Results appear in the Search Panel sidebar.
   *
   * LOW-LEVEL (silent / background):
   *   search()
   *   → Calls the native engine directly; Search Panel is untouched.
   *   → Ideal for "find all references", rename preview, analysis tools.
   *
   * @example
   * // Show results in sidebar
   * const files = await mscode.search.findInFiles({ query: 'TODO', includes: ['*.ts'] });
   *
   * // Silent background search
   * const refs = await mscode.search.search({ query: 'myFunction', useRegex: false });
   */
  search: createSearchModule(extId),

  /**
   * Built-in VLC-style media player.
   * Open files, register custom backends / visualizers.
   */
  mediaPlayer: createMediaPlayerModule(extId),
  
  /**
   * Native UI Toolkit
   * Exposes MS Code's core React components (Collapsible, Button, Icon, etc.)
   * so extensions can render seamlessly integrated custom views.
   */
  ui: createUIModule(extId),
  
  /**
   * Authentication API
   * Allows extensions to securely request GitHub access tokens.
   * Prompts the user for permission if not already granted.
   */
  authentication: createAuthenticationModule(extId),
  
  
  git: createGitModule(extId),
  
  /**
   * Extensions ecosystem API.
   * Query installed extensions, check active states, or programmatically 
   * route users to the marketplace.
   */
  extensions: createExtensionsModule(extId),
  
  fs: createFilesystemModule(extId),

  /**
   * Per-project IndexedDB analytics & reporting API (opt-in, off by default).
   * Provides time-series activity, LOC/language breakdown, diagnostics trends,
   * Git velocity, terminal stats, and storage management for visual reports.
   */
  analytics: createAnalyticsModule(extId),

  /**
   * Extension code localization (`l10n/bundle.l10n*.json`).
   * Exposes `t()`, live `locale`, and `onDidChangeLocale`.
   */
  l10n: createL10nModule(extId),

  /**
   * Debug Adapter Protocol (DAP) debugging API.
   * Register debug adapter descriptor factories, configuration providers,
   * trackers, breakpoints, and control debug sessions.
   */
  debug: createDebugModule(extId),

  /**
   * Live device RAM/CPU resource snapshot & Android memory pressure tier events.
   */
  system: createSystemModule(extId),

  /**
   * Supervised process spawning, streaming I/O, port declaration & lifecycle control.
   */
  processes: createProcessesModule(extId),

  /**
   * Per-extension secret storage API (currently local XOR obfuscation; Keystore planned).
   */
  secrets: createSecretsModule(extId),

  /**
   * Environment helpers for opening external URLs (Custom Tab on Android) and browser finish events.
   */
  env: createEnvModule(extId),

});

export type MSCodeAPI = ReturnType<typeof createMSCodeAPI>;