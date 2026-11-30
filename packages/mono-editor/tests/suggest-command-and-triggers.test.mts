import assert from 'node:assert/strict';
import { TextModel } from '../src/common/model/TextModel';
import { SelectionState } from '../src/common/core/SelectionState';
import { languageFeatures } from '../src/common/languages/languageFeaturesService';
import { SuggestController } from '../src/contrib/suggest/SuggestController';
import { quickSuggestAllowed, collectProviderTriggerCharacters } from '../src/contrib/suggest/suggestFilter';

const makeEl = (): any => ({
  style: {}, className: '', textContent: '', clientWidth: 600, clientHeight: 400, offsetWidth: 240,
  offsetHeight: 120, offsetTop: 0, scrollTop: 0, children: [] as any[],
  setAttribute() {}, addEventListener() {}, removeEventListener() {},
  appendChild(c: any) { this.children.push(c); return c; }, remove() {}, querySelectorAll() { return []; },
});
(globalThis as any).document = {
  getElementById: () => ({}), querySelector: () => ({}), createElement: () => makeEl(),
  createTextNode: (t: string) => ({ textContent: t }), head: makeEl(),
};

// quickSuggestions option → token type
assert.equal(quickSuggestAllowed(false, null), false);
assert.equal(quickSuggestAllowed(true, 'comment'), false);
assert.equal(quickSuggestAllowed(true, 'string'), false);
assert.equal(quickSuggestAllowed(true, null), true);
assert.equal(quickSuggestAllowed({ other: 'off' } as any, null), false);
assert.equal(quickSuggestAllowed({ strings: 'on' } as any, 'string'), true);

// trigger characters are the union of the providers registered for that language
const d = languageFeatures.registerCompletionItemProvider('x-test-lang', {
  triggerCharacters: ['#', ':'],
  provideCompletionItems: () => ({ suggestions: [] }),
});
assert.deepEqual([...collectProviderTriggerCharacters('x-test-lang')].sort(), ['#', ':']);
d.dispose();

// accepting an item with `command` runs it afterwards (CSS property → open value palette)
const model = new TextModel('', 'x-cmd-lang');
const selection = new SelectionState();
const fakeView: any = { isLineInView: () => true, screenPosOf: () => ({ x: 48, y: 4, h: 20 }) };
languageFeatures.registerCompletionItemProvider('x-cmd-lang', {
  provideCompletionItems: () => ({
    suggestions: [{
      label: 'color', kind: 9, insertText: 'color: ;',
      range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
      command: { id: 'editor.action.triggerSuggest', title: 'Suggest' },
    }],
  }),
});
const ran: string[] = [];
const suggest = new SuggestController(makeEl(), model, selection, fakeView, () => {}, undefined, {
  quickSuggestions: true, quickSuggestionsDelay: 0, suggestOnTriggerCharacters: true,
  runCommand: (id: string) => { ran.push(id); },
});
model.insert(0, 'c', 'typing');
selection.setCaret(1, 2);
await suggest.onType('c');
assert.equal(suggest.isOpen(), true);
suggest.handleKey({ key: 'Enter', preventDefault() {}, stopPropagation() {}, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false } as any);
await new Promise((r) => setTimeout(r, 20));
assert.deepEqual(ran, ['editor.action.triggerSuggest'], 'item.command executed after accept');
console.log('suggest-command-and-triggers: ok');
