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

function extractDisplayName(cleanPath: string): string {
  if (cleanPath.startsWith('content://')) {
    const docIdx = cleanPath.indexOf('/document/');
    if (docIdx !== -1) {
      const encodedId = cleanPath.slice(docIdx + '/document/'.length);
      const lower = encodedId.toLowerCase();
      const sepIdx = lower.lastIndexOf('%2f');
      if (sepIdx >= 0) {
        return safeDecodeURIComponent(encodedId.slice(sepIdx + 3));
      }
      const colonIdx = lower.lastIndexOf('%3a');
      if (colonIdx >= 0) {
        return safeDecodeURIComponent(encodedId.slice(colonIdx + 3));
      }
      return safeDecodeURIComponent(encodedId);
    }
  }
  return cleanPath.split('/').filter(Boolean).pop() || cleanPath;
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
    if (!uri || !uri.startsWith('content://')) return;
    try {
      const SafStorage = this.getSafStorage();
      await SafStorage.releaseTree({ uri });
    } catch {
      // Ignore if permission was already revoked or not a persisted grant.
    }
  }

  /** List a SAF tree / document URI via DocumentFile, falling back to Capacitor Filesystem.readdir. */
  async listSafChildren(uri: string, childUri?: string): Promise<FileStat[]> {
    try {
      return await this.withSafFallback(
        'listSafChildren',
        async () => {
          const SafStorage = this.getSafStorage();
          const res = await SafStorage.listChildren({ uri, childUri });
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
          const target = childUri || uri;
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
    if (path.startsWith('content://')) {
      return this.listSafChildren(path);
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
    const clean = path.endsWith('/') && path.length > 1 && !path.endsWith('://')
      ? path.slice(0, -1)
      : path;
    const name = extractDisplayName(clean);

    if (clean.startsWith('content://')) {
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
        const entries = await this.listSafChildren(clean);
        if (entries.length > 0) {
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

    if (path.startsWith('content://')) {
      return this.withSafFallback(
        'readFile',
        async () => {
          const SafStorage = this.getSafStorage();
          const res = await SafStorage.readFile({ uri: path, isBase64: isBinary });
          return res?.data ?? '';
        },
        async () => {
          const fallbackOpts: { path: string; encoding?: Encoding } = { path };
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

    if (path.startsWith('content://')) {
      await this.withSafFallback(
        'writeFile',
        async () => {
          const SafStorage = this.getSafStorage();
          await SafStorage.writeFile({
            uri: path,
            data: safeContent,
            isBase64: isBinary,
          });
        },
        async () => {
          const fallbackOpts: { path: string; data: string; recursive: boolean; encoding?: Encoding } = {
            path,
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
    if (path.startsWith('content://')) {
      await this.withSafFallback(
        'mkdir',
        async () => {
          const SafStorage = this.getSafStorage();
          await SafStorage.createDirectory({ uri: path });
        },
        async () => {
          await Filesystem.mkdir({ path, recursive: true });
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
    if (path.startsWith('content://')) {
      const SafStorage = this.getSafStorage();
      try {
        await SafStorage.deleteDocument({ uri: path });
        return;
      } catch (safErr) {
        // On Android SAF, deleting a non-empty folder directly often fails.
        // Fall back to Linux-style level-by-level bottom-up deletion (deepest children first).
        try {
          const children = await this.listSafChildren(path);
          if (children.length > 0) {
            const levels: SafFileEntry[][] = [];
            let currentLevel: { path: string; isDirectory: boolean; name: string }[] = children;
            const visited = new Set<string>([path]);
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
            await SafStorage.deleteDocument({ uri: path });
            return;
          }
        } catch {
          /* fall through to Capacitor Filesystem fallback below */
        }

        try {
          await Filesystem.deleteFile({ path });
          return;
        } catch {
          try {
            await Filesystem.rmdir({ path, recursive: true });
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
    if (oldPath.startsWith('content://')) {
      const decodedTail = safeDecodeURIComponent(newPath.split('/').filter(Boolean).pop() || '');
      const newName = decodedTail.split('/').filter(Boolean).pop() || decodedTail;
      await this.withSafFallback(
        'rename',
        async () => {
          const SafStorage = this.getSafStorage();
          await SafStorage.renameDocument({ uri: oldPath, newName });
        },
        async () => {
          await Filesystem.rename({ from: oldPath, to: newPath });
        },
      );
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
    if (fromPath.startsWith('content://')) {
      if (toPath.startsWith('content://')) {
        // Copying SAF -> SAF: read content and write directly (both use SAF + Filesystem fallback).
        const data = await this.readFile(fromPath);
        await this.writeFile(toPath, data);
        return;
      }

      let destPath = this.getFullPath(toPath);
      if (this.isInternal(toPath)) {
        const uriRes = await Filesystem.getUri({
          path: this.getInternalPath(toPath),
          directory: Directory.Data,
        });
        destPath = safeDecodeURIComponent(uriRes.uri.replace(/^file:\/\//i, ''));
      }

      await this.withSafFallback(
        'copy',
        async () => {
          const SafStorage = this.getSafStorage();
          await SafStorage.copyUriToPath({ uri: fromPath, destPath, recursive: true });
        },
        async () => {
          try {
            const toOpts = this.buildLocationOptions(toPath);
            await Filesystem.copy({
              from: fromPath,
              to: toOpts.path,
              ...(toOpts.directory ? { toDirectory: toOpts.directory } : {}),
            });
          } catch {
            // Single-file fallback when direct URI copy is unsupported.
            const data = await this.readFile(fromPath);
            await this.writeFile(toPath, data);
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