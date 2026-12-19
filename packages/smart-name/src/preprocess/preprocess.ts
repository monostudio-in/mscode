// packages/smart-name/src/preprocess/preprocess.ts
// Normalizes EOLs, strips BOM, detects NUL bytes, classifies documentShape (wholeFence | mixed | prose),
// extracts Markdown code fences & preceding filename hints, and builds bounded samples.

import type { DocumentShape, PreprocessResult } from '../types';
import { THRESHOLDS } from '../weights';

const FENCE_OPEN_RE = /^([ \t]*)(`{3,}|~{3,})([^\n]*)$/;
const PRECEDING_FILE_HINT_RE =
  /^(?:#{1,6}\s+|\*\*\s*|__|(?:\/\/+|#|<!--+|--+)\s*|(?:file(?:path|name)?|path)\s*:\s*)?(?:`([^`\n]+)`|\*\*([^*\n]+)\*\*|([a-zA-Z0-9_.\-@[\]()/ ]+\.[a-zA-Z0-9]{1,10}))(?:\s*(?:\*\*|__|-->|\*\/))?\s*:?$/i;
const MARKDOWN_HEADING_RE = /^#{1,6}\s+\S+/m;

function parseFenceMeta(rawInfo: string): { lang: string | null; fileHint: string | null } {
  const info = rawInfo.trim();
  if (!info) return { lang: null, fileHint: null };

  const attrMatch = /\b(?:title|filename|file|path)\s*=\s*["']([^"']+)["']/i.exec(info);
  const attrHint = attrMatch?.[1]?.trim() || null;

  const colonTokenMatch = /^([a-zA-Z0-9_+#.-]+):([^\s]+)$/.exec(info.split(/\s+/)[0] || '');
  if (colonTokenMatch) {
    return {
      lang: colonTokenMatch[1]!.toLowerCase(),
      fileHint: attrHint || colonTokenMatch[2]!.trim(),
    };
  }

  const firstToken = info.split(/\s+/)[0]!.toLowerCase();
  if (/^[a-zA-Z0-9_.-]+\.[a-zA-Z0-9]{1,10}$/.test(firstToken) && !firstToken.startsWith('.')) {
    return {
      lang: firstToken.split('.').pop() || null,
      fileHint: attrHint || info.split(/\s+/)[0]!,
    };
  }

  return { lang: firstToken, fileHint: attrHint };
}

function extractPrecedingLineHint(lines: string[], fenceLineIndex: number): string | null {
  for (let i = fenceLineIndex - 1; i >= Math.max(0, fenceLineIndex - 3); i--) {
    const line = lines[i]?.trim() ?? '';
    if (!line) continue;
    const match = PRECEDING_FILE_HINT_RE.exec(line);
    const candidate = (match?.[1] || match?.[2] || match?.[3] || '').trim();
    if (
      candidate &&
      !candidate.startsWith('http://') &&
      !candidate.startsWith('https://') &&
      /\.[a-zA-Z0-9]{1,10}$/.test(candidate)
    ) {
      return candidate;
    }
    break;
  }
  return null;
}

function buildAnalysisSample(text: string): { head: string; tail: string } {
  if (text.length <= THRESHOLDS.sampleHeadBytes) {
    return { head: text, tail: text.slice(-THRESHOLDS.sampleTailBytes) };
  }
  return {
    head: text.slice(0, THRESHOLDS.sampleHeadBytes),
    tail: text.slice(-THRESHOLDS.sampleTailBytes),
  };
}

function countNonEmptyOutsideFences(
  lines: string[],
  blocks: Array<{ startIdx: number; endIdx: number }>,
): { count: number; hasHeading: boolean; hasFileHintOnlyPrefix: boolean } {
  const inFence = new Uint8Array(lines.length);
  for (const b of blocks) {
    for (let k = b.startIdx; k <= b.endIdx && k < lines.length; k++) {
      inFence[k] = 1;
    }
  }

  let count = 0;
  let hasHeading = false;
  let nonHintLines = 0;
  for (let i = 0; i < lines.length; i++) {
    if (inFence[i]) continue;
    const t = lines[i]!.trim();
    if (!t) continue;
    count += 1;
    if (MARKDOWN_HEADING_RE.test(t)) hasHeading = true;
    if (!PRECEDING_FILE_HINT_RE.test(t)) nonHintLines += 1;
  }
  return { count, hasHeading, hasFileHintOnlyPrefix: nonHintLines === 0 && count <= 2 };
}

/**
 * Preprocesses raw clipboard string cleanly for classification, structure analysis, and detection.
 */
export function preprocessClipboardText(rawText: string): PreprocessResult {
  const raw = rawText ?? '';
  const withoutBom = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw;
  const hasBinaryNull = withoutBom.includes('\u0000');
  const normalized = withoutBom.includes('\r')
    ? withoutBom.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    : withoutBom;

  let pushContent = normalized;
  let wasFenced = false;
  let documentShape: DocumentShape = 'prose';
  let fenceLangHint: string | null = null;
  let fenceFilenameHint: string | null = null;
  let filenameLineHint: string | null = null;

  // Fast path: avoid splitting multi-megabyte inputs into hundreds of thousands of lines when no fence markers exist
  const hasFenceMarker =
    normalized.includes('```') || normalized.includes('~~~');

  if (hasFenceMarker) {
    const lines = normalized.split('\n');
    const fenceBlocks: Array<{
      startIdx: number;
      endIdx: number;
      langHint: string | null;
      filenameHint: string | null;
      lineHint: string | null;
    }> = [];

    let i = 0;
    while (i < lines.length && fenceBlocks.length < 20) {
      const line = lines[i]!;
      const openMatch = FENCE_OPEN_RE.exec(line);
      if (openMatch) {
        const markerChar = openMatch[2]![0]!;
        const markerLen = openMatch[2]!.length;
        const meta = parseFenceMeta(openMatch[3] || '');
        const lineHint = extractPrecedingLineHint(lines, i);

        const closeRe = new RegExp(`^[ \\t]*${markerChar}{${markerLen},}[ \\t]*$`);
        let closeIdx = -1;
        for (let j = i + 1; j < lines.length; j++) {
          if (closeRe.test(lines[j]!)) {
            closeIdx = j;
            break;
          }
        }

        if (closeIdx > i) {
          fenceBlocks.push({
            startIdx: i,
            endIdx: closeIdx,
            langHint: meta.lang,
            filenameHint: meta.fileHint,
            lineHint,
          });
          i = closeIdx + 1;
          continue;
        }
      }
      i += 1;
    }

    if (fenceBlocks.length > 0) {
      const first = fenceBlocks[0]!;
      const outside = countNonEmptyOutsideFences(lines, fenceBlocks);
      const prefixText = lines.slice(0, first.startIdx).join('\n').trim();
      const suffixText = lines.slice(first.endIdx + 1).join('\n').trim();
      const prefixLinesCount = prefixText ? prefixText.split('\n').length : 0;

      const isMixedDoc =
        (outside.hasHeading && (outside.count >= 2 || suffixText.length > 0)) ||
        outside.count >= 3 ||
        (fenceBlocks.length > 1 && outside.count >= 2);

      if (isMixedDoc) {
        documentShape = 'mixed';
        wasFenced = false;
      } else if (
        (fenceBlocks.length === 1 && prefixLinesCount <= 3 && suffixText.length === 0) ||
        (fenceBlocks.length === 1 && outside.hasFileHintOnlyPrefix) ||
        (fenceBlocks.length === 1 && prefixLinesCount <= 2 && first.endIdx - first.startIdx >= 1)
      ) {
        documentShape = 'wholeFence';
        wasFenced = true;
        pushContent = lines.slice(first.startIdx + 1, first.endIdx).join('\n');
        fenceLangHint = first.langHint;
        fenceFilenameHint = first.filenameHint;
        filenameLineHint = first.lineHint;
      } else {
        documentShape = 'mixed';
      }
    }

    const { head, tail } = buildAnalysisSample(pushContent);
    return {
      pushContent,
      analysisSample: head,
      tailSample: tail,
      hasBinaryNull,
      wasFenced,
      documentShape,
      fenceCount: fenceBlocks.length,
      fenceLangHint,
      fenceFilenameHint,
      filenameLineHint,
    };
  }

  const { head, tail } = buildAnalysisSample(pushContent);

  return {
    pushContent,
    analysisSample: head,
    tailSample: tail,
    hasBinaryNull,
    wasFenced,
    documentShape,
    fenceCount: 0,
    fenceLangHint,
    fenceFilenameHint,
    filenameLineHint,
  };
}
