// src/core/extensionAPI/modules/lspModule.ts

import { lspProcessManager } from '@/features/lsp/LspProcessManager';
import { lspMockProcessManager } from '@/features/lsp/LspMockProcessManager';

export type LspServerCommandResolver =
  | string
  | ((settings: Record<string, unknown>, execMode?: 'native' | 'proot') => string);

export interface LspServerConfig {
  /** Package names for native (Termux $PREFIX / pkg). */
  packages: string[];
  /** Optional Alpine/apk package names when terminal backend is proot. */
  prootPackages?: string[];
  /** Optional shell commands after packages are installed (e.g. 'npm install -g pyright'). */
  postInstall?: string[];
  /** Shell command (or resolver function) to check if the server is already installed. Must return exit code 0. */
  checkCmd: LspServerCommandResolver;
  /** The shell command (or resolver function) that boots the LSP server process using standard I/O. */
  serverCmd: LspServerCommandResolver;
  /** Optional built-in Web Worker LSP identifier (e.g. 'typescript'). */
  workerId?: string;
  /** Optional extension-supplied Web Worker factory for custom in-browser LSP engines. */
  workerFactory?: () => Worker;
  /** Optional self-contained JSON-RPC 2.0 Web Worker script source bundled inside an extension. */
  workerCode?: string;
  /** Optional setting key controlling 'web-worker' vs 'terminal' mode (e.g. 'typescript.server.mode'). */
  serverModeSetting?: string;
  /** Default transport mode when setting is unset. */
  defaultMode?: 'web-worker' | 'terminal';
  /** Optional: prompt user via notification before auto-installing external server tools. */
  installPrompt?: {
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    progressTitle?: string;
  };
  /** Optional: map workspace settings → feature / initialization options (used by useLspSync). */
  resolveOptions?: (settings: Record<string, unknown>) => Record<string, unknown>;
}

function emitLspLifecycle(eventName: 'ms-lsp-config-changed' | 'ms-lsp-start' | 'ms-lsp-stop', languages?: string[]): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(eventName, { detail: { languages } }));
    }
  } catch {
    /* non-browser env */
  }
}

export const createLspModule = (_extId: string) => ({
  /**
   * Registers a language server for one or more language IDs.
   * Registered into both real and mock process managers so web and native
   * always resolve the extension's LSP configuration consistently.
   */
  registerServer: (languages: string[], config: LspServerConfig) => {
    languages.forEach((lang) => {
      lspProcessManager.registerDynamicConfig(lang, config);
      lspMockProcessManager.registerDynamicConfig(lang, config);
    });
    emitLspLifecycle('ms-lsp-config-changed', languages);

    return {
      dispose: () => {
        languages.forEach((lang) => {
          lspProcessManager.stopServer(lang);
          lspProcessManager.removeDynamicConfig(lang);
          lspMockProcessManager.stopServer(lang);
          lspMockProcessManager.removeDynamicConfig(lang);
        });
        emitLspLifecycle('ms-lsp-config-changed', languages);
      },
    };
  },

  /**
   * Unregisters and stops servers for the given language IDs.
   */
  unregisterServer: (languages: string[]): void => {
    languages.forEach((lang) => {
      lspProcessManager.stopServer(lang);
      lspProcessManager.removeDynamicConfig(lang);
      lspMockProcessManager.stopServer(lang);
      lspMockProcessManager.removeDynamicConfig(lang);
    });
    emitLspLifecycle('ms-lsp-config-changed', languages);
  },

  /**
   * Install (if needed) and spawn the language server.
   */
  startServer: (language: string): Promise<number | null> => {
    lspProcessManager.clearDeclined?.(language);
    emitLspLifecycle('ms-lsp-start', [language]);
    return lspProcessManager.startServer(language, { skipInstallPrompt: true });
  },

  /**
   * Stop one language server, or all if `language` is omitted.
   */
  stopServer: (language?: string): void => {
    lspProcessManager.stopServer(language);
    lspMockProcessManager.stopServer(language);
    emitLspLifecycle('ms-lsp-stop', language ? [language] : undefined);
  },
});

export type LspModule = ReturnType<typeof createLspModule>;