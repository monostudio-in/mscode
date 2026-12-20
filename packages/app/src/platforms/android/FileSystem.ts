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

import { Filesystem, Encoding, Directory } from '@capacitor/filesystem';
import type { IFileSystem, FileStat } from '@/core/fileSystem/IFileSystem';
import { isBinaryFilePath } from '@/core/fileSystem/assetEncoding';

/**
 * Android-specific implementation of the IFileSystem interface.
 * Handles bridging between the virtual workspace paths and the Android device's 
 * physical storage using the Capacitor Filesystem plugin.
 */
export class AndroidFileSystem implements IFileSystem {
  
  /**
   * Resolves, cleans, and translates absolute application paths for device storage scopes.
   * Maps root directory boundaries dynamically to the standard emulated shared user space.
   * * @param {string} path Target source file path string received from client interactions.
   * @returns {string} Sanitized absolute system tracking path (e.g., '/storage/emulated/0/my-folder').
   */
  private getFullPath(path: string): string {
    if (path === '/' || path === '') return '/storage/emulated/0'; 
    return path; 
  }

  /**
   * Evaluates if a specified destination path resides within the restricted private application data layer.
   * * @param {string} path Input evaluation target tracking path expression.
   * @returns {boolean} True if the location is scoped within the 'ms-storage://' network bridge.
   */
  private isInternal(path: string): boolean {
    return path.startsWith('ms-storage://');
  }

  /**
   * Strips internal application protocol tags to yield clean relative filesystem keys.
   * * @param {string} path Raw resource path containing structural protocol strings.
   * @returns {string} Sanitized path ready for native sandboxed storage interactions.
   * * @example 'ms-storage://themes/dark.json' -> 'themes/dark.json'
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
  async openFolder(): Promise<{ success: boolean; name?: string; uri?: string; path?: string; useSaf?: boolean }> {
    try {
      // Dynamic import keeps web builds from crashing
      const { registerPlugin } = await import('@capacitor/core');
      const SafStorage = registerPlugin<{
        openDocumentTree: () => Promise<{ uri: string; name: string; path?: string }>;
        listPersistedTrees: () => Promise<{ trees: Array<{ uri: string; name: string; path?: string }> }>;
      }>('SafStorage');
      const res = await SafStorage.openDocumentTree();
      if (!res?.uri) return { success: false };
      return {
        success: true,
        name: res.name || 'Storage',
        uri: res.uri,
        path: res.path,
        useSaf: !!(res as any).useSaf || !res.path,
      };
    } catch (e) {
      console.warn('[AndroidFileSystem] openFolder/SAF failed', e);
      return { success: false };
    }
  }

  /** List previously granted SAF trees (persistable directory tree URI permissions only). */
  async listSafTrees(): Promise<Array<{ uri: string; name: string; path?: string; useSaf?: boolean }>> {
    try {
      const { registerPlugin } = await import('@capacitor/core');
      const SafStorage = registerPlugin<{
        listPersistedTrees: () => Promise<{ trees: Array<{ uri: string; name: string; path?: string; useSaf?: boolean }> }>;
      }>('SafStorage');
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
      const { registerPlugin } = await import('@capacitor/core');
      const SafStorage = registerPlugin<{
        releaseTree: (opts: { uri: string }) => Promise<void>;
      }>('SafStorage');
      await SafStorage.releaseTree({ uri });
    } catch {
      // Ignore if permission was already revoked or not a persisted grant.
    }
  }

  /** List a SAF tree / document URI via DocumentFile (cross-app storage). */
  async listSafChildren(uri: string, childUri?: string): Promise<FileStat[]> {
    try {
      const { registerPlugin } = await import('@capacitor/core');
      const SafStorage = registerPlugin<{
        listChildren: (opts: { uri: string; childUri?: string }) => Promise<{
          files: Array<{
            name: string;
            isDirectory: boolean;
            uri: string;
            path: string;
            size?: number;
            lastModified?: number;
            mtime?: number;
            ctime?: number;
          }>;
        }>;
      }>('SafStorage');
      const res = await SafStorage.listChildren({ uri, childUri });
      const normalizeEpochMs = (ts?: number): number | undefined => {
        if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return undefined;
        return ts < 1e12 ? ts * 1000 : ts;
      };
      const files: FileStat[] = (res?.files || []).map((f) => ({
        name: f.name,
        path: f.uri || f.path,
        isDirectory: !!f.isDirectory,
        size: typeof f.size === 'number' && f.size >= 0 ? f.size : undefined,
        mtime: normalizeEpochMs(f.lastModified ?? f.mtime),
        ctime: normalizeEpochMs(f.ctime ?? f.lastModified ?? f.mtime),
      }));
      return files.sort((a, b) => {
        if (a.isDirectory === b.isDirectory) return a.name.localeCompare(b.name);
        return a.isDirectory ? -1 : 1;
      });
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
    // SAF content:// (Termux, SD tree without real path, nested SAF docs)
    if (path.startsWith('content://')) {
      return this.listSafChildren(path);
    }
    try {
      const locationOpts = this.buildLocationOptions(path);
      const result = await Filesystem.readdir(locationOpts);

      const normalizeEpochMs = (ts?: number): number | undefined => {
        if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return undefined;
        return ts < 1e12 ? ts * 1000 : ts;
      };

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

      // VS Code Layout Convention: Folders are sorted first, followed by files listed alphabetically
      return files.sort((a, b) => {
        if (a.isDirectory === b.isDirectory) return a.name.localeCompare(b.name);
        return a.isDirectory ? -1 : 1;
      });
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
    const name = clean.split('/').pop() || clean;

    if (clean.startsWith('content://')) {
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
      const normalizeEpochMs = (ts?: number): number | undefined => {
        if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return undefined;
        return ts < 1e12 ? ts * 1000 : ts;
      };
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

    // SAF content:// URIs (Termux, SD/USB document trees)
    if (path.startsWith('content://')) {
      try {
        const { registerPlugin } = await import('@capacitor/core');
        const SafStorage = registerPlugin<{
          readFile: (opts: { uri: string; isBase64?: boolean }) => Promise<{ data: string; uri?: string }>;
        }>('SafStorage');
        const res = await SafStorage.readFile({ uri: path, isBase64: isBinary });
        return res?.data ?? '';
      } catch (safErr) {
        try {
          const fallbackOpts: any = { path };
          if (!isBinary) fallbackOpts.encoding = Encoding.UTF8;
          const result = await Filesystem.readFile(fallbackOpts);
          return result.data as string;
        } catch {
          throw safErr;
        }
      }
    }

    const options: any = this.buildLocationOptions(path);
    if (!isBinary) {
      options.encoding = Encoding.UTF8;
    }

    const result = await Filesystem.readFile(options);
    return (result.data as string) ?? '';
  }

  async writeFile(path: string, content: string): Promise<void> {
    const isBinary = isBinaryFilePath(path);
    const safeContent = content ?? '';

    // SAF content:// URIs (Termux, SD/USB document trees)
    if (path.startsWith('content://')) {
      const { registerPlugin } = await import('@capacitor/core');
      const SafStorage = registerPlugin<{
        writeFile: (opts: { uri: string; data: string; isBase64?: boolean }) => Promise<{ ok: boolean; uri?: string }>;
      }>('SafStorage');
      await SafStorage.writeFile({
        uri: path,
        data: safeContent,
        isBase64: isBinary,
      });
      return;
    }

    const options: any = {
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
      const { registerPlugin } = await import('@capacitor/core');
      const SafStorage = registerPlugin<{
        createDirectory: (opts: { uri: string }) => Promise<{ ok: boolean; uri?: string }>;
      }>('SafStorage');
      await SafStorage.createDirectory({ uri: path });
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
      const { registerPlugin } = await import('@capacitor/core');
      const SafStorage = registerPlugin<{
        deleteDocument: (opts: { uri: string }) => Promise<{ ok: boolean }>;
      }>('SafStorage');
      await SafStorage.deleteDocument({ uri: path });
      return;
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
      const decodedTail = decodeURIComponent(newPath.split('/').filter(Boolean).pop() || '');
      const newName = decodedTail.split('/').filter(Boolean).pop() || decodedTail;
      const { registerPlugin } = await import('@capacitor/core');
      const SafStorage = registerPlugin<{
        renameDocument: (opts: { uri: string; newName: string }) => Promise<{ ok: boolean; uri?: string }>;
      }>('SafStorage');
      await SafStorage.renameDocument({ uri: oldPath, newName });
      return;
    }

    const fromOpts = this.buildLocationOptions(oldPath);
    const toOpts = this.buildLocationOptions(newPath);
    const renameOpts: any = {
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
        // Copying SAF -> SAF: read content and write directly (single-file fallback).
        const data = await this.readFile(fromPath);
        await this.writeFile(toPath, data);
        return;
      }
      const { registerPlugin } = await import('@capacitor/core');
      const SafStorage = registerPlugin<{
        copyUriToPath: (opts: { uri: string; destPath: string; recursive?: boolean }) => Promise<{ ok: boolean; path?: string }>;
      }>('SafStorage');
      let destPath = this.getFullPath(toPath);
      if (this.isInternal(toPath)) {
        const uriRes = await Filesystem.getUri({
          path: this.getInternalPath(toPath),
          directory: Directory.Data,
        });
        destPath = decodeURIComponent(uriRes.uri.replace(/^file:\/\//i, ''));
      }
      await SafStorage.copyUriToPath({ uri: fromPath, destPath, recursive: true });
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
      const copyOpts: any = {
        from: fromOpts.path,
        to: toOpts.path,
      };
      if (fromOpts.directory) copyOpts.directory = fromOpts.directory;
      if (toOpts.directory) copyOpts.toDirectory = toOpts.directory;
      await Filesystem.copy(copyOpts);
    }
  }
}