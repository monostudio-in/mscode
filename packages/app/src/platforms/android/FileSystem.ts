// src/platforms/android/FileSystem.ts

/**
 * ============================================================================
 *  ANDROID SYSTEM HARDWARE FILESYSTEM ROUTING MODULE
 * ============================================================================
 * * ─── VISUAL PLATFORM STORAGE ROUTING PIPELINE ──────────────────────────────
 * * [ Core IFileSystem Request ]
 * │
 * ├─── Path startsWith 'ms-storage://' ?
 * │    │
 * │    ├─── [ YES ] ──► [ Internal Sandboxed Sandbox ]
 * │    │                • Directory: Directory.Data (Private App Storage)
 * │    │                • Path Stripped: ms-storage://path/file.txt -> path/file.txt
 * │    │
 * │    └─── [ NO ]  ──► [ External Device Storage ]
 * │                     • Path Resolved: / -> /storage/emulated/0 (Shared Storage)
 * │                     • Direct Bridge: Capacitor Filesystem Plugin Interface
 * ▼
 * [ Physical Device Native Hardware Storage I/O Operational Layer ]
 * * @description
 * This high-priority translation bridge implements the structural 'IFileSystem'
 * contract to interface directly with low-level Android operating system storage arrays.
 * It manages context sanitization templates, safe directory listings configuration, 
 * recursive directory sweeps, state replication clones, and error resilience boundaries.
 */

import { registerPlugin } from '@capacitor/core';
import { Filesystem, Encoding, Directory } from '@capacitor/filesystem';
import type { IFileSystem, FileStat } from '@/core/fileSystem/IFileSystem';
import { isBinaryFilePath } from '@/core/fileSystem/assetEncoding';

interface SafTreeEntry {
  uri: string;
  name: string;
  path?: string;
  useSaf?: boolean;
}

interface SafFileEntry {
  name: string;
  isDirectory: boolean;
  uri: string;
  path: string;
  size?: number;
  lastModified?: number;
  mtime?: number;
  ctime?: number;
}

interface SafStorageBridge {
  openDocumentTree: () => Promise<{ uri: string; name: string; path?: string; useSaf?: boolean }>;
  listPersistedTrees: () => Promise<{ trees: SafTreeEntry[] }>;
  releaseTree: (opts: { uri: string }) => Promise<void>;
  listChildren: (opts: { uri: string; childUri?: string }) => Promise<{ files: SafFileEntry[] }>;
  readFile: (opts: { uri: string; isBase64?: boolean }) => Promise<{ data: string; uri?: string }>;
  writeFile: (opts: { uri: string; data: string; isBase64?: boolean }) => Promise<{ ok: boolean; uri?: string }>;
  createDirectory: (opts: { uri: string }) => Promise<{ ok: boolean; uri?: string }>;
  deleteDocument: (opts: { uri: string }) => Promise<{ ok: boolean }>;
  renameDocument: (opts: { uri: string; newName: string }) => Promise<{ ok: boolean; uri?: string }>;
  moveDocument?: (opts: { uri: string; destUri: string; newName: string }) => Promise<{ ok: boolean; uri?: string }>;
  copyDocument?: (opts: { uri: string; destUri: string }) => Promise<{ ok: boolean; uri?: string }>;
  copyUriToPath: (opts: { uri: string; destPath: string; recursive?: boolean }) => Promise<{ ok: boolean; path?: string }>;
}

function normalizeEpochMs(ts?: number): number | undefined {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return undefined;
  return ts < 1e12 ? ts * 1000 : ts;
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Matches canonical `content://...` and corrupted single-slash `content:/...` URIs. */
function isSafUri(path: string): boolean {
  return /^content:\/+/i.test(path);
}

/**
 * Repairs `content:/...` scheme collapse caused by generic slash normalization
 * and trims redundant trailing slashes outside the scheme prefix.
 */
function normalizeSafUri(path: string): string {
  let clean = path.trim().replace(/\\/g, '/');
  if (/^content:\/+/i.test(clean)) {
    clean = clean.replace(/^content:\/+/i, 'content://');
  }
  while (clean.length > 'content://'.length && clean.endsWith('/')) {
    clean = clean.slice(0, -1);
  }
  return clean;
}

function getSafAuthority(uri: string): string {
  const norm = normalizeSafUri(uri);
  const rest = norm.slice('content://'.length);
  const slash = rest.indexOf('/');
  return slash === -1 ? rest : rest.slice(0, slash);
}

function decodeSafDocId(uri: string): string | null {
  const norm = normalizeSafUri(uri);
  if (!isSafUri(norm)) return null;
  const docIdx = norm.indexOf('/document/');
  if (docIdx !== -1) {
    const raw = norm.slice(docIdx + '/document/'.length);
    const slashIdx = raw.indexOf('/');
    if (slashIdx > 0 && slashIdx < raw.length - 1) {
      const base = safeDecodeURIComponent(raw.slice(0, slashIdx));
      const tail = raw.slice(slashIdx + 1).replace(/^\/+|\/+$/g, '');
      const sep = base.endsWith('/') || base.endsWith(':') ? '' : '/';
      return `${base}${sep}${tail}`;
    }
    return safeDecodeURIComponent(slashIdx > 0 ? raw.slice(0, slashIdx) : raw);
  }
  const treeIdx = norm.indexOf('/tree/');
  if (treeIdx !== -1) {
    const raw = norm.slice(treeIdx + '/tree/'.length);
    const slashIdx = raw.indexOf('/');
    if (slashIdx > 0 && slashIdx < raw.length - 1) {
      const base = safeDecodeURIComponent(raw.slice(0, slashIdx));
      const tail = raw.slice(slashIdx + 1).replace(/^\/+|\/+$/g, '');
      const sep = base.endsWith('/') || base.endsWith(':') ? '' : '/';
      return `${base}${sep}${tail}`;
    }
    return safeDecodeURIComponent(slashIdx > 0 ? raw.slice(0, slashIdx) : raw);
  }
  return null;
}

function getSafParentUri(uri: string): string | null {
  const norm = normalizeSafUri(uri);
  if (!isSafUri(norm)) return null;

  const docMarker = '/document/';
  const docIdx = norm.indexOf(docMarker);
  if (docIdx !== -1) {
    const prefix = norm.slice(0, docIdx + docMarker.length);
    const afterDoc = norm.slice(docIdx + docMarker.length);
    // Synthetic `<parentDocUri>/<childRelPath>`
    const syntheticSlash = afterDoc.indexOf('/');
    if (syntheticSlash > 0 && syntheticSlash < afterDoc.length - 1) {
      const rel = afterDoc.slice(syntheticSlash + 1);
      const lastRelSlash = rel.lastIndexOf('/');
      if (lastRelSlash > 0) {
        return `${prefix}${afterDoc.slice(0, syntheticSlash)}/${rel.slice(0, lastRelSlash)}`;
      }
      return `${prefix}${afterDoc.slice(0, syntheticSlash)}`;
    }
    // Canonical encoded doc ID (`...%2Fchild` or `...%3Achild`)
    const lower = afterDoc.toLowerCase();
    const lastEncSlash = lower.lastIndexOf('%2f');
    const lastEncColon = lower.lastIndexOf('%3a');
    if (lastEncSlash > lastEncColon) {
      return `${prefix}${afterDoc.slice(0, lastEncSlash)}`;
    }
    if (lastEncColon > 0) {
      return `${prefix}${afterDoc.slice(0, lastEncColon + 3)}`;
    }
    return null;
  }

  const treeMarker = '/tree/';
  const treeIdx = norm.indexOf(treeMarker);
  if (treeIdx !== -1) {
    const prefix = norm.slice(0, treeIdx + treeMarker.length);
    const afterTree = norm.slice(treeIdx + treeMarker.length);
    const syntheticSlash = afterTree.indexOf('/');
    if (syntheticSlash > 0 && syntheticSlash < afterTree.length - 1) {
      const rel = afterTree.slice(syntheticSlash + 1);
      const lastRelSlash = rel.lastIndexOf('/');
      if (lastRelSlash > 0) {
        return `${prefix}${afterTree.slice(0, syntheticSlash)}/${rel.slice(0, lastRelSlash)}`;
      }
      return `${prefix}${afterTree.slice(0, syntheticSlash)}`;
    }
  }
  return null;
}

function isSameSafParent(oldUri: string, newUri: string): boolean {
  if (getSafAuthority(oldUri) !== getSafAuthority(newUri)) return false;
  const oldParent = getSafParentUri(oldUri);
  const newParent = getSafParentUri(newUri);
  if (!oldParent || !newParent) return false;
  const oldId = decodeSafDocId(oldParent);
  const newId = decodeSafDocId(newParent);
  if (oldId !== null && newId !== null) {
    return oldId.replace(/\/+$/, '') === newId.replace(/\/+$/, '');
  }
  return oldParent === newParent;
}

function isSafDescendantUri(ancestorUri: string, candidateUri: string): boolean {
  if (getSafAuthority(ancestorUri) !== getSafAuthority(candidateUri)) return false;
  const ancestorId = decodeSafDocId(ancestorUri);
  const candidateId = decodeSafDocId(candidateUri);
  if (!ancestorId || !candidateId) return false;
  const a = ancestorId.replace(/\/+$/, '');
  const c = candidateId.replace(/\/+$/, '');
  return c === a || c.startsWith(`${a}/`) || (a.endsWith(':') && c.startsWith(a));
}

function extractDisplayName(cleanPath: string): string {
  if (isSafUri(cleanPath)) {
    const norm = normalizeSafUri(cleanPath);
    const docIdx = norm.indexOf('/document/');
    if (docIdx !== -1) {
      const afterDoc = norm.slice(docIdx + '/document/'.length);
      const syntheticSlash = afterDoc.indexOf('/');
      if (syntheticSlash > 0 && syntheticSlash < afterDoc.length - 1) {
        const rel = afterDoc.slice(syntheticSlash + 1);
        const tail = rel.split('/').filter(Boolean).pop() || rel;
        return safeDecodeURIComponent(tail);
      }
      const lower = afterDoc.toLowerCase();
      const sepIdx = lower.lastIndexOf('%2f');
      if (sepIdx >= 0) {
        return safeDecodeURIComponent(afterDoc.slice(sepIdx + 3));
      }
      const colonIdx = lower.lastIndexOf('%3a');
      if (colonIdx >= 0) {
        return safeDecodeURIComponent(afterDoc.slice(colonIdx + 3));
      }
      return safeDecodeURIComponent(afterDoc);
    }
    const treeIdx = norm.indexOf('/tree/');
    if (treeIdx !== -1) {
      const afterTree = norm.slice(treeIdx + '/tree/'.length);
      const syntheticSlash = afterTree.indexOf('/');
      if (syntheticSlash > 0 && syntheticSlash < afterTree.length - 1) {
        const rel = afterTree.slice(syntheticSlash + 1);
        const tail = rel.split('/').filter(Boolean).pop() || rel;
        return safeDecodeURIComponent(tail);
      }
      const lower = afterTree.toLowerCase();
      const sepIdx = lower.lastIndexOf('%2f');
      if (sepIdx >= 0) {
        return safeDecodeURIComponent(afterTree.slice(sepIdx + 3));
      }
      const colonIdx = lower.lastIndexOf('%3a');
      if (colonIdx >= 0) {
        return safeDecodeURIComponent(afterTree.slice(colonIdx + 3));
      }
      return safeDecodeURIComponent(afterTree);
    }
  }
  return cleanPath.split('/').filter(Boolean).pop() || cleanPath;
}

function joinSafSyntheticChild(parentUri: string, childName: string): string {
  const norm = normalizeSafUri(parentUri);
  return `${norm}/${childName}`;
}

/**
 * Android-specific implementation of the IFileSystem interface.
 * Handles bridging between virtual workspace paths and Android physical/SAF storage
 * with automatic fallback between SafStorage and Capacitor Filesystem on errors.
 */
export class AndroidFileSystem implements IFileSystem {
  private safPlugin: SafStorageBridge | null = null;

  private getSafStorage(): SafStorageBridge {
    if (!this.safPlugin) {
      // Never return a Capacitor registerPlugin Proxy from an async/Promise chain:
      // its Proxy traps property access for `.then` and treats it as a native method call.
      this.safPlugin = registerPlugin<SafStorageBridge>('SafStorage');
    }
    return this.safPlugin;
  }

  /**
   * Attempts the primary SAF bridge call and transparently falls back to Capacitor's
   * Filesystem bridge if the SAF call rejects. Always re-throws the original SAF error
   * if both real Android storage layers fail so data loss is never masked.
   */
  private async withSafFallback<T>(
    operation: string,
    safOp: () => Promise<T>,
    fallbackOp: () => Promise<T>,
  ): Promise<T> {
    try {
      return await safOp();
    } catch (safErr) {
      try {
        return await fallbackOp();
      } catch (fallbackErr) {
        console.warn(`[AndroidFileSystem] ${operation} failed on SAF and Filesystem fallback`, {
          safErr,
          fallbackErr,
        });
        throw safErr;
      }
    }
  }

  private sortEntries(files: FileStat[]): FileStat[] {
    // VS Code Layout Convention: Folders first, then files alphabetically.
    return files.sort((a, b) => {
      if (a.isDirectory === b.isDirectory) return a.name.localeCompare(b.name);
      return a.isDirectory ? -1 : 1;
    });
  }

  /**
   * Resolves, cleans, and translates absolute application paths for device storage scopes.
   * Maps root directory boundaries dynamically to the standard emulated shared user space.
   */
  private getFullPath(path: string): string {
    if (path === '/' || path === '') return '/storage/emulated/0';
    return path;
  }

  /**
   * Evaluates if a specified destination path resides within private app storage.
   */
  private isInternal(path: string): boolean {
    return path.startsWith('ms-storage://');
  }

  /**
   * Strips internal application protocol tags to yield clean relative filesystem keys.
   */
  private getInternalPath(path: string): string {
    return path.replace(/^ms-storage:\/\/\/?/, '').replace(/\/+$/, '');
  }

  private buildLocationOptions(path: string): { path: string; directory?: Directory } {
    if (this.isInternal(path)) {
      return {
        path: this.getInternalPath(path),
        directory: Directory.Data,
      };
    }
    return { path: this.getFullPath(path) };
  }

  private joinChildPath(parentPath: string, childName: string): string {
    if (this.isInternal(parentPath)) {
      const cleanParent = this.getInternalPath(parentPath);
      return cleanParent ? `ms-storage://${cleanParent}/${childName}` : `ms-storage://${childName}`;
    }
    const actualParent = this.getFullPath(parentPath).replace(/\/+$/, '');
    return actualParent === '' ? `/${childName}` : `${actualParent}/${childName}`;
  }

  /**
   * Raw SAF copy fallback for providers (such as Termux DocumentsProvider) that do not
   * implement native rename/move, or older APKs without native moveDocument/copyDocument.
   * Always copies bytes in base64 mode so binary files are never corrupted.
   */
  private async copySafTreeFallback(
    srcUri: string,
    destUri: string,
    knownIsDir?: boolean,
  ): Promise<string> {
    const SafStorage = this.getSafStorage();
    const src = normalizeSafUri(srcUri);
    const dest = normalizeSafUri(destUri);

    if (src === dest) return src;
    if (isSafDescendantUri(src, dest)) {
      throw new Error('Cannot copy or move a folder into itself');
    }

    let isDir = knownIsDir;
    if (isDir === undefined) {
      const st = await this.stat(src);
      isDir = !!st?.isDirectory;
    }

    if (isDir) {
      const created = await SafStorage.createDirectory({ uri: dest });
      const createdDirUri = normalizeSafUri(created?.uri || dest);
      const children = await this.listSafChildren(src);
      for (const child of children) {
        const childDest = joinSafSyntheticChild(createdDirUri, child.name);
        await this.copySafTreeFallback(child.path, childDest, child.isDirectory);
      }
      return createdDirUri;
    }

    const readRes = await SafStorage.readFile({ uri: src, isBase64: true });
    const writeRes = await SafStorage.writeFile({
      uri: dest,
      data: readRes?.data ?? '',
      isBase64: true,
    });
    return normalizeSafUri(writeRes?.uri || dest);
  }

  /**
   * Opens the system Document Tree picker (SAF) so the user can grant access
   * to any storage volume (SD card, USB, Downloads, …).
   */
  async openFolder(): Promise<{ success: boolean; name?: string; uri?: string; path?: string; useSaf?: boolean; error?: string }> {
    try {
      const SafStorage = this.getSafStorage();
      const res = await SafStorage.openDocumentTree();
      if (!res?.uri) return { success: false };
      return {
        success: true,
        name: res.name || 'Storage',
        uri: res.uri,
        path: res.path,
        useSaf: !!res.useSaf || !res.path,
      };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e ?? '');
      const isCancelled = /cancel/i.test(msg);
      console.warn('[AndroidFileSystem] openFolder/SAF failed', e);
      return isCancelled ? { success: false } : { success: false, error: msg || 'Failed to open document storage picker.' };
    }
  }

  /** List previously granted SAF trees (persistable directory tree URI permissions only). */
  async listSafTrees(): Promise<SafTreeEntry[]> {
    try {
      const SafStorage = this.getSafStorage();
      const res = await SafStorage.listPersistedTrees();
      return (res?.trees || []).filter(
        (t) => typeof t?.uri === 'string' && t.uri.includes('/tree/'),
      );
    } catch {
      return [];
    }
  }

  /** Release a previously persisted SAF directory tree permission. */
  async releaseSafTree(uri: string): Promise<void> {
    if (!uri || !isSafUri(uri)) return;
    try {
      const SafStorage = this.getSafStorage();
      await SafStorage.releaseTree({ uri: normalizeSafUri(uri) });
    } catch {
      // Ignore if permission was already revoked or not a persisted grant.
    }
  }

  /** List a SAF tree / document URI via DocumentFile, falling back to Capacitor Filesystem.readdir. */
  async listSafChildren(uri: string, childUri?: string): Promise<FileStat[]> {
    const safeUri = isSafUri(uri) ? normalizeSafUri(uri) : uri;
    const safeChildUri = childUri && isSafUri(childUri) ? normalizeSafUri(childUri) : childUri;
    try {
      return await this.withSafFallback(
        'listSafChildren',
        async () => {
          const SafStorage = this.getSafStorage();
          const res = await SafStorage.listChildren({ uri: safeUri, childUri: safeChildUri });
          const files: FileStat[] = (res?.files || []).map((f) => ({
            name: f.name,
            path: f.uri || f.path,
            isDirectory: !!f.isDirectory,
            size: typeof f.size === 'number' && f.size >= 0 ? f.size : undefined,
            mtime: normalizeEpochMs(f.lastModified ?? f.mtime),
            ctime: normalizeEpochMs(f.ctime ?? f.lastModified ?? f.mtime),
          }));
          return this.sortEntries(files);
        },
        async () => {
          const target = safeChildUri || safeUri;
          const result = await Filesystem.readdir({ path: target });
          const files: FileStat[] = result.files.map((file) => {
            const mtime = normalizeEpochMs(file.mtime);
            return {
              name: file.name,
              path: file.uri || this.joinChildPath(target, file.name),
              isDirectory: file.type === 'directory',
              size: typeof file.size === 'number' && file.size >= 0 ? file.size : undefined,
              mtime,
              ctime: normalizeEpochMs(file.ctime) ?? mtime,
            };
          });
          return this.sortEntries(files);
        },
      );
    } catch (e) {
      console.warn('[AndroidFileSystem] listSafChildren failed', e);
      return [];
    }
  }

  /**
   * Tears down operational active directory anchor coordinates and clears folder watch layers.
   */
  closeFolder(): void {}

  /**
   * Retrieves structural folder listings from device or internal app storage boundaries.
   */
  async readDir(path: string): Promise<FileStat[]> {
    if (isSafUri(path)) {
      return this.listSafChildren(normalizeSafUri(path));
    }
    try {
      const locationOpts = this.buildLocationOptions(path);
      const result = await Filesystem.readdir(locationOpts);

      const files: FileStat[] = result.files.map((file) => {
        const mtime = normalizeEpochMs(file.mtime);
        const ctime = normalizeEpochMs(file.ctime) ?? mtime;
        return {
          name: file.name,
          path: this.joinChildPath(path, file.name),
          isDirectory: file.type === 'directory',
          size: typeof file.size === 'number' && file.size >= 0 ? file.size : undefined,
          mtime,
          ctime,
        };
      });

      return this.sortEntries(files);
    } catch (e) {
      console.error('ReadDir Error on path:', path, e);
      return [];
    }
  }

  /**
   * Probes path metadata and returns `null` when missing.
   */
  async stat(path: string): Promise<FileStat | null> {
    if (!path) return null;
    if (isSafUri(path)) {
      const clean = normalizeSafUri(path);
      const name = extractDisplayName(clean);

      // Prefer parent listing first: accurately detects empty directories and binary files
      // without reading file contents or triggering unsupported Filesystem.stat errors.
      const parentUri = getSafParentUri(clean);
      if (parentUri) {
        try {
          const siblings = await this.listSafChildren(parentUri);
          const cleanDocId = decodeSafDocId(clean)?.replace(/\/+$/, '');
          const match = siblings.find((entry) => {
            if (normalizeSafUri(entry.path) === clean) return true;
            const entryDocId = decodeSafDocId(entry.path)?.replace(/\/+$/, '');
            if (cleanDocId && entryDocId && cleanDocId === entryDocId) return true;
            return entry.name === name;
          });
          if (match) {
            return {
              ...match,
              name: match.name || name,
              path: match.path || clean,
            };
          }
          // If parent listed cleanly and the child is not there, it does not exist.
          if (siblings.length > 0) {
            return null;
          }
        } catch {
          /* fall through to direct probing below */
        }
      }

      try {
        const st = await Filesystem.stat({ path: clean });
        const mtime = normalizeEpochMs(st.mtime);
        return {
          name,
          path: clean,
          isDirectory: st.type === 'directory',
          size: typeof st.size === 'number' && st.size >= 0 ? st.size : undefined,
          mtime,
          ctime: normalizeEpochMs(st.ctime) ?? mtime,
        };
      } catch {
        /* fallback to SAF probing below */
      }
      try {
        const SafStorage = this.getSafStorage();
        const res = await SafStorage.listChildren({ uri: clean });
        if (Array.isArray(res?.files) && res.files.length > 0) {
          return { name, path: clean, isDirectory: true };
        }
      } catch {
        /* try readFile below */
      }
      try {
        await this.readFile(clean);
        return { name, path: clean, isDirectory: false };
      } catch {
        return null;
      }
    }

    const clean = path.endsWith('/') && path.length > 1 && !path.endsWith('://')
      ? path.slice(0, -1)
      : path;
    const name = extractDisplayName(clean);

    try {
      const st = await Filesystem.stat(this.buildLocationOptions(clean));
      const mtime = normalizeEpochMs(st.mtime);
      return {
        name,
        path: clean,
        isDirectory: st.type === 'directory',
        size: typeof st.size === 'number' && st.size >= 0 ? st.size : undefined,
        mtime,
        ctime: normalizeEpochMs(st.ctime) ?? mtime,
      };
    } catch {
      return null;
    }
  }

  async readFile(path: string): Promise<string> {
    const isBinary = isBinaryFilePath(path);

    if (isSafUri(path)) {
      const safePath = normalizeSafUri(path);
      return this.withSafFallback(
        'readFile',
        async () => {
          const SafStorage = this.getSafStorage();
          const res = await SafStorage.readFile({ uri: safePath, isBase64: isBinary });
          return res?.data ?? '';
        },
        async () => {
          const fallbackOpts: { path: string; encoding?: Encoding } = { path: safePath };
          if (!isBinary) fallbackOpts.encoding = Encoding.UTF8;
          const result = await Filesystem.readFile(fallbackOpts);
          return (result.data as string) ?? '';
        },
      );
    }

    const options: { path: string; directory?: Directory; encoding?: Encoding } =
      this.buildLocationOptions(path);
    if (!isBinary) {
      options.encoding = Encoding.UTF8;
    }

    const result = await Filesystem.readFile(options);
    return (result.data as string) ?? '';
  }

  async writeFile(path: string, content: string): Promise<void> {
    const isBinary = isBinaryFilePath(path);
    const safeContent = content ?? '';

    if (isSafUri(path)) {
      const safePath = normalizeSafUri(path);
      await this.withSafFallback(
        'writeFile',
        async () => {
          const SafStorage = this.getSafStorage();
          await SafStorage.writeFile({
            uri: safePath,
            data: safeContent,
            isBase64: isBinary,
          });
        },
        async () => {
          const fallbackOpts: { path: string; data: string; recursive: boolean; encoding?: Encoding } = {
            path: safePath,
            data: safeContent,
            recursive: true,
          };
          if (!isBinary) fallbackOpts.encoding = Encoding.UTF8;
          await Filesystem.writeFile(fallbackOpts);
        },
      );
      return;
    }

    const options: {
      path: string;
      directory?: Directory;
      data: string;
      recursive: boolean;
      encoding?: Encoding;
    } = {
      ...this.buildLocationOptions(path),
      data: safeContent,
      recursive: true,
    };

    // UTF-8 for text files (including .svg, code, JSON, NLS); Base64 for binary assets
    if (!isBinary) {
      options.encoding = Encoding.UTF8;
    }

    await Filesystem.writeFile(options);
  }

  /**
   * Provisions a directory path on external storage or private app storage (`ms-storage://`).
   */
  async mkdir(path: string): Promise<void> {
    if (isSafUri(path)) {
      const safePath = normalizeSafUri(path);
      await this.withSafFallback(
        'mkdir',
        async () => {
          const SafStorage = this.getSafStorage();
          await SafStorage.createDirectory({ uri: safePath });
        },
        async () => {
          await Filesystem.mkdir({ path: safePath, recursive: true });
        },
      );
      return;
    }
    await Filesystem.mkdir({
      ...this.buildLocationOptions(path),
      recursive: true,
    });
  }

  /**
   * Executes a recursive deletion on external storage or private app storage (`ms-storage://`).
   */
  async delete(path: string): Promise<void> {
    if (isSafUri(path)) {
      const safePath = normalizeSafUri(path);
      const SafStorage = this.getSafStorage();
      try {
        await SafStorage.deleteDocument({ uri: safePath });
        return;
      } catch (safErr) {
        // On Android SAF, deleting a non-empty folder directly often fails.
        // Fall back to Linux-style level-by-level bottom-up deletion (deepest children first).
        try {
          const children = await this.listSafChildren(safePath);
          if (children.length > 0) {
            const levels: SafFileEntry[][] = [];
            let currentLevel: { path: string; isDirectory: boolean; name: string }[] = children;
            const visited = new Set<string>([safePath]);
            while (currentLevel.length > 0) {
              const mapped: SafFileEntry[] = currentLevel.map((c) => ({
                name: c.name,
                isDirectory: c.isDirectory,
                uri: c.path,
                path: c.path,
              }));
              levels.push(mapped);
              const nextLevel: { path: string; isDirectory: boolean; name: string }[] = [];
              for (const entry of currentLevel) {
                if (entry.isDirectory && !visited.has(entry.path)) {
                  visited.add(entry.path);
                  const sub = await this.listSafChildren(entry.path);
                  nextLevel.push(...sub);
                }
              }
              currentLevel = nextLevel;
            }
            for (let lvl = levels.length - 1; lvl >= 0; lvl--) {
              const items = levels[lvl]!;
              const BATCH = 4;
              for (let i = 0; i < items.length; i += BATCH) {
                const slice = items.slice(i, i + BATCH);
                await Promise.all(
                  slice.map((item) => SafStorage.deleteDocument({ uri: item.uri })),
                );
              }
            }
            await SafStorage.deleteDocument({ uri: safePath });
            return;
          }
        } catch {
          /* fall through to Capacitor Filesystem fallback below */
        }

        try {
          await Filesystem.deleteFile({ path: safePath });
          return;
        } catch {
          try {
            await Filesystem.rmdir({ path: safePath, recursive: true });
            return;
          } catch (fallbackErr) {
            console.warn('[AndroidFileSystem] delete failed on SAF and Filesystem fallback', {
              safErr,
              fallbackErr,
            });
            throw safErr;
          }
        }
      }
    }

    const locationOpts = this.buildLocationOptions(path);
    const stat = await Filesystem.stat(locationOpts);

    if (stat.type === 'directory') {
      try {
        const dir = await Filesystem.readdir(locationOpts);
        for (const file of dir.files) {
          await this.delete(this.joinChildPath(path, file.name));
        }
      } catch {
        /* Absorb listing errors and still attempt recursive rmdir below */
      }
      await Filesystem.rmdir({ ...locationOpts, recursive: true });
    } else {
      await Filesystem.deleteFile(locationOpts);
    }
  }

  /**
   * Renames or moves files/directories on external storage or internal `ms-storage://` storage.
   */
  async rename(oldPath: string, newPath: string): Promise<void> {
    if (isSafUri(oldPath)) {
      const src = normalizeSafUri(oldPath);
      const dest = isSafUri(newPath) ? normalizeSafUri(newPath) : newPath;
      const newName = extractDisplayName(dest).trim();
      const oldName = extractDisplayName(src).trim();

      if (!newName) {
        throw new Error('Invalid destination name');
      }
      if (src === dest || (isSafUri(dest) && isSameSafParent(src, dest) && oldName === newName)) {
        return;
      }

      const SafStorage = this.getSafStorage();
      const sameParent = isSafUri(dest) && isSameSafParent(src, dest);

      if (sameParent) {
        try {
          await SafStorage.renameDocument({ uri: src, newName });
          return;
        } catch {
          // Termux and several third-party DocumentsProviders throw "Rename not supported".
          // Try native moveDocument (if present in APK), then fall back to raw-byte copy + delete.
        }
      }

      if (isSafUri(dest) && isSafDescendantUri(src, dest)) {
        throw new Error('Cannot move a folder into itself');
      }

      if (isSafUri(dest) && typeof SafStorage.moveDocument === 'function') {
        try {
          await SafStorage.moveDocument({ uri: src, destUri: dest, newName });
          return;
        } catch {
          // Older APK without moveDocument or provider rejected native move; fall back below.
        }
      }

      if (isSafUri(dest)) {
        // Safe copy + delete fallback: never delete source until copy fully succeeds.
        await this.copySafTreeFallback(src, dest);
        await this.delete(src);
        return;
      }

      // Cross-storage SAF -> local/internal path move: copy then delete source only on success.
      await this.copy(src, dest);
      await this.delete(src);
      return;
    }

    const fromOpts = this.buildLocationOptions(oldPath);
    const toOpts = this.buildLocationOptions(newPath);
    const renameOpts: {
      from: string;
      to: string;
      directory?: Directory;
      toDirectory?: Directory;
    } = {
      from: fromOpts.path,
      to: toOpts.path,
    };
    if (fromOpts.directory) renameOpts.directory = fromOpts.directory;
    if (toOpts.directory) renameOpts.toDirectory = toOpts.directory;
    await Filesystem.rename(renameOpts);
  }

  /**
   * Recursively duplicates files or directories across external or internal `ms-storage://` storage.
   */
  async copy(fromPath: string, toPath: string): Promise<void> {
    if (isSafUri(fromPath)) {
      const src = normalizeSafUri(fromPath);
      const dest = isSafUri(toPath) ? normalizeSafUri(toPath) : toPath;

      if (isSafUri(dest)) {
        if (src === dest) return;
        if (isSafDescendantUri(src, dest)) {
          throw new Error('Cannot copy a folder into itself');
        }
        const SafStorage = this.getSafStorage();
        if (typeof SafStorage.copyDocument === 'function') {
          try {
            await SafStorage.copyDocument({ uri: src, destUri: dest });
            return;
          } catch {
            // Older APK without copyDocument or native copy rejected; fall back to raw-byte JS copy.
          }
        }
        await this.copySafTreeFallback(src, dest);
        return;
      }

      let destPath = this.getFullPath(dest);
      if (this.isInternal(dest)) {
        const uriRes = await Filesystem.getUri({
          path: this.getInternalPath(dest),
          directory: Directory.Data,
        });
        destPath = safeDecodeURIComponent(uriRes.uri.replace(/^file:\/\//i, ''));
      }

      await this.withSafFallback(
        'copy',
        async () => {
          const SafStorage = this.getSafStorage();
          await SafStorage.copyUriToPath({ uri: src, destPath, recursive: true });
        },
        async () => {
          try {
            const toOpts = this.buildLocationOptions(dest);
            await Filesystem.copy({
              from: src,
              to: toOpts.path,
              ...(toOpts.directory ? { toDirectory: toOpts.directory } : {}),
            });
          } catch {
            // Single-file fallback when direct URI copy is unsupported.
            const data = await this.readFile(src);
            await this.writeFile(dest, data);
          }
        },
      );
      return;
    }

    const fromOpts = this.buildLocationOptions(fromPath);
    const toOpts = this.buildLocationOptions(toPath);
    const stat = await Filesystem.stat(fromOpts);

    if (stat.type === 'directory') {
      await Filesystem.mkdir({ ...toOpts, recursive: true });
      const dir = await Filesystem.readdir(fromOpts);
      for (const file of dir.files) {
        await this.copy(
          this.joinChildPath(fromPath, file.name),
          this.joinChildPath(toPath, file.name),
        );
      }
    } else {
      const copyOpts: {
        from: string;
        to: string;
        directory?: Directory;
        toDirectory?: Directory;
      } = {
        from: fromOpts.path,
        to: toOpts.path,
      };
      if (fromOpts.directory) copyOpts.directory = fromOpts.directory;
      if (toOpts.directory) copyOpts.toDirectory = toOpts.directory;
      await Filesystem.copy(copyOpts);
    }
  }
}