// src/core/extensionAPI/modules/lspModule.ts

import { lspProcessManager } from '@/features/lsp/LspProcessManager';
import { lspMockProcessManager } from '@/features/lsp/LspMockProcessManager';
import { getActiveLspService, getLspStateSnapshot } from '@/features/editor/hooks/useLspSync';

export interface LspServerStateEvent {
  languageId: string;
  state: 'starting' | 'ready' | 'stopped' | 'error';
  mode?: 'web-worker' | 'terminal' | 'fallback';
  detail?: string;
}

export interface LspServerConfig {
  /** Package names for native (Termux $PREFIX / pkg). */
  packages: string[];
  /** Optional Alpine/apk package names when terminal backend is proot. */
  prootPackages?: string[];
  /** Optional shell commands after packages are installed (e.g. 'npm install -g pyright'). */
  postInstall?: string[];
  /** Shell command to check if the server is already installed. Must return exit code 0. */
  checkCmd: string | ((settings: Record<string, unknown>) => string);
  /** The shell command that boots the LSP server process using standard I/O. */
  serverCmd: string | ((settings: Record<string, unknown>) => string);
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

function interpolateConfigTokens(template: string, settings: Record<string, unknown>): string {
  return template.replace(/\$\{config:([^}]+)\}/g, (_m, key: string) => {
    const val = settings?.[key.trim()];
    if (val === undefined || val === null) return '';
    return String(val);
  });
}

export function resolveLspServerCommand(
  cmd: string | ((settings: Record<string, unknown>) => string) | undefined,
  settings: Record<string, unknown> = {},
): string {
  if (!cmd) return '';
  if (typeof cmd === 'function') {
    try {
      return String(cmd(settings) || '');
    } catch {
      return '';
    }
  }
  return interpolateConfigTokens(String(cmd), settings);
}

function emitLspLifecycle(
  eventName: 'ms-lsp-config-changed' | 'ms-lsp-start' | 'ms-lsp-stop' | 'ms-lsp-restart',
  languages?: string[],
): void {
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

  /**
   * Restart one or more language servers cleanly (re-evaluates dynamic serverCmd and options).
   */
  restartServer: (languages?: string | string[]): void => {
    const list = Array.isArray(languages) ? languages : languages ? [languages] : undefined;
    if (list?.length) {
      list.forEach((lang) => {
        lspProcessManager.clearDeclined?.(lang);
        lspProcessManager.invalidatePort?.(lang);
        lspProcessManager.stopServer(lang);
        lspMockProcessManager.stopServer(lang);
      });
    } else {
      lspProcessManager.clearDeclined?.();
      lspProcessManager.stopServer();
      lspMockProcessManager.stopServer();
    }
    emitLspLifecycle('ms-lsp-restart', list);
  },

  /**
   * Subscribe to public LSP state transitions (`starting`, `ready`, `stopped`, `error`).
   */
  onDidChangeState: (
    langsOrHandler: string | string[] | ((event: LspServerStateEvent) => void),
    maybeHandler?: (event: LspServerStateEvent) => void,
  ): { dispose: () => void } => {
    const filterLangs =
      typeof langsOrHandler === 'function'
        ? null
        : Array.isArray(langsOrHandler)
          ? new Set(langsOrHandler)
          : new Set([langsOrHandler]);
    const handler = typeof langsOrHandler === 'function' ? langsOrHandler : maybeHandler;
    if (!handler || typeof window === 'undefined') {
      return { dispose: () => {} };
    }
    const listener = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail as LspServerStateEvent | undefined;
      if (!detail) return;
      if (filterLangs && !filterLangs.has(detail.languageId)) return;
      handler(detail);
    };
    window.addEventListener('ms-lsp-status-changed', listener);
    return {
      dispose: () => window.removeEventListener('ms-lsp-status-changed', listener),
    };
  },

  /**
   * Read the last known state for a language server (or active server if omitted).
   */
  getState: (language?: string): LspServerStateEvent | undefined => {
    return getLspStateSnapshot(language);
  },

  /**
   * Send a custom JSON-RPC request to the active language server (e.g. `textDocument/switchSourceHeader`).
   */
  sendRequest: async <T = unknown>(
    language: string | undefined,
    method: string,
    params?: unknown,
  ): Promise<T | null> => {
    const svc = getActiveLspService();
    if (!svc || !svc.isConnected) return null;
    if (language && svc.languageId && svc.languageId !== language) {
      const cppSet = new Set(['c', 'cpp']);
      if (!(cppSet.has(language) && cppSet.has(svc.languageId))) {
        return null;
      }
    }
    return (await svc.request(method, params ?? {})) as T;
  },

  /**
   * Send a JSON-RPC notification to the active language server.
   */
  sendNotification: (language: string | undefined, method: string, params?: unknown): boolean => {
    const svc = getActiveLspService();
    if (!svc || !svc.isConnected) return false;
    if (language && svc.languageId && svc.languageId !== language) {
      const cppSet = new Set(['c', 'cpp']);
      if (!(cppSet.has(language) && cppSet.has(svc.languageId))) {
        return false;
      }
    }
    svc._notify(method, params ?? {});
    return true;
  },
});

export type LspModule = ReturnType<typeof createLspModule>;