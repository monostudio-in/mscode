// src/features/extensions/builtin/builtinExtensions.ts
//
// Manages:
//   1) Built-in Web Worker LSP factories (always available, including for .msxt-installed extensions)
//   2) Optional bundled workspace extensions (e.g. packages/extensions/ts when present at build time;
//      gracefully empty when omitted so users can build without it and install via .msxt).

import type { Extension } from '../types';
import TsLspWorker from '@/features/lsp/workers/tsLsp.worker.ts?worker';
import WebLspWorker from '@/features/lsp/workers/webLsp.worker.ts?worker';
import {
  OPTIONAL_TS_BUILTIN,
  OPTIONAL_HTML_CSS_BUILTIN,
  OPTIONAL_CPP_BUILTIN,
  type OptionalTsBuiltinBundle,
  type OptionalHtmlCssBuiltinBundle,
  type OptionalCppBuiltinBundle,
} from 'virtual:optional-builtin-extensions';
import { BUILTIN_LANGUAGE_PACKS } from './languagePacks';

export const BUILTIN_STORE_PREFIX = 'builtin://';

import type { BuiltinExtensionContext, BuiltinExtensionEntry } from './types';
export type { BuiltinExtensionContext, BuiltinExtensionEntry };

/**
 * Factory registry for built-in Web Worker LSP servers keyed by `config.workerId`.
 * Always present in MS Code so extensions installed via `.msxt` can declare
 * `{ workerId: 'typescript' }` or `{ workerId: 'html-css' }`.
 */
const WORKER_FACTORIES: Record<string, () => Worker> = {
  typescript: () => new TsLspWorker({ name: 'ms-ts-lsp-worker' }),
  'html-css': () => new WebLspWorker({ name: 'ms-web-lsp-worker' }),
};

export function createBuiltinLspWorker(workerId: string): Worker | null {
  const factory = WORKER_FACTORIES[workerId];
  return factory ? factory() : null;
}

export function getBuiltinWorkerFactory(workerId: string): (() => Worker) | undefined {
  return WORKER_FACTORIES[workerId];
}

function normalizeRelPath(p: string): string {
  return p.replace(/^\.\//, '').replace(/^\/+/, '');
}

function createTsBuiltinEntry(bundle: OptionalTsBuiltinBundle): BuiltinExtensionEntry {
  const {
    manifest: tsManifest,
    settings: tsSettings,
    tsSnippets,
    jsSnippets,
    readme: tsReadme,
    changelog: tsChangelog,
    iconUrl: tsIconUrl,
    TS_JS_LANGS,
    buildServerConfig,
  } = bundle;

  return {
    id: tsManifest.id,
    storeDir: `${BUILTIN_STORE_PREFIX}${tsManifest.id}`,
    manifest: tsManifest,
    iconUrl: tsIconUrl,
    jsonFiles: {
      'manifest.json': tsManifest,
      'settings.json': tsSettings,
      'snippets/typescript.json': tsSnippets,
      'snippets/javascript.json': jsSnippets,
    },
    textFiles: {
      'README.md': tsReadme,
      'CHANGELOG.md': tsChangelog,
      'LICENSE.txt': 'MIT License — MS Code TypeScript & JavaScript Language Support.',
    },
    activate(context, api) {
      const { window: win, lsp, commands, workspace } = api;
      const config = buildServerConfig();
      const registration = lsp.registerServer(TS_JS_LANGS, config);

      if (registration && typeof registration.dispose === 'function') {
        context.subscriptions.push(registration);
      } else {
        context.subscriptions.push({
          dispose: () => {
            try { lsp.unregisterServer(TS_JS_LANGS); } catch { /* ignore */ }
          },
        });
      }

      const tsWhen =
        "activeTabType == 'code' && editorLangId == 'typescript' || " +
        "activeTabType == 'code' && editorLangId == 'typescriptreact' || " +
        "activeTabType == 'code' && editorLangId == 'javascript' || " +
        "activeTabType == 'code' && editorLangId == 'javascriptreact'";

      const langBadge = (langId: string) => {
        if (langId === 'javascript') return 'JS';
        if (langId === 'javascriptreact') return 'JSX';
        if (langId === 'typescriptreact') return 'TSX';
        return 'TS';
      };

      const getStatusCfg = () => {
        const cfg = workspace.getConfiguration?.('typescript');
        return {
          enabled: cfg?.get?.('statusBar.enabled', true) !== false,
          showMode: cfg?.get?.('statusBar.showMode', true) !== false,
          mode: cfg?.get?.('server.mode', 'web-worker') || 'web-worker',
        };
      };

      let lastTsState: any = { languageId: 'typescript', state: 'ready', detail: '' };
      const initialStatusCfg = getStatusCfg();

      const statusItem = win.statusBar.registerItem({
        id: 'ts-lsp-status',
        alignment: 'right',
        priority: 55,
        label: '{TS}',
        tooltip: 'TypeScript / JavaScript Language Server',
        when: tsWhen,
        hidden: !initialStatusCfg.enabled,
        command: 'typescript.lspActions',
      });
      context.subscriptions.push(statusItem);

      const renderTsStatus = (detail: any) => {
        const cfg = getStatusCfg();
        if (!cfg.enabled) {
          statusItem.update({ hidden: true });
          return;
        }
        const badge = langBadge(detail?.languageId || 'typescript');
        const modeTag = cfg.showMode && cfg.mode === 'terminal' ? ' Term' : '';
        if (detail?.state === 'starting') {
          statusItem.update({
            hidden: false,
            label: `{${badge}} Starting…`,
            icon: 'sync',
            spin: true,
            color: undefined,
            tooltip: `Starting ${badge} Language Server…`,
          });
        } else if (detail?.state === 'stopped') {
          statusItem.update({
            hidden: false,
            label: `{${badge}} Off`,
            icon: 'debug-stop',
            spin: false,
            color: undefined,
            tooltip: `${badge} Language Server Stopped (Click for options)`,
          });
        } else if (detail?.state === 'error') {
          statusItem.update({
            hidden: false,
            label: `{${badge}} Error`,
            icon: 'error',
            spin: false,
            color: 'var(--ms-error, #f14c4c)',
            tooltip: detail.detail || `${badge} Language Server Error`,
          });
        } else {
          statusItem.update({
            hidden: false,
            label: `{${badge}${modeTag}}`,
            icon: undefined,
            spin: false,
            color: undefined,
            tooltip: detail?.detail || `${badge} Language Server Ready (${cfg.mode})`,
          });
        }
      };

      const onLspStatus = (ev: Event) => {
        const detail = (ev as CustomEvent)?.detail;
        if (!detail || !TS_JS_LANGS.includes(detail.languageId)) return;
        lastTsState = detail;
        renderTsStatus(detail);
      };

      if (typeof window !== 'undefined') {
        window.addEventListener('ms-lsp-status-changed', onLspStatus);
        context.subscriptions.push({
          dispose: () => window.removeEventListener('ms-lsp-status-changed', onLspStatus),
        });
      }

      const statusCfgSub = workspace.onDidChangeConfiguration?.(() => {
        renderTsStatus(lastTsState);
      });
      if (statusCfgSub) context.subscriptions.push(statusCfgSub);

      const startCmd = commands.registerCommand('typescript.startTsServer', () => {
        const startReg = lsp.registerServer(TS_JS_LANGS, buildServerConfig());
        if (startReg && typeof startReg.dispose === 'function') {
          context.subscriptions.push(startReg);
        }
        try {
          window.dispatchEvent(
            new CustomEvent('ms-lsp-start', { detail: { langs: TS_JS_LANGS } }),
          );
        } catch { /* ignore */ }
        win.showInformationMessage('TypeScript language server starting…');
      });

      const stopCmd = commands.registerCommand('typescript.stopTsServer', () => {
        try {
          window.dispatchEvent(
            new CustomEvent('ms-lsp-stop', { detail: { langs: TS_JS_LANGS } }),
          );
        } catch { /* ignore */ }
        win.showInformationMessage('TypeScript language server stopped.');
      });

      const restartCmd = commands.registerCommand('typescript.restartTsServer', () => {
        try {
          lsp.stopServer?.();
          lsp.unregisterServer(TS_JS_LANGS);
        } catch { /* ignore */ }

        const reg = lsp.registerServer(TS_JS_LANGS, buildServerConfig());
        if (reg && typeof reg.dispose === 'function') {
          context.subscriptions.push(reg);
        }

        try {
          window.dispatchEvent(
            new CustomEvent('ms-lsp-restart', { detail: { langs: TS_JS_LANGS } }),
          );
        } catch { /* ignore */ }

        win.showInformationMessage('TypeScript language server restarting…');
      });

      const toggleModeCmd = commands.registerCommand('typescript.selectServerMode', () => {
        const cfg = workspace.getConfiguration?.('typescript');
        const current = cfg?.get?.('server.mode', 'web-worker') || 'web-worker';
        const next = current === 'terminal' ? 'web-worker' : 'terminal';
        if (typeof cfg?.update === 'function') {
          cfg.update('server.mode', next);
        }
        try {
          window.dispatchEvent(
            new CustomEvent('ms-lsp-restart', { detail: { langs: TS_JS_LANGS, mode: next } }),
          );
        } catch { /* ignore */ }
        win.showInformationMessage(
          next === 'terminal'
            ? 'TypeScript LSP switched to Terminal mode (typescript-language-server in Alpine/native).'
            : 'TypeScript LSP switched to Built-in Web Worker mode.',
        );
      });

      const goToConfigCmd = commands.registerCommand('typescript.goToProjectConfig', () => {
        const folders = workspace.workspaceFolders || [];
        const root = folders[0]?.uri || workspace.workspacePath || '';
        if (!root) {
          win.showErrorMessage('No workspace folder open.');
          return;
        }
        const base = String(root).replace(/^file:\/\//, '');
        win.showInformationMessage(`Look for tsconfig.json / jsconfig.json under: ${base}`);
      });

      const selectVersionCmd = commands.registerCommand('typescript.selectTypeScriptVersion', () => {
        const cfg = workspace.getConfiguration?.('typescript');
        const mode = cfg?.get?.('server.mode', 'web-worker') || 'web-worker';
        const tsdk = cfg?.get?.('tsdk', '') || '';
        if (mode !== 'terminal') {
          win.showInformationMessage(
            'Using bundled TypeScript LanguageService (Web Worker mode). Change typescript.server.mode to "terminal" for external typescript-language-server.',
          );
          return;
        }
        win.showInformationMessage(
          tsdk
            ? `Using TypeScript from: ${tsdk}`
            : 'Using npm global / workspace TypeScript in terminal (set typescript.tsdk to override).',
        );
      });

      const openLogCmd = commands.registerCommand('typescript.openTsServerLog', () => {
        win.showInformationMessage(
          'See Output → "LSP: Ts". Set typescript.tsserver.log to terse/verbose, then Restart TS Server.',
        );
      });

      const reloadJsCmd = commands.registerCommand('javascript.reloadProjects', () => {
        commands.executeCommand('typescript.restartTsServer');
      });

      const lspActionsCmd = commands.registerCommand('typescript.lspActions', async () => {
        const cfg = workspace.getConfiguration?.('typescript');
        const mode = cfg?.get?.('server.mode', 'web-worker') || 'web-worker';
        const picked = await win.showQuickPick?.(
          [
            {
              id: 'restart',
              label: 'Restart TS Server',
              leftIcon: 'refresh',
              description: `Current mode: ${mode}`,
            },
            {
              id: 'start',
              label: 'Start TS Server',
              leftIcon: 'play',
              description: 'Start or resume TypeScript/JavaScript LSP',
            },
            {
              id: 'stop',
              label: 'Stop TS Server',
              leftIcon: 'debug-stop',
              description: 'Stop active TypeScript/JavaScript LSP session',
            },
            {
              id: 'mode',
              label: 'Switch Server Mode',
              leftIcon: 'arrow-swap',
              description: mode === 'terminal' ? 'Switch to Web Worker' : 'Switch to Terminal',
            },
            {
              id: 'config',
              label: 'Go to Project Config',
              leftIcon: 'json',
              description: 'tsconfig.json / jsconfig.json',
            },
            {
              id: 'log',
              label: 'Open TS Server Log',
              leftIcon: 'output',
              description: 'View LSP output details',
            },
          ],
          { placeHolder: 'TypeScript / JavaScript Language Server' },
        );
        if (!picked) return;
        const cmdMap: Record<string, string> = {
          restart: 'typescript.restartTsServer',
          start: 'typescript.startTsServer',
          stop: 'typescript.stopTsServer',
          mode: 'typescript.selectServerMode',
          config: 'typescript.goToProjectConfig',
          log: 'typescript.openTsServerLog',
        };
        const cmdId = cmdMap[picked.id];
        if (cmdId) void commands.executeCommand(cmdId);
      });

      context.subscriptions.push(
        startCmd,
        stopCmd,
        restartCmd,
        toggleModeCmd,
        goToConfigCmd,
        selectVersionCmd,
        openLogCmd,
        reloadJsCmd,
        lspActionsCmd,
      );
    },
    deactivate() {
      // Disposables pushed to context.subscriptions handle unregistering the LSP server
    },
  };
}

function createHtmlCssBuiltinEntry(bundle: OptionalHtmlCssBuiltinBundle): BuiltinExtensionEntry {
  const {
    manifest: htmlManifest,
    settings: htmlSettings,
    htmlSnippets,
    cssSnippets,
    readme: htmlReadme,
    changelog: htmlChangelog,
    iconUrl: htmlIconUrl,
    WEB_LANGS,
    buildServerConfig,
  } = bundle;

  return {
    id: htmlManifest.id,
    storeDir: `${BUILTIN_STORE_PREFIX}${htmlManifest.id}`,
    manifest: htmlManifest,
    iconUrl: htmlIconUrl,
    jsonFiles: {
      'manifest.json': htmlManifest,
      'config/settings.json': htmlSettings,
      'snippets.json': htmlSnippets,
      'css-snippets.json': cssSnippets,
    },
    textFiles: {
      'README.md': htmlReadme,
      'CHANGELOG.md': htmlChangelog,
      'LICENSE.txt': 'MIT License — MS Code HTML & CSS Language Support.',
    },
    activate(context, api) {
      const { window: win, lsp, commands, workspace } = api;

      const registerServers = () => {
        const htmlReg = lsp.registerServer(['html'], buildServerConfig('html'));
        const cssReg = lsp.registerServer(['css', 'scss', 'less'], buildServerConfig('css'));
        for (const reg of [htmlReg, cssReg]) {
          if (reg && typeof reg.dispose === 'function') {
            context.subscriptions.push(reg);
          }
        }
        if (!htmlReg?.dispose && !cssReg?.dispose) {
          context.subscriptions.push({
            dispose: () => {
              try { lsp.unregisterServer(WEB_LANGS); } catch { /* ignore */ }
            },
          });
        }
      };

      registerServers();

      const webWhen =
        "activeTabType == 'code' && editorLangId == 'html' || " +
        "activeTabType == 'code' && editorLangId == 'css' || " +
        "activeTabType == 'code' && editorLangId == 'scss' || " +
        "activeTabType == 'code' && editorLangId == 'less'";

      const webBadge = (langId: string) => {
        if (langId === 'css') return 'CSS';
        if (langId === 'scss') return 'SCSS';
        if (langId === 'less') return 'LESS';
        return 'HTML';
      };

      const statusItem = win.statusBar.registerItem({
        id: 'html-lsp-status',
        alignment: 'right',
        priority: 54,
        label: '{HTML}',
        tooltip: 'HTML / CSS Language Server',
        when: webWhen,
        command: 'html.lspActions',
      });
      context.subscriptions.push(statusItem);

      const onWebLspStatus = (ev: Event) => {
        const detail = (ev as CustomEvent)?.detail;
        if (!detail || !WEB_LANGS.includes(detail.languageId)) return;
        const badge = webBadge(detail.languageId);
        if (detail.state === 'starting') {
          statusItem.update({
            label: `{${badge}} Starting…`,
            icon: 'sync',
            spin: true,
            color: undefined,
            tooltip: `Starting ${badge} Language Server…`,
          });
        } else if (detail.state === 'stopped') {
          statusItem.update({
            label: `{${badge}} Off`,
            icon: 'debug-stop',
            spin: false,
            color: undefined,
            tooltip: `${badge} Language Server Stopped (Click for options)`,
          });
        } else if (detail.state === 'error') {
          statusItem.update({
            label: `{${badge}} Error`,
            icon: 'error',
            spin: false,
            color: 'var(--ms-error, #f14c4c)',
            tooltip: detail.detail || `${badge} Language Server Error`,
          });
        } else {
          statusItem.update({
            label: `{${badge}}`,
            icon: undefined,
            spin: false,
            color: undefined,
            tooltip: detail.detail || `${badge} Language Server Ready`,
          });
        }
      };

      if (typeof window !== 'undefined') {
        window.addEventListener('ms-lsp-status-changed', onWebLspStatus);
        context.subscriptions.push({
          dispose: () => window.removeEventListener('ms-lsp-status-changed', onWebLspStatus),
        });
      }

      const startWebCmd = commands.registerCommand('html.startLanguageServer', () => {
        registerServers();
        try {
          window.dispatchEvent(
            new CustomEvent('ms-lsp-start', { detail: { langs: WEB_LANGS } }),
          );
        } catch { /* ignore */ }
        win.showInformationMessage('HTML & CSS language server starting…');
      });

      const stopWebCmd = commands.registerCommand('html.stopLanguageServer', () => {
        try {
          window.dispatchEvent(
            new CustomEvent('ms-lsp-stop', { detail: { langs: WEB_LANGS } }),
          );
        } catch { /* ignore */ }
        win.showInformationMessage('HTML & CSS language server stopped.');
      });

      const restartHandler = () => {
        try {
          lsp.stopServer?.();
          lsp.unregisterServer(WEB_LANGS);
        } catch { /* ignore */ }
        registerServers();
        try {
          window.dispatchEvent(
            new CustomEvent('ms-lsp-restart', { detail: { langs: WEB_LANGS } }),
          );
        } catch { /* ignore */ }
        win.showInformationMessage('HTML & CSS language server restarting…');
      };

      const restartHtmlCmd = commands.registerCommand('html.restartLanguageServer', restartHandler);
      const restartCssCmd = commands.registerCommand('css.restartLanguageServer', restartHandler);

      const selectModeCmd = commands.registerCommand('html.selectServerMode', () => {
        const cfg = workspace.getConfiguration?.('html');
        const current = cfg?.get?.('server.mode', 'web-worker') || 'web-worker';
        const next = current === 'terminal' ? 'web-worker' : 'terminal';
        if (typeof cfg?.update === 'function') {
          cfg.update('server.mode', next);
        }
        try {
          window.dispatchEvent(
            new CustomEvent('ms-lsp-restart', { detail: { langs: WEB_LANGS, mode: next } }),
          );
        } catch { /* ignore */ }
        win.showInformationMessage(
          next === 'terminal'
            ? 'HTML & CSS LSP switched to Terminal mode (vscode-langservers-extracted).'
            : 'HTML & CSS LSP switched to Built-in Web Worker mode.',
        );
      });

      const lspActionsWebCmd = commands.registerCommand('html.lspActions', async () => {
        const cfg = workspace.getConfiguration?.('html');
        const mode = cfg?.get?.('server.mode', 'web-worker') || 'web-worker';
        const picked = await win.showQuickPick?.(
          [
            {
              id: 'restart',
              label: 'Restart HTML/CSS Server',
              leftIcon: 'refresh',
              description: `Current mode: ${mode}`,
            },
            {
              id: 'start',
              label: 'Start HTML/CSS Server',
              leftIcon: 'play',
              description: 'Start or resume HTML/CSS language server',
            },
            {
              id: 'stop',
              label: 'Stop HTML/CSS Server',
              leftIcon: 'debug-stop',
              description: 'Stop active HTML/CSS language server',
            },
            {
              id: 'mode',
              label: 'Switch Server Mode',
              leftIcon: 'arrow-swap',
              description: mode === 'terminal' ? 'Switch to Web Worker' : 'Switch to Terminal',
            },
          ],
          { placeHolder: 'HTML / CSS Language Server' },
        );
        if (!picked) return;
        const cmdMap: Record<string, string> = {
          restart: 'html.restartLanguageServer',
          start: 'html.startLanguageServer',
          stop: 'html.stopLanguageServer',
          mode: 'html.selectServerMode',
        };
        const cmdId = cmdMap[picked.id];
        if (cmdId) void commands.executeCommand(cmdId);
      });

      context.subscriptions.push(
        startWebCmd,
        stopWebCmd,
        restartHtmlCmd,
        restartCssCmd,
        selectModeCmd,
        lspActionsWebCmd,
      );
    },
    deactivate() {
      // Disposables pushed to context.subscriptions handle unregistering the LSP server
    },
  };
}

function createCppBuiltinEntry(bundle: OptionalCppBuiltinBundle): BuiltinExtensionEntry {
  const {
    manifest,
    manifestNls,
    bundleL10n,
    cSnippets,
    cppSnippets,
    readme,
    changelog,
    license,
    iconUrl,
    activate,
    deactivate,
  } = bundle;

  return {
    id: manifest.id,
    storeDir: `${BUILTIN_STORE_PREFIX}${manifest.id}`,
    manifest,
    iconUrl,
    jsonFiles: {
      'manifest.json': manifest,
      'manifest.nls.json': manifestNls,
      'l10n/bundle.l10n.json': bundleL10n,
      'snippets/c.json': cSnippets,
      'snippets/cpp.json': cppSnippets,
    },
    textFiles: {
      'README.md': readme,
      'CHANGELOG.md': changelog,
      'LICENSE.txt': license || 'MIT License — MS Code C/C++ Extension.',
    },
    activate(context, api) {
      return activate(context, api);
    },
    deactivate() {
      return deactivate?.();
    },
  };
}

export const BUILTIN_EXTENSIONS: BuiltinExtensionEntry[] = [
  ...(OPTIONAL_TS_BUILTIN ? [createTsBuiltinEntry(OPTIONAL_TS_BUILTIN)] : []),
  ...(OPTIONAL_HTML_CSS_BUILTIN ? [createHtmlCssBuiltinEntry(OPTIONAL_HTML_CSS_BUILTIN)] : []),
  ...(OPTIONAL_CPP_BUILTIN ? [createCppBuiltinEntry(OPTIONAL_CPP_BUILTIN)] : []),
  ...BUILTIN_LANGUAGE_PACKS,
];

const BUILTIN_BY_ID = new Map<string, BuiltinExtensionEntry>(
  BUILTIN_EXTENSIONS.map((e) => [e.id, e]),
);

export function isBuiltinStoreDir(storeDir: string | undefined | null): boolean {
  return typeof storeDir === 'string' && storeDir.startsWith(BUILTIN_STORE_PREFIX);
}

export function getBuiltinExtension(idOrStoreDir: string): BuiltinExtensionEntry | undefined {
  if (!idOrStoreDir) return undefined;
  const id = idOrStoreDir.startsWith(BUILTIN_STORE_PREFIX)
    ? idOrStoreDir.slice(BUILTIN_STORE_PREFIX.length)
    : idOrStoreDir;
  return BUILTIN_BY_ID.get(id);
}

export function loadBuiltinJson(storeDir: string, fileName: string): any | undefined {
  const entry = getBuiltinExtension(storeDir);
  if (!entry) return undefined;
  const rel = normalizeRelPath(fileName);
  return entry.jsonFiles[rel];
}

export function loadBuiltinText(storeDir: string, fileName: string): string | undefined {
  const entry = getBuiltinExtension(storeDir);
  if (!entry) return undefined;
  const rel = normalizeRelPath(fileName);
  return entry.textFiles[rel];
}

export function loadBuiltinIcon(storeDir: string): string | undefined {
  return getBuiltinExtension(storeDir)?.iconUrl;
}

export function toBuiltinExtensionModel(entry: BuiltinExtensionEntry): Extension {
  return {
    ...(entry.manifest as any),
    id: entry.id,
    publisher: entry.manifest.publisher || 'MS Code',
    icon: entry.iconUrl,
    storeDir: entry.storeDir,
    downloads: 0,
    rating: 5,
    isBuiltIn: true,
    isVerified: true,
    zipSize: 'Built-in',
  };
}
