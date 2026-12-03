// src/features/extensions/services/msxtIconService.ts
// Reads embedded extension icons from `.msxt` archive packages via manifest.json(c)
// and provides a shared install helper with notification feedback for Explorer & File Picker.

import { useEffect, useState } from 'react';
import { Filesystem } from '@capacitor/filesystem';
import JSZip from 'jszip';
import { fs } from '@/core/fileSystem';
import { getLocale, t } from '@/core/l10n';
import { parseJSONC } from '@/utils/jsoncUtils';
import { useExtensionStore } from '../store/extensionStore';
import { useNotificationStore } from '@/store/notificationStore';
import { loadNlsChain, resolveManifestNls, resolveNlsString } from './extensionNls';

const MAX_CACHE_ENTRIES = 256;
const iconCache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

export function isMsxtFile(nameOrPath?: string): boolean {
  return Boolean(nameOrPath && nameOrPath.toLowerCase().endsWith('.msxt'));
}

export function invalidateMsxtIconCache(filePath?: string): void {
  if (filePath) {
    iconCache.delete(filePath);
    inflight.delete(filePath);
  } else {
    iconCache.clear();
    inflight.clear();
  }
}

function setBoundedCache(key: string, value: string | null): void {
  if (iconCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = iconCache.keys().next().value;
    if (oldestKey !== undefined) iconCache.delete(oldestKey);
  }
  iconCache.set(key, value);
}

function findManifestEntry(zip: JSZip): { entry: JSZip.JSZipObject; stripPrefix: string } | null {
  const direct = zip.file('manifest.jsonc') || zip.file('manifest.json');
  if (direct) return { entry: direct, stripPrefix: '' };

  for (const [relPath, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const normalized = relPath.replace(/^\/+/, '');
    const parts = normalized.split('/');
    if (parts.length === 2 && (parts[1] === 'manifest.jsonc' || parts[1] === 'manifest.json')) {
      return { entry, stripPrefix: `${parts[0]}/` };
    }
  }
  return null;
}

function findZipEntry(zip: JSZip, targetPath: string): JSZip.JSZipObject | null {
  const clean = targetPath.replace(/^\/+/, '').replace(/^\.\//, '');
  const exact = zip.file(clean);
  if (exact && !exact.dir) return exact;

  const lowerTarget = clean.toLowerCase();
  for (const [rawPath, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const norm = rawPath.replace(/^\/+/, '').toLowerCase();
    if (norm === lowerTarget) return entry;
  }
  return null;
}

function guessIconMime(path: string): string {
  const clean = path.split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.svg')) return 'image/svg+xml';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.gif')) return 'image/gif';
  if (clean.endsWith('.ico')) return 'image/x-icon';
  return 'image/png';
}

function resolveManifestIconField(rawIcon: unknown): string | null {
  if (typeof rawIcon === 'string' && rawIcon.trim()) {
    return rawIcon.trim();
  }
  if (rawIcon && typeof rawIcon === 'object') {
    const obj = rawIcon as { light?: string; dark?: string; default?: string };
    const isLight =
      typeof document !== 'undefined' &&
      (document.documentElement.getAttribute('data-theme') === 'light' ||
        document.documentElement.classList.contains('ms-theme-light'));
    const picked = isLight
      ? obj.light || obj.dark || obj.default
      : obj.dark || obj.light || obj.default;
    if (typeof picked === 'string' && picked.trim()) {
      return picked.trim();
    }
  }
  return null;
}

async function readMsxtZip(filePath: string): Promise<JSZip | null> {
  let rawData: string | Blob | null = null;
  try {
    const fileResult = await Filesystem.readFile({ path: filePath });
    rawData = fileResult.data;
  } catch {
    try {
      rawData = await fs.readFile(filePath);
    } catch {
      return null;
    }
  }

  if (!rawData) return null;

  if (typeof rawData === 'string') {
    const stripped = rawData.startsWith('data:')
      ? rawData.slice(rawData.indexOf(',') + 1)
      : rawData;
    try {
      return await JSZip.loadAsync(stripped, { base64: true });
    } catch {
      try {
        return await JSZip.loadAsync(rawData);
      } catch {
        return null;
      }
    }
  }

  try {
    return await JSZip.loadAsync(rawData);
  } catch {
    return null;
  }
}

/**
 * Inspects a `.msxt` package, reads its `manifest.json(c)`, locates the declared `icon`
 * file inside the archive, and returns a display-ready `data:` URI (or `null` if unavailable).
 */
export async function loadMsxtIcon(filePath: string): Promise<string | null> {
  if (!isMsxtFile(filePath)) return null;
  if (iconCache.has(filePath)) {
    return iconCache.get(filePath) ?? null;
  }

  const existing = inflight.get(filePath);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    try {
      const zip = await readMsxtZip(filePath);
      if (!zip) {
        setBoundedCache(filePath, null);
        return null;
      }

      const found = findManifestEntry(zip);
      if (!found) {
        setBoundedCache(filePath, null);
        return null;
      }

      const manifestStr = await found.entry.async('string');
      const rawManifest = parseJSONC(manifestStr) as Record<string, unknown> | null;
      const chain = await loadNlsChain(async (fileName) => {
        const clean = fileName.replace(/^\.\//, '').replace(/^\/+/, '');
        const full = found.stripPrefix ? `${found.stripPrefix}${clean}` : clean;
        const entry = findZipEntry(zip, full) || findZipEntry(zip, clean);
        if (!entry) return null;
        try {
          const text = await entry.async('string');
          const parsed = parseJSONC(text);
          return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
        } catch {
          return null;
        }
      }, getLocale());
      const manifest = rawManifest ? resolveManifestNls(rawManifest, chain) : null;
      const rawIcon = resolveManifestIconField(manifest?.icon);
      const iconRel = rawIcon
        ? resolveNlsString(rawIcon, chain.defaultNls, chain.baseNls, chain.exactNls)
        : null;
      if (!iconRel) {
        setBoundedCache(filePath, null);
        return null;
      }

      // Direct HTTP/Data URL declared in manifest.icon
      if (
        iconRel.startsWith('data:') ||
        iconRel.startsWith('http://') ||
        iconRel.startsWith('https://')
      ) {
        setBoundedCache(filePath, iconRel);
        return iconRel;
      }

      const cleanRel = iconRel.replace(/^\.\//, '').replace(/^\/+/, '');
      const fullEntryPath = found.stripPrefix ? `${found.stripPrefix}${cleanRel}` : cleanRel;
      const iconEntry = findZipEntry(zip, fullEntryPath) || findZipEntry(zip, cleanRel);
      if (!iconEntry) {
        setBoundedCache(filePath, null);
        return null;
      }

      const mime = guessIconMime(cleanRel);
      let dataUri: string;
      if (mime === 'image/svg+xml') {
        const svgText = await iconEntry.async('string');
        dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText.trim())}`;
      } else {
        const b64 = await iconEntry.async('base64');
        dataUri = `data:${mime};base64,${b64}`;
      }

      setBoundedCache(filePath, dataUri);
      return dataUri;
    } catch {
      setBoundedCache(filePath, null);
      return null;
    } finally {
      inflight.delete(filePath);
    }
  })();

  inflight.set(filePath, task);
  return task;
}

/**
 * React hook returning the resolved `data:` URI icon embedded inside a `.msxt` archive.
 * Returns `null` immediately for non-`.msxt` files with zero overhead.
 */
export function useMsxtIcon(filePath?: string, enabled = true): string | null {
  const shouldLoad = Boolean(enabled && filePath && isMsxtFile(filePath));
  const [src, setSrc] = useState<string | null>(() => {
    if (!shouldLoad || !filePath) return null;
    return iconCache.get(filePath) ?? null;
  });

  useEffect(() => {
    if (!shouldLoad || !filePath) {
      setSrc(null);
      return;
    }

    if (iconCache.has(filePath)) {
      setSrc(iconCache.get(filePath) ?? null);
      return;
    }

    let alive = true;
    void loadMsxtIcon(filePath).then((resolved) => {
      if (alive) setSrc(resolved);
    });

    return () => {
      alive = false;
    };
  }, [filePath, shouldLoad]);

  return src;
}

/**
 * Installs a `.msxt` extension package with clear progress & completion notifications.
 * Shared across Explorer and File Picker context menus.
 */
export async function installMsxtExtensionWithFeedback(
  filePath: string,
  fileName?: string,
): Promise<boolean> {
  const displayName = fileName || filePath.split('/').pop() || 'extension.msxt';
  const notif = useNotificationStore.getState();
  const notifId = `msxt_install_${Date.now()}`;

  notif.addNotification({
    id: notifId,
    type: 'loading',
    title: t('Installing Extension…'),
    message: displayName,
    source: t('Extensions'),
  });

  try {
    await useExtensionStore.getState().installLocalExtension(filePath);
    const err = useExtensionStore.getState().error;
    if (err) {
      notif.updateNotification(notifId, {
        type: 'error',
        title: t('Extension Installation Failed'),
        message: err,
      });
      return false;
    }

    notif.updateNotification(notifId, {
      type: 'success',
      title: t('Extension Installed'),
      message: t('{0} has been installed and activated.', displayName),
    });
    setTimeout(() => notif.dismissToast(notifId), 4000);
    return true;
  } catch (e: any) {
    notif.updateNotification(notifId, {
      type: 'error',
      title: t('Extension Installation Failed'),
      message: e?.message || t('Could not install {0}.', displayName),
    });
    return false;
  }
}
