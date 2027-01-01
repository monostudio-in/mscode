import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMarkdownBlocks,
  parseMarkdownInlines,
  parseMarkdownLiveLines,
} from '../../mono-editor/src/preview/markdownParser.ts';
import {
  extractStyleBlocks,
  hasVisibleHtmlContent,
  parseSafeHtmlFragment,
  sanitizeInlineStyle,
  scopeCssBlock,
} from '../../mono-editor/src/preview/htmlSanitizer.ts';

test('parses HTML heading, div, table, comment, and style blocks in blocks & live parsers', () => {
  const md = [
    '<style>',
    'h1 { color: red; }',
    '',
    '.card { padding: 12px; }',
    '</style>',
    '',
    '<h1 align="center">Hello HTML</h1>',
    '',
    '<!-- hidden comment -->',
    '',
    '<div class="card">',
    '  <p>Inside <b>bold</b></p>',
    '  <div>Nested</div>',
    '</div>',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks.length, 4);
  assert.equal(blocks[0]?.type, 'htmlBlock');
  assert.equal(blocks[0]?.startLine, 1);
  assert.equal(blocks[0]?.endLine, 5);
  assert.equal(blocks[1]?.type, 'htmlBlock');
  assert.equal(blocks[1]?.html, '<h1 align="center">Hello HTML</h1>');
  assert.equal(blocks[2]?.type, 'htmlBlock');
  assert.equal(blocks[2]?.html, '<!-- hidden comment -->');
  assert.equal(blocks[3]?.type, 'htmlBlock');
  assert.equal(blocks[3]?.startLine, 11);
  assert.equal(blocks[3]?.endLine, 14);

  const live = parseMarkdownLiveLines(md);
  const liveBlocks = live.filter((item) => item.kind === 'block');
  assert.equal(liveBlocks.length, 4);
  assert.equal(liveBlocks[0]?.startLine, 1);
  assert.equal(liveBlocks[0]?.endLine, 5);
  assert.equal(liveBlocks[3]?.startLine, 11);
  assert.equal(liveBlocks[3]?.endLine, 14);
});

test('keeps HTML and <style> inside fenced code blocks and inline backticks untouched', () => {
  const md = [
    '```html',
    '<h1>Literal code</h1>',
    '<style>body { color: red; }</style>',
    '```',
    '',
    'Use `<h1>` or `<style>` as text.',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0]?.type, 'code');
  assert.equal(blocks[0]?.language, 'html');
  assert.equal(blocks[1]?.type, 'paragraph');
  if (blocks[1]?.type === 'paragraph') {
    const codeNodes = blocks[1].inlines.filter((n) => n.type === 'code');
    assert.deepEqual(
      codeNodes.map((n) => n.value),
      ['<h1>', '<style>'],
    );
  }
});

test('parses inline HTML tags with attributes and strips inline comments', () => {
  const inlines = parseMarkdownInlines(
    'Hello <!-- skip --><span style="color: #09f">blue</span> <u>under</u> <small>note</small>',
  );
  const htmlNodes = inlines.filter((n) => n.type === 'html');
  assert.equal(htmlNodes.length, 3);
  assert.equal(htmlNodes[0]?.html, '<span style="color: #09f">blue</span>');
  assert.equal(htmlNodes[1]?.html, '<u>under</u>');
  assert.equal(htmlNodes[2]?.html, '<small>note</small>');
  assert.equal(
    inlines.some((n) => n.type === 'text' && n.value.includes('skip')),
    false,
  );
});

test('sanitizes dangerous tags, event handlers, and unsafe URLs', () => {
  const nodes = parseSafeHtmlFragment(
    [
      '<script>alert(1)</script>',
      '<iframe src="https://example.com"></iframe>',
      '<h1 onclick="alert(1)" style="color: red; background: url(javascript:alert(1)); position: fixed">Safe Title</h1>',
      '<a href="javascript:alert(2)" target="_blank">Bad Link</a>',
      '<a href="https://example.com" target="_blank">Good Link</a>',
      '<img src="javascript:alert(3)" alt="bad" />',
      '<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="bad-svg" />',
      '<img src="https://example.com/pic.png" alt="ok" width="120" />',
      '<!-- secret comment -->',
    ].join('\n'),
  );

  const elements = nodes.filter((n) => n.type === 'element');
  assert.deepEqual(
    elements.map((e) => e.tag),
    ['h1', 'a', 'a', 'img'],
  );

  const h1 = elements[0]!;
  assert.equal(h1.attrs.onclick, undefined);
  assert.equal(h1.attrs.style, 'color: red');

  const badLink = elements[1]!;
  assert.equal(badLink.attrs.href, undefined);

  const goodLink = elements[2]!;
  assert.equal(goodLink.attrs.href, 'https://example.com');
  assert.equal(goodLink.attrs.target, '_blank');
  assert.equal(goodLink.attrs.rel, 'noopener noreferrer');

  const img = elements[3]!;
  assert.equal(img.attrs.src, 'https://example.com/pic.png');
  assert.equal(img.attrs.width, '120');
});

test('extracts and scopes <style> CSS strictly to the preview container while stripping unsafe CSS', () => {
  const nodes = parseSafeHtmlFragment(
    [
      '<style>',
      '@import url("https://evil.example/x.css");',
      'body { color: #eee; background-color: #111; }',
      'h1, h2 { color: tomato; position: fixed; }',
      '.box { width: expression(alert(1)); padding: 8px; }',
      '@media (max-width: 600px) { p { font-size: 13px; } }',
      '</style>',
    ].join('\n'),
  );

  assert.equal(hasVisibleHtmlContent(nodes), false);
  const styles = extractStyleBlocks(nodes);
  assert.equal(styles.length, 1);

  const scope = '.mono-live-md-preview[data-md-scope="md-test"]';
  const scoped = scopeCssBlock(styles[0]!, scope);

  assert.equal(scoped.includes('@import'), false);
  assert.equal(scoped.includes('position: fixed'), false);
  assert.equal(scoped.includes('expression('), false);
  assert.equal(scoped.includes(`${scope} { color: #eee; background-color: #111; }`), true);
  assert.equal(scoped.includes(`${scope} h1, ${scope} h2 { color: tomato; }`), true);
  assert.equal(scoped.includes(`${scope} .box { padding: 8px; }`), true);
  assert.equal(scoped.includes(`@media (max-width: 600px) {\n${scope} p { font-size: 13px; }\n}`), true);

  assert.equal(sanitizeInlineStyle('color: #09f; -moz-binding: url(x); behavior: url(y); font-weight: 700'), 'color: #09f; font-weight: 700');
});

test('handles unclosed non-raw HTML tag safely without swallowing subsequent paragraphs', () => {
  const md = [
    '<div class="open">',
    'Text inside',
    '',
    'Next paragraph stays separate',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0]?.type, 'htmlBlock');
  assert.equal(blocks[1]?.type, 'paragraph');
});

test('preserves native <details> block behavior and single-line <style> with heading', () => {
  const md = [
    '<details open>',
    '<summary>Click me</summary>',
    'Body text',
    '</details>',
    '',
    '<style>h1 { color: cyan; }</style><h1>Inline Styled</h1>',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0]?.type, 'details');
  assert.equal(blocks[1]?.type, 'htmlBlock');
  const nodes = parseSafeHtmlFragment(blocks[1]?.type === 'htmlBlock' ? blocks[1].html : '');
  assert.equal(hasVisibleHtmlContent(nodes), true);
  assert.equal(extractStyleBlocks(nodes).length, 1);
  assert.equal(nodes.some((n) => n.type === 'element' && n.tag === 'h1'), true);
});
