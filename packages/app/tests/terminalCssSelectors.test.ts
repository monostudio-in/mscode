import { describe, expect, test } from 'bun:test';
import {
  clearTerminalWorkspaceWebFiles,
  filterTerminalSelectorNoise,
  getTerminalSelectorCompletions,
  setTerminalWorkspaceWebFiles,
} from '@/core/services/lsp/providers/terminalCssSelectors';

function makeModel(content: string, languageId: string, uri: string): any {
  const lines = content.split('\n');
  return {
    uri: { toString: () => uri, path: uri.replace('file://', '') },
    getLanguageId: () => languageId,
    getValue: () => content,
    getLineContent: (ln: number) => lines[ln - 1] ?? '',
    getLineCount: () => lines.length,
  };
}

describe('Terminal-mode CSS .class & #id Selector Completions', () => {
  test('completes HTML-linked and CSS-declared .class & #id selectors in terminal mode', () => {
    clearTerminalWorkspaceWebFiles();
    setTerminalWorkspaceWebFiles([
      {
        uri: 'file:///proj/index.html',
        text: '<link rel="stylesheet" href="style.css"><div id="hero-banner" class="card-primary btn-cta"></div>',
      },
      {
        uri: 'file:///proj/other.css',
        text: '.nav-link { color: red; }\n#main-nav { display: flex; }',
      },
    ]);

    const css = '.hero-local { padding: 4px; }\n.';
    const model = makeModel(css, 'css', 'file:///proj/style.css');
    const res = getTerminalSelectorCompletions(
      model,
      { lineNumber: 2, column: 2 },
      'file:///proj/style.css',
      css.length,
    );

    expect(res.isSelectorContext).toBe(true);
    expect(res.kind).toBe('class');
    const labels = res.items.map((it) => String(it.label));
    expect(labels).toContain('card-primary');
    expect(labels).toContain('btn-cta');
    expect(labels).toContain('hero-local');

    const cssId = '#';
    const modelId = makeModel(cssId, 'css', 'file:///proj/style.css');
    const resId = getTerminalSelectorCompletions(
      modelId,
      { lineNumber: 1, column: 2 },
      'file:///proj/style.css',
      1,
    );
    expect(resId.isSelectorContext).toBe(true);
    expect(resId.kind).toBe('id');
    expect(resId.items.map((i) => String(i.label))).toContain('hero-banner');
    clearTerminalWorkspaceWebFiles();
  });

  test('strips bogus ::after / ::backdrop / CSS property noise unless colon typed', () => {
    const serverItems: any[] = [
      { label: '::after', kind: 10 },
      { label: '::backdrop', kind: 10 },
      { label: ':hover', kind: 10 },
      { label: 'display', kind: 9 },
      { label: 'custom-cls', kind: 6 },
    ];
    const filteredAfterDot = filterTerminalSelectorNoise(serverItems, '.', new Set());
    expect(filteredAfterDot.map((i) => i.label)).toEqual(['custom-cls']);

    const afterColon = filterTerminalSelectorNoise(serverItems, 'div:', new Set());
    expect(afterColon.length).toBe(serverItems.length);
  });

  test('supports HTML <style> and Vue SFC <style> and ignores inline style="..."', () => {
    const vue = '<template><div id="app" class="vue-box"></div></template>\n<style scoped>\n.v\n</style>';
    const vueModel = makeModel(vue, 'vue', 'file:///App.vue');
    const lineIdx = 3;
    const col = 3;
    const offset = vue.indexOf('.v') + 2;
    const vueRes = getTerminalSelectorCompletions(
      vueModel,
      { lineNumber: lineIdx, column: col },
      'file:///App.vue',
      offset,
    );
    expect(vueRes.isSelectorContext).toBe(true);
    expect(vueRes.items.map((i) => String(i.label))).toContain('vue-box');

    const inlineHtml = '<div style=".foo"></div>';
    const htmlModel = makeModel(inlineHtml, 'html', 'file:///inline.html');
    const inlineOff = inlineHtml.indexOf('.foo') + 4;
    const inlineRes = getTerminalSelectorCompletions(
      htmlModel,
      { lineNumber: 1, column: inlineOff + 1 },
      'file:///inline.html',
      inlineOff,
    );
    expect(inlineRes.isSelectorContext).toBe(false);
    expect(inlineRes.items).toEqual([]);
  });
});
