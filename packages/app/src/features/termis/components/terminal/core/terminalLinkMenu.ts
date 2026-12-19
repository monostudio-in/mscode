// src/features/termis/components/terminal/core/terminalLinkMenu.ts
// Opens a choice menu when a web URL is clicked/tapped inside the terminal:
//   - Open in Mono Browser
//   - Open external browser

import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useMenuStore } from '@/store/menuStore';
import { useNotificationStore } from '@/store/notificationStore';
import { t } from '@/core/l10n';

/** Validate and normalize a clicked terminal link to an http(s) URL. */
export function normalizeTerminalWebUrl(raw: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export async function openUrlInExternalBrowser(rawUrl: string): Promise<boolean> {
  const safeUrl = normalizeTerminalWebUrl(rawUrl);
  if (!safeUrl) return false;

  if (Capacitor.isNativePlatform()) {
    try {
      await Browser.open({ url: safeUrl });
      return true;
    } catch {
      // Fall through to web anchor click below
    }
  }

  try {
    const a = document.createElement('a');
    a.href = safeUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } catch {
    useNotificationStore.getState().addNotification({
      type: 'error',
      title: t('Open Link Failed'),
      source: t('Terminal'),
      message: t('Could not open the link in an external browser.'),
    });
    return false;
  }
}

export function openTerminalLinkChoiceMenu(
  event: Pick<MouseEvent, 'clientX' | 'clientY' | 'preventDefault' | 'stopPropagation'> | undefined,
  uri: string,
): void {
  const safeUrl = normalizeTerminalWebUrl(uri);
  if (!safeUrl) return;

  try {
    event?.preventDefault?.();
    event?.stopPropagation?.();
  } catch {
    /* ignore */
  }

  const vw = typeof window !== 'undefined' ? window.innerWidth : 360;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 640;
  const hasCoords =
    typeof event?.clientX === 'number' &&
    typeof event?.clientY === 'number' &&
    (event.clientX > 0 || event.clientY > 0);
  const x = hasCoords ? event!.clientX : Math.round(vw / 2);
  const y = hasCoords ? event!.clientY : Math.round(vh / 2);

  useMenuStore.getState().openMenuDirect(x, y, [
    {
      id: 'term-link-open-mono',
      label: t('Open in Mono Browser'),
      icon: 'globe',
      onClick: () => {
        if (commands.hasCommand('mscode.browser.open')) {
          void commands.executeCommand('mscode.browser.open', safeUrl);
        }
      },
    },
    {
      id: 'term-link-open-external',
      label: t('Open external browser'),
      icon: 'link-external',
      onClick: () => {
        void openUrlInExternalBrowser(safeUrl);
      },
    },
  ]);
}
