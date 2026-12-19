// packages/smart-name/src/sanitize/sanitize.ts
// Sanitizes candidate filenames and relative workspace paths safely.

import { THRESHOLDS } from '../weights';

const ILLEGAL_FILENAME_CHARS_RE = /[:*?"<>|]/g;
const WINDOWS_RESERVED_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

function replaceControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    out += code <= 31 ? '_' : input[i];
  }
  return out;
}

/**
 * Clamps a filename at a word boundary (`-`, `_`, space) while preserving its extension.
 */
export function clampAtWordBoundary(name: string, maxLen: number): string {
  if (name.length <= maxLen) return name;
  const dot = name.lastIndexOf('.');
  const hasExt = dot > 0 && dot < name.length - 1 && name.length - dot <= 12;
  const ext = hasExt ? name.slice(dot) : '';
  const stem = hasExt ? name.slice(0, dot) : name;
  const budget = Math.max(8, maxLen - ext.length);
  if (stem.length <= budget) return `${stem}${ext}`;

  const sliced = stem.slice(0, budget);
  const sepIdx = Math.max(sliced.lastIndexOf('-'), sliced.lastIndexOf('_'), sliced.lastIndexOf(' '));
  const cleanStem = sepIdx >= Math.floor(budget * 0.4) ? sliced.slice(0, sepIdx) : sliced;
  return `${cleanStem.replace(/[-_\s.]+$/, '')}${ext}`;
}

function clampSegmentLength(segment: string, maxLen: number): string {
  if (segment.length <= maxLen) return segment;
  return clampAtWordBoundary(segment, maxLen);
}

function sanitizeSegment(rawSegment: string): string {
  let seg = rawSegment.trim();
  if (!seg || seg === '.' || seg === '..') return '';

  // Remove trailing spaces or dots (keep leading dots for `.gitignore`, `.env`, etc.)
  const leadingDotsMatch = /^\.+/.exec(seg);
  const leadingDots = leadingDotsMatch ? leadingDotsMatch[0] : '';
  const body = seg.slice(leadingDots.length).replace(/[\s.]+$/, '');
  seg = `${leadingDots}${body}`;
  if (!seg || seg === '.' || seg === '..') return '';

  seg = replaceControlChars(seg).replace(ILLEGAL_FILENAME_CHARS_RE, '_');

  // Guard Windows reserved device names (`con.txt` -> `_con.txt`, `NUL` -> `_NUL`)
  const dotIdx = seg.indexOf('.');
  const stem = dotIdx > 0 ? seg.slice(0, dotIdx) : seg;
  if (WINDOWS_RESERVED_RE.test(stem)) {
    seg = `_${seg}`;
  }

  return clampSegmentLength(seg, THRESHOLDS.maxSegmentLength);
}

/**
 * Sanitizes a relative file path or filename, removing traversal (`..`),
 * Windows drive roots (`C:\`), leading slashes, illegal characters, and reserved names.
 */
export function sanitizeFileName(raw: string): string {
  if (!raw) return '';
  let cleaned = raw.trim().replace(/\\/g, '/');
  cleaned = cleaned.replace(/^[a-zA-Z]:\/?/, '');
  cleaned = cleaned.replace(/^\/+/, '');

  const safeSegments = cleaned
    .split('/')
    .map(sanitizeSegment)
    .filter((s) => s.length > 0);

  return safeSegments.join('/');
}
