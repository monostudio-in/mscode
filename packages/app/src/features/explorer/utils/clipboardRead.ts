// src/features/explorer/utils/clipboardRead.ts
// Platform clipboard text reader (Capacitor Clipboard on native Android + browser/fallback mirror).
// Kept outside smartPaste/ so smartPaste/* stays 100% pure TypeScript.

import { Capacitor } from '@capacitor/core';
import { readClipboardText as readMonoClipboardText } from '@monostudio/editor';

export async function readClipboardText(): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { Clipboard } = await import('@capacitor/clipboard');
      const res = await Clipboard.read();
      if (typeof res?.value === 'string' && res.value.length > 0) {
        return res.value;
      }
    } catch {
      // Fall back to web / editor mirror below
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      const text = await navigator.clipboard.readText();
      if (text) return text;
    } catch {
      // Permission denied inside Android WebView / restricted iframe — fall through gracefully
    }
  }

  try {
    return await readMonoClipboardText();
  } catch {
    return '';
  }
}
