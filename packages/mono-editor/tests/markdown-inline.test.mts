import assert from 'node:assert/strict';

// Minimal DOM stub — enough for renderMarkdownToDom's inline pass.
class El {
  children: any[] = [];
  style: Record<string, string> = {};
  attrs: Record<string, string> = {};
  text = '';
  constructor(public tag: string) {}
  appendChild(c: any) { this.children.push(c); return c; }
  addEventListener() {}
  set textContent(v: string) { this.text = v; }
  get textContent(): string { return this.text || this.children.map((c) => c.textContent).join(''); }
  set src(v: string) { this.attrs.src = v; }
  get src() { return this.attrs.src; }
  set alt(v: string) { this.attrs.alt = v; }
  get alt() { return this.attrs.alt; }
  set href(v: string) { this.attrs.href = v; }
  get href() { return this.attrs.href; }
}
(globalThis as any).document = {
  createElement: (t: string) => new El(t),
  createTextNode: (t: string) => ({ tag: '#text', textContent: t }),
};

const { renderMarkdownToDom } = await import('../src/browser/render/markdownDom');
const theme: any = { foreground: '#fff', border: '#333', codeBackground: '#111', isDark: true };
function render(md: string): El {
  const c = new El('div');
  renderMarkdownToDom(c as any, md, theme);
  return c;
}
const flat = (e: any): any[] => (e.children ?? []).flatMap((c: any) => [c, ...flat(c)]);

const svg = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
const md = [
  "In combination with 'float' and 'position', determines the type of box\\.",
  '',
  `![Baseline icon](${svg}) _Widely available across major browsers_ (Baseline since 2015)`,
  '',
  'Syntax: \\[ &lt;display\\-outside&gt; || &lt;display\\-inside&gt; \\]',
  '',
  '[MDN Reference](https://developer.mozilla.org/docs/Web/CSS/display)',
].join('\n');
const out = render(md);
const nodes = flat(out);

const img = nodes.find((n) => n.tag === 'img');
assert.ok(img, 'baseline icon rendered as <img>');
assert.equal(img.src, svg);
assert.equal(img.alt, 'Baseline icon');

const em = nodes.find((n) => n.tag === 'em');
assert.equal(em?.textContent, 'Widely available across major browsers', '_abc_ → italic');

const text = out.textContent;
assert.ok(text.includes('box.'), 'backslash-dot unescaped');
assert.ok(text.includes('Syntax: [ <display-outside> || <display-inside> ]'), 'escapes + entities decoded: ' + text);
assert.ok(!text.includes('&lt;') && !text.includes('\\'), 'no raw escapes left');

const a = nodes.find((n) => n.tag === 'a');
assert.equal(a?.href, 'https://developer.mozilla.org/docs/Web/CSS/display');

// snake_case must not become italic
const snake = render('use my_var_name here');
assert.equal(flat(snake).filter((n) => n.tag === 'em').length, 0);
assert.equal(snake.textContent, 'use my_var_name here');

// unsafe image sources are dropped
const bad = render('![x](javascript:alert(1)) ![y](data:text/html;base64,AAAA)');
assert.equal(flat(bad).filter((n) => n.tag === 'img').length, 0);

console.log('markdown-inline: ok');
