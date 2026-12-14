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
import type { Extension, ExtensionContributions } from '../types';

interface ActiveExtension {
  subscriptions: Array<{ dispose: () => void }>;
  extensionId: string;
  extensionPath: string;
  manifest?: any;
  deactivate: (() => void | Promise<void>) | undefined;
}

const activeMap = new Map<string, ActiveExtension>();
const pendingActivations = new Map<string, Promise<void>>();

const LANGUAGE_ALIASES: Record<string, string> = {
  py: 'python',
  pyw: 'python',
  pyi: 'python',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascriptreact',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescriptreact',
  htm: 'html',
  xhtml: 'html',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  h: 'c',
  rs: 'rust',
  rb: 'ruby',
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  shell: 'shellscript',
  yml: 'yaml',
  md: 'markdown',
  cs: 'csharp',
  fs: 'fsharp',
  kt: 'kotlin',
  kts: 'kotlin',
  pl: 'perl',
  ps1: 'powershell',
  phtml: 'php',
  php3: 'php',
  php4: 'php',
  php5: 'php',
  phps: 'php',
  ex: 'elixir',
  exs: 'elixir',
  hs: 'haskell',
  jl: 'julia',
  clj: 'clojure',
  ml: 'ocaml',
  erl: 'erlang',
  m: 'objective-c',
  mm: 'objective-c',
};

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

export function normalizeLanguageId(lang: string): string {
  const clean = lang.trim().toLowerCase().replace(/^\./, '');
  return LANGUAGE_ALIASES[clean] ?? clean;
}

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

/**
 * Returns `true` when an extension's declared `activates` rules qualify for eager startup boot.
 * Extensions with empty/missing `activates`, `*`, `onStartup`, or `onStartupFinished` boot eagerly;
 * all others (e.g. `onCommand:*`, `onLanguage:python`) defer until triggered on demand.
 */
export function shouldActivateOnStartup(activates?: string[]): boolean {
  if (!Array.isArray(activates) || activates.length === 0) {
    return true;
  }
  return activates.some((rule) => {
    const trimmed = typeof rule === 'string' ? rule.trim() : '';
    return trimmed === '*' || trimmed === 'onStartupFinished' || trimmed === 'onStartup';
  });
}

/**
 * Evaluates whether an extension's `activates` list (or implicit `contributes` declarations)
 * matches an incoming runtime activation event.
 * Supports exact matches, `*` wildcard, prefix wildcards (e.g. `onCommand:prettier.*`, `onLanguage:*`),
 * `onLanguage:<lang>` ↔ bare `<lang>` equivalence with language aliases (`py` ↔ `python`, etc.),
 * and implicit VS Code 1.74+ activation via `contributes.commands` and `contributes.languages`.
 */
export function matchesActivationEvent(
  activates: string[] | undefined,
  event: string,
  contributes?: ExtensionContributions | Record<string, any>,
): boolean {
  const target = event.trim();
  if (!target) return false;

  const isLangEvent = target.startsWith('onLanguage:');
  const isBareLangEvent = !target.includes(':');
  const targetLang = isLangEvent
    ? target.slice('onLanguage:'.length).trim()
    : isBareLangEvent
      ? target
      : '';
  const canonicalTargetLang = targetLang ? normalizeLanguageId(targetLang) : '';

  if (Array.isArray(activates) && activates.length > 0) {
    const explicitMatch = activates.some((rawRule) => {
      const rule = typeof rawRule === 'string' ? rawRule.trim() : '';
      if (!rule) return false;
      if (rule === '*' || rule === target) return true;

      // Prefix wildcard matching (e.g. `onLanguage:*`, `onCommand:prettier.*`)
      if (rule.endsWith('*')) {
        const prefix = rule.slice(0, -1);
        if (target.startsWith(prefix)) return true;
        if (canonicalTargetLang && `onLanguage:${canonicalTargetLang}`.startsWith(prefix)) {
          return true;
        }
      }

      // Bare language ID <-> onLanguage:<id> + alias parity (e.g. `py` <-> `python`)
      if (canonicalTargetLang) {
        const ruleLang = rule.startsWith('onLanguage:')
          ? rule.slice('onLanguage:'.length).trim()
          : !rule.includes(':')
            ? rule
            : '';
        if (ruleLang && normalizeLanguageId(ruleLang) === canonicalTargetLang) {
          return true;
        }
      }

      return false;
    });

    if (explicitMatch) return true;
  }

  // Implicit activation via contributes.commands (VS Code 1.74+ parity)
  if (target.startsWith('onCommand:') && contributes) {
    const cmdId = target.slice('onCommand:'.length).trim();
    const contributedCommands = Array.isArray(contributes.commands) ? contributes.commands : [];
    if (
      cmdId &&
      contributedCommands.some(
        (cmd: any) => cmd && (cmd.id === cmdId || cmd.command === cmdId),
      )
    ) {
      return true;
    }
  }

  // Implicit activation via contributes.languages
  if (canonicalTargetLang && contributes) {
    const contributedLanguages = Array.isArray(contributes.languages) ? contributes.languages : [];
    const langMatch = contributedLanguages.some((lang: any) => {
      if (!lang || typeof lang !== 'object') return false;
      if (typeof lang.id === 'string' && normalizeLanguageId(lang.id) === canonicalTargetLang) {
        return true;
      }
      if (
        Array.isArray(lang.aliases) &&
        lang.aliases.some(
          (alias: unknown) =>
            typeof alias === 'string' && normalizeLanguageId(alias) === canonicalTargetLang,
        )
      ) {
        return true;
      }
      if (
        Array.isArray(lang.extensions) &&
        lang.extensions.some(
          (ext: unknown) =>
            typeof ext === 'string' && normalizeLanguageId(ext) === canonicalTargetLang,
        )
      ) {
        return true;
      }
      return false;
    });
    if (langMatch) return true;
  }

  // Implicit activation via contributes.activityBar (sidebar panel view IDs)
  if (target.startsWith('onView:') && contributes) {
    const viewId = target.slice('onView:'.length).trim();
    const contributedViews = Array.isArray((contributes as any).activityBar)
      ? (contributes as any).activityBar
      : [];
    if (
      viewId &&
      contributedViews.some((view: any) => view && view.id === viewId)
    ) {
      return true;
    }
  }

  return false;
}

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
          activeMap.set(extId, { ...context, manifest: builtin.manifest, deactivate: builtin.deactivate });
          try {
            await builtin.activate(context, mscodeAPI);
          } catch (activationError) {
            activeMap.delete(extId);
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

        // Auto-inject companion CSS if present
        if (typeof document !== 'undefined' && document.head?.appendChild) {
          try {
            const cssPath = scriptPath.replace(/\.(?:[mc]?js|jsx)$/, '.css');
            const cssContent = await fs.readFile(cssPath);

            if (cssContent) {
              const styleId = `ms-ext-css-${extId}`;
              const existing = document.getElementById(styleId);
              if (existing) {
                existing.textContent = cssContent;
              } else {
                const styleElement = document.createElement('style');
                styleElement.id = styleId;
                styleElement.textContent = cssContent;
                document.head.appendChild(styleElement);
              }
              logHost(`🎨 Auto-injected CSS for: ${extId}`);
            }
          } catch {
            // Not all extensions have a companion CSS file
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

        activeMap.set(extId, { ...context, manifest, deactivate });

        if (activate) {
          try {
            await (activate as (ctx: unknown, api?: unknown) => void | Promise<void>)(
              context,
              mscodeAPI,
            );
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
      cleanupSandboxDOM(extId);
      activeMap.delete(extId);
      logHost(`🛑 Deactivated: ${extId}`);
    } catch (err: any) {
      useExtensionModalStore.getState().closeByExtension(extId);
      unregisterExtensionPermissions(extId);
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
};