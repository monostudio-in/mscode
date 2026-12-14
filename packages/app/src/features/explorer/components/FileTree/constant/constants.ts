// src/features/explorer/components/FileTree/constant/constants.ts
export const ROW_HEIGHT = 38;
export const DEFAULT_EXPLORER_FOLDER_ICON_SIZE = 120;
export const DEFAULT_EXPLORER_FILE_ICON_SIZE = 100;
export const DEFAULT_EXPLORER_FONT_SIZE = 14.3;
export const DEFAULT_EXPLORER_PADDING_Y = 8;
export const DEFAULT_EXPLORER_INDENT = 22;

export interface ExplorerMetrics {
  folderIconSize: number;
  folderScale: number;
  fileIconSize: number;
  fileScale: number;
  fontSize: number;
  rowPaddingY: number;
  rowHeight: number;
  indent: number;
  indentMargin: number;
  indentPadding: number;
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function resolveExplorerMetrics(settings: Record<string, any> | undefined): ExplorerMetrics {
  const s = settings ?? {};
  const folderIconSize = clampNumber(
    s['workbench.explorer.folderIconSize'],
    DEFAULT_EXPLORER_FOLDER_ICON_SIZE,
    80,
    220,
  );
  const fileIconSize = clampNumber(
    s['workbench.explorer.fileIconSize'],
    DEFAULT_EXPLORER_FILE_ICON_SIZE,
    60,
    220,
  );
  const fontSize = clampNumber(
    s['workbench.explorer.fontSize'],
    DEFAULT_EXPLORER_FONT_SIZE,
    10,
    24,
  );
  const rowPaddingY = clampNumber(
    s['workbench.explorer.rowPaddingY'],
    DEFAULT_EXPLORER_PADDING_Y,
    2,
    20,
  );
  const baseRowHeight = clampNumber(
    s['workbench.explorer.rowHeight'],
    ROW_HEIGHT,
    24,
    64,
  );
  const indent = clampNumber(
    s['workbench.explorer.indent'],
    DEFAULT_EXPLORER_INDENT,
    8,
    48,
  );

  const rowHeight = Math.max(baseRowHeight, Math.ceil(fontSize * 1.35) + rowPaddingY * 2);
  const indentMargin = Math.round(indent * 0.636);
  const indentPadding = Math.max(2, indent - indentMargin);

  return {
    folderIconSize,
    folderScale: folderIconSize / 100,
    fileIconSize,
    fileScale: fileIconSize / 100,
    fontSize,
    rowPaddingY,
    rowHeight,
    indent,
    indentMargin,
    indentPadding,
  };
}