// src/core/extensionAPI/modules/secretsModule.ts
// Scoped per-extension secret storage persisted cleanly without logging values.

import { msEvents } from '@/core/extensionAPI/events/EventManager';

export interface SecretStorageChangeEvent {
  key: string;
}

const STORAGE_PREFIX = 'ms-ext-secrets:';
const SECRET_SALT = 'mono-studio-secret-v1';

function encodeSecret(value: string): string {
  try {
    const bytes = new TextEncoder().encode(value);
    const keyBytes = new TextEncoder().encode(SECRET_SALT);
    const xored = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
      xored[i] = bytes[i]! ^ keyBytes[i % keyBytes.length]!;
    }
    let bin = '';
    xored.forEach((b) => {
      bin += String.fromCharCode(b);
    });
    return btoa(bin);
  } catch {
    return value;
  }
}

function decodeSecret(encoded: string): string {
  try {
    const bin = atob(encoded);
    const bytes = new Uint8Array(bin.length);
    const keyBytes = new TextEncoder().encode(SECRET_SALT);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i) ^ keyBytes[i % keyBytes.length]!;
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return encoded;
  }
}

function readBucket(extId: string): Record<string, string> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${extId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

function writeBucket(extId: string, bucket: Record<string, string>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${extId}`, JSON.stringify(bucket));
  } catch {
    /* ignore quota errors */
  }
}

export const createSecretsModule = (extId: string) => ({
  get: async (key: string): Promise<string | undefined> => {
    const bucket = readBucket(extId);
    const raw = bucket[key];
    return typeof raw === 'string' ? decodeSecret(raw) : undefined;
  },

  store: async (key: string, value: string): Promise<void> => {
    const bucket = readBucket(extId);
    bucket[key] = encodeSecret(String(value));
    writeBucket(extId, bucket);
    msEvents.emit(`onDidChangeSecrets:${extId}`, { key } satisfies SecretStorageChangeEvent);
  },

  delete: async (key: string): Promise<void> => {
    const bucket = readBucket(extId);
    if (key in bucket) {
      delete bucket[key];
      writeBucket(extId, bucket);
      msEvents.emit(`onDidChangeSecrets:${extId}`, { key } satisfies SecretStorageChangeEvent);
    }
  },

  onDidChange: (handler: (e: SecretStorageChangeEvent) => void) => ({
    dispose: msEvents.on(`onDidChangeSecrets:${extId}`, handler),
  }),
});

export type SecretsModule = ReturnType<typeof createSecretsModule>;
