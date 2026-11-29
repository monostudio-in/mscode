import { normalizeDocumentSymbolHierarchy } from '../src/contrib/documentSymbols/DocumentSymbolsController';
import assert from 'node:assert/strict';
import { registerDefaultLanguages } from '../src/common/languages/defaults/registerDefaults';
import { SymbolKind } from '../src/common/languages/providers/types';
import { TextModel } from '../src/common/model/TextModel';
import { DocumentStructureService } from '../src/common/structure/StructureBuilder';
import { BreadcrumbsModel } from '../src/contrib/breadcrumbs/BreadcrumbsModel';

registerDefaultLanguages();

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    throw err;
  }
}

console.log('Running Breadcrumbs model tests...');

await test('Combines file path + symbol trail, supports filePath/symbolPath modes and Copy Breadcrumbs Path', async () => {
  const code = [
    'export class Cart {',
    '  addItem(id: string) {',
    '    const qty = 1;',
    '    return qty;',
    '  }',
    '  clear() {',
    '    return true;',
    '  }',
    '}',
  ].join('\n');
  const model = new TextModel(code, 'typescript');
  const structure = new DocumentStructureService(model);
  let pos = { lineNumber: 3, column: 6 };
  const contexts = new Map<string, boolean | string | number>();
  let revealed: string | null = null;
  let editorFocused = 0;

  const bc = new BreadcrumbsModel({
    getUri: () => 'file:///src/features/cart/Cart.ts',
    getPosition: () => pos,
    getOutline: () => structure.getOutline(),
    setContext: (k, v) => contexts.set(k, v),
    revealSymbol: (item) => { revealed = item.label; },
    focusEditor: () => { editorFocused++; },
  });

  // Default: full path + full symbol trail
  assert.deepEqual(
    bc.getItems().map((i) => i.label),
    ['src', 'features', 'cart', 'Cart.ts', 'Cart', 'addItem', 'qty'],
  );
  assert.equal(contexts.get('breadcrumbsPossible'), true);
  assert.equal(contexts.get('breadcrumbsVisible'), true);
  assert.equal(contexts.get('breadcrumbsActive'), false);
  assert.equal(bc.getCopyPath(), 'src/features/cart/Cart.ts › Cart › addItem › qty');

  // filePath: 'last', symbolPath: 'last'
  bc.updateOptions({ filePath: 'last', symbolPath: 'last' });
  assert.deepEqual(bc.getItems().map((i) => i.label), ['Cart.ts', 'qty']);

  // showConstants: false filters out const `qty`
  bc.updateOptions({ filePath: 'on', symbolPath: 'on', showConstants: false });
  assert.deepEqual(
    bc.getItems().map((i) => i.label),
    ['src', 'features', 'cart', 'Cart.ts', 'Cart', 'addItem'],
  );

  // Siblings sorted by name vs position
  bc.updateOptions({ symbolSortOrder: 'name' });
  const addItemBc = bc.getItems().find((i) => i.label === 'addItem')!;
  const siblings = await bc.getSiblings(addItemBc);
  assert.deepEqual(siblings.map((s) => s.label), ['addItem', 'clear']);

  // Focus, navigate, select, reveal, selectEditor
  bc.focus();
  assert.equal(contexts.get('breadcrumbsActive'), true);
  assert.equal(bc.getFocusedIndex(), bc.getItems().length - 1);
  assert.equal(bc.isPickerOpen(), false);

  bc.focusPrevious(true);
  assert.equal(bc.getFocusedIndex(), bc.getItems().length - 2);
  assert.equal(bc.isPickerOpen(), true);

  bc.revealFocused();
  assert.equal(revealed, 'Cart');
  assert.equal(editorFocused, 1);
  assert.equal(bc.getFocusedIndex(), -1);
  assert.equal(contexts.get('breadcrumbsActive'), false);

  // Toggle off hides breadcrumbs and clears active state
  bc.toggle();
  assert.equal(bc.getOptions().enabled, false);
  assert.equal(contexts.get('breadcrumbsVisible'), false);

  // Move cursor to clear() and toggle back on
  pos = { lineNumber: 7, column: 5 };
  bc.toggle();
  bc.refreshSymbols();
  assert.equal(bc.getItems()[bc.getItems().length - 1]?.label, 'clear');

  // External path provider overrides file segments & provides folder siblings
  bc.setPathProvider({
    getPath: () => [
      { id: 'p1', kind: 'folder', label: 'workspace', path: '/workspace', isDirectory: true },
      { id: 'p2', kind: 'file', label: 'Cart.ts', path: '/workspace/Cart.ts', isDirectory: false },
    ],
    getSiblings: () => [
      { id: 'p2', kind: 'file', label: 'Cart.ts', path: '/workspace/Cart.ts', isDirectory: false },
      { id: 'p3', kind: 'file', label: 'Checkout.ts', path: '/workspace/Checkout.ts', isDirectory: false },
    ],
  });
  const fileSiblings = await bc.getSiblings(bc.getItems()[1]!);
  assert.deepEqual(fileSiblings.map((s) => s.label), ['Cart.ts', 'Checkout.ts']);

  // Kind filter covers SymbolKind.Method
  bc.updateOptions({ showMethods: false });
  assert.equal(
    bc.getOutlineForPicker().some((s) => s.children?.some((c) => c.kind === SymbolKind.Method)),
    false,
  );
});

await test('Detects deepest enclosing HTML tag from flat LSP symbols and nested outlines', async () => {
  const flatHtmlLspSymbols = [
    {
      name: 'html',
      kind: SymbolKind.Property,
      range: { startLineNumber: 1, startColumn: 1, endLineNumber: 12, endColumn: 8 },
      selectionRange: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 7 },
    },
    {
      name: 'head',
      kind: SymbolKind.Property,
      range: { startLineNumber: 2, startColumn: 3, endLineNumber: 4, endColumn: 10 },
      selectionRange: { startLineNumber: 2, startColumn: 3, endLineNumber: 2, endColumn: 9 },
    },
    {
      name: 'title',
      kind: SymbolKind.Property,
      range: { startLineNumber: 3, startColumn: 5, endLineNumber: 3, endColumn: 25 },
      selectionRange: { startLineNumber: 3, startColumn: 5, endLineNumber: 3, endColumn: 12 },
    },
    {
      name: 'body',
      kind: SymbolKind.Property,
      range: { startLineNumber: 5, startColumn: 3, endLineNumber: 11, endColumn: 10 },
      selectionRange: { startLineNumber: 5, startColumn: 3, endLineNumber: 5, endColumn: 9 },
    },
    {
      name: 'main',
      kind: SymbolKind.Property,
      range: { startLineNumber: 6, startColumn: 5, endLineNumber: 10, endColumn: 12 },
      selectionRange: { startLineNumber: 6, startColumn: 5, endLineNumber: 6, endColumn: 11 },
    },
    {
      name: 'div.card',
      kind: SymbolKind.Property,
      range: { startLineNumber: 7, startColumn: 7, endLineNumber: 9, endColumn: 13 },
      selectionRange: { startLineNumber: 7, startColumn: 7, endLineNumber: 7, endColumn: 25 },
    },
    {
      name: 'p',
      kind: SymbolKind.Property,
      range: { startLineNumber: 8, startColumn: 9, endLineNumber: 8, endColumn: 30 },
      selectionRange: { startLineNumber: 8, startColumn: 9, endLineNumber: 8, endColumn: 12 },
    },
  ];

  // 1. Even un-nested flat siblings in BreadcrumbsModel must resolve full nested trail (not stop at `html`)
  let pos = { lineNumber: 8, column: 15 };
  const flatBc = new BreadcrumbsModel({
    getUri: () => 'file:///index.html',
    getPosition: () => pos,
    getOutline: () => flatHtmlLspSymbols,
    setContext: () => {},
  });
  assert.deepEqual(
    flatBc.getItems().map((i) => i.label),
    ['index.html', 'html', 'body', 'main', 'div.card', 'p'],
  );

  // 2. normalizeDocumentSymbolHierarchy nests flat LSP symbols cleanly into parent -> children
  const normalized = normalizeDocumentSymbolHierarchy(flatHtmlLspSymbols);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0]?.name, 'html');
  assert.deepEqual(
    normalized[0]?.children?.map((c) => c.name),
    ['head', 'body'],
  );

  const nestedBc = new BreadcrumbsModel({
    getUri: () => 'file:///index.html',
    getPosition: () => pos,
    getOutline: () => normalized,
    setContext: () => {},
  });
  assert.deepEqual(
    nestedBc.getItems().map((i) => i.label),
    ['index.html', 'html', 'body', 'main', 'div.card', 'p'],
  );

  // Cursor inside <title> in <head>
  pos = { lineNumber: 3, column: 15 };
  nestedBc.refreshSymbols();
  assert.deepEqual(
    nestedBc.getItems().map((i) => i.label),
    ['index.html', 'html', 'head', 'title'],
  );
});

console.log('All Breadcrumbs tests passed!');
