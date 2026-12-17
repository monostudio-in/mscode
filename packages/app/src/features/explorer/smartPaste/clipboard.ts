// src/features/explorer/smartPaste/clipboard.ts
// Pure Web / injected clipboard abstraction without framework or native imports.

export type ClipboardReaderFn = () => Promise<string>;

let customReader: ClipboardReaderFn | null = null;

export function registerSmartPasteClipboardReader(reader: ClipboardReaderFn | null): void {
  customReader = reader;
}

export async function readSmartPasteClipboard(): Promise<string> {
  if (customReader) {
    return await customReader();
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    return await navigator.clipboard.readText();
  }
  throw new Error('Clipboard read API is unavailable');
}
