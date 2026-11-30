import assert from 'node:assert/strict';
import { cssLocationAt } from '../src/core/services/lsp/providers/cssContext';

const at = (src: string) => {
  const i = src.indexOf('|');
  return cssLocationAt(src.replace('|', ''), i);
};

assert.equal(at('|'), 'top');
assert.equal(at('b|'), 'selector');
assert.equal(at('.a, #b|'), 'selector');
assert.equal(at('a:hover|'), 'selector');
assert.equal(at('.a { | }'), 'declaration');
assert.equal(at('.a { b| }'), 'declaration');
assert.equal(at('.a { color: red; b| }'), 'declaration');
assert.equal(at('.a { color: | }'), 'value');
assert.equal(at('.a { color: re| }'), 'value');
assert.equal(at('.a { width: calc(| }'), 'value');
assert.equal(at('.a { } b|'), 'selector');
assert.equal(at('.a { /* b| */ }'), 'other');
assert.equal(at('.a { content: "b|" }'), 'other');
assert.equal(at('@media (min-width: 1px) { | }'), 'top');
assert.equal(at('@media (min-width: 1px) { .a { b| } }'), 'declaration');
assert.equal(at('@import url(x);\n|'), 'top');
assert.equal(at('@font-face { | }'), 'declaration');
assert.equal(at('@med|'), 'other');
// nested rules (SCSS/Less): `&:hover {` is a selector, `color:` a value
assert.equal(at('.a { &:hover { b| } }'), 'declaration');
console.log('css-context: ok');
