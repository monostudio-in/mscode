import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractCompletionPrefix,
  selectCompletionEntries,
} from '../src/features/lsp/workers/tsLspEngine';
import {
  evaluateOnEnter,
  matchTagPairAroundCaret,
} from '../../mono-editor/src/common/languages/onEnterEngine';
import { HTML_CONFIG } from '../../mono-editor/src/common/languages/configurations/html';
import { JSX_CONFIG, JS_TS_CONFIG } from '../../mono-editor/src/common/languages/configurations/javascript';
import { VUE_CONFIG } from '../../mono-editor/src/common/languages/configurations/vue';
import { isJsxTagTriggerPosition } from '../../mono-editor/src/contrib/suggest/SuggestController';
import {
  createMenuEvalContext,
  extractSelectedUrl,
  MenuId,
  menus,
  OPEN_IN_BROWSER_COMMAND,
  registerDefaultEditorMenuEntries,
} from '../../mono-editor/src/platform/menus/MenuRegistry';

describe('React/JSX completion filtering & trigger', () => {
  test('extractCompletionPrefix reads identifier/tag name before caret', () => {
    const code = 'return (<Bu';
    expect(extractCompletionPrefix(code, code.length)).toBe('Bu');
    expect(extractCompletionPrefix('return (<', 9)).toBe('');
    expect(extractCompletionPrefix('const x = <button', 17)).toBe('button');
  });

  test('selectCompletionEntries keeps matching JSX tags/components past index 250', () => {
    const noise = Array.from({ length: 400 }, (_, i) => ({
      name: `alphaItem${i}`,
      sortText: '11',
    }));
    const entries = [
      ...noise,
      { name: 'Button', sortText: '16' },
      { name: 'button', sortText: '15' },
      { name: 'br', sortText: '15' },
      { name: 'MyButton', sortText: '16' },
    ];
    const selected = selectCompletionEntries(entries, 'b', 250);
    const names = selected.map((e) => e.name);
    expect(names[0]).toBe('br');
    expect(names[1]).toBe('button');
    expect(names).toContain('Button');
    expect(names).toContain('MyButton');
    expect(names).not.toContain('alphaItem0');
  });

  test('selectCompletionEntries sorts by sortText when prefix is empty', () => {
    const noise = Array.from({ length: 300 }, (_, i) => ({
      name: `autoImport${i}`,
      sortText: '16',
    }));
    const entries = [...noise, { name: 'div', sortText: '11' }, { name: 'span', sortText: '11' }];
    const selected = selectCompletionEntries(entries, '', 250);
    expect(selected.slice(0, 2).map((e) => e.name)).toEqual(['div', 'span']);
  });

  test('isJsxTagTriggerPosition triggers on JSX openers and suppresses comparisons/generics', () => {
    expect(isJsxTagTriggerPosition('  <', 4)).toBe(true);
    expect(isJsxTagTriggerPosition('return (<', 10)).toBe(true);
    expect(isJsxTagTriggerPosition('return <', 9)).toBe(true);
    expect(isJsxTagTriggerPosition('<div><', 7)).toBe(true);
    expect(isJsxTagTriggerPosition('{ok && <', 9)).toBe(true);
    expect(isJsxTagTriggerPosition('const el = <', 13)).toBe(true);
    expect(isJsxTagTriggerPosition('count <', 8)).toBe(false);
    expect(isJsxTagTriggerPosition('useState<', 10)).toBe(false);
    expect(isJsxTagTriggerPosition('a<', 3)).toBe(false);
  });
});

describe('Enter indentation between matching tags', () => {
  test('matchTagPairAroundCaret handles HTML, JSX, fragments, quotes, arrows, and skips mismatches/voids', () => {
    expect(matchTagPairAroundCaret('<div>', '</div>')).toBe(true);
    expect(matchTagPairAroundCaret('  <Button onClick={() => fn()}>', '</Button>')).toBe(true);
    expect(matchTagPairAroundCaret('<div title="a>b">', '</div>')).toBe(true);
    expect(matchTagPairAroundCaret('<motion.div>', '  </motion.div>')).toBe(true);
    expect(matchTagPairAroundCaret('<>', '</>')).toBe(true);
    expect(matchTagPairAroundCaret('<div>', '</span>')).toBe(false);
    expect(matchTagPairAroundCaret('<br>', '</div>')).toBe(false);
    expect(matchTagPairAroundCaret('<div />', '</div>')).toBe(false);
    expect(matchTagPairAroundCaret('<input type="text">', '</input>')).toBe(false);
  });

  test('JSX_CONFIG indents between matching tags and fragments', () => {
    const divRes = evaluateOnEnter(JSX_CONFIG, '    <div></div>', 10, '', 4, 'full', true);
    expect(divRes.insertText).toBe('\n        \n    ');
    expect(divRes.caretLineDelta).toBe(1);
    expect(divRes.caretColumn).toBe(9);

    const fragRes = evaluateOnEnter(JSX_CONFIG, '  <></>', 5, '', 2, 'full', true);
    expect(fragRes.insertText).toBe('\n    \n  ');
    expect(fragRes.caretColumn).toBe(5);

    const btnRes = evaluateOnEnter(
      JSX_CONFIG,
      '  <Button onClick={() => go()}></Button>',
      32,
      '',
      2,
      'full',
      true,
    );
    expect(btnRes.insertText).toBe('\n    \n  ');

    // TypeScript generic must NOT trigger tag indentation
    const genericRes = evaluateOnEnter(JS_TS_CONFIG, 'const x: Array<number>', 23, '', 2, 'full', true);
    expect(genericRes.insertText).toBe('\n');
    const jsxGenericRes = evaluateOnEnter(JSX_CONFIG, 'const x: Array<number>', 23, '', 2, 'full', true);
    expect(jsxGenericRes.insertText).toBe('\n');
  });

  test('HTML_CONFIG and VUE_CONFIG indent between matching tags with optional whitespace', () => {
    const htmlRes = evaluateOnEnter(HTML_CONFIG, '<div>  </div>', 6, '', 2, 'full', true);
    expect(htmlRes.insertText).toBe('\n  \n');
    expect(htmlRes.caretColumn).toBe(3);

    const vueRes = evaluateOnEnter(VUE_CONFIG, '<template> </template>', 11, '', 2, 'full', true);
    expect(vueRes.insertText).toBe('\n  \n');
  });
});

describe('Editor context menu Open in Browser', () => {
  test('extractSelectedUrl accepts valid web/localhost URLs and rejects invalid selections', () => {
    expect(extractSelectedUrl('https://example.com/docs')).toBe('https://example.com/docs');
    expect(extractSelectedUrl('  "http://localhost:3000/app"  ')).toBe('http://localhost:3000/app');
    expect(extractSelectedUrl('localhost:5173')).toBe('http://localhost:5173/');
    expect(extractSelectedUrl('www.google.com,')).toBe('https://www.google.com/');
    expect(extractSelectedUrl('<https://react.dev/learn>')).toBe('https://react.dev/learn');
    expect(extractSelectedUrl('hello world')).toBeNull();
    expect(extractSelectedUrl('javascript:alert(1)')).toBeNull();
    expect(extractSelectedUrl('https://a.com\nhttps://b.com')).toBeNull();
    expect(extractSelectedUrl('')).toBeNull();
  });

  test('MenuRegistry shows Open in Browser only when editorHasSelectedUrl is true', () => {
    registerDefaultEditorMenuEntries();
    const withUrl = menus.getEntries(
      MenuId.EditorContext,
      createMenuEvalContext((k) => (k === 'editorHasSelectedUrl' ? true : false)),
    );
    expect(withUrl.some((r) => r.entry.command === OPEN_IN_BROWSER_COMMAND && r.entry.title === 'Open in Browser')).toBe(true);

    const withoutUrl = menus.getEntries(
      MenuId.EditorContext,
      createMenuEvalContext(() => false),
    );
    expect(withoutUrl.some((r) => r.entry.command === OPEN_IN_BROWSER_COMMAND)).toBe(false);
  });
});

describe('Live Server restart resilience', () => {
  const pyEnginePath = path.resolve(import.meta.dir, '../../external/liveserver/src/server/pythonEngine.js');
  const mainPath = path.resolve(import.meta.dir, '../../external/liveserver/src/main.jsx');

  test('pythonEngine enables allow_reuse_address, probes ports, and cleans all PID dirs + orphans', () => {
    const src = fs.readFileSync(pyEnginePath, 'utf8');
    expect(src).toContain('allow_reuse_address = True');
    expect(src).toContain('export async function checkLiveServerRunning');
    expect(src).toContain('CANDIDATE_SCRIPT_DIRS');
    expect(src).toContain('str(port) in raw.split()');
    expect(src).toContain('os.listdir("/proc")');
  });

  test('main.jsx re-attaches on activate and handles occupied ports cleanly', () => {
    const src = fs.readFileSync(mainPath, 'utf8');
    expect(src).toContain('syncExistingServerState');
    expect(src).toContain('checkLiveServerRunning');
    expect(src).toContain('is already in use by another process');
    expect(src).toContain('Re-attached to');
  });
});
