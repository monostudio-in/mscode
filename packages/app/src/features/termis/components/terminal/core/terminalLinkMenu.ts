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
import { getZoomedViewportSize } from '@/core/display/dpiScale';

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

let pendingClickCleanup: (() => void) | null = null;

/**
 * xterm's WebLinksAddon activates links inside `mouseup`, right before the
 * browser emits the trailing `click` for the same tap/click. Without
 * swallowing that single trailing click, ancestor handlers such as
 * MainLayout's `onClick={closeMenu}` immediately close the menu we just opened.
 */
function swallowTrailingClick(): void {
  if (typeof document === 'undefined') return;
  pendingClickCleanup?.();

  let timer: ReturnType<typeof setTimeout> | null = null;
  const cleanup = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    document.removeEventListener('click', onClick, true);
    if (pendingClickCleanup === cleanup) {
      pendingClickCleanup = null;
    }
  };
  const onClick = (e: MouseEvent) => {
    const target = e.target;
    if (target instanceof Element && target.closest('.ms-context-menu-shell')) {
      cleanup();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
    cleanup();
  };

  pendingClickCleanup = cleanup;
  document.addEventListener('click', onClick, true);
  timer = setTimeout(cleanup, 250);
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

  swallowTrailingClick();

  const { width: vw, height: vh } = typeof window !== 'undefined'
    ? getZoomedViewportSize()
    : { width: 360, height: 640 };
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
