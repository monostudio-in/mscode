// src/core/utils/contentFingerprint.ts
// Minimal-RAM document baseline fingerprinting (~24 bytes per open tab).
// Computes dual 32-bit FNV-1a digests + normalized UTF-16 length in a single pass
// without duplicating or retaining full file strings in memory.

export interface ContentFingerprint {
  /** Normalized length (counting CRLF as LF so line-ending normalization requires zero allocation). */
  len: number;
  h1: number;
  h2: number;
}

const cleanFingerprintByTab = new Map<string, ContentFingerprint>();

/**
 * Compute a compact 96-bit fingerprint (normalized length + two independent 32-bit hashes)
 * in a single zero-allocation scan over `text`.
 */
export function computeContentFingerprint(text: string): ContentFingerprint {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  let len = 0;

  const n = text.length;
  for (let i = 0; i < n; i++) {
    const code = text.charCodeAt(i);
    // Normalize CRLF -> LF without allocating a new string
    if (code === 13 && i + 1 < n && text.charCodeAt(i + 1) === 10) {
      continue;
    }
    len++;

    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;

    h2 = Math.imul(h2 ^ ((code + 0x9e37) & 0xffff), 0x85ebca6b) >>> 0;
    h2 = ((h2 << 13) | (h2 >>> 19)) >>> 0;
  }

  return { len, h1, h2 };
}

export function fingerprintsEqual(a: ContentFingerprint, b: ContentFingerprint): boolean {
  return a.len === b.len && a.h1 === b.h1 && a.h2 === b.h2;
}

export function setCleanContentFingerprint(tabId: string, cleanContent: string): void {
  if (!tabId) return;
  cleanFingerprintByTab.set(tabId, computeContentFingerprint(cleanContent));
}

export function hasCleanContentFingerprint(tabId: string): boolean {
  return Boolean(tabId && cleanFingerprintByTab.has(tabId));
}

export function matchesCleanContentFingerprint(tabId: string, candidateContent: string): boolean {
  if (!tabId) return false;
  const baseline = cleanFingerprintByTab.get(tabId);
  if (!baseline) return false;
  return fingerprintsEqual(baseline, computeContentFingerprint(candidateContent));
}

export function clearCleanContentFingerprint(tabId: string): void {
  if (!tabId) return;
  cleanFingerprintByTab.delete(tabId);
}

export function migrateCleanContentFingerprint(oldTabId: string, newTabId: string): void {
  if (!oldTabId || !newTabId || oldTabId === newTabId) return;
  const fp = cleanFingerprintByTab.get(oldTabId);
  if (fp) {
    cleanFingerprintByTab.set(newTabId, fp);
    cleanFingerprintByTab.delete(oldTabId);
  }
}
