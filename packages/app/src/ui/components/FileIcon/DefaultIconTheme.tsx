// src/ui/components/FileIcon/DefaultIconTheme.tsx
// Renders File & Folder icons from TTF/WOFF font themes (built-in & extensions),
// image/SVG-based extension themes via ms-storage:// or local/HTTP URLs,
// AND embedded extension icons extracted directly from `.msxt` extension packages.

import React, { useState, useEffect } from 'react';
import { fileIconRegistry } from '@/core/extensionAPI/registry/FileIconRegistry';
import { setiFileIconTheme } from '@/core/theme/fileIcons/setiThemeData';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useThemeStore } from '@/core/theme/store/themeStore';
import { fs } from '@/core/fileSystem';
import { isMsxtFile, useMsxtIcon } from '@/features/extensions/services/msxtIconService';
import './FileIconTheme.css';

// Seed default TTF/WOFF theme immediately before first render
if (fileIconRegistry.getVersion() === 0) {
  fileIconRegistry.loadIconTheme(setiFileIconTheme);
}

const iconCache = new Map<string, string>();

function isFilesystemAssetPath(path: string): boolean {
  return (
    path.startsWith('ms-storage://') ||
    path.startsWith('file://') ||
    path.startsWith('/storage/') ||
    path.startsWith('/data/') ||
    path.startsWith('/sdcard/')
  );
}

function guessImageMime(path: string): string {
  const clean = path.split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.svg')) return 'image/svg+xml';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.gif')) return 'image/gif';
  if (clean.endsWith('.ico')) return 'image/x-icon';
  return 'image/png';
}

function toAssetDataUri(path: string, content: string): string {
  if (content.startsWith('data:')) return content;
  const mime = guessImageMime(path);
  if (mime === 'image/svg+xml') {
    const trimmed = content.trim();
    if (trimmed.startsWith('<')) {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
    }
    return `data:image/svg+xml;base64,${trimmed}`;
  }
  return `data:${mime};base64,${content}`;
}

export interface FileIconProps {
  /** Name of the target file or folder including extension (e.g., `'package.json'`, `'index.ts'`). */
  name: string;
  /** Flag forcing the layout resolver to search within the folder taxonomy instead of flat files. */
  isDir: boolean;
  /** Optional state indicator to alternate between `'open'` and `'closed'` folder glyph graphics. */
  isOpen?: boolean;
  /** Optional full file path (used to resolve embedded icons inside `.msxt` extension archives). */
  filePath?: string;
  /** Optional visual scale multiplier (e.g. `1.4` for 140% folder icons). Defaults to `1`. */
  scale?: number;
}

function scaleCssSize(baseSize: string | undefined, scale: number): string {
  const raw = (baseSize || '16px').trim();
  if (scale === 1) return raw;
  const unitMatch = raw.match(/^(-?\d+(?:\.\d+)?)(px|%|em|rem)$/i);
  if (unitMatch) {
    return `${Number((parseFloat(unitMatch[1]!) * scale).toFixed(2))}${unitMatch[2]}`;
  }
  return `calc(${raw} * ${scale})`;
}

export const FileIcon: React.FC<FileIconProps> = ({ name, isDir, isOpen, filePath, scale = 1 }) => {
  // Re-render when setting, color theme (for light/dark iconPath), or registry changes
  useSettingsStore((s) => s.settings['workbench.iconTheme']);
  useThemeStore((s) => s.activeThemeId);
  const [, setRegVersion] = useState(() => fileIconRegistry.getVersion());

  useEffect(() => {
    return fileIconRegistry.subscribe(() => {
      setRegVersion(fileIconRegistry.getVersion());
    });
  }, []);

  // Resolve embedded manifest icon for `.msxt` extension packages
  const msxtIconSrc = useMsxtIcon(filePath, !isDir && isMsxtFile(name));

  const icon = fileIconRegistry.getFileIcon(name, isDir, isOpen);
  const imagePath = icon.type === 'image' ? icon.value : '';
  const [imgSrc, setImgSrc] = useState<string | null>(() => {
    if (!imagePath) return null;
    if (isFilesystemAssetPath(imagePath)) {
      return iconCache.get(imagePath) ?? null;
    }
    return imagePath;
  });

  useEffect(() => {
    let isMounted = true;

    if (!imagePath) {
      setImgSrc(null);
      return;
    }

    if (isFilesystemAssetPath(imagePath)) {
      if (iconCache.has(imagePath)) {
        setImgSrc(iconCache.get(imagePath)!);
        return;
      }

      const fsPath = imagePath.startsWith('file://') ? imagePath.replace(/^file:\/\//, '') : imagePath;
      fs.readFile(fsPath)
        .then((content) => {
          if (!isMounted) return;
          const dataUri = toAssetDataUri(imagePath, content);
          iconCache.set(imagePath, dataUri);
          setImgSrc(dataUri);
        })
        .catch((err) => {
          console.error(`[FileIcon] Failed to load extension icon asset: ${imagePath}`, err);
        });
    } else {
      setImgSrc(imagePath);
    }

    return () => {
      isMounted = false;
    };
  }, [imagePath]);

  const boxSize = scale === 1 ? 16 : Number((16 * scale).toFixed(2));

  // 0. Embedded `.msxt` package icon (from manifest.json/manifest.jsonc inside the archive)
  if (msxtIconSrc) {
    return (
      <img
        src={msxtIconSrc}
        alt={name}
        draggable={false}
        className="ms-file-icon-img ms-msxt-icon"
        style={{
          width: boxSize,
          height: boxSize,
          objectFit: 'contain',
          borderRadius: 3,
          flexShrink: 0,
          display: 'inline-block',
        }}
      />
    );
  }

  // 1. TTF / WOFF Font Glyph Renderer (default for built-in themes + font extensions)
  if (icon.type === 'font') {
    return (
      <span
        className="ms-file-icon-glyph"
        aria-hidden="true"
        style={{
          fontFamily: icon.fontFamily,
          color: icon.color || 'inherit',
          fontSize: scaleCssSize(icon.fontSize, scale),
          fontWeight: icon.fontWeight || 'normal',
          fontStyle: icon.fontStyle || 'normal',
          ...(scale !== 1 ? { width: `${boxSize}px`, height: `${boxSize}px` } : {}),
        }}
      >
        {icon.character}
      </span>
    );
  }

  // 2. Inline SVG Renderer (SVG-based extension file icon themes)
  if (icon.type === 'svg') {
    const svgDataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(icon.value.trim())}`;
    return (
      <img
        src={svgDataUri}
        alt={name}
        draggable={false}
        className="ms-file-icon-img"
        style={{ width: boxSize, height: boxSize, objectFit: 'contain', flexShrink: 0, display: 'inline-block' }}
      />
    );
  }

  // 3. Image Renderer (SVG/PNG/WebP extension file icon themes)
  if (icon.type === 'image') {
    if (!imgSrc) {
      const fallbackClass = isDir
        ? isOpen
          ? 'ms-icon-default-folder-open'
          : 'ms-icon-default-folder'
        : 'ms-icon-default-file';
      return <div className={`ms-file-icon ${fallbackClass}`} style={{ width: boxSize, height: boxSize }} />;
    }

    return (
      <img
        src={imgSrc}
        alt={name}
        draggable={false}
        className="ms-file-icon-img"
        style={{ width: boxSize, height: boxSize, objectFit: 'contain', flexShrink: 0, display: 'inline-block' }}
      />
    );
  }

  // 4. CSS class fallback
  return <div className={`ms-file-icon ${icon.value}`} style={{ width: boxSize, height: boxSize }} />;
};