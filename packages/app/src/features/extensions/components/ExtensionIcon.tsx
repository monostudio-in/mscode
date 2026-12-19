// src/features/extensions/components/ExtensionIcon.tsx

import React, { useState, useEffect } from 'react';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { fs } from '@/core/fileSystem';
import { isBinaryFilePath, toIconDataUri } from '@/core/fileSystem/assetEncoding';
import { isBuiltinStoreDir, loadBuiltinIcon } from '../builtin/builtinExtensions';

interface ExtensionIconProps {
  icon?: string | { light?: string; dark?: string; default?: string };
  storeDir: string;
  name: string;
  iconColor?: string;
  iconLetter?: string;
  size?: number;
  className?: string;
}

function resolveIconSpec(icon?: ExtensionIconProps['icon']): string | undefined {
  if (!icon) return undefined;
  if (typeof icon === 'string') return icon.trim() || undefined;
  const isLight =
    typeof document !== 'undefined' &&
    (document.documentElement.getAttribute('data-theme') === 'light' ||
      document.documentElement.classList.contains('ms-theme-light'));
  const chosen = isLight
    ? icon.light || icon.dark || icon.default
    : icon.dark || icon.light || icon.default;
  return chosen?.trim() || undefined;
}

/**
 * Visual asset component supporting HTTP/data URIs, built-in icons, UTF-8 vector SVGs,
 * and Base64 raster icons across both Capacitor Android and Web runtimes.
 */
export const ExtensionIcon: React.FC<ExtensionIconProps> = ({
  icon,
  storeDir,
  name,
  iconColor,
  iconLetter,
  size = 42,
  className = '',
}) => {
  const resolvedIcon = resolveIconSpec(icon);
  const letterContent = iconLetter || (name?.charAt(0) || 'E').toUpperCase();
  const isDirectUrl = resolvedIcon ? /^(https?:|data:|blob:)/i.test(resolvedIcon) : false;

  const [imgSrc, setImgSrc] = useState<string | undefined>(isDirectUrl ? resolvedIcon : undefined);
  const [imgError, setImgError] = useState<boolean>(false);

  useEffect(() => {
    let isMounted = true;
    setImgError(false);

    if (!resolvedIcon) {
      setImgSrc(undefined);
      return;
    }

    if (isDirectUrl) {
      setImgSrc(resolvedIcon);
      return;
    }

    if (isBuiltinStoreDir(storeDir)) {
      const builtinUrl = loadBuiltinIcon(storeDir);
      if (builtinUrl) {
        setImgSrc(builtinUrl);
        return;
      }
    }

    const loadLocalIcon = async () => {
      try {
        if (isMounted) {
          setImgSrc(undefined);
        }
        const cleanIconPath = resolvedIcon.replace(/^\.\//, '').replace(/^\/+/, '');
        const binary = isBinaryFilePath(cleanIconPath);
        let payload = '';

        // Prefer Capacitor Filesystem directly on native Android with aligned encoding;
        // fall back cleanly to unified `fs.readFile` for web/virtual storage.
        try {
          if (storeDir.startsWith('/') || storeDir.startsWith('file://')) {
            const result = await Filesystem.readFile({
              path: `${storeDir}/${cleanIconPath}`,
              ...(binary ? {} : { encoding: Encoding.UTF8 }),
            });
            payload = (result.data as string) ?? '';
          } else {
            const cleanStoreDir = storeDir.replace(/^ms-storage:\/\/\/?/, '');
            const result = await Filesystem.readFile({
              path: `${cleanStoreDir}/${cleanIconPath}`,
              directory: Directory.Data,
              ...(binary ? {} : { encoding: Encoding.UTF8 }),
            });
            payload = (result.data as string) ?? '';
          }
        } catch {
          const targetPath =
            storeDir.startsWith('/') || storeDir.startsWith('file://')
              ? `${storeDir}/${cleanIconPath}`
              : `ms-storage://${storeDir.replace(/^ms-storage:\/\/\/?/, '')}/${cleanIconPath}`;
          payload = await fs.readFile(targetPath);
        }

        if (isMounted && payload) {
          setImgSrc(toIconDataUri(cleanIconPath, payload));
        } else if (isMounted) {
          setImgError(true);
        }
      } catch (err) {
        console.error(`[ExtensionIcon] Failed to load icon from ${storeDir}`, err);
        if (isMounted) setImgError(true);
      }
    };

    void loadLocalIcon();

    return () => {
      isMounted = false;
    };
  }, [resolvedIcon, storeDir, isDirectUrl]);

  const fallbackStyle: React.CSSProperties = {
    backgroundColor: iconColor || 'var(--ms-activity-hover)',
    width: `${size}px`,
    height: `${size}px`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: `${size * 0.55}px`,
    borderRadius: '8px',
    color: '#fff',
    fontWeight: 'bold',
    flexShrink: 0,
  };

  if (resolvedIcon && !imgError) {
    return (
      <>
        <img
          src={imgSrc}
          alt={name}
          className={className}
          style={{
            width: `${size}px`,
            height: `${size}px`,
            borderRadius: '8px',
            objectFit: 'contain',
            flexShrink: 0,
            display: imgSrc ? 'block' : 'none',
          }}
          onError={() => setImgError(true)}
        />
        {!imgSrc && (
          <div className={className} style={fallbackStyle} aria-hidden>
            {letterContent}
          </div>
        )}
      </>
    );
  }

  return (
    <div className={className} style={fallbackStyle} aria-hidden>
      {letterContent}
    </div>
  );
};