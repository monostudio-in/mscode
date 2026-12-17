// src/features/explorer/smartPaste/preprocess.ts
// Normalizes EOLs, strips BOM, detects NUL bytes, extracts Markdown code fences & preceding filename hints,
// and prepares bounded analysis samples without altering full push content length limits.

import type { PreprocessResult } from './types';
import { THRESHOLDS } from './weights';

const FENCE_OPEN_RE = /^([ \t]*)(`{3,}|~{3,})([^\n]*)$/;
const PRECEDING_FILE_HINT_RE =
  /^(?:#{1,6}\s+|\*\*\s*|__|(?:\/\/+|#|<!--+|--+)\s*|(?:file(?:path|name)?|path)\s*:\s*)?(?:`([^`\n]+)`|\*\*([^*\n]+)\*\*|([a-zA-Z0-9_.\-@[\]()/ ]+\.[a-zA-Z0-9]{1,10}))(?:\s*(?:\*\*|__|-->|\*\/))?\s*:?$/i;

function parseFenceMeta(rawInfo: string): { lang: string | null; fileHint: string | null } {
  const info = rawInfo.trim();
  if (!info) return { lang: null, fileHint: null };

  // Pattern 1: title="src/foo.ts" or filename="foo.ts" or path="foo.ts"
  const attrMatch = /\b(?:title|filename|file|path)\s*=\s*["']([^"']+)["']/i.exec(info);
  const attrHint = attrMatch?.[1]?.trim() || null;

  // Pattern 2: `ts:src/foo.ts` or `dart:lib/main.dart`
  const colonTokenMatch = /^([a-zA-Z0-9_+#.-]+):([^\s]+)$/.exec(info.split(/\s+/)[0] || '');
  if (colonTokenMatch) {
    return {
      lang: colonTokenMatch[1]!.toLowerCase(),
      fileHint: attrHint || colonTokenMatch[2]!.trim(),
    };
  }

  const firstToken = info.split(/\s+/)[0]!.toLowerCase();
  // Sometimes AI outputs ```main.dart directly as fence info
  if (/^[a-zA-Z0-9_.-]+\.[a-zA-Z0-9]{1,10}$/.test(firstToken) && !firstToken.startsWith('.')) {
    return {
      lang: firstToken.split('.').pop() || null,
      fileHint: attrHint || info.split(/\s+/)[0]!,
    };
  }

  return {
    lang: firstToken,
    fileHint: attrHint,
  };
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

/**
 * Preprocesses raw clipboard string cleanly for classification and detection.
 */
export function preprocessClipboardText(rawText: string): PreprocessResult {
  const withoutBom = (rawText ?? '').replace(/^\uFEFF/, '');
  const hasBinaryNull = withoutBom.includes('\u0000');
  const normalized = withoutBom.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Scan fences line-by-line (linear scan, O(n) lines, zero backtracking risk)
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

  let pushContent = normalized;
  let wasFenced = false;
  let fenceLangHint: string | null = null;
  let fenceFilenameHint: string | null = null;
  let filenameLineHint: string | null = null;

  if (fenceBlocks.length > 0) {
    const first = fenceBlocks[0]!;
    // Treat as fenced AI copy if the fence wraps essentially the whole clipboard or is accompanied only by heading/prose lines before it
    const prefixText = lines.slice(0, first.startIdx).join('\n').trim();
    const suffixText = lines.slice(first.endIdx + 1).join('\n').trim();
    const prefixLinesCount = prefixText ? prefixText.split('\n').length : 0;

    if (
      fenceBlocks.length === 1 && prefixLinesCount <= 3 && suffixText.length === 0 ||
      fenceBlocks.length > 1 ||
      (prefixLinesCount <= 2 && first.endIdx - first.startIdx >= 1)
    ) {
      wasFenced = true;
      pushContent = lines.slice(first.startIdx + 1, first.endIdx).join('\n');
      fenceLangHint = first.langHint;
      fenceFilenameHint = first.filenameHint;
      filenameLineHint = first.lineHint;
    }
  }

  const { head, tail } = buildAnalysisSample(pushContent);

  return {
    pushContent,
    analysisSample: head,
    tailSample: tail,
    hasBinaryNull,
    wasFenced,
    fenceCount: fenceBlocks.length,
    fenceLangHint,
    fenceFilenameHint,
    filenameLineHint,
  };
}
