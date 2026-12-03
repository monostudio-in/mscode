import { computeDiff, type ILineChange } from './myersDiff';

export type DiffHunkKind = 'added' | 'modified' | 'deleted';

export interface IGutterDiffHunk {
  readonly index: number;
  readonly kind: DiffHunkKind;
  readonly originalStartLineNumber: number;
  readonly originalEndLineNumber: number;
  readonly modifiedStartLineNumber: number;
  readonly modifiedEndLineNumber: number;
  /** 1-based anchor line in the modified buffer where the indicator/widget anchors. */
  readonly anchorLineNumber: number;
  /** For pure deletions, whether the indicator sits at the top edge (line 1) or bottom edge of anchorLineNumber. */
  readonly deleteEdge?: 'top' | 'bottom';
  readonly originalLines: readonly string[];
  readonly modifiedLines: readonly string[];
}

export function normalizeGitRelPath(cwd: string, filePath: string): string {
  const normCwd = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  const normFile = filePath.replace(/\\/g, '/');
  if (normFile.startsWith(normCwd + '/')) return normFile.slice(normCwd.length + 1);
  if (normFile === normCwd) return '.';
  return normFile.replace(/^\/+/, '');
}

/**
 * Computes normalized line changes between `originalText` and `modifiedText`
 * mapped to 1-based buffer line numbers and hunk metadata.
 */
export function computeGutterDiffHunks(
  originalText: string,
  modifiedText: string,
): IGutterDiffHunk[] {
  if (originalText === modifiedText) return [];
  const origNorm = originalText.replace(/\r\n/g, '\n');
  const modNorm = modifiedText.replace(/\r\n/g, '\n');
  const origLines = origNorm.split('\n');
  const modLines = modNorm.split('\n');

  const diff = computeDiff(origNorm, modNorm, {
    ignoreTrimWhitespace: false,
    computeCharChanges: false,
  });

  return diff.changes.map((c, idx) => {
    const hasOrig = c.originalEndLineNumber > 0;
    const hasMod = c.modifiedEndLineNumber > 0;
    const kind: DiffHunkKind =
      hasOrig && hasMod ? 'modified' : hasMod ? 'added' : 'deleted';

    const originalLines = hasOrig
      ? origLines.slice(c.originalStartLineNumber - 1, c.originalEndLineNumber)
      : [];
    const modifiedLines = hasMod
      ? modLines.slice(c.modifiedStartLineNumber - 1, c.modifiedEndLineNumber)
      : [];

    const maxModLine = Math.max(1, modLines.length);
    const anchorLineNumber =
      kind === 'deleted'
        ? Math.min(maxModLine, Math.max(1, c.modifiedStartLineNumber))
        : Math.min(maxModLine, Math.max(1, c.modifiedStartLineNumber));

    return {
      index: idx,
      kind,
      originalStartLineNumber: c.originalStartLineNumber,
      originalEndLineNumber: c.originalEndLineNumber,
      modifiedStartLineNumber: c.modifiedStartLineNumber,
      modifiedEndLineNumber: c.modifiedEndLineNumber,
      anchorLineNumber,
      ...(kind === 'deleted'
        ? { deleteEdge: c.modifiedStartLineNumber <= 0 ? 'top' : 'bottom' }
        : {}),
      originalLines,
      modifiedLines,
    };
  });
}

function splitGitFileLines(text: string): { lines: string[]; endsWithNewline: boolean } {
  const norm = text.replace(/\r\n/g, '\n');
  if (norm === '') return { lines: [], endsWithNewline: false };
  const endsWithNewline = norm.endsWith('\n');
  const trimmed = endsWithNewline ? norm.slice(0, -1) : norm;
  return {
    lines: trimmed.split('\n'),
    endsWithNewline,
  };
}

function formatHunkRange(start1Based: number, count: number): string {
  if (count === 0) return `${start1Based},0`;
  if (count === 1) return `${start1Based}`;
  return `${start1Based},${count}`;
}

/**
 * Generates a standard context unified diff patch (`git apply` compatible)
 * transforming `originalText` into `targetText` for `relPath`.
 */
export function buildUnifiedPatch(
  relPath: string,
  originalText: string,
  targetText: string,
  contextLines = 3,
): string {
  const safeRel = relPath.replace(/^\/+/, '');
  const a = splitGitFileLines(originalText);
  const b = splitGitFileLines(targetText);
  if (
    a.lines.length === b.lines.length &&
    a.endsWithNewline === b.endsWithNewline &&
    a.lines.every((l, i) => l === b.lines[i])
  ) {
    return '';
  }

  const diff = computeDiff(a.lines.join('\n'), b.lines.join('\n'), {
    ignoreTrimWhitespace: false,
    computeCharChanges: false,
  });

  // Convert split('', '\n') empty artifact carefully
  const changes: ILineChange[] = diff.changes.filter((c) => {
    if (a.lines.length === 0 && b.lines.length > 0 && c.originalStartLineNumber === 1 && c.originalEndLineNumber === 1) {
      return true;
    }
    return true;
  });

  if (a.lines.length === 0 && b.lines.length > 0) {
    const body = b.lines.map((l) => `+${l}`);
    if (!b.endsWithNewline) body.push('\\ No newline at end of file');
    return [
      `diff --git a/${safeRel} b/${safeRel}`,
      `--- a/${safeRel}`,
      `+++ b/${safeRel}`,
      `@@ -0,0 +1,${b.lines.length} @@`,
      ...body,
      '',
    ].join('\n');
  }

  if (b.lines.length === 0 && a.lines.length > 0) {
    const body = a.lines.map((l) => `-${l}`);
    if (!a.endsWithNewline) body.push('\\ No newline at end of file');
    return [
      `diff --git a/${safeRel} b/${safeRel}`,
      `--- a/${safeRel}`,
      `+++ b/${safeRel}`,
      `@@ -1,${a.lines.length} +0,0 @@`,
      ...body,
      '',
    ].join('\n');
  }

  if (changes.length === 0) {
    // Only trailing newline differs
    const lastIdx = a.lines.length - 1;
    const ctxStart = Math.max(0, lastIdx - Math.max(0, contextLines - 1));
    const hunkBody: string[] = [];
    for (let k = ctxStart; k < lastIdx; k++) hunkBody.push(` ${a.lines[k]!}`);
    hunkBody.push(`-${a.lines[lastIdx]!}`);
    if (!a.endsWithNewline) hunkBody.push('\\ No newline at end of file');
    hunkBody.push(`+${b.lines[lastIdx]!}`);
    if (!b.endsWithNewline) hunkBody.push('\\ No newline at end of file');
    const count = a.lines.length - ctxStart;
    return [
      `diff --git a/${safeRel} b/${safeRel}`,
      `--- a/${safeRel}`,
      `+++ b/${safeRel}`,
      `@@ -${formatHunkRange(ctxStart + 1, count)} +${formatHunkRange(ctxStart + 1, count)} @@`,
      ...hunkBody,
      '',
    ].join('\n');
  }

  // Group nearby changes whose context overlaps
  const groups: ILineChange[][] = [];
  for (const ch of changes) {
    const chOrigStart = ch.originalEndLineNumber > 0 ? ch.originalStartLineNumber : ch.originalStartLineNumber + 1;
    const prevGroup = groups[groups.length - 1];
    if (!prevGroup) {
      groups.push([ch]);
      continue;
    }
    const prevLast = prevGroup[prevGroup.length - 1]!;
    const prevOrigEnd = prevLast.originalEndLineNumber > 0 ? prevLast.originalEndLineNumber : prevLast.originalStartLineNumber;
    if (chOrigStart - prevOrigEnd - 1 <= contextLines * 2) {
      prevGroup.push(ch);
    } else {
      groups.push([ch]);
    }
  }

  const out: string[] = [
    `diff --git a/${safeRel} b/${safeRel}`,
    `--- a/${safeRel}`,
    `+++ b/${safeRel}`,
  ];

  for (const group of groups) {
    const first = group[0]!;
    const last = group[group.length - 1]!;

    const firstOrig0 = first.originalEndLineNumber > 0 ? first.originalStartLineNumber - 1 : first.originalStartLineNumber;
    const lastOrig0 = last.originalEndLineNumber > 0 ? last.originalEndLineNumber : last.originalStartLineNumber;

    const firstMod0 = first.modifiedEndLineNumber > 0 ? first.modifiedStartLineNumber - 1 : first.modifiedStartLineNumber;
    const lastMod0 = last.modifiedEndLineNumber > 0 ? last.modifiedEndLineNumber : last.modifiedStartLineNumber;

    const winOrigStart = Math.max(0, firstOrig0 - contextLines);
    const winOrigEnd = Math.min(a.lines.length, lastOrig0 + contextLines);
    const winModStart = Math.max(0, firstMod0 - contextLines);
    const winModEnd = Math.min(b.lines.length, lastMod0 + contextLines);

    const linesBody: string[] = [];
    let curA = winOrigStart;
    let origCount = 0;
    let modCount = 0;

    for (const ch of group) {
      const chOrigStart0 = ch.originalEndLineNumber > 0 ? ch.originalStartLineNumber - 1 : ch.originalStartLineNumber;
      const chOrigEnd0 = ch.originalEndLineNumber > 0 ? ch.originalEndLineNumber : ch.originalStartLineNumber;
      const chModStart0 = ch.modifiedEndLineNumber > 0 ? ch.modifiedStartLineNumber - 1 : ch.modifiedStartLineNumber;
      const chModEnd0 = ch.modifiedEndLineNumber > 0 ? ch.modifiedEndLineNumber : ch.modifiedStartLineNumber;

      while (curA < chOrigStart0) {
        linesBody.push(` ${a.lines[curA]!}`);
        origCount++;
        modCount++;
        curA++;
      }
      for (let i = chOrigStart0; i < chOrigEnd0; i++) {
        linesBody.push(`-${a.lines[i]!}`);
        origCount++;
        if (i === a.lines.length - 1 && !a.endsWithNewline) {
          linesBody.push('\\ No newline at end of file');
        }
      }
      for (let j = chModStart0; j < chModEnd0; j++) {
        linesBody.push(`+${b.lines[j]!}`);
        modCount++;
        if (j === b.lines.length - 1 && !b.endsWithNewline) {
          linesBody.push('\\ No newline at end of file');
        }
      }
      curA = chOrigEnd0;
    }

    while (curA < winOrigEnd) {
      linesBody.push(` ${a.lines[curA]!}`);
      origCount++;
      modCount++;
      if (curA === a.lines.length - 1) {
        if (!a.endsWithNewline && b.endsWithNewline) {
          // Last line equal in text but newline changed
          linesBody.pop();
          linesBody.push(`-${a.lines[curA]!}`);
          linesBody.push('\\ No newline at end of file');
          linesBody.push(`+${b.lines[winModEnd - 1]!}`);
        } else if (a.endsWithNewline && !b.endsWithNewline) {
          linesBody.pop();
          linesBody.push(`-${a.lines[curA]!}`);
          linesBody.push(`+${b.lines[winModEnd - 1]!}`);
          linesBody.push('\\ No newline at end of file');
        }
      }
      curA++;
    }

    const headerOrigStart = origCount === 0 ? Math.min(winOrigStart, a.lines.length) : winOrigStart + 1;
    const headerModStart = modCount === 0 ? Math.min(winModStart, b.lines.length) : winModStart + 1;
    out.push(
      `@@ -${formatHunkRange(headerOrigStart, origCount)} +${formatHunkRange(headerModStart, modCount)} @@`,
      ...linesBody,
    );
  }

  return out.join('\n') + '\n';
}

/**
 * Produces a unified patch that applies ONLY the given `hunk` from `modifiedText` onto `originalText`.
 */
export function buildHunkPatch(
  relPath: string,
  originalText: string,
  modifiedText: string,
  hunk: IGutterDiffHunk,
): string {
  const origLines = originalText.replace(/\r\n/g, '\n').split('\n');
  const modLines = modifiedText.replace(/\r\n/g, '\n').split('\n');

  const removeStart =
    hunk.originalEndLineNumber > 0
      ? hunk.originalStartLineNumber - 1
      : hunk.originalStartLineNumber;
  const removeCount =
    hunk.originalEndLineNumber > 0
      ? hunk.originalEndLineNumber - hunk.originalStartLineNumber + 1
      : 0;
  const insertSlice =
    hunk.modifiedEndLineNumber > 0
      ? modLines.slice(hunk.modifiedStartLineNumber - 1, hunk.modifiedEndLineNumber)
      : [];

  const targetLines = origLines.slice();
  targetLines.splice(removeStart, removeCount, ...insertSlice);
  return buildUnifiedPatch(relPath, originalText, targetLines.join('\n'));
}

/**
 * Produces a unified patch applying ONLY hunks / lines intersecting the provided
 * 1-based line ranges in `modifiedText` (and optional `originalText` line ranges for pure deletions).
 */
export function buildSelectedLinesPatch(
  relPath: string,
  originalText: string,
  modifiedText: string,
  selectedModifiedRange: { startLineNumber: number; endLineNumber: number } | null,
  selectedOriginalRange: { startLineNumber: number; endLineNumber: number } | null = null,
): string {
  const origLines = originalText.replace(/\r\n/g, '\n').split('\n');
  const modLines = modifiedText.replace(/\r\n/g, '\n').split('\n');
  const hunks = computeGutterDiffHunks(originalText, modifiedText);
  if (hunks.length === 0) return '';

  // Apply selected changes from bottom to top so earlier line indices remain stable.
  const targetLines = origLines.slice();
  let appliedAny = false;

  for (let i = hunks.length - 1; i >= 0; i--) {
    const h = hunks[i]!;
    const modOverlap =
      selectedModifiedRange &&
      h.modifiedEndLineNumber > 0 &&
      h.modifiedEndLineNumber >= selectedModifiedRange.startLineNumber &&
      h.modifiedStartLineNumber <= selectedModifiedRange.endLineNumber;
    const origOverlap =
      selectedOriginalRange &&
      h.originalEndLineNumber > 0 &&
      h.originalEndLineNumber >= selectedOriginalRange.startLineNumber &&
      h.originalStartLineNumber <= selectedOriginalRange.endLineNumber;

    if (!modOverlap && !origOverlap) continue;
    appliedAny = true;

    const fullModSelected =
      !h.modifiedEndLineNumber ||
      (selectedModifiedRange &&
        selectedModifiedRange.startLineNumber <= h.modifiedStartLineNumber &&
        selectedModifiedRange.endLineNumber >= h.modifiedEndLineNumber);
    const fullOrigSelected =
      !h.originalEndLineNumber ||
      (selectedOriginalRange &&
        selectedOriginalRange.startLineNumber <= h.originalStartLineNumber &&
        selectedOriginalRange.endLineNumber >= h.originalEndLineNumber) ||
      Boolean(fullModSelected);

    const removeStart =
      h.originalEndLineNumber > 0
        ? h.originalStartLineNumber - 1
        : h.originalStartLineNumber;
    const totalOrigLen =
      h.originalEndLineNumber > 0
        ? h.originalEndLineNumber - h.originalStartLineNumber + 1
        : 0;

    if (fullOrigSelected && fullModSelected) {
      const insertSlice =
        h.modifiedEndLineNumber > 0
          ? modLines.slice(h.modifiedStartLineNumber - 1, h.modifiedEndLineNumber)
          : [];
      targetLines.splice(removeStart, totalOrigLen, ...insertSlice);
    } else {
      // Partial selection within hunk: keep unselected original lines, swap only selected portion
      const selModLines: string[] = [];
      if (h.modifiedEndLineNumber > 0) {
        const s = selectedModifiedRange
          ? Math.max(h.modifiedStartLineNumber, selectedModifiedRange.startLineNumber)
          : h.modifiedStartLineNumber;
        const e = selectedModifiedRange
          ? Math.min(h.modifiedEndLineNumber, selectedModifiedRange.endLineNumber)
          : h.modifiedEndLineNumber;
        if (s <= e) selModLines.push(...modLines.slice(s - 1, e));
      }

      if (h.kind === 'added') {
        targetLines.splice(removeStart, 0, ...selModLines);
      } else if (h.kind === 'deleted' && selectedOriginalRange) {
        const os = Math.max(h.originalStartLineNumber, selectedOriginalRange.startLineNumber);
        const oe = Math.min(h.originalEndLineNumber, selectedOriginalRange.endLineNumber);
        if (os <= oe) targetLines.splice(os - 1, oe - os + 1);
      } else {
        // Modified hunk partial selection: replace proportional / selected slice
        const keepOrig: string[] = [];
        for (let ln = h.originalStartLineNumber; ln <= h.originalEndLineNumber; ln++) {
          const offset = ln - h.originalStartLineNumber;
          const modPeer = h.modifiedStartLineNumber + offset;
          const inOrig =
            selectedOriginalRange &&
            ln >= selectedOriginalRange.startLineNumber &&
            ln <= selectedOriginalRange.endLineNumber;
          const inMod =
            selectedModifiedRange &&
            modPeer <= h.modifiedEndLineNumber &&
            modPeer >= selectedModifiedRange.startLineNumber &&
            modPeer <= selectedModifiedRange.endLineNumber;
          if (inOrig || inMod) {
            if (modPeer <= h.modifiedEndLineNumber && modPeer >= 1) {
              keepOrig.push(modLines[modPeer - 1]!);
            }
          } else {
            keepOrig.push(origLines[ln - 1]!);
          }
        }
        // Append extra newly added modified lines inside selection beyond original length
        if (selectedModifiedRange && h.modifiedEndLineNumber - h.modifiedStartLineNumber + 1 > totalOrigLen) {
          const extraStart = h.modifiedStartLineNumber + totalOrigLen;
          for (let ln = Math.max(extraStart, selectedModifiedRange.startLineNumber); ln <= Math.min(h.modifiedEndLineNumber, selectedModifiedRange.endLineNumber); ln++) {
            keepOrig.push(modLines[ln - 1]!);
          }
        }
        targetLines.splice(removeStart, totalOrigLen, ...keepOrig);
      }
    }
  }

  if (!appliedAny) return '';
  return buildUnifiedPatch(relPath, originalText, targetLines.join('\n'));
}
