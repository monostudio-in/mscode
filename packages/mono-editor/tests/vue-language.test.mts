import assert from 'node:assert/strict';
import {
  getLanguageConfiguration,
  registerDefaultLanguageConfigurations,
  registerDefaultLanguages,
  toggleLineComment,
} from '../src/index';
import { TextModel } from '../src/common/model/TextModel';
import { TokenizationSupport } from '../src/common/languages/tokenization/TokenizationSupport';
import { SelectionState } from '../src/common/core/SelectionState';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

function tokenSlice(line: string, t: { startColumn: number; endColumn: number; type: string }) {
  return {
    type: t.type,
    text: line.slice(t.startColumn - 1, t.endColumn - 1),
  };
}

registerDefaultLanguages();
registerDefaultLanguageConfigurations();

console.log('Vue Language Support (mono-editor):');

test('Vue SFC: template HTML, directives, mustache (single & multiline), nested <template>, script setup TS, style SCSS/Less/Stylus, template pug', () => {
  const sfc = [
    '<template>',
    '  <div class="card" v-if="count > 0" @click="increment" :title="msg">',
    '    <template #header>',
    '      <span>{{ count + 1 }}</span>',
    '      <span>{{',
    '        count * 2',
    '      }}</span>',
    '    </template>',
    '    <p>still inside outer template</p>',
    '  </div>',
    '</template>',
    '',
    '<script setup lang="ts">',
    'interface User { id: number; name: string }',
    'const count = ref<number>(0)',
    '</script>',
    '',
    '<style scoped lang="scss">',
    '$accent: #42b883;',
    '.card { color: $accent; }',
    '</style>',
    '',
    '<style lang="less">',
    '@pad: 12px;',
    '</style>',
    '',
    '<style lang="stylus">',
    '.raw { color red }',
    '</style>',
  ].join('\n');

  const model = new TextModel(sfc, 'vue');
  const tok = new TokenizationSupport();

  // Line 2: <div class="card" v-if="count > 0" @click="increment" :title="msg">
  const l2Text = model.getLineContent(2);
  const l2 = tok.getLineTokens(model, 2).map((t) => tokenSlice(l2Text, t));
  assert.ok(l2.some((t) => t.type === 'tag' && t.text === 'div'), `expected div tag in ${JSON.stringify(l2)}`);
  assert.ok(l2.some((t) => t.type === 'decorator' && t.text === 'v-if'), `expected v-if decorator in ${JSON.stringify(l2)}`);
  assert.ok(l2.some((t) => t.type === 'decorator' && t.text === '@click'), `expected @click decorator in ${JSON.stringify(l2)}`);
  assert.ok(l2.some((t) => t.type === 'decorator' && t.text === ':title'), `expected :title decorator in ${JSON.stringify(l2)}`);
  assert.equal(tok.getLanguageIdAtPosition(model, 2, 4), 'html');

  // Line 3: nested <template #header>
  const l3Text = model.getLineContent(3);
  const l3 = tok.getLineTokens(model, 3).map((t) => tokenSlice(l3Text, t));
  assert.ok(l3.some((t) => t.type === 'decorator' && t.text === '#header'), `expected #header decorator in ${JSON.stringify(l3)}`);

  // Line 4: <span>{{ count + 1 }}</span> -> mustache expr is JS
  const l4Text = model.getLineContent(4);
  const exprCol = l4Text.indexOf('count') + 1;
  assert.equal(tok.getLanguageIdAtPosition(model, 4, 8), 'html');
  assert.equal(tok.getLanguageIdAtPosition(model, 4, exprCol), 'javascript');

  // Line 6: multiline mustache continuation stays JS expression, not HTML
  const l6Text = model.getLineContent(6);
  const l6Col = l6Text.indexOf('count') + 1;
  assert.equal(tok.getLanguageIdAtPosition(model, 6, l6Col), 'javascript');

  // Line 8 & 9: closing nested </template> must NOT exit outer <template>
  assert.equal(tok.getLanguageIdAtPosition(model, 9, 6), 'html');
  // Line 11: closing outer </template> exits back to vue
  assert.equal(tok.getLanguageIdAtPosition(model, 11, 2), 'vue');

  // Line 14-15: <script setup lang="ts"> -> typescript
  assert.equal(tok.getLanguageIdAtPosition(model, 14, 3), 'typescript');
  const l14 = tok.getLineTokens(model, 14).map((t) => tokenSlice(model.getLineContent(14), t));
  assert.ok(l14.some((t) => t.text === 'interface'), `expected TS interface token in ${JSON.stringify(l14)}`);

  // Line 19-20: <style scoped lang="scss"> -> scss
  assert.equal(tok.getLanguageIdAtPosition(model, 20, 3), 'scss');
  // Line 24: <style lang="less"> -> less
  assert.equal(tok.getLanguageIdAtPosition(model, 24, 3), 'less');
  // Line 28: <style lang="stylus"> -> plaintext
  assert.equal(tok.getLanguageIdAtPosition(model, 28, 3), 'plaintext');
});

test('Vue <template lang="pug"> delegates to plaintext and <script> defaults to javascript', () => {
  const sfc = [
    '<template lang="pug">',
    'div.wrapper',
    '  p Hello Pug',
    '</template>',
    '<script>',
    'const n = 42;',
    '</script>',
  ].join('\n');

  const model = new TextModel(sfc, 'vue');
  const tok = new TokenizationSupport();
  assert.equal(tok.getLanguageIdAtPosition(model, 2, 2), 'plaintext');
  assert.equal(tok.getLanguageIdAtPosition(model, 6, 3), 'javascript');
});

test('Vue language configuration uses <!-- --> comment toggle & HTML/SFC brackets and folding', () => {
  const cfg = getLanguageConfiguration('vue');
  assert.deepEqual(cfg?.comments?.blockComment, ['<!--', '-->']);
  assert.ok(cfg?.folding?.markers);

  const model = new TextModel('<template>\n  <div>Hello</div>\n</template>', 'vue');
  const selection = new SelectionState();
  selection.setCaret(2, 5);
  toggleLineComment(model, selection, cfg);
  const commentedLine = model.getLineContent(2);
  assert.ok(commentedLine.includes('<!--') && commentedLine.includes('-->'), `expected HTML comment toggle on template line, got: ${commentedLine}`);
});

test('HTML non-regression: standard .html tokenization remains untouched', () => {
  const html = '<!DOCTYPE html>\n<div class="box">{{ raw }}</div>\n<script>const x = 1;</script>';
  const model = new TextModel(html, 'html');
  const tok = new TokenizationSupport();
  assert.equal(tok.getLanguageIdAtPosition(model, 2, 5), 'html');
  assert.equal(tok.getLanguageIdAtPosition(model, 3, 12), 'javascript');
});

console.log(`All ${passed} Vue Language Support (mono-editor) tests passed!`);
