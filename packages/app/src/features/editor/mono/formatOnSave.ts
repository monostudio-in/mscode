// src/features/editor/mono/formatOnSave.ts
// Implements `editor.formatOnSave` and `editor.formatOnSaveMode` ('file' | 'modifications' | 'modificationsIfAvailable').

import { languageFeatures, type IMonoEditor, type IRange } from '@monostudio/editor';

export type FormatOnSaveMode = 'file' | 'modifications' | 'modificationsIfAvailable';

/**
 * Computes contiguous 1-based line ranges in `currentText` that differ from `baselineText`.
 * Uses prefix/suffix trimming + bounded LCS so typical source files diff in <1ms.
 */
export function computeModifiedLineRanges(baselineText: string, currentText: string): IRange[] {
  if (baselineText === currentText) return [];

  const oldLines = baselineText.replace(/\r\n/g, '\n').split('\n');
  const newLines = currentText.replace(/\r\n/g, '\n').split('\n');

  const n = oldLines.length;
  const m = newLines.length;

  // Trim matching prefix & suffix first
  let start = 0;
  while (start < n && start < m && oldLines[start] === newLines[start]) start++;

  let endOld = n - 1;
  let endNew = m - 1;
  while (endOld >= start && endNew >= start && oldLines[endOld] === newLines[endNew]) {
    endOld--;
    endNew--;
  }

  if (start > endNew) {
    // Only deletions occurred; mark the boundary line in newLines if it exists
    const lineNum = Math.max(1, Math.min(m, start + 1));
    const lineLen = (newLines[lineNum - 1] ?? '').length;
    return [
      {
        startLineNumber: lineNum,
        startColumn: 1,
        endLineNumber: lineNum,
        endColumn: lineLen + 1,
      },
    ];
  }

  const subOldLen = endOld - start + 1;
  const subNewLen = endNew - start + 1;

  // If the changed middle region is very large, return a single contiguous range covering it
  if (subOldLen * subNewLen > 250_000) {
    const startLine = start + 1;
    const endLine = endNew + 1;
    return [
      {
        startLineNumber: startLine,
        startColumn: 1,
        endLineNumber: endLine,
        endColumn: (newLines[endLine - 1] ?? '').length + 1,
      },
    ];
  }

  // Standard DP LCS over the middle slice to isolate exact modified hunks
  const cols = subNewLen + 1;
  const dp = new Int32Array((subOldLen + 1) * cols);
  for (let i = subOldLen - 1; i >= 0; i--) {
    const rowOff = i * cols;
    const nextOff = (i + 1) * cols;
    const oLine = oldLines[start + i];
    for (let j = subNewLen - 1; j >= 0; j--) {
      if (oLine === newLines[start + j]) {
        dp[rowOff + j] = dp[nextOff + j + 1] + 1;
      } else {
        const a = dp[nextOff + j];
        const b = dp[rowOff + j + 1];
        dp[rowOff + j] = a >= b ? a : b;
      }
    }
  }

  const changedNewIndices: number[] = [];
  let i = 0;
  let j = 0;
  while (i < subOldLen && j < subNewLen) {
    if (oldLines[start + i] === newLines[start + j]) {
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
      i++;
    } else {
      changedNewIndices.push(start + j);
      j++;
    }
  }
  while (j < subNewLen) {
    changedNewIndices.push(start + j);
    j++;
  }

  if (changedNewIndices.length === 0) {
    const lineNum = Math.max(1, Math.min(m, start + 1));
    return [
      {
        startLineNumber: lineNum,
        startColumn: 1,
        endLineNumber: lineNum,
        endColumn: (newLines[lineNum - 1] ?? '').length + 1,
      },
    ];
  }

  // Merge adjacent line indices into contiguous ranges
  const ranges: IRange[] = [];
  let rangeStart = changedNewIndices[0];
  let prev = changedNewIndices[0];
  for (let k = 1; k < changedNewIndices.length; k++) {
    const idx = changedNewIndices[k];
    if (idx === prev + 1) {
      prev = idx;
    } else {
      ranges.push({
        startLineNumber: rangeStart + 1,
        startColumn: 1,
        endLineNumber: prev + 1,
        endColumn: (newLines[prev] ?? '').length + 1,
      });
      rangeStart = idx;
      prev = idx;
    }
  }
  ranges.push({
    startLineNumber: rangeStart + 1,
    startColumn: 1,
    endLineNumber: prev + 1,
    endColumn: (newLines[prev] ?? '').length + 1,
  });

  return ranges;
}

/**
 * Executes `editor.formatOnSave` according to `editor.formatOnSaveMode`.
 * Safely no-ops if disabled, read-only, or no formatter is registered.
 */
export async function runFormatOnSave(
  editor: IMonoEditor,
  filePath: string,
  settings: Record<string, unknown>,
  readDiskContent?: (path: string) => Promise<string | null>,
): Promise<boolean> {
  if (settings['editor.formatOnSave'] !== true) return false;
  if (editor.getOption('readOnly')) return false;

  const rawMode = String(settings['editor.formatOnSaveMode'] ?? 'file');
  const mode: FormatOnSaveMode =
    rawMode === 'modifications' || rawMode === 'modificationsIfAvailable' ? rawMode : 'file';

  const langId = editor.getLanguageId();

  if (mode === 'file') {
    if (languageFeatures.getDocumentFormattingProviders(langId).length === 0) return false;
    await editor.executeCommand('editor.action.formatDocument');
    return true;
  }

  // 'modifications' or 'modificationsIfAvailable'
  const hasRangeProvider = languageFeatures.getDocumentRangeFormattingProviders(langId).length > 0;
  let baseline: string | null = null;
  if (readDiskContent && filePath && !filePath.startsWith('untitled')) {
    try {
      baseline = await readDiskContent(filePath);
    } catch {
      baseline = null;
    }
  }

  if (baseline === null || !hasRangeProvider) {
    if (
      mode === 'modificationsIfAvailable' &&
      languageFeatures.getDocumentFormattingProviders(langId).length > 0
    ) {
      await editor.executeCommand('editor.action.formatDocument');
      return true;
    }
    return false;
  }

  const modifiedRanges = computeModifiedLineRanges(baseline, editor.getValue());
  if (modifiedRanges.length === 0) return false;

  await editor.executeCommand('editor.action.formatSelection', modifiedRanges);
  return true;
}
