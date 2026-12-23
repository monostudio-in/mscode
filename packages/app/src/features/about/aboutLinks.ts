// src/features/about/aboutLinks.ts
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';

export const APP_INFO = {
  NAME: 'MS Code (Mono Studio)',
  DEVELOPER: 'monostudio_in',
  DESCRIPTION:
    'An Android code editor with desktop-class editing, debugging, Git, and dual terminals.',
  AGE: '2 years',
  LOCATION: 'Earth',
  TELEGRAM_URL: 'https://t.me/monostudio_in',
  WEBSITE_URL: 'https://monostudio-code.vercel.app',
  GITHUB_URL: 'https://github.com/monostudio-in',
  GITHUB_RELEASES_API: 'https://api.github.com/repos/monostudio-in/mscode/releases?per_page=20',
  CHANGELOG_STORAGE_KEY: 'mscode-last-changelog-version',
  CHANGELOG_TAB_ID: 'mscode://internal/changelog.md',
  NOTICES_TAB_ID: 'mscode://internal/third-party-notices.md',
} as const;

export async function openAboutExternalUrl(rawUrl: string): Promise<void> {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
    if (Capacitor.isNativePlatform()) {
      await Browser.open({ url: parsed.toString(), presentationStyle: 'popover' });
      return;
    }
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
    }
  } catch (err) {
    console.warn('[About] Failed to open external URL:', err);
  }
}
