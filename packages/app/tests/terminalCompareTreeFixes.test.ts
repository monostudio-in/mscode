import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildSelectedTree,
  collectRecursiveTreePaths,
  type TreeDirEntry,
} from '../src/features/explorer/utils/explorerTreeCopy';
import {
  getLastCopiedText,
  readClipboardText as readMonoClipboardText,
  setLastCopiedText,
} from '../../mono-editor/src/platform/clipboard/clipboard';
import { readClipboardText as exportedReadClipboardText } from '../../mono-editor/src/index';

const appRoot = resolve(import.meta.dir, '..');

describe('Explorer Copy Tree (parent + folder + all nested contents)', () => {
  test('recursively collects all subfolders and files and renders parent + folder + descendants', async () => {
    const fsMap: Record<string, TreeDirEntry[]> = {
      '/ws/src/components': [
        { path: '/ws/src/components/ui', isDirectory: true },
        { path: '/ws/src/components/index.ts', isDirectory: false },
      ],
      '/ws/src/components/ui': [
        { path: '/ws/src/components/ui/Button.tsx', isDirectory: false },
        { path: '/ws/src/components/ui/icons', isDirectory: true },
      ],
      '/ws/src/components/ui/icons': [
        { path: '/ws/src/components/ui/icons/Logo.tsx', isDirectory: false },
      ],
    };

    const expanded = await collectRecursiveTreePaths(
      ['/ws/src/components'],
      { '/ws/src/components': true },
      async (dir) => fsMap[dir] ?? [],
    );

    expect(expanded.truncated).toBe(false);
    const tree = buildSelectedTree(expanded.paths, '/ws', 'MyApp', expanded.dirLookup);

    expect(tree).toBe(
      [
        'MyApp/',
        '└── src/',
        '    └── components/',
        '        ├── ui/',
        '        │   ├── icons/',
        '        │   │   └── Logo.tsx',
        '        │   └── Button.tsx',
        '        └── index.ts',
      ].join('\n'),
    );
  });

  test('uses isDirectoryFallback when folder is not yet cached in loadedDirEntries', async () => {
    const expanded = await collectRecursiveTreePaths(
      ['/ws/docs'],
      {},
      async (dir) => (dir === '/ws/docs' ? [{ path: '/ws/docs/README.md', isDirectory: false }] : []),
      { isDirectoryFallback: async (target) => target === '/ws/docs' },
    );

    const tree = buildSelectedTree(expanded.paths, '/ws', 'MyApp', expanded.dirLookup);
    expect(tree).toBe(['MyApp/', '└── docs/', '    └── README.md'].join('\n'));
  });

  test('guards against directory cycles and enforces maxEntries cap', async () => {
    const expandedCycle = await collectRecursiveTreePaths(
      ['/ws/a'],
      { '/ws/a': true },
      async (dir) => {
        if (dir === '/ws/a') return [{ path: '/ws/a', isDirectory: true }, { path: '/ws/a/file.ts', isDirectory: false }];
        return [];
      },
    );
    expect(expandedCycle.truncated).toBe(false);
    expect(expandedCycle.paths).toEqual(['/ws/a', '/ws/a/file.ts']);

    const expandedCap = await collectRecursiveTreePaths(
      ['/ws/big'],
      { '/ws/big': true },
      async () => [
        { path: '/ws/big/1.ts', isDirectory: false },
        { path: '/ws/big/2.ts', isDirectory: false },
        { path: '/ws/big/3.ts', isDirectory: false },
      ],
      { maxEntries: 3 },
    );
    expect(expandedCap.truncated).toBe(true);
    expect(expandedCap.paths.length).toBe(3);
  });
});

describe('Compare clipboard fallback & @monostudio/editor export', () => {
  test('readClipboardText is exported from @monostudio/editor and matches platform helper', () => {
    expect(exportedReadClipboardText).toBe(readMonoClipboardText);
  });

  test('falls back to in-memory copied text without throwing when navigator.clipboard rejects', async () => {
    const prevNavigator = (globalThis as { navigator?: unknown }).navigator;
    setLastCopiedText('const hello = "world";');
    expect(getLastCopiedText()).toBe('const hello = "world";');

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          readText: async () => {
            throw new DOMException('Read permission denied.', 'NotAllowedError');
          },
        },
      },
    });

    try {
      const value = await readMonoClipboardText();
      expect(value).toBe('const hello = "world";');
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: prevNavigator,
      });
    }
  });
});

describe('Compare modal layout, Explorer file menu, and Terminal link menu wiring', () => {
  test('CompareModal.css adds 4px inner padding, border-box sizing, and prevents overflow-x', () => {
    const css = readFileSync(resolve(appRoot, 'src/features/compare/CompareModal.css'), 'utf8');
    const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(cssNoComments).toContain('padding: 4px;');
    expect(cssNoComments).toContain('overflow-x: hidden;');
    expect(cssNoComments).toContain('box-sizing: border-box;');
    expect(cssNoComments).not.toContain(':hover');
  });

  test('CompareModal.tsx uses safe clipboardRead helper with Paste in Editor action', () => {
    const tsx = readFileSync(resolve(appRoot, 'src/features/compare/CompareModal.tsx'), 'utf8');
    expect(tsx).toContain("from '@/features/explorer/utils/clipboardRead'");
    expect(tsx).not.toContain('readSmartPasteClipboard');
    expect(tsx).toContain("setMode('paste')");
  });

  test('useExplorerActions.ts shows Compare option for files and calls openForFile', () => {
    const src = readFileSync(resolve(appRoot, 'src/features/explorer/hooks/useExplorerActions.ts'), 'utf8');
    expect(src).toContain("id: 'compare-file'");
    expect(src).toContain('useCompareModalStore.getState().openForFile(clickedFile.path, clickedFile.name)');
  });

  test('XtermAdapter.ts wires WebLinksAddon to openTerminalLinkChoiceMenu with both browser options', () => {
    const adapter = readFileSync(
      resolve(appRoot, 'src/features/termis/components/terminal/core/XtermAdapter.ts'),
      'utf8',
    );
    expect(adapter).toContain('openTerminalLinkChoiceMenu(event, uri)');

    const menu = readFileSync(
      resolve(appRoot, 'src/features/termis/components/terminal/core/terminalLinkMenu.ts'),
      'utf8',
    );
    expect(menu).toContain("Open in Mono Browser");
    expect(menu).toContain("Open external browser");
    expect(menu).toContain("parsed.protocol !== 'http:' && parsed.protocol !== 'https:'");
    expect(menu).not.toContain('window.open(');
  });
});
