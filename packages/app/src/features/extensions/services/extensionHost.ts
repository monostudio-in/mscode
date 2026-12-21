// src/features/extensions/services/extensionHost.ts

import { createMSCodeAPI } from '@/core/extensionAPI/mscode';
import {
  cleanupSandboxDOM,
  executeSandboxed,
} from '@/core/extensionAPI/sandbox/createSandbox';
import {
  loadManifestSafely,
  normalizeExtensionStoreDir,
  resolveExtensionStoragePath,
} from './extensionLoader';
import { fs } from '@/core/fileSystem';
import { createOutputAPI } from '@/core/extensionAPI/modules/window/outputAPI';
import { formatTime } from '@/core/l10n';
import { isSafeModeActive } from '@/core/services/safeModeService';
import {
  isBuiltinStoreDir,
  getBuiltinExtension,
} from '../builtin/builtinExtensions';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import {
  registerExtensionPermissions,
  unregisterExtensionPermissions,
  useExtensionModalStore,
} from '@/store/extensionModalStore';
import { customEditorRegistry } from '@/core/extensionAPI/registry/editorRegistry';
import { customPreviewerRegistry } from '@/core/extensionAPI/registry/previewerRegistry';
import type { Extension } from '../types';
import {
  LANGUAGE_ALIASES,
  normalizeLanguageId,
  shouldActivateOnStartup,
  matchesActivationEvent,
} from './activationMatcher';

export { normalizeLanguageId, shouldActivateOnStartup, matchesActivationEvent };

interface ActiveExtension {
  subscriptions: Array<{ dispose: () => void }>;
  extensionId: string;
  extensionPath: string;
  manifest?: any;
  exports?: any;
  deactivate: (() => void | Promise<void>) | undefined;
}

const activeMap = new Map<string, ActiveExtension>();
const pendingActivations = new Map<string, Promise<void>>();

const FILE_EXT_TO_LANG: Record<string, string> = {
  ...LANGUAGE_ALIASES,
  python: 'python',
  javascript: 'javascript',
  typescript: 'typescript',
  html: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  json: 'json',
  jsonc: 'jsonc',
  c: 'c',
  cpp: 'cpp',
  java: 'java',
  go: 'go',
  rust: 'rust',
  ruby: 'ruby',
  php: 'php',
  sql: 'sql',
  xml: 'xml',
  svg: 'xml',
  yaml: 'yaml',
  toml: 'toml',
  lua: 'lua',
  dart: 'dart',
  swift: 'swift',
  r: 'r',
  scala: 'scala',
  groovy: 'groovy',
  zig: 'zig',
  nim: 'nim',
  vue: 'vue',
  svelte: 'svelte',
};

export function detectLanguageIdFromFilePath(filePath?: string | null): string | null {
  if (!filePath) return null;
  const base = filePath.split(/[\\/]/).pop()?.toLowerCase() || '';
  if (!base) return null;
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile') return 'makefile';
  const dot = base.lastIndexOf('.');
  if (dot < 0 || dot === base.length - 1) return null;
  const ext = base.slice(dot + 1);
  if (ext === 'h') {
    const pref = useSettingsStore.getState().settings?.['cpp.files.hLanguage'];
    if (pref === 'cpp') return 'cpp';
    if (pref === 'c') return 'c';
  }
  return FILE_EXT_TO_LANG[ext] ?? ext;
}

// Lazy Loading Output Channel
let hostOutputChannel: ReturnType<ReturnType<typeof createOutputAPI>['createOutputChannel']> | null = null;

const getHostChannel = () => {
  if (!hostOutputChannel) {
    hostOutputChannel = createOutputAPI().createOutputChannel('Extension Host');
  }
  return hostOutputChannel;
};

const logHost = (msg: string, isError = false) => {
  const time = formatTime(new Date());
  const formatted = `[${time}] ${msg}`;

  if (isError) {
    console.error(formatted);
  } else {
    console.log(formatted);
  }

  try {
    getHostChannel().appendLine(formatted);
  } catch {
    // Fail silently if output channel layer is uninitialized during boot
  }
};

export const ExtensionHost = {
  /**
   * Activates an extension by loading its manifest, executing its main script inside a sandbox
   * (or directly for bundled built-in extensions), and registering its lifecycle hooks.
   */
  activateExtension: async (extId: string, storeDir: string): Promise<void> => {
    if (isSafeModeActive()) {
      logHost(`🛡️ Safe Mode active — skipped activation: ${extId}`);
      return;
    }
    if (activeMap.has(extId)) {
      return;
    }
    const existingPending = pendingActivations.get(extId);
    if (existingPending) {
      return existingPending;
    }

    const activationPromise = (async () => {
      try {
        const normalizedStoreDir = normalizeExtensionStoreDir(storeDir);
        logHost(`Booting up extension: ${extId}`);

        // Bundled built-in extension (e.g. packages/extensions/ts)
        if (isBuiltinStoreDir(normalizedStoreDir)) {
          const builtin = getBuiltinExtension(normalizedStoreDir) ?? getBuiltinExtension(extId);
          if (!builtin) {
            throw new Error(`Built-in extension not found: ${extId}`);
          }
          registerExtensionPermissions(
            extId,
            Array.isArray((builtin.manifest as any)?.permissions)
              ? (builtin.manifest as any).permissions
              : [],
          );
          const mscodeAPI = createMSCodeAPI(extId);
          const context = {
            subscriptions: [] as Array<{ dispose: () => void }>,
            extensionId: extId,
            extensionPath: builtin.storeDir,
            // secrets: mscodeAPI.secrets,
            extension: {
              id: extId,
              extensionPath: builtin.storeDir,
              isActive: true,
              manifestJSON: builtin.manifest,
            },
          };
          const entry: ActiveExtension = {
            ...context,
            manifest: builtin.manifest,
            exports: undefined,
            deactivate: builtin.deactivate,
          };
          activeMap.set(extId, entry);
          try {
            const exported = await builtin.activate(context, mscodeAPI);
            if (exported !== undefined) {
              entry.exports = exported;
            }
          } catch (activationError) {
            activeMap.delete(extId);
            unregisterExtensionPermissions(extId);
            throw activationError;
          }
          logHost(`✅ Activated (Built-in): ${extId}`);
          return;
        }

        const manifest = await loadManifestSafely(normalizedStoreDir);
        const extensionPath = resolveExtensionStoragePath(normalizedStoreDir);

        // Data-only extensions (like themes or snippets) don't have a main script
        if (!manifest.main && !manifest.source) {
          activeMap.set(extId, {
            subscriptions: [],
            extensionId: extId,
            extensionPath,
            manifest,
            deactivate: undefined,
          });
          logHost(`Activated (Data-only): ${extId}`);
          return;
        }

        const mainEntry = (manifest.main || manifest.source).replace(/^\.\//, '');
        let scriptPath = `${extensionPath}/${mainEntry}`;
        let code: string;
        try {
          code = await fs.readFile(scriptPath);
        } catch (mainErr) {
          if (manifest.source && manifest.source !== manifest.main) {
            scriptPath = `${extensionPath}/${String(manifest.source).replace(/^\.\//, '')}`;
            code = await fs.readFile(scriptPath);
          } else {
            throw mainErr;
          }
        }

        // Auto-inject declared manifest styles (`style` / `styles`) and companion `.css` if present
        if (typeof document !== 'undefined' && document.head?.appendChild) {
          const cssCandidates: string[] = [];
          const seenCss = new Set<string>();
          const pushCandidate = (candidatePath: string) => {
            const norm = candidatePath.trim();
            if (!norm || seenCss.has(norm)) return;
            seenCss.add(norm);
            cssCandidates.push(norm);
          };

          const declaredStyle = manifest.style;
          if (typeof declaredStyle === 'string' && declaredStyle.trim()) {
            pushCandidate(`${extensionPath}/${declaredStyle.replace(/^\.\//, '').replace(/^\/+/, '')}`);
          }
          if (Array.isArray(manifest.styles)) {
            for (const entry of manifest.styles) {
              if (typeof entry === 'string' && entry.trim()) {
                pushCandidate(`${extensionPath}/${entry.replace(/^\.\//, '').replace(/^\/+/, '')}`);
              }
            }
          }
          pushCandidate(scriptPath.replace(/\.(?:[mc]?js|jsx)$/, '.css'));

          const cssChunks: string[] = [];
          for (const cssPath of cssCandidates) {
            try {
              const cssContent = await fs.readFile(cssPath);
              if (cssContent && cssContent.trim()) {
                cssChunks.push(cssContent);
              }
            } catch {
              // Optional stylesheet not present
            }
          }

          if (cssChunks.length > 0) {
            const combinedCss = cssChunks.join('\n');
            const styleId = `ms-ext-css-${extId}`;
            const existing = document.getElementById(styleId);
            if (existing) {
              existing.textContent = combinedCss;
              if (!existing.getAttribute('data-mscode-ext')) {
                existing.setAttribute('data-mscode-ext', extId);
              }
            } else {
              const styleElement = document.createElement('style');
              styleElement.id = styleId;
              styleElement.setAttribute('data-mscode-ext', extId);
              styleElement.textContent = combinedCss;
              document.head.appendChild(styleElement);
            }
            logHost(`🎨 Auto-injected CSS for: ${extId} (${cssChunks.length} file${cssChunks.length > 1 ? 's' : ''})`);
          }
        }

        const baseUrl = `${extensionPath}/`;
        registerExtensionPermissions(extId, Array.isArray(manifest.permissions) ? manifest.permissions : []);
        const mscodeAPI = createMSCodeAPI(extId);

        const { activate, deactivate } = executeSandboxed(
          code,
          mscodeAPI,
          baseUrl,
          normalizedStoreDir,
          extId,
        );

        const context = {
          subscriptions: [] as Array<{ dispose: () => void }>,
          extensionId: extId,
          extensionPath,
          // secrets: mscodeAPI.secrets,
          extension: {
            id: extId,
            extensionPath,
            isActive: true,
            manifestJSON: manifest,
          },
        };

        const entry: ActiveExtension = { ...context, manifest, exports: undefined, deactivate };
        activeMap.set(extId, entry);

        if (activate) {
          try {
            const exported = await (activate as (ctx: unknown, api?: unknown) => any)(
              context,
              mscodeAPI,
            );
            if (exported !== undefined) {
              entry.exports = exported;
            }
          } catch (activationError) {
            activeMap.delete(extId);
            useExtensionModalStore.getState().closeByExtension(extId);
            unregisterExtensionPermissions(extId);
            cleanupSandboxDOM(extId);
            throw activationError;
          }
        }
        logHost(`✅ Activated: ${extId}`);
      } catch (err: any) {
        logHost(`❌ Failed: ${extId} - ${err?.message || err}`, true);
      } finally {
        pendingActivations.delete(extId);
      }
    })();

    pendingActivations.set(extId, activationPromise);
    return activationPromise;
  },

  /**
   * Deactivates a running extension, calling its deactivate hook, disposing all subscriptions,
   * removing injected stylesheets, and removing its sandbox DOM container.
   */
  deactivateExtension: async (extId: string): Promise<void> => {
    const ext = activeMap.get(extId);
    if (!ext) {
      cleanupSandboxDOM(extId);
      return;
    }

    try {
      if (ext.deactivate) {
        await ext.deactivate();
      }

      ext.subscriptions.forEach((s) => {
        try {
          s.dispose();
        } catch {
          // Guard against broken inner disposers
        }
      });

      if (typeof document !== 'undefined') {
        const styleId = `ms-ext-css-${extId}`;
        const styleElement = document.getElementById(styleId);
        if (styleElement && typeof styleElement.remove === 'function') {
          styleElement.remove();
          logHost(`🧹 Cleaned up CSS for: ${extId}`);
        }
      }

      useExtensionModalStore.getState().closeByExtension(extId);
      unregisterExtensionPermissions(extId);
      customEditorRegistry.unregisterByExtension(extId);
      customPreviewerRegistry.unregisterByExtension(extId);
      cleanupSandboxDOM(extId);
      activeMap.delete(extId);
      logHost(`🛑 Deactivated: ${extId}`);
    } catch (err: any) {
      useExtensionModalStore.getState().closeByExtension(extId);
      unregisterExtensionPermissions(extId);
      customEditorRegistry.unregisterByExtension(extId);
      customPreviewerRegistry.unregisterByExtension(extId);
      cleanupSandboxDOM(extId);
      activeMap.delete(extId);
      logHost(`❌ Deactivation error: ${extId} - ${err?.message || err}`, true);
    }
  },

  /**
   * Boots startup-eligible enabled extensions (`*`, `onStartupFinished`, or empty `activates`)
   * while deferring lazy extensions (`onCommand`, `onLanguage`, etc.) until woken on demand.
   */
  initAllEnabledExtensions: async (
    records: Record<string, { state: string; installedFrom: string }>,
    allExtensions?: Extension[],
  ): Promise<void> => {
    if (isSafeModeActive()) {
      logHost('🛡️ Safe Mode active — skipping Extension Host startup.');
      return;
    }

    const extById = new Map((allExtensions || []).map((e) => [e.id, e]));
    const enabledEntries = Object.entries(records).filter(
      ([, r]) => r.state === 'installed-enabled' || r.state === 'installed-dev',
    );

    const eagerList: Array<[string, string]> = [];
    const deferredList: Array<[string, string[]]> = [];

    for (const [id, record] of enabledEntries) {
      const storeDir = normalizeExtensionStoreDir(record.installedFrom);
      let activates = extById.get(id)?.activates;

      if (activates === undefined && storeDir) {
        try {
          if (isBuiltinStoreDir(storeDir)) {
            activates = getBuiltinExtension(storeDir)?.manifest?.activates;
          } else {
            const manifest = await loadManifestSafely(storeDir);
            activates = manifest?.activates;
          }
        } catch {
          activates = undefined;
        }
      }

      if (shouldActivateOnStartup(activates)) {
        eagerList.push([id, storeDir]);
      } else {
        deferredList.push([id, activates || []]);
      }
    }

    logHost(
      `Startup plan: ${eagerList.length} eager, ${deferredList.length} deferred (lazy).`,
    );
    for (const [id, events] of deferredList) {
      logHost(`⏳ Deferred (lazy): ${id} [${events.join(', ')}]`);
    }

    await Promise.all(
      eagerList.map(([id, storeDir]) => ExtensionHost.activateExtension(id, storeDir)),
    );

    logHost('Startup complete.');
  },

  isActive: (extId: string): boolean => activeMap.has(extId),
  getExtensionManifest: (extId: string): any => activeMap.get(extId)?.manifest,
  getExtensionExports: (extId: string): any => activeMap.get(extId)?.exports,
};