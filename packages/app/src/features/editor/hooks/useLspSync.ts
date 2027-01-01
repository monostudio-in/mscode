// src/features/editor/hooks/useLspSync.ts
//
// Manages LSP lifecycle for the active code editor tab.
// Supports dual-mode language servers (e.g. TypeScript extension):
//   - 'web-worker' (default): Full TypeScript LanguageService in a Web Worker with
//     multi-file workspace sync — works in both browser preview and Android.
//   - 'terminal': External language server (e.g. typescript-language-server) running
//     in Alpine (proot) or native Termux terminal over WebSocket ↔ stdio.

import { useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import * as monaco from '@/core/mono';

import { fs } from '@/core/fileSystem';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useTabStore } from '@/store/tabStore';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import { useProblemsStore } from '@/features/termis/components/problems/store/problemsStore';
import { getBuiltinWorkerFactory } from '@/features/extensions/builtin/builtinExtensions';
import {
  collectMsCodeApiDebugSnapshot,
  collectMsCodeApiTypeFiles,
  ensureExtensionTsConfigForTerminal,
  findNearestMsCodeExtensionRoot,
  inspectAndEnsureExtensionTsConfigForTerminal,
} from './tsWorkspaceTypes';

import type { ILspService } from '@/core/services/ILspService';
import { lspProcessManager as realProcessManager } from '@/features/lsp/LspProcessManager';
import { lspMockProcessManager } from '@/features/lsp/LspMockProcessManager';
import { LspService } from '@/core/services/lsp/LspService';
import { LspMockService } from '@/core/services/lsp/LspMockService';
import { toLspUri, fileUriToPath, isNonLspModel } from '@/core/services/lsp/utils/uriHelpers';
import { setTerminalWorkspaceWebFiles } from '@/core/services/lsp/providers/terminalCssSelectors';
import {
  isLspMasterEnabled,
  groupOptionsFromSettings,
} from '@/core/services/lsp/lspPolicy';
import { clearLspDiagnosticMarkers } from '@/core/services/lsp/LspProtocol';
import { taskManager } from '@/core/extensionAPI/tasks/taskManager';

const NativeTerminal = registerPlugin<any>('NativeTerminal');

export const realLspService = new LspService();
export const mockLspService = new LspMockService();

const isWeb = Capacitor.getPlatform() === 'web';

/**
 * Always expose the real LspService so both Web Worker LSP (browser + Android)
 * and Terminal LSP (Android Alpine/native) share one live service singleton.
 */
export const activeLspService: ILspService = realLspService;
export function getActiveLspService(): ILspService {
  return activeLspService;
}

const activeProcessManager = isWeb ? lspMockProcessManager : realProcessManager;

const TS_FAMILY = new Set(['typescript', 'typescriptreact', 'javascript', 'javascriptreact']);
const WEB_FAMILY = new Set(['html', 'css', 'scss', 'less']);
const JSON_FAMILY = new Set(['json', 'jsonc']);
const BASH_FAMILY = new Set(['shellscript', 'shell', 'bash', 'zsh']);

const WORKSPACE_TS_EXTS = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|d\.ts)$/i;
const WORKSPACE_WEB_EXTS = /\.(html?|xhtml|shtml|css|scss|less|vue)$/i;
const WORKSPACE_EXT_BY_LANG: Array<{ test: (lang: string) => boolean; fileRe: RegExp; configNames?: Set<string> }> = [
  { test: (l) => l === 'dart', fileRe: /\.dart$/i, configNames: new Set(['pubspec.yaml', 'analysis_options.yaml']) },
  { test: (l) => l === 'sql', fileRe: /\.(sql|ddl|dml)$/i },
  { test: (l) => l === 'php', fileRe: /\.(php|phtml|php[345s]?)$/i, configNames: new Set(['composer.json']) },
  { test: (l) => JSON_FAMILY.has(l), fileRe: /\.jsonc?$/i, configNames: new Set(['package.json', 'tsconfig.json', 'jsconfig.json']) },
  { test: (l) => BASH_FAMILY.has(l), fileRe: /\.(sh|bash|zsh|ksh)$/i },
  { test: (l) => l === 'rust', fileRe: /\.rs$/i, configNames: new Set(['Cargo.toml']) },
  { test: (l) => l === 'kotlin', fileRe: /\.kts?$/i, configNames: new Set(['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts']) },
];
const WORKSPACE_ASSET_EXTS = /\.(png|jpe?g|gif|svg|webp|ico|avif|woff2?|ttf|otf|eot|mp4|webm|pdf|json|css|scss|less|js|mjs|html?)$/i;
const WORKSPACE_CONFIG_NAMES = new Set([
  'tsconfig.json',
  'jsconfig.json',
  'package.json',
  'manifest.json',
  'manifest.jsonc',
]);
const WORKSPACE_SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.nuxt', '.vite',
  'coverage', '.cache', '.turbo', 'out', 'target', 'vendor',
]);
const MAX_WORKSPACE_FILES = 150;
const MAX_WORKSPACE_ASSETS = 400;
const MAX_WORKSPACE_FILE_BYTES = 256 * 1024;
const MAX_WORKSPACE_DEPTH = 6;

let lastNotifiedLang: string | null = null;
let lastDiagnosticsWorkspace: string | null = null;
const WORKSPACE_SYNC_TTL_MS = 8000;
const lastWorkspaceSyncByFamily = new Map<string, { signature: string; at: number }>();
const manuallyStoppedLangs = new Set<string>();
const rustDetachedFiles = new Set<string>();
const retriedMsCodeApiRoots = new Set<string>();
const warnedMsCodeApiRoots = new Set<string>();
const lastMsCodeApiCheckAt = new Map<string, number>();
let activeNativeLogHandle: { remove: () => void } | null = null;
let activeNativeLogTimer: ReturnType<typeof setTimeout> | null = null;

function clearActiveNativeLogHandle(): void {
  if (activeNativeLogTimer) {
    clearTimeout(activeNativeLogTimer);
    activeNativeLogTimer = null;
  }
  if (activeNativeLogHandle) {
    try { activeNativeLogHandle.remove(); } catch { /* ignore */ }
    activeNativeLogHandle = null;
  }
}

/**
 * Normalize a URI or filesystem path to the exact POSIX path that toLspUri() sends
 * over LSP (including /storage/emulated/0 → /sdcard). Critical for rust-analyzer's
 * VFS, which matches detachedFiles paths verbatim against textDocument/didOpen URIs.
 */
function normalizeFsPathFromUri(uriOrPath: string): string {
  if (!uriOrPath) return '';
  let p = fileUriToPath(toLspUri(uriOrPath));
  p = p.replace(/\\/g, '/');
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p;
}

function decodeRawFsPath(uriOrPath: string): string {
  if (!uriOrPath) return '';
  let p = uriOrPath.replace(/^file:\/\//i, '');
  try {
    p = decodeURIComponent(p);
  } catch { /* keep raw */ }
  p = p.replace(/\\/g, '/');
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p;
}

async function hasRustManifestForFile(fileUriOrPath: string, rootDir: string): Promise<boolean> {
  const checked = new Set<string>();
  const dirs: string[] = [];
  const absFile = decodeRawFsPath(fileUriOrPath);
  const absRoot = decodeRawFsPath(rootDir);

  const pushAncestors = (startDir: string) => {
    let cur = startDir;
    for (let depth = 0; depth < 8 && cur && cur !== '/'; depth++) {
      if (!checked.has(cur)) {
        checked.add(cur);
        dirs.push(cur);
      }
      if (absRoot && cur === absRoot) break;
      const slash = cur.lastIndexOf('/');
      if (slash <= 0) break;
      cur = cur.slice(0, slash);
    }
  };

  if (absFile) {
    const slash = absFile.lastIndexOf('/');
    if (slash > 0) pushAncestors(absFile.slice(0, slash));
  }
  if (absRoot && !checked.has(absRoot)) {
    checked.add(absRoot);
    dirs.push(absRoot);
  }

  for (const dir of dirs) {
    try {
      const entries = await fs.readDir(dir);
      if (
        Array.isArray(entries) &&
        entries.some(
          (e: any) => !e?.isDirectory && (e?.name === 'Cargo.toml' || e?.name === 'rust-project.json'),
        )
      ) {
        return true;
      }
    } catch {
      /* directory unreadable or non-local */
    }
  }
  return false;
}

function emitLspStatusChanged(detail: {
  languageId: string;
  state: 'starting' | 'ready' | 'stopped' | 'error';
  mode?: 'web-worker' | 'terminal' | 'fallback';
  detail?: string;
}): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('ms-lsp-status-changed', { detail }));
    }
  } catch {
    /* non-browser env */
  }
}

function refractorLangId(langId: string): string {
  const map: Record<string, string> = {
    javascript: 'Js', typescript: 'Ts',
    javascriptreact: 'Jsx', typescriptreact: 'Tsx',
    html: 'HTML', css: 'CSS', scss: 'SCSS', less: 'Less',
    python: 'Py', markdown: 'Md', cpp: 'C++', c: 'C',
    dart: 'Dart', sql: 'SQL', json: 'JSON', jsonc: 'JSONC',
    shellscript: 'Bash', shell: 'Bash', bash: 'Bash', zsh: 'Bash',
    rust: 'Rust', php: 'PHP', kotlin: 'Kt', java: 'Java',
    vue: 'Vue',
  };
  return map[langId] ?? (langId.charAt(0).toUpperCase() + langId.slice(1));
}

function sameFamily(a: string | null | undefined, b: string): boolean {
  if (!a) return false;
  if (a === b) return true;
  if (TS_FAMILY.has(a) && TS_FAMILY.has(b)) return true;
  if (WEB_FAMILY.has(a) && WEB_FAMILY.has(b)) return true;
  if (JSON_FAMILY.has(a) && JSON_FAMILY.has(b)) return true;
  if (BASH_FAMILY.has(a) && BASH_FAMILY.has(b)) return true;
  return false;
}

function getDynamicConfig(langId: string): any | undefined {
  const realConfigs = (realProcessManager as any).dynamicConfigs as Record<string, any> | undefined;
  const mockConfigs = (lspMockProcessManager as any).dynamicConfigs as Record<string, any> | undefined;
  const lookup = (configs?: Record<string, any>) => {
    if (!configs) return undefined;
    if (configs[langId]) return configs[langId];
    if (langId === 'typescriptreact' && configs['typescript']) return configs['typescript'];
    if (langId === 'javascriptreact' && configs['javascript']) return configs['javascript'];
    if (langId === 'javascript' && configs['typescript']) return configs['typescript'];
    if (JSON_FAMILY.has(langId)) return configs['json'] ?? configs['jsonc'];
    if (BASH_FAMILY.has(langId)) {
      return configs['shellscript'] ?? configs['bash'] ?? configs['shell'] ?? configs['zsh'];
    }
    if (WEB_FAMILY.has(langId)) {
      return configs['css'] ?? configs['html'];
    }
    return undefined;
  };
  return lookup(realConfigs) ?? lookup(mockConfigs);
}

function hasExtensionWorker(dynamicConfig: any): boolean {
  if (!dynamicConfig) return false;
  return Boolean(
    typeof dynamicConfig.workerFactory === 'function' ||
      (typeof dynamicConfig.workerCode === 'string' && dynamicConfig.workerCode.trim().length > 0) ||
      (dynamicConfig.workerId && getBuiltinWorkerFactory(dynamicConfig.workerId)),
  );
}

function createExtensionWorkerFactory(
  dynamicConfig: any,
  langId: string,
): (() => Worker) | undefined {
  if (!dynamicConfig) return undefined;
  if (typeof dynamicConfig.workerFactory === 'function') {
    return dynamicConfig.workerFactory;
  }
  if (typeof dynamicConfig.workerCode === 'string' && dynamicConfig.workerCode.trim().length > 0) {
    const code = dynamicConfig.workerCode;
    return () => {
      const blob = new Blob([code], { type: 'application/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      const worker = new Worker(blobUrl, { name: `ms-${langId}-lsp-worker` });
      setTimeout(() => {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          /* ignore */
        }
      }, 5000);
      return worker;
    };
  }
  if (dynamicConfig.workerId) {
    return getBuiltinWorkerFactory(dynamicConfig.workerId);
  }
  return undefined;
}

function resolveServerMode(
  dynamicConfig: any,
  settings: Record<string, any>,
): 'web-worker' | 'terminal' {
  if (!dynamicConfig) return 'terminal';
  const hasWorker = hasExtensionWorker(dynamicConfig);
  const settingKey = dynamicConfig.serverModeSetting as string | undefined;
  const configured = settingKey ? settings?.[settingKey] : undefined;

  if (configured === 'terminal') return 'terminal';
  if (configured === 'web-worker' && hasWorker) return 'web-worker';
  if (dynamicConfig.defaultMode === 'web-worker' && hasWorker) return 'web-worker';
  return 'terminal';
}

function resolveFileUri(
  tab: { id: string; filePath?: string; title?: string } | undefined,
  model: monaco.editor.ITextModel,
): string {
  if (tab?.filePath) {
    const p = tab.filePath;
    return p.startsWith('file://') ? p : `file://${p.startsWith('/') ? p : `/${p}`}`;
  }
  if (tab?.id && tab.id.startsWith('file://')) return tab.id;
  const mu = model?.uri?.toString?.() ?? '';
  if (mu && !mu.startsWith('inmemory')) return mu;
  const title = tab?.title ?? 'untitled.ts';
  return `file:///workspace/${title}`;
}

function computeRootPath(fileUri: string, workspacePath: string | null): string {
  const filePath = (() => {
    const raw = fileUri.replace(/^file:\/\//i, '').replace(/^\/storage\/emulated\/0/i, '/sdcard');
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  })();

  if (workspacePath) {
    const cleanWs = workspacePath
      .replace(/^file:\/\//i, '')
      .replace(/^\/storage\/emulated\/0/i, '/sdcard')
      .replace(/\/+$/, '');
    if (cleanWs && (filePath.startsWith(cleanWs + '/') || filePath === cleanWs)) {
      return cleanWs;
    }
  }

  const lastSlash = filePath.lastIndexOf('/');
  return lastSlash > 0 ? filePath.substring(0, lastSlash) : '/workspace';
}

/**
 * Recursively scan the active workspace (bounded) for TS/JS/tsconfig/package.json files
 * to populate the TypeScript Web Worker virtual filesystem for cross-file intelligence.
 */
async function collectWorkspaceTsFiles(
  rootDir: string,
  openTabs: Array<{ id: string; filePath?: string; title?: string; content?: string }>,
  activeFilePath?: string,
): Promise<Array<{ uri: string; text: string }>> {
  const collected = new Map<string, string>();
  const configFiles = new Map<string, string>();

  const addFile = (pathOrUri: string, text: string) => {
    if (collected.size >= MAX_WORKSPACE_FILES) return;
    if (text.length > MAX_WORKSPACE_FILE_BYTES) return;
    collected.set(toLspUri(pathOrUri), text);
  };

  // Detect nearest MS Code extension root from active file so Web Worker still finds
  // ../manifest.json, ../tsconfig.json, sibling source files, and @mscode/api types
  // even when computeRootPath() fell back to `.../src` or pointed at a parent folder.
  const absActive = activeFilePath ? decodeRawFsPath(activeFilePath) : '';
  const detectedExt = absActive ? await findNearestMsCodeExtensionRoot(fs, absActive) : null;
  const cleanRoot = rootDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const cleanExtRoot = detectedExt?.extRoot.replace(/\\/g, '/').replace(/\/+$/, '') ?? '';
  const scanRoot =
    cleanExtRoot && cleanRoot && cleanRoot.startsWith(`${cleanExtRoot}/`)
      ? cleanExtRoot
      : rootDir;

  // 1. Scan workspace filesystem safely
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_WORKSPACE_DEPTH || collected.size >= MAX_WORKSPACE_FILES) return;
    let entries: Array<{ name: string; path: string; isDirectory: boolean }>;
    try {
      entries = await fs.readDir(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (collected.size >= MAX_WORKSPACE_FILES) break;
      if (entry.isDirectory) {
        if (WORKSPACE_SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        await walk(entry.path, depth + 1);
      } else if (
        WORKSPACE_TS_EXTS.test(entry.name) ||
        WORKSPACE_CONFIG_NAMES.has(entry.name)
      ) {
        try {
          const content = await fs.readFile(entry.path);
          if (typeof content === 'string') {
            if (WORKSPACE_CONFIG_NAMES.has(entry.name) && content.length <= MAX_WORKSPACE_FILE_BYTES) {
              configFiles.set(toLspUri(entry.path), content);
            }
            addFile(entry.path, content);
          }
        } catch {
          /* skip unreadable file */
        }
      }
    }
  };

  if (scanRoot && scanRoot !== '/') {
    await walk(scanRoot, 0);
  }

  // 1a. Ensure ancestor config files (tsconfig/jsconfig/package/manifest.json) above the
  // active file are always included in a dedicated budget even when rootDir fell back to `src/`.
  const ancestorConfigDirs = new Set<string>();
  if (cleanExtRoot) ancestorConfigDirs.add(cleanExtRoot);
  if (absActive) {
    let cur = absActive.slice(0, absActive.lastIndexOf('/'));
    for (let depth = 0; depth < 6 && cur && cur !== '/'; depth++) {
      ancestorConfigDirs.add(cur);
      if (cleanExtRoot && cur === cleanExtRoot) break;
      const slash = cur.lastIndexOf('/');
      if (slash <= 0) break;
      cur = cur.slice(0, slash);
    }
  }
  for (const dir of ancestorConfigDirs) {
    for (const name of WORKSPACE_CONFIG_NAMES) {
      const cfgPath = `${dir.replace(/\/+$/, '')}/${name}`;
      const lspUri = toLspUri(cfgPath);
      if (configFiles.has(lspUri) || collected.has(lspUri)) continue;
      try {
        const content = await fs.readFile(cfgPath);
        if (typeof content === 'string' && content.length <= MAX_WORKSPACE_FILE_BYTES) {
          configFiles.set(lspUri, content);
        }
      } catch {
        /* config file absent */
      }
    }
  }
  for (const [uri, text] of configFiles.entries()) {
    collected.set(uri, text);
  }

  // 1b. Load @mscode/api ambient types from `.mscode/types` (or `node_modules/@monostudio/msce/shared/types` fallback)
  // in a dedicated budget so hidden-dir filtering and `MAX_WORKSPACE_FILES` never hide extension API types.
  const typeRoots = new Set<string>();
  if (cleanExtRoot && cleanExtRoot !== '/') typeRoots.add(cleanExtRoot);
  if (scanRoot && scanRoot !== '/') typeRoots.add(scanRoot);
  for (const typeRoot of typeRoots) {
    const apiTypes = await collectMsCodeApiTypeFiles(fs, typeRoot);
    for (const tf of apiTypes) {
      const lspUri = toLspUri(tf.path);
      if (!collected.has(lspUri)) {
        collected.set(lspUri, tf.text);
      }
    }
    if (apiTypes.length > 0) break;
  }

  // 2. Overlay any open tab contents & live MonoEditor models (always freshest)
  for (const t of openTabs) {
    const path = t.filePath || (t.id?.startsWith('file://') ? t.id : undefined);
    if (!path) continue;
    if (!WORKSPACE_TS_EXTS.test(path) && !WORKSPACE_CONFIG_NAMES.has(t.title ?? '')) continue;
    if (typeof (t as any).content === 'string') {
      collected.set(toLspUri(path), (t as any).content);
    }
  }

  for (const ed of monaco.editor.getEditors()) {
    const m = ed?.getModel?.();
    if (!m || isNonLspModel(m)) continue;
    const lang = m.getLanguageId?.() ?? '';
    if (!TS_FAMILY.has(lang)) continue;
    const uri = activeLspService.getDocUriForModel?.(m) || m.uri?.toString?.();
    if (uri && !uri.startsWith('inmemory:')) {
      collected.set(toLspUri(uri), m.getValue());
    }
  }

  return Array.from(collected.entries()).map(([uri, text]) => ({ uri, text }));
}

/**
 * Scan workspace for HTML, CSS, SCSS, Less, and customData JSON files (plus asset paths
 * for `url()`, `@import`, `src`, `href` path completion) for the HTML/CSS Web Worker.
 */
async function collectWorkspaceWebFiles(
  rootDir: string,
  openTabs: Array<{ id: string; filePath?: string; title?: string; content?: string }>,
  settings: Record<string, any>,
): Promise<{ files: Array<{ uri: string; text: string }>; assetPaths: string[] }> {
  const collected = new Map<string, string>();
  const assetPaths = new Set<string>();

  // Track any json customData paths configured by the user so we read their contents
  const customDataEntries = [
    ...(Array.isArray(settings?.['css.customData']) ? settings['css.customData'] : []),
    ...(Array.isArray(settings?.['scss.customData']) ? settings['scss.customData'] : []),
    ...(Array.isArray(settings?.['less.customData']) ? settings['less.customData'] : []),
  ].filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
  const customDataNames = new Set(
    customDataEntries.map((p) => p.split('/').pop()?.toLowerCase() ?? ''),
  );

  const addFile = (pathOrUri: string, text: string) => {
    if (collected.size >= MAX_WORKSPACE_FILES) return;
    if (text.length > MAX_WORKSPACE_FILE_BYTES) return;
    collected.set(toLspUri(pathOrUri), text);
  };

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_WORKSPACE_DEPTH || assetPaths.size >= MAX_WORKSPACE_ASSETS) return;
    let entries: Array<{ name: string; path: string; isDirectory: boolean }>;
    try {
      entries = await fs.readDir(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory) {
        if (WORKSPACE_SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        await walk(entry.path, depth + 1);
      } else {
        if (WORKSPACE_ASSET_EXTS.test(entry.name) && assetPaths.size < MAX_WORKSPACE_ASSETS) {
          assetPaths.add(entry.path);
        }
        const isCustomData =
          entry.name.toLowerCase().endsWith('.css-data.json') ||
          customDataNames.has(entry.name.toLowerCase());
        if (
          (WORKSPACE_WEB_EXTS.test(entry.name) || isCustomData) &&
          collected.size < MAX_WORKSPACE_FILES
        ) {
          try {
            const content = await fs.readFile(entry.path);
            if (typeof content === 'string') {
              addFile(entry.path, content);
            }
          } catch {
            /* skip unreadable file */
          }
        }
      }
    }
  };

  if (rootDir && rootDir !== '/') {
    await walk(rootDir, 0);
  }

  for (const t of openTabs) {
    const path = t.filePath || (t.id?.startsWith('file://') ? t.id : undefined);
    if (!path) continue;
    if (WORKSPACE_ASSET_EXTS.test(path)) assetPaths.add(path);
    if (!WORKSPACE_WEB_EXTS.test(path) && !path.toLowerCase().endsWith('.json')) continue;
    const uri = toLspUri(path);
    if (typeof (t as any).content === 'string') {
      collected.set(uri, (t as any).content);
    } else if (!collected.has(uri)) {
      try {
        const diskContent = await fs.readFile(path);
        if (typeof diskContent === 'string') {
          addFile(path, diskContent);
        }
      } catch {
        /* ignore unreadable tab */
      }
    }
  }

  for (const m of monaco.editor.getModels?.() ?? []) {
    if (!m || isNonLspModel(m)) continue;
    const lang = m.getLanguageId?.() ?? '';
    if (!WEB_FAMILY.has(lang)) continue;
    const uri = activeLspService.getDocUriForModel?.(m) || m.uri?.toString?.();
    if (uri && !uri.startsWith('inmemory:')) {
      collected.set(toLspUri(uri), m.getValue());
    }
  }

  for (const ed of monaco.editor.getEditors()) {
    const m = ed?.getModel?.();
    if (!m || isNonLspModel(m)) continue;
    const lang = m.getLanguageId?.() ?? '';
    if (!WEB_FAMILY.has(lang)) continue;
    const uri = activeLspService.getDocUriForModel?.(m) || m.uri?.toString?.();
    if (uri && !uri.startsWith('inmemory:')) {
      collected.set(toLspUri(uri), m.getValue());
    }
  }

  return {
    files: Array.from(collected.entries()).map(([uri, text]) => ({ uri, text })),
    assetPaths: Array.from(assetPaths),
  };
}

async function collectWorkspaceLanguageFiles(
  langId: string,
  rootDir: string,
  openTabs: Array<{ id: string; filePath?: string; title?: string; content?: string }>,
): Promise<Array<{ uri: string; text: string }>> {
  const matcher = WORKSPACE_EXT_BY_LANG.find((m) => m.test(langId));
  if (!matcher) return [];
  const collected = new Map<string, string>();
  const addFile = (pathOrUri: string, text: string) => {
    if (collected.size >= MAX_WORKSPACE_FILES) return;
    if (text.length > MAX_WORKSPACE_FILE_BYTES) return;
    collected.set(toLspUri(pathOrUri), text);
  };

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_WORKSPACE_DEPTH || collected.size >= MAX_WORKSPACE_FILES) return;
    let entries: Array<{ name: string; path: string; isDirectory: boolean }>;
    try {
      entries = await fs.readDir(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (collected.size >= MAX_WORKSPACE_FILES) break;
      if (entry.isDirectory) {
        if (WORKSPACE_SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        await walk(entry.path, depth + 1);
      } else if (matcher.fileRe.test(entry.name) || matcher.configNames?.has(entry.name)) {
        try {
          const content = await fs.readFile(entry.path);
          if (typeof content === 'string') {
            addFile(entry.path, content);
          }
        } catch {
          /* skip unreadable file */
        }
      }
    }
  };

  if (rootDir && rootDir !== '/') {
    await walk(rootDir, 0);
  }

  for (const t of openTabs) {
    const path = t.filePath || (t.id?.startsWith('file://') ? t.id : undefined);
    if (!path) continue;
    const baseName = t.title ?? path.split('/').pop() ?? '';
    if (!matcher.fileRe.test(path) && !matcher.configNames?.has(baseName)) continue;
    if (typeof (t as any).content === 'string') {
      collected.set(toLspUri(path), (t as any).content);
    }
  }

  for (const ed of monaco.editor.getEditors()) {
    const m = ed?.getModel?.();
    if (!m || isNonLspModel(m)) continue;
    const mLang = m.getLanguageId?.() ?? '';
    if (!sameFamily(mLang, langId)) continue;
    const uri = activeLspService.getDocUriForModel?.(m) || m.uri?.toString?.();
    if (uri && !uri.startsWith('inmemory:')) {
      collected.set(toLspUri(uri), m.getValue());
    }
  }

  return Array.from(collected.entries()).map(([uri, text]) => ({ uri, text }));
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useLspSync(editorInstance: any, tabId: string) {
  const settings = useSettingsStore((s) => s.settings);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const tabs = useTabStore((s) => s.tabs);
  const currentWorkspacePath = useTabStore((s) => s.currentWorkspacePath);
  const bootingRef = useRef(false);
  const prevActiveTabRef = useRef<string | null>(activeTabId);
  const [lifecycleTick, setLifecycleTick] = useState(0);
  const activeTabFilePath = tabs.find((t) => t.id === activeTabId)?.filePath ?? '';

  // Lazy restart: if user previously killed LSP via Process Manager, switching/opening a file clears manual stop
  useEffect(() => {
    if (prevActiveTabRef.current !== activeTabId) {
      prevActiveTabRef.current = activeTabId;
      if (tabId === activeTabId && editorInstance) {
        const langId = editorInstance.getModel?.()?.getLanguageId?.();
        if (langId && manuallyStoppedLangs.has(langId)) {
          manuallyStoppedLangs.delete(langId);
          setLifecycleTick((t) => t + 1);
        }
      }
    }
  }, [activeTabId, tabId, editorInstance]);

  // React immediately when extensions register/unregister LSP servers or request start/stop/restart
  useEffect(() => {
    const extractLangs = (ev: Event): string[] => {
      const detail = (ev as CustomEvent)?.detail;
      if (Array.isArray(detail?.langs)) return detail.langs;
      if (Array.isArray(detail?.languages)) return detail.languages;
      if (typeof detail?.language === 'string' && detail.language) return [detail.language];
      return [];
    };

    const onConfigChanged = () => setLifecycleTick((t) => t + 1);
    const onRestart = (ev: Event) => {
      const langs = extractLangs(ev);
      if (langs.length > 0) {
        langs.forEach((l) => {
          manuallyStoppedLangs.delete(l);
          realProcessManager.clearDeclined?.(l);
        });
      } else {
        manuallyStoppedLangs.clear();
        realProcessManager.clearDeclined?.();
      }
      activeLspService.disconnect();
      activeProcessManager.stopServer();
      setLifecycleTick((t) => t + 1);
    };
    const onStop = (ev: Event) => {
      const langs = extractLangs(ev);
      if (langs.length > 0) {
        langs.forEach((l) => {
          manuallyStoppedLangs.add(l);
          activeProcessManager.stopServer(l);
          emitLspStatusChanged({ languageId: l, state: 'stopped', detail: 'Stopped by user' });
        });
      } else {
        const cur = activeLspService.languageId || activeProcessManager.getActiveLanguage?.();
        if (cur) {
          manuallyStoppedLangs.add(cur);
          activeProcessManager.stopServer(cur);
          emitLspStatusChanged({ languageId: cur, state: 'stopped', detail: 'Stopped by user' });
        } else {
          activeProcessManager.stopServer();
        }
      }
      activeLspService.disconnect();
      setLifecycleTick((t) => t + 1);
    };
    const onStart = (ev: Event) => {
      const langs = extractLangs(ev);
      if (langs.length > 0) {
        langs.forEach((l) => {
          manuallyStoppedLangs.delete(l);
          realProcessManager.clearDeclined?.(l);
        });
      } else {
        manuallyStoppedLangs.clear();
        realProcessManager.clearDeclined?.();
      }
      setLifecycleTick((t) => t + 1);
    };

    window.addEventListener('ms-lsp-config-changed', onConfigChanged);
    window.addEventListener('ms-lsp-restart', onRestart);
    window.addEventListener('ms-lsp-stop', onStop);
    window.addEventListener('ms-lsp-start', onStart);
    return () => {
      window.removeEventListener('ms-lsp-config-changed', onConfigChanged);
      window.removeEventListener('ms-lsp-restart', onRestart);
      window.removeEventListener('ms-lsp-stop', onStop);
      window.removeEventListener('ms-lsp-start', onStart);
    };
  }, []);

  // Clear stale diagnostics when switching to a completely different workspace folder
  useEffect(() => {
    if (currentWorkspacePath !== lastDiagnosticsWorkspace) {
      if (lastDiagnosticsWorkspace !== null) {
        useProblemsStore.getState().clearMarkers();
      }
      retriedMsCodeApiRoots.clear();
      warnedMsCodeApiRoots.clear();
      lastMsCodeApiCheckAt.clear();
      lastDiagnosticsWorkspace = currentWorkspacePath;
    }
  }, [currentWorkspacePath]);

  // Auto-repair extension tsconfig.json and reload terminal TS LSP once when TS2307 reports
  // missing @mscode/api / mscode (e.g. when `npm i @monostudio/msce` finishes after tsserver booted).
  useEffect(() => {
    if (tabId !== activeTabId || !editorInstance) return;

    const onMissingMsCodeApi = (ev: Event) => {
      if (activeLspService.mode !== 'terminal') return;
      const activeLang = activeLspService.languageId;
      if (!activeLang || !TS_FAMILY.has(activeLang)) return;

      const detail = (ev as CustomEvent)?.detail as
        | { uri?: string; lspUri?: string; code?: unknown; message?: string; source?: string }
        | undefined;
      const rawUri = detail?.uri || activeTabFilePath || '';
      const absTs = decodeRawFsPath(rawUri);
      if (!absTs) return;

      const now = Date.now();
      const lastAt = lastMsCodeApiCheckAt.get(absTs) ?? 0;
      if (now - lastAt < 1500) return;
      lastMsCodeApiCheckAt.set(absTs, now);

      const absRoot = decodeRawFsPath(currentWorkspacePath || computeRootPath(rawUri, currentWorkspacePath));
      const channelName = `LSP: ${refractorLangId(activeLang)}`;
      const appendChannel = (line: string) => {
        useOutputStore.getState().createChannel(channelName);
        useOutputStore.getState().appendLog(channelName, `${line}\n`);
      };

      void inspectAndEnsureExtensionTsConfigForTerminal(fs, absTs, absRoot, { forcePaths: true })
        .then(async (res) => {
          if (res.status === 'created-tsconfig' || res.status === 'added-mscode-api-paths') {
            warnedMsCodeApiRoots.delete(res.extRoot || '');
            appendChannel(
              `[INFO] Configured @mscode/api types in ${res.tsconfigPath} (${res.status}).`,
            );
            if (activeLspService.isConnected && res.tsconfigPath) {
              activeLspService._notify?.('workspace/didChangeWatchedFiles', {
                changes: [
                  {
                    uri: toLspUri(res.tsconfigPath),
                    type: res.status === 'created-tsconfig' ? 1 : 2,
                  },
                ],
              });
            }
            if (res.extRoot && !retriedMsCodeApiRoots.has(res.extRoot)) {
              retriedMsCodeApiRoots.add(res.extRoot);
              appendChannel('[INFO] Restarting TS server so @mscode/api types take effect…');
              window.dispatchEvent(
                new CustomEvent('ms-lsp-restart', { detail: { langs: Array.from(TS_FAMILY) } }),
              );
            }
            return;
          }

          if (res.status === 'already-configured' && res.extRoot) {
            if (!retriedMsCodeApiRoots.has(res.extRoot)) {
              retriedMsCodeApiRoots.add(res.extRoot);
              appendChannel(
                `[INFO] Found @mscode/api types at ${res.extRoot}; restarting TS server to refresh module resolution…`,
              );
              window.dispatchEvent(
                new CustomEvent('ms-lsp-restart', { detail: { langs: Array.from(TS_FAMILY) } }),
              );
            } else if (!warnedMsCodeApiRoots.has(res.extRoot)) {
              warnedMsCodeApiRoots.add(res.extRoot);
              const snap = await collectMsCodeApiDebugSnapshot(fs, res.extRoot, res.tsconfigPath);
              const rootUri = toLspUri(computeRootPath(rawUri, currentWorkspacePath));
              const fileLspUri = detail?.lspUri || toLspUri(rawUri);
              appendChannel(
                `[WARN] @mscode/api still unresolved after restart (extRoot=${res.extRoot}, rootUri=${rootUri}, fileUri=${fileLspUri}, diag=${JSON.stringify({ code: detail?.code, source: detail?.source, message: detail?.message })}, types=${JSON.stringify(res.available)}, details=${JSON.stringify(snap)}).`,
              );
            }
            return;
          }

          if (
            res.status === 'missing-types' ||
            res.status === 'uses-extends' ||
            res.status === 'parse-failed'
          ) {
            appendChannel(
              `[WARN] Could not auto-configure @mscode/api for ${absTs} (status=${res.status}${res.tsconfigPath ? `, tsconfig=${res.tsconfigPath}` : ''}).`,
            );
          }
        })
        .catch((err) => {
          appendChannel(`[WARN] @mscode/api recovery check failed: ${err}`);
        });
    };

    window.addEventListener('ms-lsp-missing-mscode-api', onMissingMsCodeApi);
    return () => {
      window.removeEventListener('ms-lsp-missing-mscode-api', onMissingMsCodeApi);
    };
  }, [tabId, activeTabId, editorInstance, activeTabFilePath, currentWorkspacePath]);

  // Register model URI for the full lifetime of this editor tab; only unregister on true unmount (tab close)
  useEffect(() => {
    if (!editorInstance) return;
    const model = editorInstance.getModel?.();
    if (!model || isNonLspModel(model)) return;
    const tab = useTabStore.getState().tabs.find((t) => t.id === tabId);
    const fileUri = resolveFileUri(tab, model);
    activeLspService.registerModelUri(model, fileUri);

    return () => {
      activeLspService.unregisterModelUri(model);
    };
  }, [editorInstance, tabId]);

  useEffect(() => {
    if (tabId !== activeTabId || !editorInstance) return;

    const model = editorInstance.getModel();
    if (!model || isNonLspModel(model)) return;

    const langId = model.getLanguageId();
    const notifId = `lsp-boot-${langId}`;
    const baseLang =
      langId === 'typescriptreact'
        ? 'typescript'
        : langId === 'javascriptreact'
          ? 'javascript'
          : langId;

    const masterEnabled = isLspMasterEnabled(settings);
    const perLangEnabled =
      settings[`lsp.${langId}.enabled`] ??
      settings[`lsp.${baseLang}.enabled`] ??
      settings[`${baseLang}.enable`] ??
      true;
    const isEnabled = masterEnabled && perLangEnabled !== false;

    // Wake any deferred language extension (e.g. python-mscode, html-mscode, coderunner_mscode)
    // and re-check LSP config once activation completes so lazy LSP servers never miss startup.
    let cancelled = false;
    let dynamicConfig = getDynamicConfig(langId);
    if (!dynamicConfig) {
      void (async () => {
        try {
          const { useExtensionStore } = await import('@/features/extensions/store/extensionStore');
          await useExtensionStore.getState().wakeUpByEvent(`onLanguage:${langId}`);
          if (WEB_FAMILY.has(langId) && langId !== 'html') {
            await useExtensionStore.getState().wakeUpByEvent('onLanguage:html');
          }
          if (!cancelled) {
            const loaded =
              getDynamicConfig(langId) ||
              (WEB_FAMILY.has(langId) && langId !== 'html' ? getDynamicConfig('html') : undefined);
            if (loaded) {
              setLifecycleTick((t) => t + 1);
            }
          }
        } catch (_) {}
      })();
    }
    // Fallback: installed HTML extension registered only html — clone for css family
    // Force web-worker so CSS uses the same HTML/CSS worker (full property completion)
    if (!dynamicConfig && WEB_FAMILY.has(langId) && langId !== 'html') {
      const htmlCfg = getDynamicConfig('html');
      if (htmlCfg) {
        const cssCfg = {
          ...htmlCfg,
          workerId: htmlCfg.workerId || 'html-css',
          defaultMode: 'web-worker',
          serverModeSetting: 'html.server.mode',
        };
        try {
          realProcessManager.registerDynamicConfig?.(langId, cssCfg);
          (lspMockProcessManager as any).registerDynamicConfig?.(langId, cssCfg);
          console.log(`[useLspSync] Cloned html config → ${langId} (web-worker)`);
          dynamicConfig = cssCfg;
        } catch (_) {}
      }
    }
    const isManuallyStopped =
      manuallyStoppedLangs.has(langId) || manuallyStoppedLangs.has(baseLang);

    const activeTab = tabs.find((t) => t.id === activeTabId);
    const fileUri = resolveFileUri(activeTab, model);
    activeLspService.registerModelUri(model, fileUri);

    // ══════════════════════════════════════════════════════════════════════
    // EXTENSION-DRIVEN LSP (Web Worker OR Alpine/Native Terminal Server)
    // ══════════════════════════════════════════════════════════════════════

    const currentLang = activeLspService.languageId || activeProcessManager.getActiveLanguage?.() || null;
    const currentMode = activeLspService.mode;

    if (!masterEnabled || !dynamicConfig || !isEnabled || isManuallyStopped) {
      if (!masterEnabled) {
        activeLspService.disconnect();
        activeProcessManager.stopServer();
        clearLspDiagnosticMarkers();
      } else if (activeLspService.isConnected) {
        activeLspService.disconnect();
        activeProcessManager.stopServer(currentLang ?? undefined);
      }
      const statusDetail = !masterEnabled
        ? 'Disabled by Language Features'
        : isManuallyStopped
          ? 'Stopped'
          : 'Disabled';
      emitLspStatusChanged({
        languageId: langId,
        state: 'stopped',
        detail: statusDetail,
      });
      return () => {
        cancelled = true;
      };
    }

    const desiredMode = resolveServerMode(dynamicConfig, settings);
    const modeChanged = activeLspService.isConnected && currentMode !== desiredMode;

    // Mode switched (e.g. web-worker ↔ terminal in settings): cleanly tear down old server
    if (modeChanged) {
      activeLspService.disconnect();
      activeProcessManager.stopServer(currentLang ?? undefined);
    }

    const buildLspOptions = (rootUri: string) => {
      const groupCaps = groupOptionsFromSettings(settings);
      let lspOptions: Record<string, any> = {
        mode: desiredMode,
        diagnostics: groupCaps.diagnostics !== false,
        hover: (settings[`lsp.${baseLang}.hover`] ?? true) && groupCaps.hover !== false,
        completion: (settings[`lsp.${baseLang}.completion`] ?? true) && groupCaps.completion !== false,
        signatureHelp: groupCaps.signatureHelp !== false,
        linting: (settings[`lsp.${baseLang}.linting`] ?? true) && groupCaps.linting !== false,
        references: (settings[`lsp.${baseLang}.references`] ?? true) && groupCaps.references !== false,
        definition: groupCaps.definition !== false,
        rename: groupCaps.rename !== false,
        documentHighlight:
          (settings[`lsp.${baseLang}.documentHighlight`] ?? true) && groupCaps.documentHighlight !== false,
        documentSymbol:
          (settings[`lsp.${baseLang}.documentSymbol`] ?? true) && groupCaps.documentSymbol !== false,
        documentLink: groupCaps.documentLink !== false,
        codeActions:
          (settings[`lsp.${baseLang}.codeActions`] ?? true) && groupCaps.codeActions !== false,
        codeLens: (settings[`lsp.${baseLang}.codeLens`] ?? false) && groupCaps.codeLens !== false,
        foldingRange:
          (settings[`lsp.${baseLang}.foldingRange`] ?? true) && groupCaps.foldingRange !== false,
        selectionRange: groupCaps.selectionRange !== false,
        inlayHints:
          (settings[`lsp.${baseLang}.inlayHints`] ??
            settings['typescript.inlayHints.enabled'] ??
            true) &&
          groupCaps.inlayHints !== false,
        semanticTokens:
          (settings[`lsp.${baseLang}.semanticHighlighting`] ?? true) && groupCaps.semanticTokens !== false,
        formatting: groupCaps.formatting !== false,
        onTypeFormatting:
          (settings[`lsp.${baseLang}.formatOnType`] ?? true) && groupCaps.onTypeFormatting !== false,
        colorProvider: groupCaps.colorProvider !== false,
        rootUri,
      };

      if (typeof dynamicConfig.resolveOptions === 'function') {
        const resolved = dynamicConfig.resolveOptions(settings) || {};
        const prevInit = (lspOptions.initializationOptions as Record<string, any>) || {};
        const nextInit =
          resolved.initializationOptions && typeof resolved.initializationOptions === 'object'
            ? (resolved.initializationOptions as Record<string, any>)
            : {};
        lspOptions = {
          ...lspOptions,
          ...resolved,
          // Global Language Features group toggles always take precedence over extension options
          diagnostics: groupCaps.diagnostics !== false && resolved.diagnostics !== false,
          hover: groupCaps.hover !== false && lspOptions.hover !== false && resolved.hover !== false,
          completion:
            groupCaps.completion !== false && lspOptions.completion !== false && resolved.completion !== false,
          signatureHelp: groupCaps.signatureHelp !== false && resolved.signatureHelp !== false,
          linting: groupCaps.linting !== false && lspOptions.linting !== false && resolved.linting !== false,
          references:
            groupCaps.references !== false && lspOptions.references !== false && resolved.references !== false,
          definition: groupCaps.definition !== false && resolved.definition !== false,
          rename: groupCaps.rename !== false && resolved.rename !== false,
          documentHighlight:
            groupCaps.documentHighlight !== false &&
            lspOptions.documentHighlight !== false &&
            resolved.documentHighlight !== false,
          documentSymbol:
            groupCaps.documentSymbol !== false &&
            lspOptions.documentSymbol !== false &&
            resolved.documentSymbol !== false,
          documentLink: groupCaps.documentLink !== false && resolved.documentLink !== false,
          codeActions:
            groupCaps.codeActions !== false && lspOptions.codeActions !== false && resolved.codeActions !== false,
          codeLens: groupCaps.codeLens !== false && lspOptions.codeLens !== false && resolved.codeLens !== false,
          foldingRange:
            groupCaps.foldingRange !== false &&
            lspOptions.foldingRange !== false &&
            resolved.foldingRange !== false,
          selectionRange: groupCaps.selectionRange !== false && resolved.selectionRange !== false,
          inlayHints:
            groupCaps.inlayHints !== false && lspOptions.inlayHints !== false && resolved.inlayHints !== false,
          semanticTokens:
            groupCaps.semanticTokens !== false &&
            lspOptions.semanticTokens !== false &&
            resolved.semanticTokens !== false,
          formatting: groupCaps.formatting !== false && resolved.formatting !== false,
          onTypeFormatting:
            groupCaps.onTypeFormatting !== false &&
            lspOptions.onTypeFormatting !== false &&
            resolved.onTypeFormatting !== false,
          colorProvider: groupCaps.colorProvider !== false && resolved.colorProvider !== false,
          ...(Object.keys(prevInit).length || Object.keys(nextInit).length
            ? { initializationOptions: { ...prevInit, ...nextInit } }
            : {}),
        };
      }

      for (const key of Object.keys(settings || {})) {
        if (
          key.startsWith('typescript.') ||
          key.startsWith('javascript.') ||
          key.startsWith('html.') ||
          key.startsWith('css.') ||
          key.startsWith('scss.') ||
          key.startsWith('less.') ||
          key.startsWith('dart.') ||
          key.startsWith('flutter.') ||
          key.startsWith('sql.') ||
          key.startsWith('json.') ||
          key.startsWith('jsonc.') ||
          key.startsWith('bash.') ||
          key.startsWith('shellscript.') ||
          key.startsWith('shell.') ||
          key.startsWith('rust.') ||
          key.startsWith('rust-analyzer.') ||
          key.startsWith('php.') ||
          key.startsWith('intelephense.') ||
          key.startsWith('vue.') ||
          key.startsWith('lsp.') ||
          key.startsWith('editor.inlayHints') ||
          key === 'editor.tabSize' ||
          key === 'editor.insertSpaces'
        ) {
          if (lspOptions[key] === undefined) {
            lspOptions[key] = (settings as any)[key];
          }
        }
      }
      return lspOptions;
    };

    const workspaceFamilyKey = () => {
      if (WEB_FAMILY.has(langId)) return 'web';
      if (TS_FAMILY.has(langId)) return 'ts';
      if (JSON_FAMILY.has(langId)) return 'json';
      if (BASH_FAMILY.has(langId)) return 'bash';
      return langId;
    };

    const syncWorkspaceForLang = async (rootDir: string): Promise<number> => {
      const liveTabs = useTabStore.getState().tabs;
      if (WEB_FAMILY.has(langId)) {
        const { files, assetPaths } = await collectWorkspaceWebFiles(
          rootDir,
          liveTabs as any,
          settings,
        );
        if (files.length > 0 || assetPaths.length > 0) {
          activeLspService.syncWorkspaceFiles?.(files, undefined, assetPaths);
        }
        return files.length;
      }
      if (TS_FAMILY.has(langId)) {
        const files = await collectWorkspaceTsFiles(
          rootDir,
          liveTabs as any,
          decodeRawFsPath(fileUri),
        );
        if (files.length > 0) {
          activeLspService.syncWorkspaceFiles?.(files);
        }
        return files.length;
      }
      const files = await collectWorkspaceLanguageFiles(langId, rootDir, liveTabs as any);
      if (files.length > 0) {
        activeLspService.syncWorkspaceFiles?.(files);
      }
      return files.length;
    };

    // Same language/family, same mode, already connected or mid-handshake → fast path (no restart)
    if (
      !modeChanged &&
      sameFamily(currentLang, langId) &&
      (activeLspService.isConnected || activeLspService.isInitializing)
    ) {
      activeLspService.registerModelUri(model, fileUri);

      emitLspStatusChanged({
        languageId: langId,
        state: activeLspService.initialized ? 'ready' : 'starting',
        mode: desiredMode,
        detail:
          desiredMode === 'web-worker'
            ? `${refractorLangId(langId)} Language Server (Web Worker)`
            : `${refractorLangId(langId)} Language Server`,
      });

      const syncTab = () => {
        const rootDir = computeRootPath(fileUri, currentWorkspacePath);
        const finishOpen = () => {
          if (!cancelled) {
            activeLspService.notifyDocumentOpen(model);
          }
        };
        if (desiredMode === 'terminal' && TS_FAMILY.has(langId)) {
          const absTs = decodeRawFsPath(fileUri);
          const absRoot = decodeRawFsPath(rootDir);
          void ensureExtensionTsConfigForTerminal(fs, absTs, absRoot)
            .then((res) => {
              if (res && !cancelled && activeLspService.isConnected) {
                const channelName = `LSP: ${refractorLangId(langId)}`;
                useOutputStore.getState().createChannel(channelName);
                useOutputStore.getState().appendLog(
                  channelName,
                  `[INFO] Configured @mscode/api types in ${res.tsconfigPath} (${res.reason}).\n`,
                );
                activeLspService._notify?.('workspace/didChangeWatchedFiles', {
                  changes: [
                    {
                      uri: toLspUri(res.tsconfigPath),
                      type: res.reason === 'created-tsconfig' ? 1 : 2,
                    },
                  ],
                });
              }
            })
            .catch(() => {})
            .finally(finishOpen);
        } else {
          finishOpen();
        }
        if (desiredMode === 'terminal' && langId === 'rust') {
          const absRs = normalizeFsPathFromUri(fileUri);
          if (absRs.endsWith('.rs') && !rustDetachedFiles.has(absRs)) {
            void hasRustManifestForFile(fileUri, rootDir).then((hasManifest) => {
              if (!hasManifest && !cancelled && activeLspService.isConnected) {
                rustDetachedFiles.add(absRs);
                activeLspService.updateInitializationOptions?.({
                  detachedFiles: Array.from(rustDetachedFiles),
                  checkOnSave: false,
                });
              }
            });
          }
        }
        const liveOpts = buildLspOptions(toLspUri(rootDir));
        if (typeof activeLspService.applyOptions === 'function') {
          activeLspService.applyOptions(liveOpts);
        } else if (desiredMode === 'web-worker') {
          activeLspService._notify('workspace/didChangeConfiguration', {
            settings: liveOpts,
          });
        }
        if (desiredMode === 'web-worker') {
          const familyKey = workspaceFamilyKey();
          const liveTabs = useTabStore.getState().tabs;
          const tabSig = liveTabs.map((t) => t.filePath || t.id).join('|');
          const sig = `${rootDir}::${tabSig}`;
          const cached = lastWorkspaceSyncByFamily.get(familyKey);
          const now = Date.now();
          if (!cached || cached.signature !== sig || now - cached.at > WORKSPACE_SYNC_TTL_MS) {
            lastWorkspaceSyncByFamily.set(familyKey, { signature: sig, at: now });
            void syncWorkspaceForLang(rootDir);
          }
        } else if (desiredMode === 'terminal' && (WEB_FAMILY.has(langId) || langId === 'vue')) {
          const familyKey = `terminal:${workspaceFamilyKey()}`;
          const liveTabs = useTabStore.getState().tabs;
          const tabSig = liveTabs.map((t) => t.filePath || t.id).join('|');
          const sig = `${rootDir}::${tabSig}`;
          const cached = lastWorkspaceSyncByFamily.get(familyKey);
          const now = Date.now();
          if (!cached || cached.signature !== sig || now - cached.at > WORKSPACE_SYNC_TTL_MS) {
            lastWorkspaceSyncByFamily.set(familyKey, { signature: sig, at: now });
            void collectWorkspaceWebFiles(rootDir, liveTabs as any, settings)
              .then(({ files }) => {
                if (!cancelled) setTerminalWorkspaceWebFiles(files);
              })
              .catch(() => {});
          }
        }
      };

      if (activeLspService.initialized) {
        syncTab();
      } else {
        activeLspService.waitUntilReady().then(syncTab).catch(() => {});
      }
      return () => {
        cancelled = true;
      };
    }

    // Different language family or dead connection → tear down previous server
    if (
      currentLang &&
      (!sameFamily(currentLang, langId) ||
        (!activeLspService.isConnected && !activeLspService.isInitializing))
    ) {
      activeLspService.disconnect();
      activeProcessManager.invalidatePort?.(currentLang);
      activeProcessManager.stopServer(currentLang);
    }

    const channelName = `LSP: ${refractorLangId(langId)}`;
    useOutputStore.getState().createChannel(channelName);

    const outputChannel = {
      appendLine: (text: string) => {
        useOutputStore.getState().appendLog(channelName, `${text}\n`);
      },
      show: () => {
        useOutputStore.getState().setActiveChannel(channelName);
      },
    };

    useOutputStore.getState().registerKillHandler(channelName, () => {
      manuallyStoppedLangs.add(langId);
      activeLspService.disconnect();
      activeProcessManager.stopServer(langId);
      emitLspStatusChanged({
        languageId: langId,
        state: 'stopped',
        detail: 'Killed',
      });
    });

    const bootGeneration = ((bootingRef as any)._gen = ((bootingRef as any)._gen | 0) + 1);
    bootingRef.current = true;

    const boot = async () => {
      const isStale = () => (bootingRef as any)._gen !== bootGeneration;
      try {
        if (isStale()) return;

        const rootDir = computeRootPath(fileUri, currentWorkspacePath);
        const rootUri = toLspUri(rootDir);
        const lspOptions = buildLspOptions(rootUri);

        // ── PATH A: WEB WORKER LSP (BUILT-IN OR EXTENSION-SUPPLIED) ──
        if (desiredMode === 'web-worker') {
          const workerFactory = createExtensionWorkerFactory(dynamicConfig, langId);
          if (!workerFactory) {
            throw new Error(`No Web Worker factory registered for ${langId}`);
          }

          outputChannel.appendLine(`[INFO] Starting ${langId} Web Worker LSP…`);
          emitLspStatusChanged({
            languageId: langId,
            state: 'starting',
            mode: 'web-worker',
          });

          if (isStale()) return;

          activeLspService.connectWorker?.(langId, workerFactory, lspOptions);
          await Promise.race([
            activeLspService.waitUntilReady(),
            new Promise<void>((_, reject) =>
              setTimeout(() => reject(new Error('Web Worker LSP initialize timeout (20s)')), 20_000),
            ),
          ]);

          if (isStale()) return;

          // Multi-file workspace sync before opening active document so imports / schemas resolve immediately
          const syncedCount = await syncWorkspaceForLang(rootDir);
          const bootFamily = workspaceFamilyKey();
          const bootSig = `${rootDir}::${tabs.map((t) => t.filePath || t.id).join('|')}`;
          lastWorkspaceSyncByFamily.set(bootFamily, { signature: bootSig, at: Date.now() });

          activeLspService.registerModelUri(model, fileUri);
          activeLspService.notifyDocumentOpen(model);

          outputChannel.appendLine(
            `[INFO] ${refractorLangId(langId)} Web Worker LSP ready (${syncedCount} workspace file(s) synced).`,
          );

          emitLspStatusChanged({
            languageId: langId,
            state: 'ready',
            mode: 'web-worker',
            detail: `${refractorLangId(langId)} Language Server (Web Worker)`,
          });

          if (lastNotifiedLang !== `${langId}:worker`) {
            lastNotifiedLang = `${langId}:worker`;
            const isWebFamily = WEB_FAMILY.has(langId);
            const isTsFamily = TS_FAMILY.has(langId);
            const langTitle = refractorLangId(langId);
            useNotificationStore.getState().addNotification({
              id: notifId,
              type: 'info',
              title: `${langTitle} LSP Ready`,
              source: isWebFamily
                ? 'HTML & CSS Web Worker'
                : isTsFamily
                  ? 'TS Web Worker'
                  : `${langTitle} Web Worker`,
              message: isWebFamily
                ? `HTML & CSS/SCSS/Less Language Service running in Web Worker (${syncedCount} file(s) synced).`
                : isTsFamily
                  ? `TypeScript LanguageService running in Web Worker (${syncedCount} file(s) synced).`
                  : `${langTitle} Language Server running in Web Worker (${syncedCount} file(s) synced).`,
            });
            setTimeout(() => useNotificationStore.getState().dismissToast(notifId), 2500);
          }
          return;
        }

        // ── PATH B: EXTERNAL TERMINAL LSP (ALPINE PROOT / NATIVE TERMUX) ──
        if (isWeb) {
          const modeKey = dynamicConfig.serverModeSetting || 'typescript.server.mode';
          outputChannel.appendLine(
            `[WARN] Terminal mode selected for ${langId}, but external terminal servers require Android/Alpine. Switch ${modeKey} to "web-worker" in Settings to run in browser.`,
          );
          emitLspStatusChanged({
            languageId: langId,
            state: 'error',
            mode: 'terminal',
            detail: 'Terminal N/A',
          });
          useNotificationStore.getState().addNotification({
            id: notifId,
            type: 'warning',
            title: 'Terminal LSP Unavailable in Browser',
            source: 'MS Code LSP',
            message:
              `External ${refractorLangId(langId)} language server runs in Alpine/Android terminal. Switch back to Web Worker mode to test in browser.`,
            actions: hasExtensionWorker(dynamicConfig)
              ? [
                  {
                    label: 'Use Web Worker',
                    variant: 'type1',
                    onClick: () => {
                      useSettingsStore.getState().updateSetting(modeKey, 'web-worker');
                    },
                  },
                ]
              : undefined,
          });
          return;
        }

        if (realProcessManager.wasDeclined?.(langId)) {
          emitLspStatusChanged({
            languageId: langId,
            state: 'stopped',
            mode: 'terminal',
            detail: 'Install skipped',
          });
          bootingRef.current = false;
          return;
        }

        outputChannel.appendLine(`[INFO] Starting external ${langId} language server (terminal mode)…`);
        emitLspStatusChanged({
          languageId: langId,
          state: 'starting',
          mode: 'terminal',
        });
        useNotificationStore.getState().addNotification({
          id: notifId,
          type: 'loading',
          title: `Initializing ${langId.toUpperCase()} Server`,
          source: 'MS Code LSP',
          message: 'Checking dependencies…',
        });

        const startKey =
          (realProcessManager as any).dynamicConfigs?.[langId]
            ? langId
            : TS_FAMILY.has(langId) && (realProcessManager as any).dynamicConfigs?.['typescript']
              ? 'typescript'
              : langId;

        clearActiveNativeLogHandle();
        try {
          if (Capacitor.isNativePlatform()) {
            activeNativeLogHandle = await NativeTerminal.addListener(
              'onLog',
              (ev: { message?: string }) => {
                const line = ev?.message ?? '';
                if (!line) return;
                if (/\[LSP|typescript|tsserver|intelephense|phpactor|pyright|clangd|rust-analyzer|rustc|cargo|dart|bash-language-server|FetchWorkspaceError|ProcessServer|node |PATH=|PREFIX=|html|MODULE|Error|exited|stderr|Cannot find/i.test(line)) {
                  outputChannel.appendLine(line);
                }
              },
            );
          }
        } catch (e) {
          outputChannel.appendLine(`[DEBUG] onLog bridge unavailable: ${e}`);
        }

        const port = await realProcessManager.startServer(startKey, { notificationId: notifId });
        if (!port) {
          clearActiveNativeLogHandle();
          bootingRef.current = false;
          if (realProcessManager.wasDeclined?.(startKey)) {
            useNotificationStore.getState().removeNotification(notifId);
            emitLspStatusChanged({
              languageId: langId,
              state: 'stopped',
              mode: 'terminal',
              detail: 'Install skipped',
            });
            return;
          }
          outputChannel.appendLine(`[ERROR] Failed to start ${langId} server process.`);
          emitLspStatusChanged({
            languageId: langId,
            state: 'error',
            mode: 'terminal',
            detail: 'Failed to start server process',
          });
          return;
        }

        if (startKey === 'typescript' || startKey === 'javascript') {
          for (const sib of TS_FAMILY) {
            if (sib !== startKey) realProcessManager.sharePort?.(startKey, sib);
          }
        }

        outputChannel.appendLine(`[INFO] Server process on port ${port}. Connecting…`);

        // Inject Termux $PREFIX tsserver.js ONLY when running in native Termux mode.
        // In Alpine (proot), typescript-language-server resolves its Alpine global tsserver.js
        // automatically (or honors explicit typescript.tsdk).
        const execMode = settings['terminal.defaultExecMode'] === 'native' ? 'native' : 'proot';
        if (
          TS_FAMILY.has(langId) &&
          Capacitor.isNativePlatform() &&
          execMode === 'native' &&
          !settings['typescript.tsdk']
        ) {
          try {
            const setup = await NativeTerminal.checkSetup();
            const prefix = setup?.prefix as string | undefined;
            if (prefix) {
              const tsFile = `${prefix}/lib/node_modules/typescript/lib/tsserver.js`;
              const prevTs = lspOptions.initializationOptions?.tsserver || {};
              lspOptions.initializationOptions = {
                ...(lspOptions.initializationOptions || {}),
                tsserver: {
                  ...prevTs,
                  path: tsFile,
                  maxTsServerMemory: Math.min(Number(prevTs.maxTsServerMemory) || 512, 768),
                },
              };
              outputChannel.appendLine(`[DEBUG] native tsserver.path → ${tsFile}`);
            }
          } catch (e) {
            outputChannel.appendLine(`[WARN] checkSetup() for tsserver.path failed: ${e}`);
          }
        } else if (TS_FAMILY.has(langId) && execMode === 'proot') {
          const prevTs = lspOptions.initializationOptions?.tsserver || {};
          lspOptions.initializationOptions = {
            ...(lspOptions.initializationOptions || {}),
            tsserver: {
              ...prevTs,
              maxTsServerMemory: Math.min(Number(prevTs.maxTsServerMemory) || 512, 768),
            },
          };
          outputChannel.appendLine(`[DEBUG] Alpine proot mode — using Alpine global tsserver.js`);
        }

        // Configure rust-analyzer for standalone .rs files (detachedFiles when no Cargo.toml)
        // and explicit Termux $PREFIX sysroot/sysrootSrc on Android native (under linker64,
        // /proc/self/exe points to /system/bin/linker64 so rustc --print sysroot returns /system).
        if (langId === 'rust') {
          rustDetachedFiles.clear();
          const absRs = normalizeFsPathFromUri(fileUri);
          const hasManifest = await hasRustManifestForFile(fileUri, rootDir);
          const prevRa = (lspOptions.initializationOptions as Record<string, any>) || {};
          const nextRa: Record<string, any> = { ...prevRa };

          if (!hasManifest && absRs.endsWith('.rs')) {
            rustDetachedFiles.add(absRs);
            const liveTabs = useTabStore.getState().tabs || [];
            for (const t of liveTabs) {
              const p = normalizeFsPathFromUri((t as any)?.filePath || '');
              if (p.endsWith('.rs') && p.startsWith('/')) {
                rustDetachedFiles.add(p);
              }
            }
            nextRa.detachedFiles = Array.from(rustDetachedFiles);
            nextRa.checkOnSave = false;
            outputChannel.appendLine(
              `[DEBUG] rust-analyzer standalone mode (no Cargo.toml) — detachedFiles=${JSON.stringify(nextRa.detachedFiles)}`,
            );
          }

          const effectiveRustMode = realProcessManager.getEffectiveExecMode?.(startKey) ?? execMode;
          if (Capacitor.isNativePlatform() && effectiveRustMode === 'native') {
            try {
              const setup = await NativeTerminal.checkSetup();
              const prefix = setup?.prefix as string | undefined;
              if (prefix) {
                const sysrootSrc = `${prefix}/lib/rustlib/src/rust/library`;
                const prevCargo = (nextRa.cargo && typeof nextRa.cargo === 'object') ? nextRa.cargo : {};
                const prevExtraEnv = (prevCargo.extraEnv && typeof prevCargo.extraEnv === 'object') ? prevCargo.extraEnv : {};
                const prevProcMacro = (nextRa.procMacro && typeof nextRa.procMacro === 'object') ? nextRa.procMacro : {};
                nextRa.cargo = {
                  ...prevCargo,
                  sysroot: prefix,
                  sysrootSrc,
                  extraEnv: {
                    ...prevExtraEnv,
                    RUSTC_SYSROOT: prefix,
                    RUST_SRC_PATH: sysrootSrc,
                    RUSTFLAGS: `--sysroot ${prefix}`,
                  },
                };
                nextRa.procMacro = {
                  ...prevProcMacro,
                  enable: false,
                };
                outputChannel.appendLine(`[DEBUG] native rust-analyzer cargo.sysroot → ${prefix}`);
              }
            } catch (e) {
              outputChannel.appendLine(`[WARN] checkSetup() for rust-analyzer sysroot failed: ${e}`);
            }
          }

          lspOptions.initializationOptions = nextRa;
        }

        // Resolve `initializationOptions.typescript.tsdk` for Vue (@vue/language-server@2.2.0 crashes
        // during `initialize` if `typescript` or `typescript.tsdk` is omitted).
        if (langId === 'vue') {
          const normalizeTsdk = (raw: unknown): string => {
            let p = String(raw ?? '').trim().replace(/\\/g, '/');
            if (!p) return '';
            if (p.length > 1) p = p.replace(/\/+$/, '');
            p = p.replace(/\/(?:tsserver|typescript)\.js$/i, '');
            if (/(?:^|\/)typescript$/i.test(p)) p = `${p}/lib`;
            return p;
          };

          const effectiveVueMode = realProcessManager.getEffectiveExecMode?.(startKey) ?? execMode;
          let resolvedTsdk = normalizeTsdk(settings['vue.server.tsdk'] || settings['typescript.tsdk']);
          let nativePrefix: string | undefined;

          if (!resolvedTsdk && Capacitor.isNativePlatform()) {
            if (effectiveVueMode === 'native') {
              try {
                const setup = await NativeTerminal.checkSetup();
                nativePrefix = typeof setup?.prefix === 'string' ? setup.prefix : undefined;
              } catch { /* ignore */ }
            }

            try {
              const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
              const safeRoot = normalizeFsPathFromUri(rootDir) || normalizeFsPathFromUri(fileUri);
              const rootParent = safeRoot.includes('/') ? safeRoot.slice(0, safeRoot.lastIndexOf('/')) : '';
              const probeParts: string[] = [];
              if (safeRoot) probeParts.push(`${shellQuote(`${safeRoot}/node_modules/typescript/lib`)}`);
              if (rootParent) probeParts.push(`${shellQuote(`${rootParent}/node_modules/typescript/lib`)}`);
              if (nativePrefix) {
                probeParts.push(shellQuote(`${nativePrefix}/lib/node_modules/typescript/lib`));
                probeParts.push(shellQuote(`${nativePrefix}/lib/node_modules/@vue/language-server/node_modules/typescript/lib`));
              }
              probeParts.push(
                '"${PREFIX:-/usr}/lib/node_modules/typescript/lib"',
                '"${PREFIX:-/usr}/lib/node_modules/@vue/language-server/node_modules/typescript/lib"',
                '"/usr/local/lib/node_modules/typescript/lib"',
                '"/usr/lib/node_modules/typescript/lib"',
              );
              const probeCmd =
                `for d in ${probeParts.join(' ')} "$(npm root -g 2>/dev/null)/typescript/lib"; do ` +
                `if [ -n "$d" ] && ( [ -f "$d/typescript.js" ] || [ -f "$d/tsserver.js" ] ); then printf '%s' "$d"; break; fi; done`;

              let out = '';
              const handle = taskManager.execute(
                probeCmd,
                safeRoot || '/',
                (chunk) => { out += chunk; },
                false,
                effectiveVueMode,
              );
              await Promise.race([
                handle.result,
                new Promise<void>((resolve) => setTimeout(() => { handle.kill(); resolve(); }, 2000)),
              ]);
              const candidate = normalizeTsdk(out.trim().split(/\r?\n/).pop() ?? '');
              if (candidate && candidate.startsWith('/')) {
                resolvedTsdk = candidate;
              }
            } catch { /* fallback below */ }
          }

          if (!resolvedTsdk) {
            resolvedTsdk =
              effectiveVueMode === 'native' && nativePrefix
                ? `${nativePrefix}/lib/node_modules/typescript/lib`
                : effectiveVueMode === 'native'
                  ? '/data/user/0/com.editor.monostudio/files/usr/lib/node_modules/typescript/lib'
                  : '/usr/lib/node_modules/typescript/lib';
          }

          const prevInit = (lspOptions.initializationOptions as Record<string, any>) || {};
          const prevTs = prevInit.typescript && typeof prevInit.typescript === 'object' ? prevInit.typescript : {};
          lspOptions.initializationOptions = {
            ...prevInit,
            typescript: {
              ...prevTs,
              tsdk: resolvedTsdk,
            },
          };
          outputChannel.appendLine(`[DEBUG] vue initializationOptions.typescript.tsdk → ${resolvedTsdk}`);
        }

        if (TS_FAMILY.has(langId)) {
          try {
            const absTs = decodeRawFsPath(fileUri);
            const absRoot = decodeRawFsPath(rootDir);
            const ensured = await ensureExtensionTsConfigForTerminal(fs, absTs, absRoot);
            if (ensured) {
              outputChannel.appendLine(
                `[INFO] Configured @mscode/api types in ${ensured.tsconfigPath} (${ensured.reason}).`,
              );
            }
          } catch (e) {
            outputChannel.appendLine(`[WARN] ensureExtensionTsConfigForTerminal failed: ${e}`);
          }
        }

        if (isStale()) return;

        activeLspService.connect(langId, `ws://127.0.0.1:${port}`, lspOptions);

        try {
          await Promise.race([
            activeLspService.waitUntilReady(),
            new Promise<void>((_, reject) =>
              setTimeout(
                () =>
                  reject(
                    new Error(
                      'LSP initialize timeout (45s) — check [LSP-stderr] / process exited above',
                    ),
                  ),
                45_000,
              ),
            ),
          ]);
        } finally {
          const keepMs = langId === 'rust' ? 12_000 : 2_000;
          activeNativeLogTimer = setTimeout(() => {
            clearActiveNativeLogHandle();
          }, keepMs);
        }

        activeLspService.registerModelUri(model, fileUri);
        activeLspService.notifyDocumentOpen(model);
        if (WEB_FAMILY.has(langId) || langId === 'vue') {
          const liveTabs = useTabStore.getState().tabs;
          void collectWorkspaceWebFiles(rootDir, liveTabs as any, settings)
            .then(({ files }) => {
              if (!cancelled) setTerminalWorkspaceWebFiles(files);
            })
            .catch(() => {});
        }

        outputChannel.appendLine(`[INFO] ${refractorLangId(langId)} Terminal LSP ready.`);
        outputChannel.show();

        realProcessManager.markAlive?.(startKey);
        realProcessManager.markAlive?.(langId);

        emitLspStatusChanged({
          languageId: langId,
          state: 'ready',
          mode: 'terminal',
          detail: `${refractorLangId(langId)} Language Server (Terminal)`,
        });
        useNotificationStore.getState().updateNotification(notifId, {
          type: 'success',
          title: 'LSP Connected',
          progress: undefined,
          actions: undefined,
          message: `${refractorLangId(langId)} Language Server is ready.`,
        });
        setTimeout(() => useNotificationStore.getState().dismissToast(notifId), 3000);
        lastNotifiedLang = `${langId}:terminal`;
      } catch (err: any) {
        const msg =
          err?.message ||
          err?.lspError?.message ||
          (typeof err === 'object' ? JSON.stringify(err) : String(err));
        outputChannel.appendLine(`[ERROR] ${msg}`);
        console.error(`[LSP-Sync] Boot error for ${langId}:`, err);

        activeLspService.disconnect();
        activeProcessManager.stopServer(langId);
        activeProcessManager.invalidatePort?.(langId);

        if (desiredMode === 'terminal' && !(boot as any)._retried) {
          (boot as any)._retried = true;
          outputChannel.appendLine(`[INFO] Retrying ${langId} language server…`);
          bootingRef.current = false;
          setTimeout(() => {
            if (!bootingRef.current) {
              bootingRef.current = true;
              boot();
            }
          }, 400);
          return;
        }

        emitLspStatusChanged({
          languageId: langId,
          state: 'error',
          mode: desiredMode,
          detail: msg,
        });
        useNotificationStore.getState().updateNotification(notifId, {
          type: 'error',
          progress: undefined,
          actions: undefined,
          message: `Boot failed: ${msg}`,
        });
      } finally {
        if ((bootingRef as any)._gen === bootGeneration) {
          if (!(boot as any)._retried || activeLspService.initialized) {
            bootingRef.current = false;
          }
        }
      }
    };

    boot();

    return () => {
      cancelled = true;
      (bootingRef as any)._gen = ((bootingRef as any)._gen | 0) + 1;
      bootingRef.current = false;
    };
  }, [editorInstance, settings, activeTabId, tabId, activeTabFilePath, currentWorkspacePath, lifecycleTick]);
}
