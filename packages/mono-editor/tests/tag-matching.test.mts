import { describe, expect, test } from 'bun:test';
import { TextModel } from '../src/common/model/TextModel';
import { findMatchingTag } from '../src/common/editOperations/tagMatch';

describe('Tag Matching Highlight (findMatchingTag)', () => {
  test('matches opening and closing HTML tags symmetrically', () => {
    const html = [
      '<section class="wrap">',
      '  <div class="inner">',
      '    <span>hello</span>',
      '  </div>',
      '</section>',
    ].join('\n');
    const model = new TextModel(html, 'html');

    // Cursor inside opening `<div` (line 2, col 5)
    const fromOpen = findMatchingTag(model, { lineNumber: 2, column: 5 }, undefined, 600, 'html');
    expect(fromOpen).not.toBeNull();
    expect(fromOpen?.open).toEqual({ lineNumber: 2, column: 4, length: 3 });
    expect(fromOpen?.close).toEqual({ lineNumber: 4, column: 5, length: 3 });

    // Cursor inside closing `</div>` (line 4, col 6)
    const fromClose = findMatchingTag(model, { lineNumber: 4, column: 6 }, undefined, 600, 'html');
    expect(fromClose).toEqual(fromOpen);
  });

  test('skips nested tags of the same name accurately', () => {
    const html = '<div>\n  <div>nested</div>\n</div>';
    const model = new TextModel(html, 'html');

    const outer = findMatchingTag(model, { lineNumber: 1, column: 3 }, undefined, 600, 'html');
    expect(outer?.open.lineNumber).toBe(1);
    expect(outer?.close.lineNumber).toBe(3);

    const inner = findMatchingTag(model, { lineNumber: 2, column: 5 }, undefined, 600, 'html');
    expect(inner?.open).toEqual({ lineNumber: 2, column: 4, length: 3 });
    expect(inner?.close).toEqual({ lineNumber: 2, column: 16, length: 3 });
  });

  test('ignores void tags and self-closing tags', () => {
    const html = '<div>\n  <img src="a.png">\n  <br />\n  <CustomCard />\n</div>';
    const model = new TextModel(html, 'html');

    expect(findMatchingTag(model, { lineNumber: 2, column: 5 }, undefined, 600, 'html')).toBeNull();
    expect(findMatchingTag(model, { lineNumber: 3, column: 4 }, undefined, 600, 'html')).toBeNull();
    expect(findMatchingTag(model, { lineNumber: 4, column: 6 }, undefined, 600, 'html')).toBeNull();

    const outer = findMatchingTag(model, { lineNumber: 1, column: 3 }, undefined, 600, 'html');
    expect(outer?.close.lineNumber).toBe(5);
  });

  test('ignores tags inside comments and strings', () => {
    const html = '<div>\n  <!-- <div>commented</div> -->\n  <span title="<div>">ok</span>\n</div>';
    const model = new TextModel(html, 'html');

    const outer = findMatchingTag(model, { lineNumber: 1, column: 3 }, undefined, 600, 'html');
    expect(outer?.close.lineNumber).toBe(4);
    expect(findMatchingTag(model, { lineNumber: 2, column: 10 }, undefined, 600, 'html')).toBeNull();
  });

  test('supports JSX/TSX components and fragments while ignoring TS generics', () => {
    const tsx = [
      'const items: Array<number> = [];',
      'export function App() {',
      '  return (',
      '    <>',
      '      <Card title="hi">',
      '        <span>text</span>',
      '      </Card>',
      '    </>',
      '  );',
      '}',
    ].join('\n');
    const model = new TextModel(tsx, 'typescriptreact');

    // Fragment <> ... </>
    const frag = findMatchingTag(
      model,
      { lineNumber: 4, column: 5 },
      undefined,
      600,
      'typescriptreact',
    );
    expect(frag?.open.lineNumber).toBe(4);
    expect(frag?.close.lineNumber).toBe(8);

    // <Card> ... </Card>
    const card = findMatchingTag(
      model,
      { lineNumber: 5, column: 8 },
      undefined,
      600,
      'typescriptreact',
    );
    expect(card?.open.lineNumber).toBe(5);
    expect(card?.close.lineNumber).toBe(7);

    // Generic Array<number> must not match as tag
    const gen = findMatchingTag(
      model,
      { lineNumber: 1, column: 20 },
      undefined,
      600,
      'typescriptreact',
    );
    expect(gen).toBeNull();
  });

  test('supports Vue SFC template tags', () => {
    const vue = '<template>\n  <MyComp>\n    <p>hi</p>\n  </MyComp>\n</template>';
    const model = new TextModel(vue, 'vue');

    const comp = findMatchingTag(model, { lineNumber: 2, column: 5 }, undefined, 600, 'vue');
    expect(comp?.open.lineNumber).toBe(2);
    expect(comp?.close.lineNumber).toBe(4);
  });
});
