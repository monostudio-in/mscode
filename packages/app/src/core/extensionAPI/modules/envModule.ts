// src/core/extensionAPI/modules/envModule.ts
// Safe external browser opening (Custom Tab on native Android/iOS, new tab on web)
// plus Custom Tab dismissal notifications for extension OAuth flows.

import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { uriHandlerRegistry } from '../registry/uriHandlerRegistry';

function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return true;
    if (parsed.protocol === 'exp:' || parsed.protocol === 'exps:') return true;
    if (parsed.protocol === 'intent:' && rawUrl.includes('package=host.exp.exponent')) return true;
    return false;
  } catch {
    return false;
  }
}

export const createEnvModule = (_extId: string) => ({
  /**
   * Opens an http(s) URL in an external browser (Chrome Custom Tab on Android).
   */
  openExternal: async (url: string): Promise<boolean> => {
    if (!url || !isAllowedExternalUrl(url)) return false;
    try {
      if (Capacitor.isNativePlatform()) {
        await Browser.open({ url, presentationStyle: 'popover' });
        return true;
      }
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        const win = window.open(url, '_blank', 'noopener,noreferrer');
        return Boolean(win);
      }
      return false;
    } catch (err) {
      console.error('[env.openExternal] Failed to open URL:', err);
      return false;
    }
  },

  /**
   * Fires when the external browser / Custom Tab is dismissed by the user.
   */
  onDidFinishExternalBrowser: (handler: () => void) => uriHandlerRegistry.onBrowserFinished(handler),
});

export type EnvModule = ReturnType<typeof createEnvModule>;
