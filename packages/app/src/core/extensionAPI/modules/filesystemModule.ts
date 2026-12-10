// src/core/extensionAPI/modules/filesystemModule.ts 
//
// Full filesystem access for extension developers.
//
// Under the hood this delegates to the platform-specific IFileSystem
// (AndroidFileSystem on device, WebFileSystem in browser), so extension
// code is always platform-agnostic.
//
// @example
//   const files = await mscode.fs.readDir('/sdcard/my-project/src');
//   const code  = await mscode.fs.readFile('/sdcard/my-project/src/main.ts');
//   await mscode.fs.writeFile('/sdcard/my-project/out.txt', 'hello');

import { fs } from '@/core/fileSystem';
import type { FileStat } from '@/core/fileSystem/IFileSystem';
import { msEvents } from '@/core/extensionAPI/events/EventManager';

// ─── Extra types exposed to extension authors ─────────────────────────────────

export interface WriteOptions {
  /** Create intermediate directories if they do not exist (default: true) */
  recursive?: boolean;
}

export interface CopyOptions {
  /** Overwrite the destination if it already exists (default: true) */
  overwrite?: boolean;
}

// ─── Module factory ───────────────────────────────────────────────────────────

export const createFilesystemModule = (_extId: string) => ({

  // ── READ ──────────────────────────────────────────────────────────────────

  /**
   * List the entries inside a directory.
   * Returns an empty array (never throws) when the path does not exist.
   *
   * @example
   * const entries = await mscode.fs.readDir('/sdcard/project/src');
   * const tsFiles = entries.filter(e => !e.isDirectory && e.name.endsWith('.ts'));
   */
  readDir: (path: string): Promise<FileStat[]> => {
    return fs.readDir(path);
  },

  /**
   * Read a file's content as a UTF-8 string.
   *
   * @example
   * const json = await mscode.fs.readFile('/sdcard/project/package.json');
   * const pkg  = JSON.parse(json);
   */
  readFile: (path: string): Promise<string> => {
    return fs.readFile(path);
  },

  /**
   * Read a file and parse it as JSON in one step.
   * Throws a descriptive error when the file is missing or malformed.
   *
   * @example
   * const config = await mscode.fs.readJson<MyConfig>('/sdcard/project/.myextrc');
   */
  readJson: async <T = unknown>(path: string): Promise<T> => {
    const raw = await fs.readFile(path);
    try {
      return JSON.parse(raw) as T;
    } catch (e) {
      throw new Error(`[mscode.fs] Failed to parse JSON at "${path}": ${(e as Error).message}`);
    }
  },

  // ── WRITE ─────────────────────────────────────────────────────────────────

  /**
   * Write (or overwrite) a file with UTF-8 content.
   * Parent directories are created automatically.
   *
   * @example
   * await mscode.fs.writeFile('/sdcard/project/dist/bundle.js', compiledCode);
   */
  writeFile: async (path: string, content: string, _options?: WriteOptions): Promise<void> => {
    await fs.writeFile(path, content);
    msEvents.emit('onDidChangeFiles', { type: 'changed', path });
  },

  /**
   * Serialize a value to JSON and write it to a file.
   *
   * @example
   * await mscode.fs.writeJson('/sdcard/project/.myextrc', { theme: 'dark' });
   */
  writeJson: async (path: string, value: unknown, indent = 2): Promise<void> => {
    await fs.writeFile(path, JSON.stringify(value, null, indent));
    msEvents.emit('onDidChangeFiles', { type: 'changed', path });
  },

  // ── DIRECTORY ─────────────────────────────────────────────────────────────

  /**
   * Create a directory (and any missing parents).
   *
   * @example
   * await mscode.fs.mkdir('/sdcard/project/dist/assets');
   */
  mkdir: async (path: string): Promise<void> => {
    await fs.mkdir(path);
    msEvents.emit('onDidChangeFiles', { type: 'created', path });
  },

  // ── MOVE / COPY / DELETE ──────────────────────────────────────────────────

  /**
   * Rename or move a file or directory.
   *
   * @example
   * await mscode.fs.rename('/sdcard/project/old.ts', '/sdcard/project/new.ts');
   */
  rename: async (oldPath: string, newPath: string): Promise<void> => {
    await fs.rename(oldPath, newPath);
    msEvents.emit('onDidChangeFiles', { type: 'renamed', path: newPath, oldPath });
  },

  /**
   * Recursively copy a file or directory.
   * On Android this handles non-empty directories correctly.
   *
   * @example
   * await mscode.fs.copy('/sdcard/project/src', '/sdcard/project/src-backup');
   */
  copy: async (fromPath: string, toPath: string, _options?: CopyOptions): Promise<void> => {
    if (!fs.copy) {
      return Promise.reject(new Error('[mscode.fs] copy() is not supported on this platform'));
    }
    await fs.copy(fromPath, toPath);
    msEvents.emit('onDidChangeFiles', { type: 'created', path: toPath });
  },

  /**
   * Recursively delete a file or directory.
   * Silently succeeds when the path does not exist.
   *
   * @example
   * await mscode.fs.delete('/sdcard/project/dist');
   */
  delete: async (path: string): Promise<void> => {
    try {
      await fs.delete(path);
      msEvents.emit('onDidChangeFiles', { type: 'deleted', path });
    } catch (e: any) {
      // "File does not exist" is not an error from the caller's perspective
      const msg: string = e?.message ?? '';
      if (!msg.toLowerCase().includes('exist') && !msg.toLowerCase().includes('not found')) {
        throw e;
      }
    }
  },

  // ── UTILITIES ─────────────────────────────────────────────────────────────

  /**
   * Check whether a path exists (file or directory).
   *
   * @example
   * if (await mscode.fs.exists('/sdcard/project/.git')) {
   *   // it's a git repo
   * }
   */
  exists: async (path: string): Promise<boolean> => {
    if (!path) return false;
    if (typeof fs.stat === 'function') {
      try {
        return (await fs.stat(path)) !== null;
      } catch {
        return false;
      }
    }
    const clean = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
    const slashIdx = clean.lastIndexOf('/');
    const parent = slashIdx > 0 ? clean.slice(0, slashIdx) : slashIdx === 0 ? '/' : '';
    const baseName = slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean;
    if (parent && baseName) {
      try {
        const siblings = await fs.readDir(parent);
        if (siblings.some((e) => e.name === baseName || e.path === clean)) {
          return true;
        }
      } catch {
        /* ignore and try readFile/readDir fallback */
      }
    }
    try {
      await fs.readFile(clean);
      return true;
    } catch {
      try {
        const entries = await fs.readDir(clean);
        return Array.isArray(entries) && entries.length > 0;
      } catch {
        return false;
      }
    }
  },

  /**
   * Return basic metadata for a path without reading its content.
   * Returns `null` when the path does not exist.
   *
   * @example
   * const stat = await mscode.fs.stat('/sdcard/project/src');
   * if (stat?.isDirectory) console.log('it is a folder');
   */
  stat: async (path: string): Promise<FileStat | null> => {
    if (!path) return null;
    if (typeof fs.stat === 'function') {
      try {
        return await fs.stat(path);
      } catch {
        return null;
      }
    }
    const clean = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
    const slashIdx = clean.lastIndexOf('/');
    const parent = slashIdx > 0 ? clean.slice(0, slashIdx) : slashIdx === 0 ? '/' : '';
    const name = slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean;

    if (parent && name) {
      try {
        const siblings = await fs.readDir(parent);
        const hit = siblings.find((e) => e.name === name || e.path === clean);
        if (hit) return hit;
      } catch {
        /* ignore */
      }
    }

    try {
      await fs.readFile(clean);
      return { name, path: clean, isDirectory: false };
    } catch {
      try {
        const entries = await fs.readDir(clean);
        if (Array.isArray(entries) && entries.length > 0) {
          return { name, path: clean, isDirectory: true };
        }
      } catch {
        /* missing */
      }
      return null;
    }
  },

  /**
   * Recursively list ALL files under a directory (no directories included).
   * Useful for walking a project tree.
   *
   * @example
   * const allTs = (await mscode.fs.walk('/sdcard/project/src'))
   *   .filter(p => p.endsWith('.ts'));
   */
  walk: async (dirPath: string): Promise<string[]> => {
    const results: string[] = [];

    const recurse = async (p: string): Promise<void> => {
      let entries: FileStat[];
      try {
        entries = await fs.readDir(p);
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.isDirectory) {
          await recurse(entry.path);
        } else {
          results.push(entry.path);
        }
      }
    };

    await recurse(dirPath);
    return results;
  },
});

export type FilesystemModule = ReturnType<typeof createFilesystemModule>;