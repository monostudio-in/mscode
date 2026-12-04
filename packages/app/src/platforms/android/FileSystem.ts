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
    return path.replace('ms-storage://', '');
  }

  /**
   * Triggers a system-native document folder picker window overlay.
   * Currently locked as a non-operational placeholder wrapper layer under the Android architecture.
   * * @returns {Promise<{ success: boolean; name?: string }>} Bounded operational state flags.
   */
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

  /** List previously granted SAF trees (persistable URI permissions). */
  async listSafTrees(): Promise<Array<{ uri: string; name: string; path?: string; useSaf?: boolean }>> {
    try {
      const { registerPlugin } = await import('@capacitor/core');
      const SafStorage = registerPlugin<{
        listPersistedTrees: () => Promise<{ trees: Array<{ uri: string; name: string; path?: string; useSaf?: boolean }> }>;
      }>('SafStorage');
      const res = await SafStorage.listPersistedTrees();
      return res?.trees || [];
    } catch {
      return [];
    }
  }

  /** List a SAF tree / document URI via DocumentFile (cross-app storage). */
  async listSafChildren(uri: string, childUri?: string): Promise<FileStat[]> {
    try {
      // NOTE: never `return` a registerPlugin(...) proxy from an `async`
      // function and then `await` the result — an async function's return
      // value is passed through the Promise resolution algorithm, which
      // checks for a callable `.then`. Capacitor's plugin proxy answers any
      // property access (including `.then`) with a bridge-call stub, so it
      // gets treated as a thenable and Android tries to invoke a native
      // "then" method that doesn't exist → "SafStorage.then() is not
      // implemented on android". Register + call it inline instead, the
      // same way openFolder()/listSafTrees() already do it correctly.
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
   * Teards down operational active directory anchor coordinates and clears folder watch layers.
   */
  closeFolder(): void {}

  /**
   * Retrieves structural folder listings from device directory boundaries.
   * Automatically normalizes paths, updates status variables, and prioritizes directories alphabetically.
   * * @param {string} path Destination storage coordinate targeted for index generation.
   * @returns {Promise<FileStat[]>} Array containing sorted tracking states for files and subdirectories.
   */
  async readDir(path: string): Promise<FileStat[]> {
    // SAF content:// (Termux, SD tree without real path, nested SAF docs)
    if (path.startsWith('content://')) {
      return this.listSafChildren(path);
    }
    try {
      const actualPath = this.getFullPath(path);
      const result = await Filesystem.readdir({ path: actualPath });
      
      const normalizeEpochMs = (ts?: number): number | undefined => {
        if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return undefined;
        return ts < 1e12 ? ts * 1000 : ts;
      };

      const files: FileStat[] = result.files.map((file) => {
        const mtime = normalizeEpochMs(file.mtime);
        const ctime = normalizeEpochMs(file.ctime) ?? mtime;
        return {
          name: file.name,
          path: actualPath === '/' ? `/${file.name}` : `${actualPath}/${file.name}`,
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
      console.error("ReadDir Error on path:", path, e);
      return []; 
    }
  }

  /**
   * Probes path metadata and returns `null` when missing.
   */
  async stat(path: string): Promise<FileStat | null> {
    if (!path) return null;
    const clean = path.endsWith('/') && path.length > 1 ? path.slice(0, -1) : path;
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
      const options: any = {
        path: this.isInternal(clean) ? this.getInternalPath(clean) : this.getFullPath(clean),
      };
      if (this.isInternal(clean)) {
        options.directory = Directory.Data;
      }
      const st = await Filesystem.stat(options);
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

  /**
   * Reads target resource values out of device file nodes.
   * Intercepts and parses protocol paths to route executions across app boxes vs shared drives.
   * * @param {string} path Absolute destination track key or custom protocol reference map.
   * @returns {Promise<string>} Standardized UTF-8 uncompressed code content string.
   */
  // async readFile(path: string): Promise<string> {
  //   if (this.isInternal(path)) {
  //     const result = await Filesystem.readFile({
  //       path: this.getInternalPath(path),
  //       directory: Directory.Data, 
  //       encoding: Encoding.UTF8,
  //     });
  //     return result.data as string;
  //   }

  //   const result = await Filesystem.readFile({
  //     path: this.getFullPath(path),
  //     encoding: Encoding.UTF8,
  //   });
  //   return result.data as string;
  // }
  
  async readFile(path: string): Promise<string> {
    // Binary: images, archives, and all media the VLC-style player can open.
    // Missing audio/video here forces UTF-8 decode → non-Latin1 chars → atob crash.
    const isBinary =
      /\.(png|jpe?g|gif|webp|ico|bmp|svg|msxt|zip|gz|7z|rar|tar|bin|pdf|mp3|wav|ogg|opus|m4a|aac|flac|mp4|webm|ogv|mov|mkv|m4v|avi|wmv|3gp)$/i.test(
        path,
      );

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
        // Fallback to Capacitor Filesystem for read if SafStorage.readFile is unavailable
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

    const options: any = {
      path: this.isInternal(path) ? this.getInternalPath(path) : this.getFullPath(path),
    };

    if (this.isInternal(path)) {
      options.directory = Directory.Data;
    }

    // Only apply UTF-8 encoding if it's NOT a binary file
    if (!isBinary) {
      options.encoding = Encoding.UTF8;
    }

    const result = await Filesystem.readFile(options);
    return result.data as string;
  }

  async writeFile(path: string, content: string): Promise<void> {
    // Same binary list as readFile (images, archives, audio, video)
    const isBinary =
      /\.(png|jpe?g|gif|webp|ico|bmp|svg|msxt|zip|gz|7z|rar|tar|bin|pdf|mp3|wav|ogg|opus|m4a|aac|flac|mp4|webm|ogv|mov|mkv|m4v|avi|wmv|3gp)$/i.test(
        path,
      );

    // SAF content:// URIs (Termux, SD/USB document trees) — Capacitor Filesystem throws
    // "'writeFile' not supported for content:// URIs", so route through native SafStoragePlugin.
    if (path.startsWith('content://')) {
      const { registerPlugin } = await import('@capacitor/core');
      const SafStorage = registerPlugin<{
        writeFile: (opts: { uri: string; data: string; isBase64?: boolean }) => Promise<{ ok: boolean; uri?: string }>;
      }>('SafStorage');
      await SafStorage.writeFile({
        uri: path,
        data: content,
        isBase64: isBinary,
      });
      return;
    }

    const options: any = {
      path: this.isInternal(path) ? this.getInternalPath(path) : this.getFullPath(path),
      data: content,
      recursive: true
    };

    if (this.isInternal(path)) {
      options.directory = Directory.Data;
    }

    // UTF-8 If non Binary
    // If Binary : save as base64
    if (!isBinary) {
      options.encoding = Encoding.UTF8;
    }

    await Filesystem.writeFile(options);
  }

  /**
   * Provisions a brand new directory path allocation on the system drive.
   * * @param {string} path Target structural path sequence to compile.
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
    await Filesystem.mkdir({ path: this.getFullPath(path), recursive: true });
  }

  /**
   * Executes a recursive destruction sweep across file system coordinates.
   * Safe-handles non-empty directory structures by manually clearing items ahead of pruning operational roots.
   * * @param {string} path Target location variable node to destroy.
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
    const fullPath = this.getFullPath(path);
    const stat = await Filesystem.stat({ path: fullPath });
    
    if (stat.type === 'directory') {
      try {
        const dir = await Filesystem.readdir({ path: fullPath });
        for (const file of dir.files) {
          // Cascade down deletion loops recursively across inner scopes
          await this.delete(path === '/' ? `/${file.name}` : `${path}/${file.name}`);
        }
      } catch (e) { /* Absorb internal permission blocks gracefully */ }
      await Filesystem.rmdir({ path: fullPath });
    } else {
      await Filesystem.deleteFile({ path: fullPath });
    }
  }

  /**
   * Reassigns system reference paths, modifying labels for files and workspace folders.
   * * @param {string} oldPath Current valid file or directory coordinate path source link.
   * @param {string} newPath Destination target modification track link mapping labels.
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
    await Filesystem.rename({
      from: this.getFullPath(oldPath),
      to: this.getFullPath(newPath),
    });
  }

  /**
   * Duplicates and clones deep file resources or sub-folder structures.
   * Replicates inner item trees recursively if the source matches a folder structure type.
   * * @param {string} fromPath Origin structural point where baseline configurations are tracked.
   * @param {string} toPath Target destination point where clone footprints must populate.
   */
  async copy(fromPath: string, toPath: string): Promise<void> {
    const from = this.getFullPath(fromPath);
    const to = this.getFullPath(toPath);
    const stat = await Filesystem.stat({ path: from });
    
    if (stat.type === 'directory') {
      await Filesystem.mkdir({ path: to, recursive: true });
      const dir = await Filesystem.readdir({ path: from });
      for (const file of dir.files) {
        await this.copy(`${fromPath}/${file.name}`, `${toPath}/${file.name}`);
      }
    } else {
      await Filesystem.copy({ from, to });
    }
  }
}