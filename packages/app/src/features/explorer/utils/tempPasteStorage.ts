// src/features/explorer/utils/tempPasteStorage.ts
// Manages short-lived temporary storage of pasted clipboard content on disk
// (Capacitor Directory.Cache on native/web + memory safety net for tests/sandboxes).

import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

export interface TempPasteFileHandle {
  id: string;
  relativePath: string;
  writtenToDisk: boolean;
}

const TEMP_PASTE_DIR = 'mscode-paste-tmp';
const memoryTempStore = new Map<string, string>();

let counter = 0;

function createTempId(): string {
  counter += 1;
  return `paste_${Date.now()}_${counter}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Temporarily stores pasted content in a cache temp file so filename
 * extraction and optional push-on-create can read from it safely without
 * polluting the workspace until confirmation.
 */
export async function writeTempPasteFile(content: string): Promise<TempPasteFileHandle> {
  const id = createTempId();
  const relativePath = `${TEMP_PASTE_DIR}/${id}.tmp`;
  memoryTempStore.set(id, content);

  let writtenToDisk = false;
  try {
    await Filesystem.writeFile({
      path: relativePath,
      data: content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      recursive: true,
    });
    writtenToDisk = true;
  } catch {
    // Web/headless environments without Capacitor IndexedDB/disk bridge use memoryTempStore safely
    writtenToDisk = false;
  }

  return { id, relativePath, writtenToDisk };
}

/**
 * Reads back temporarily stored pasted content from disk cache (or memory fallback).
 */
export async function readTempPasteFile(handle: TempPasteFileHandle | null | undefined): Promise<string> {
  if (!handle) return '';
  if (handle.writtenToDisk) {
    try {
      const res = await Filesystem.readFile({
        path: handle.relativePath,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      if (typeof res.data === 'string') {
        return res.data;
      }
    } catch {
      // Fall through to memory cache
    }
  }
  return memoryTempStore.get(handle.id) ?? '';
}

/**
 * Deletes a temporary pasted content file from disk cache and memory.
 */
export async function deleteTempPasteFile(handle: TempPasteFileHandle | null | undefined): Promise<void> {
  if (!handle) return;
  memoryTempStore.delete(handle.id);
  if (!handle.writtenToDisk) return;
  try {
    await Filesystem.deleteFile({
      path: handle.relativePath,
      directory: Directory.Cache,
    });
  } catch {
    // Ignore already-deleted or unreachable cache entries
  }
}
