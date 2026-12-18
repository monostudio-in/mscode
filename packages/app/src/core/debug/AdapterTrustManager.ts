// src/core/debug/AdapterTrustManager.ts
// Manages debug adapter command hashing, built-in extension fast-path checks,
// and persistent per-extension "Always allow" trust decisions.

import type { DebugAdapterDescriptor } from './dap/DapTransport';

export type ConfirmAdapterLaunchPolicy = 'never' | 'untrustedOnly' | 'always';

export const TRUSTED_DEBUG_ADAPTERS_STORAGE_KEY = 'mscode.debug.trustedAdapters.v1';

export interface ExtensionTrustMetadata {
  isBuiltIn?: boolean;
  extensionDir?: string;
  version?: string;
}

function normalizePosixPath(p?: string): string {
  if (!p) return '';
  return p.replace(/\\/g, '/').replace(/\/+$/, '');
}

function isPathInsideDir(targetPath: string, rootDir: string): boolean {
  const normTarget = normalizePosixPath(targetPath);
  const normRoot = normalizePosixPath(rootDir);
  if (!normTarget || !normRoot) return false;
  if (normTarget.includes('/../') || normTarget.endsWith('/..') || normTarget === '..') {
    return false;
  }
  return normTarget === normRoot || normTarget.startsWith(`${normRoot}/`);
}

export function isBuiltinLanguageSupportExtension(
  extensionId?: string,
  meta?: ExtensionTrustMetadata,
): boolean {
  if (meta?.isBuiltIn) return true;
  if (extensionId && extensionId.startsWith('language-support.')) return true;
  return false;
}

/**
 * Verifies whether an executable debug adapter descriptor targets a script/binary
 * residing inside its owning extension's directory (and has no out-of-root cwd).
 */
export function isAdapterInsideExtensionDir(
  descriptor: Extract<DebugAdapterDescriptor, { type: 'executable' }>,
  extensionId: string | undefined,
  meta?: ExtensionTrustMetadata,
  workspaceFolder?: string,
): boolean {
  if (!extensionId) return false;

  const candidateRoots = [
    meta?.extensionDir,
    `/root/extensions/${extensionId}`,
    `ms-storage://extensions/${extensionId}`,
    `/extensions/${extensionId}`,
  ]
    .filter((v): v is string => Boolean(v && v.trim()))
    .map(normalizePosixPath);

  // Add suffix match for Android files/extensions/<extensionId>
  const androidExtSuffix = `/extensions/${extensionId}`;

  const matchesExtRoot = (rawPath: string): boolean => {
    const norm = normalizePosixPath(rawPath);
    if (!norm || norm.includes('/../') || norm.endsWith('/..')) return false;
    if (candidateRoots.some((root) => isPathInsideDir(norm, root))) return true;
    const suffixIdx = norm.indexOf(`${androidExtSuffix}/`);
    if (suffixIdx >= 0) return true;
    return false;
  };

  // Check cwd: must either be unset, inside workspaceFolder, or inside an extension root
  const cwd = normalizePosixPath(descriptor.options?.cwd);
  if (cwd) {
    const ws = normalizePosixPath(workspaceFolder);
    const cwdInWorkspace = ws ? isPathInsideDir(cwd, ws) : false;
    const cwdInExt = matchesExtRoot(cwd);
    if (!cwdInWorkspace && !cwdInExt) {
      return false;
    }
  }

  // Either command itself or one of the primary script args must live inside the extension dir
  if (matchesExtRoot(descriptor.command)) return true;
  return (descriptor.args ?? []).some((arg) => matchesExtRoot(arg));
}

function stableHash64(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((h1 >>> 0) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const a = (h1 >>> 0).toString(16).padStart(8, '0');
  const b = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${a}${b}`;
}

export function computeAdapterCommandHash(
  descriptor: Extract<DebugAdapterDescriptor, { type: 'executable' }>,
  options?: {
    extensionId?: string;
    extensionVersion?: string;
    extensionDir?: string;
    workspaceFolder?: string;
  },
): string {
  const cwd = normalizePosixPath(descriptor.options?.cwd);
  const ws = normalizePosixPath(options?.workspaceFolder);
  const cwdOutOfRoot = Boolean(
    cwd &&
      (!ws || !isPathInsideDir(cwd, ws)) &&
      (!options?.extensionDir || !isPathInsideDir(cwd, options.extensionDir)),
  );

  const payload = [
    descriptor.options?.execType ?? 'proot',
    descriptor.command,
    ...(descriptor.args ?? []),
    `ver:${options?.extensionVersion ?? ''}`,
    `cwdOut:${cwdOutOfRoot ? cwd : 'workspace'}`,
  ].join('\0');

  return stableHash64(payload);
}

export class AdapterTrustManager {
  private entries = new Map<string, string>();
  private persistToStorage: boolean;

  constructor(persistToStorage = false) {
    this.persistToStorage = persistToStorage;
    if (persistToStorage) {
      this.reloadFromStorage();
    }
  }

  enableStoragePersistence(enabled = true): void {
    this.persistToStorage = enabled;
    if (enabled) {
      this.reloadFromStorage();
    }
  }

  reloadFromStorage(): void {
    if (!this.persistToStorage || typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(TRUSTED_DEBUG_ADAPTERS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        this.entries.clear();
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string' && v) {
            this.entries.set(k, v);
          }
        }
      }
    } catch {
      /* ignore corrupt storage */
    }
  }

  private saveToStorage(): void {
    if (!this.persistToStorage || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(
        TRUSTED_DEBUG_ADAPTERS_STORAGE_KEY,
        JSON.stringify(Object.fromEntries(this.entries.entries())),
      );
    } catch {
      /* ignore storage errors */
    }
  }

  isExtensionTrusted(extensionId: string | undefined, commandHash: string): boolean {
    if (!extensionId || !commandHash) return false;
    return this.entries.get(extensionId) === commandHash;
  }

  trustExtension(extensionId: string | undefined, commandHash: string): void {
    if (!extensionId || !commandHash) return;
    this.entries.set(extensionId, commandHash);
    this.saveToStorage();
  }

  revokeExtension(extensionId: string): boolean {
    const removed = this.entries.delete(extensionId);
    if (removed) this.saveToStorage();
    return removed;
  }

  clearAll(): void {
    this.entries.clear();
    if (this.persistToStorage && typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(TRUSTED_DEBUG_ADAPTERS_STORAGE_KEY);
      } catch {
        /* ignore */
      }
    }
  }
}
