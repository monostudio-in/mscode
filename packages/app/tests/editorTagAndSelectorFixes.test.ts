import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  isAndroidSharedStoragePath,
  withAndroidSharedStorageNpmEnv,
} from '@/core/extensionAPI/tasks/envUtils';
import {
  detectHtmlClassIdAttrContext,
  extractVueTemplateAsHtml,
} from '@/features/lsp/workers/htmlSelectorIndex';
import {
  clearTerminalWorkspaceWebFiles,
  getHtmlAttrSelectorCompletions,
  getTerminalSelectorCompletions,
  setTerminalWorkspaceWebFiles,
} from '@/core/services/lsp/providers/terminalCssSelectors';
import { resolveAutoCloseTagName, tryAutoCloseTag } from '../../mono-editor/src/common/editOperations/tagAutoClose';
import { scanTagsInWindow } from '../../mono-editor/src/common/editOperations/tagMatch';
import { TextModel } from '../../mono-editor/src/common/model/TextModel';
import { SelectionState } from '../../mono-editor/src/common/core/SelectionState';
import { createLinkedEditingAPI } from '@/core/extensionAPI/modules/languages/linkedEditingAPI';
import { WebLspEngine } from '@/features/lsp/workers/webLspEngine';

function makeLspModel(content: string, languageId: string, uri: string): any {
  const lines = content.split('\n');
  return {
    uri: { toString: () => uri, path: uri.replace('file://', '') },
    getLanguageId: () => languageId,
    getValue: () => content,
    getLineContent: (ln: number) => lines[ln - 1] ?? '',
    getLineCount: () => lines.length,
    getOffsetAt: (lineNumber: number, column: number) => {
      let off = 0;
      for (let i = 0; i < lineNumber - 1; i++) off += (lines[i]?.length ?? 0) + 1;
      return off + (column - 1);
    },
  };
}

function makeMonoModel(text: string, lang: string, caretLine = 1, caretCol?: number) {
  const model = new TextModel(text, lang);
  const sel = new SelectionState();
  const col = caretCol ?? model.getLineContent(caretLine).length + 1;
  sel.setCaret(caretLine, col);
  return { model, sel };
}

describe('Occurrence highlight border & editor defaults', () => {
  test('highlightsPass removes occurrence strokeRect while preserving occFill and bracketMatch stroke', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'packages/mono-editor/src/browser/render/passes/highlightsPass.ts'),
      'utf8',
    );
    expect(src).toContain('occFill');
    expect(src).not.toContain('occStroke');
    expect(src).toContain('bracketMatch');
    expect(src).toContain('strokeRect');
  });

  test('editingSettings and monoOptions default linkedEditing and autoClosingTags to true', () => {
    const settingsSrc = readFileSync(
      resolve(process.cwd(), 'packages/app/src/features/settings/config/branchs/editor/parts/editingSettings.ts'),
      'utf8',
    );
    expect(settingsSrc).toMatch(/'editor\.linkedEditing'[\s\S]*?defaultValue:\s*true/);
    expect(settingsSrc).toMatch(/'editor\.autoClosingTags'[\s\S]*?defaultValue:\s*true/);

    const optsSrc = readFileSync(
      resolve(process.cwd(), 'packages/app/src/features/editor/mono/monoOptions.ts'),
      'utf8',
    );
    expect(optsSrc).toMatch(/linkedEditing:\s*bool\(settings\['editor\.linkedEditing'\],\s*true\)/);
    expect(optsSrc).toMatch(/autoClosingTags:\s*bool\(settings\['editor\.autoClosingTags'\],\s*true\)/);
  });
});

describe('tagAutoClose & scanTagsInWindow', () => {
  test('auto-closes HTML, Vue, and JSX tags on >, leaves caret between tags, skips void/self-closing/generics/arrows/existing close', () => {
    {
      const { model, sel } = makeMonoModel('<div', 'html');
      expect(tryAutoCloseTag(model, sel, { autoClosingTags: true })).toBe(true);
      expect(model.getValue()).toBe('<div></div>');
      expect(sel.active.column).toBe(6);
    }
    {
      const { model, sel } = makeMonoModel('<MyCard title="hi"', 'vue');
      expect(tryAutoCloseTag(model, sel, { autoClosingTags: true })).toBe(true);
      expect(model.getValue()).toBe('<MyCard title="hi"></MyCard>');
    }
    {
      const { model, sel } = makeMonoModel('<Button onClick={fn}', 'typescriptreact');
      expect(tryAutoCloseTag(model, sel, { autoClosingTags: true })).toBe(true);
      expect(model.getValue()).toBe('<Button onClick={fn}></Button>');
    }

    const skippedCases: Array<{ text: string; lang: string; col?: number; tok?: string }> = [
      { text: '<br', lang: 'html' },
      { text: '<input type="text"', lang: 'vue' },
      { text: '<MyCard /', lang: 'vue' },
      { text: '</div', lang: 'html' },
      { text: 'const fn = (x) =', lang: 'typescriptreact' },
      { text: 'const list: Array<string', lang: 'typescript' },
      { text: '<div</div>', lang: 'html', col: 5 },
      { text: '<!-- <div', lang: 'html', tok: 'comment.html' },
    ];
    for (const c of skippedCases) {
      const { model, sel } = makeMonoModel(c.text, c.lang, 1, c.col);
      expect(
        resolveAutoCloseTagName(model, sel, {
          autoClosingTags: true,
          getTokenTypeAt: c.tok ? () => c.tok! : undefined,
        }),
      ).toBeNull();
    }

    // Disabled policy
    {
      const { model, sel } = makeMonoModel('<div', 'html');
      expect(tryAutoCloseTag(model, sel, { autoClosingTags: false })).toBe(false);
    }
  });

  test('scanTagsInWindow matches Vue and JSX tag pairs', () => {
    const vueText = '<template><section class="box"><span>hi</span></section></template>';
    const vueModel = new TextModel(vueText, 'vue');
    const tokens = scanTagsInWindow(vueModel, 1, vueModel.getLineCount(), 'vue');
    const names = tokens.map((t) => `${t.kind === 'close' ? '/' : ''}${t.name}`);
    expect(names).toEqual(['template', 'section', 'span', '/span', '/section', '/template']);
  });

  test('linkedEditingAPI exposes registerLinkedEditingRangeProvider and returns disposable', () => {
    const api = createLinkedEditingAPI('test.ext');
    expect(typeof api.registerLinkedEditingRangeProvider).toBe('function');
    const disp = api.registerLinkedEditingRangeProvider('vue', {
      provideLinkedEditingRanges: () => null,
    });
    expect(typeof disp.dispose).toBe('function');
    disp.dispose();
  });
});

describe('Dot/Hash & HTML class/id attribute completions for HTML/CSS/Vue', () => {
  test('extractVueTemplateAsHtml ignores pug templates and script/style blocks', () => {
    const sfc = `<script setup>const a = '<div class="fake"></div>';</script>\n<template>\n  <div id="app" class="task-list"></div>\n</template>\n<style>.task-list { color: red; }</style>`;
    const extracted = extractVueTemplateAsHtml(sfc);
    expect(extracted).toContain('class="task-list"');
    expect(extracted).toContain('id="app"');
    expect(extracted).not.toContain('fake');
    expect(extracted).not.toContain('color: red');

    const pugSfc = `<template lang="pug">.foo</template>`;
    expect(extractVueTemplateAsHtml(pugSfc).trim()).toBe('');
  });

  test('detectHtmlClassIdAttrContext distinguishes static class/id from dynamic :class', () => {
    const staticCls = '<div class="card pr';
    const ctx1 = detectHtmlClassIdAttrContext(staticCls, staticCls.length);
    expect(ctx1).not.toBeNull();
    expect(ctx1?.kind).toBe('class');
    expect(ctx1?.prefix).toBe('pr');
    expect(ctx1?.existingValues).toEqual(['card']);

    const staticId = '<div id="he';
    const ctx2 = detectHtmlClassIdAttrContext(staticId, staticId.length);
    expect(ctx2?.kind).toBe('id');
    expect(ctx2?.prefix).toBe('he');

    const dynamicVue = '<div :class="active';
    expect(detectHtmlClassIdAttrContext(dynamicVue, dynamicVue.length)).toBeNull();
  });

  test('terminal-mode Vue <style> selector and <template> class/id completions work', () => {
    clearTerminalWorkspaceWebFiles();
    setTerminalWorkspaceWebFiles([
      {
        uri: 'file:///proj/theme.css',
        text: '.theme-accent { color: teal; }\n#site-header { height: 48px; }',
      },
    ]);

    const vueStyle = `<template><div id="root-box" class="task-row active"></div></template>\n<style scoped>\n.\n</style>`;
    const styleModel = makeLspModel(vueStyle, 'vue', 'file:///proj/App.vue');
    const styleOffset = vueStyle.indexOf('.\n') + 1;
    const styleRes = getTerminalSelectorCompletions(
      styleModel,
      { lineNumber: 3, column: 2 },
      'file:///proj/App.vue',
      styleOffset,
    );
    expect(styleRes.isSelectorContext).toBe(true);
    expect(styleRes.kind).toBe('class');
    expect(styleRes.items.map((i) => String(i.label))).toContain('task-row');

    const vueTpl = `<template><div class="t"></div></template>\n<style>.task-row { padding: 4px; }</style>`;
    const tplModel = makeLspModel(vueTpl, 'vue', 'file:///proj/App.vue');
    const tplOffset = vueTpl.indexOf('class="t') + 'class="t'.length;
    const tplItems = getHtmlAttrSelectorCompletions(
      tplModel,
      { lineNumber: 1, column: tplOffset + 1 },
      'file:///proj/App.vue',
      tplOffset,
    );
    const tplLabels = tplItems.map((i) => String(i.label));
    expect(tplLabels).toContain('task-row');
    expect(tplLabels).toContain('theme-accent');
  });

  test('webLspEngine suggests declared CSS classes/IDs inside HTML class/id attributes and indexes .vue templates', async () => {
    const messages: any[] = [];
    const engine = new WebLspEngine({ send: (m) => messages.push(m) });
    await engine.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    await engine.handleMessage({
      jsonrpc: '2.0',
      method: 'mscode/syncFiles',
      params: {
        files: [
          { uri: 'file:///proj/Comp.vue', text: '<template><div class="vue-card" id="vue-main"></div></template>' },
          { uri: 'file:///proj/app.css', text: '.panel-box { display: block; }\n#main-shell { margin: 0; }' },
        ],
      },
    });
    const cssDoc = '.';
    await engine.handleMessage({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: { textDocument: { uri: 'file:///proj/style.css', languageId: 'css', version: 1, text: cssDoc } },
    });
    await engine.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'textDocument/completion',
      params: {
        textDocument: { uri: 'file:///proj/style.css' },
        position: { line: 0, character: 1 },
      },
    });
    // Wait a tick for async handleRequest inside WebLspEngine
    await new Promise((r) => setTimeout(r, 20));
    const cssReply = messages.find((m) => m.id === 2);
    const cssLabels = (cssReply?.result?.items ?? []).map((it: any) => it.label);
    expect(cssLabels).toContain('vue-card');

    const htmlDoc = '<div class="pa"></div>';
    await engine.handleMessage({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: { textDocument: { uri: 'file:///proj/index.html', languageId: 'html', version: 1, text: htmlDoc } },
    });
    await engine.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'textDocument/completion',
      params: {
        textDocument: { uri: 'file:///proj/index.html' },
        position: { line: 0, character: '<div class="pa'.length },
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    const htmlReply = messages.find((m) => m.id === 3);
    const htmlLabels = (htmlReply?.result?.items ?? []).map((it: any) => it.label);
    expect(htmlLabels).toContain('panel-box');
  });
});

describe('editor/title run menu ordering & Android shared storage npm env', () => {
  const extManifestPaths = [
    'packages/external/php/manifest.json',
    'packages/external/lamp/manifest.json',
    'packages/external/vue-mscode/manifest.json',
    'packages/external/react-mscode/manifest.json',
    'packages/external/ts-mscode/manifest.json',
    'packages/external/cpp/manifest.json',
  ];

  test('all updated extension manifests share id "run" with order < 11.5 and guarded children', () => {
    for (const rel of extManifestPaths) {
      const json = JSON.parse(readFileSync(resolve(process.cwd(), rel), 'utf8'));
      const titleMenu = json?.contributes?.menus?.['editor/title'];
      expect(Array.isArray(titleMenu)).toBe(true);
      const runItem = titleMenu.find((m: any) => m.id === 'run');
      expect(runItem).toBeDefined();
      expect(runItem.order).toBeLessThan(11.5);
      expect(runItem.showOnlyWhenSubOptionAvailable).toBe(true);
      expect(runItem.when).toBeUndefined();
      expect(Array.isArray(runItem.children)).toBe(true);
      expect(runItem.children.length).toBeGreaterThan(0);
      for (const child of runItem.children) {
        expect(typeof child.when).toBe('string');
      }
    }
  });

  test('withAndroidSharedStorageNpmEnv injects npm_config_bin_links=false only on shared storage when unspecified', () => {
    expect(isAndroidSharedStoragePath('/storage/emulated/0/projects/vue-app')).toBe(true);
    expect(isAndroidSharedStoragePath('/sdcard/demo')).toBe(true);
    expect(isAndroidSharedStoragePath('/data/user/0/com.editor.monostudio/files/home/app')).toBe(false);

    expect(withAndroidSharedStorageNpmEnv('/storage/emulated/0/app', 'npm install')).toEqual({
      npm_config_bin_links: 'false',
    });
    expect(
      withAndroidSharedStorageNpmEnv('/storage/emulated/0/app', 'npm install', { NODE_ENV: 'dev' }),
    ).toEqual({
      NODE_ENV: 'dev',
      npm_config_bin_links: 'false',
    });
    expect(
      withAndroidSharedStorageNpmEnv('/storage/emulated/0/app', 'npm install --no-bin-links'),
    ).toBeUndefined();
    expect(
      withAndroidSharedStorageNpmEnv('/storage/emulated/0/app', 'npm install', {
        npm_config_bin_links: 'true',
      }),
    ).toEqual({ npm_config_bin_links: 'true' });
    expect(
      withAndroidSharedStorageNpmEnv('/home/user/app', 'npm install'),
    ).toBeUndefined();
  });
});
