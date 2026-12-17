// src/features/explorer/utils/clipboardRead.ts
// Platform clipboard text reader (Capacitor Clipboard on native Android + browser fallback).
// Kept outside smartPaste/ so smartPaste/* stays 100% pure TypeScript.

import { Capacitor } from '@capacitor/core';

export async function readClipboardText(): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { Clipboard } = await import('@capacitor/clipboard');
      const res = await Clipboard.read();
      if (typeof res?.value === 'string') {
        return res.value;
      }
    } catch {
      // Fall back to navigator.clipboard below
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    return await navigator.clipboard.readText();
  }

  throw new Error('Clipboard read API is unavailable');
}
