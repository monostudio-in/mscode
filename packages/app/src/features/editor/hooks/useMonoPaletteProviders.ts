/**
 * Syncs the mounted MonoEditor instance to `window.__monoEditor` so all
 * unified VS Code Command Palette providers in `registerAppPaletteProviders.ts`
 * (`>`, `:`, `@`, `@:`, `#`, `%`, `/`, `edt `, etc.) always target the active editor
 * without overwriting or unregistering app-level providers when switching tabs.
 */
import { useEffect } from 'react';

export type MonoEditorPaletteHost = {
  getCommandsForPalette?: (filter?: string) => Array<{
    id: string;
    label: string;
    description?: string;
    category?: string;
    icon?: string;
    shortcut?: string;
    enabled: boolean;
  }>;
  executeCommand?: (id: string, ...args: unknown[]) => Promise<unknown>;
  getLineCount?: () => number;
  revealLine?: (line: number, column?: number) => void;
  setPosition?: (positionOrLine: number | { lineNumber: number; column: number }, column?: number) => void;
  focus?: () => void;
  revealFind?: () => void;
  revealReplace?: () => void;
};

export function useMonoPaletteProviders(editor: MonoEditorPaletteHost | null | undefined) {
  useEffect(() => {
    if (!editor) return;
    (window as any).__monoEditor = editor;
    return () => {
      if ((window as any).__monoEditor === editor) {
        (window as any).__monoEditor = null;
      }
    };
  }, [editor]);
}
