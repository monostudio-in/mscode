// src/core/fileSystem/assetEncoding.ts
// Single source of truth for text vs. binary file classification, MIME types,
// icon data URI formatting, and safe archive path normalization across
// Android storage, the extension installer, icon loaders, and sandbox fetch.

const BINARY_EXTENSION_RE =
  /\.(png|jpe?g|gif|webp|ico|bmp|avif|msxt|zip|gz|7z|rar|tar|bin|pdf|woff2?|ttf|otf|eot|wasm|mp3|wav|ogg|opus|m4a|aac|flac|mp4|webm|ogv|mov|mkv|m4v|avi|wmv|3gp)$/i;

const MIME_BY_EXT: Record<string, string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  avif: 'image/avif',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  eot: 'application/vnd.ms-fontobject',
  wasm: 'application/wasm',
  json: 'application/json',
  jsonc: 'application/json',
  js: 'application/javascript',
  mjs: 'application/javascript',
  cjs: 'application/javascript',
  css: 'text/css',
  html: 'text/html',
  htm: 'text/html',
  xml: 'application/xml',
  md: 'text/markdown',
  txt: 'text/plain',
  msxt: 'application/zip',
  zip: 'application/zip',
  pdf: 'application/pdf',
};

function stripQueryAndHash(filePath: string): string {
  return filePath.split('?')[0].split('#')[0];
}

/**
 * Returns `true` when the file must be read/written as Base64 binary rather than UTF-8 text.
 * `.svg` and all code/markup/JSON/localization files are intentionally UTF-8 text (`false`).
 */
export function isBinaryFilePath(filePath: string): boolean {
  if (!filePath) return false;
  return BINARY_EXTENSION_RE.test(stripQueryAndHash(filePath));
}

/**
 * Returns an accurate MIME Content-Type for a file path.
 */
export function getMimeTypeForPath(filePath: string): string {
  const clean = stripQueryAndHash(filePath).toLowerCase();
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx === -1) return 'application/octet-stream';
  const ext = clean.slice(dotIdx + 1);
  return MIME_BY_EXT[ext] ?? (isBinaryFilePath(clean) ? 'application/octet-stream' : 'text/plain');
}

/**
 * Decodes a Base64 string into a Uint8Array safely.
 */
export function base64ToUint8Array(base64: string): Uint8Array {
  const stripped = base64.startsWith('data:') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const normalized = stripped.replace(/\s+/g, '');
  if (!normalized) return new Uint8Array(0);
  const binaryString = atob(normalized);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

/**
 * Converts a loaded icon payload (UTF-8 SVG markup or Base64 raster bytes) into a safe `data:` URI.
 */
export function toIconDataUri(iconPath: string, payload: string): string {
  if (!payload) return '';
  if (payload.startsWith('data:') || /^https?:\/\//i.test(payload)) {
    return payload;
  }

  const mime = getMimeTypeForPath(iconPath);
  if (mime === 'image/svg+xml') {
    const trimmed = payload.trim();
    if (trimmed.startsWith('<')) {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
    }
    return `data:image/svg+xml;base64,${trimmed.replace(/\s+/g, '')}`;
  }

  return `data:${mime};base64,${payload.replace(/\s+/g, '')}`;
}

/**
 * Normalizes and validates an archive entry path, blocking directory traversal (`..`),
 * null bytes, Windows drive letters, and absolute escape attempts.
 * Returns `null` if the entry should be rejected or skipped.
 */
export function normalizeArchiveRelativePath(
  rawPath: string,
  stripPrefix: string = '',
): string | null {
  if (!rawPath || rawPath.includes('\0')) return null;
  const unified = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');

  let relative = unified;
  if (stripPrefix) {
    const normPrefix = stripPrefix.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!unified.startsWith(normPrefix)) {
      return null;
    }
    relative = unified.slice(normPrefix.length);
  }

  relative = relative.replace(/^\/+/, '');
  if (!relative) return null;

  // Reject Windows drive letters (e.g. C:/foo)
  if (/^[a-zA-Z]:/.test(relative)) return null;

  const segments = relative.split('/');
  const cleanSegments: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return null;
    cleanSegments.push(seg);
  }

  if (cleanSegments.length === 0) return null;
  return cleanSegments.join('/');
}

/**
 * Validates that an extension ID is non-empty and safe to use as a storage folder name.
 */
export function isValidExtensionId(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > 128) return false;
  if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) return false;
  return /^[a-zA-Z0-9._-]+$/.test(trimmed);
}
