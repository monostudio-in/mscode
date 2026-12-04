import { describe, expect, it } from 'bun:test';
import * as monaco from '@/core/mono';
import { snippets } from '@/core/extensionAPI/registry/snippetRegistry';
import { extractUserSnippetLanguageId } from '@/core/services/userSnippetsService';
import { createFilesystemModule } from '@/core/extensionAPI/modules/filesystemModule';
import { fs } from '@/core/fileSystem';
import {
  getEffectiveSettingsForLanguage,
  resolveSettingForLanguage,
  useSettingsStore,
} from '@/features/settings/store/settingsStore';
import { createConfigurationAPI } from '@/core/extensionAPI/modules/workspace/configurationAPI';
import {
  isWorkspaceTrusted,
  setWorkspaceTrusted,
} from '@/core/services/workspaceTrustService';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { FormatController } from '../../mono-editor/src/contrib/format/FormatController';

describe('Live snippets hot-reload without restart', () => {
  it('extracts languageId from ms-storage user snippet paths', () => {
    expect(extractUserSnippetLanguageId('ms-storage://storage/user/languages/typescript/snippets.json')).toBe('typescript');
    expect(extractUserSnippetLanguageId('storage/user/languages/python/snippets.jsonc')).toBe('python');
    expect(extractUserSnippetLanguageId('/workspace/src/app.ts')).toBeNull();
  });

  it('replaces user snippets cleanly in snippetRegistry and reflects updates immediately', async () => {
    const capturedProviders: any[] = [];
    const origRegister = monaco.languages.registerCompletionItemProvider;
    (monaco.languages as any).registerCompletionItemProvider = (_lang: string, provider: any) => {
      capturedProviders.push(provider);
      return { dispose: () => {} };
    };

    try {
      snippets.registerSnippets(
        '__test_hot_lang__',
        { 'First Snippet': { prefix: 'plog', body: ['console.log($1);'] } },
        'user',
      );
      expect(capturedProviders.length).toBe(1);

      const fakeModel: any = {
        uri: { path: '/ws/test.ts' },
        getWordUntilPosition: () => ({ word: 'pl', startColumn: 1 }),
        getWordAtPosition: () => ({ word: 'plog', endColumn: 5 }),
        getLineContent: () => 'plog',
        getValue: () => 'plog',
      };

      const firstItems = await capturedProviders[0].provideCompletionItems(
        fakeModel,
        { lineNumber: 1, column: 3 },
        {},
      );
      expect(firstItems.suggestions.map((s: any) => s.label)).toContain('plog');

      // Update user snippets without restarting and re-query live completion provider
      snippets.registerSnippets(
        '__test_hot_lang__',
        { 'Second Snippet': { prefix: 'perr', body: ['console.error($1);'] } },
        'user',
      );
      const secondItems = await capturedProviders[0].provideCompletionItems(
        fakeModel,
        { lineNumber: 1, column: 3 },
        {},
      );
      const secondLabels = secondItems.suggestions
        .filter((s: any) => s.kind === monaco.languages.CompletionItemKind.Snippet)
        .map((s: any) => s.label);
      expect(secondLabels).toContain('perr');
      expect(secondLabels).not.toContain('plog');

      snippets.clearSource('__test_hot_lang__', 'user');
    } finally {
      (monaco.languages as any).registerCompletionItemProvider = origRegister;
    }
  });
});

describe('mscode.fs.exists & stat real checks', () => {
  it('returns false when missing and true when present', async () => {
    const origStat = fs.stat;
    (fs as any).stat = async (p: string) =>
      p === '/ws/.prettierrc' ? { name: '.prettierrc', path: p, isDirectory: false } : null;

    try {
      const extFs = createFilesystemModule('test.ext');
      expect(await extFs.exists('/ws/.prettierrc')).toBe(true);
      expect(await extFs.exists('/ws/.does-not-exist')).toBe(false);
      expect((await extFs.stat('/ws/.prettierrc'))?.isDirectory).toBe(false);
      expect(await extFs.stat('/ws/.does-not-exist')).toBeNull();
    } finally {
      (fs as any).stat = origStat;
    }
  });
});

describe('Per-language [languageId] settings & onDidChangeConfiguration', () => {
  it('resolves language-specific overrides before global defaults and emits configuration events', async () => {
    const store = useSettingsStore.getState();
    store.updateSetting('editor.defaultFormatter', 'global.formatter', 'user');
    store.updateLanguageSetting('typescript', 'editor.defaultFormatter', 'esbenp.prettier-vscode', 'user');

    const latest = useSettingsStore.getState().settings;
    expect(resolveSettingForLanguage(latest, 'editor.defaultFormatter', 'python')).toBe('global.formatter');
    expect(resolveSettingForLanguage(latest, 'editor.defaultFormatter', 'typescript')).toBe('esbenp.prettier-vscode');

    const effectiveTs = getEffectiveSettingsForLanguage(latest, 'typescript');
    expect(effectiveTs['editor.defaultFormatter']).toBe('esbenp.prettier-vscode');

    const cfgApi = createConfigurationAPI('esbenp.prettier-vscode');
    let notified = false;
    const sub = cfgApi.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('editor.defaultFormatter')) notified = true;
    });

    await cfgApi.getConfiguration('editor', { languageId: 'markdown' }).update(
      'defaultFormatter',
      'esbenp.prettier-vscode',
      true,
      true,
    );
    sub.dispose();

    expect(notified).toBe(true);
    expect(cfgApi.getConfiguration('editor', { languageId: 'markdown' }).get('defaultFormatter')).toBe(
      'esbenp.prettier-vscode',
    );
  });
});

describe('Workspace Trust service', () => {
  it('tracks granted and revoked trust per workspace', async () => {
    useExplorerStore.getState().setWorkspace('demo', '/ws/demo');
    await setWorkspaceTrusted('/ws/demo', false);
    expect(isWorkspaceTrusted('/ws/demo')).toBe(false);

    await setWorkspaceTrusted('/ws/demo', true);
    expect(isWorkspaceTrusted('/ws/demo')).toBe(true);
  });
});

describe('FormatController Format Document With explicit providerId', () => {
  it('runs only the requested provider when preferredProviderId is passed', async () => {
    const calls: string[] = [];
    const testLang = '__test_fmt_with_lang__';
    const d1 = monaco.languages.registerDocumentFormattingEditProvider(testLang, {
      id: 'lsp.typescript',
      extensionId: 'lsp.typescript',
      displayName: 'TypeScript LSP',
      provideDocumentFormattingEdits: async () => {
        calls.push('lsp.typescript');
        return [{ range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, text: '// lsp\n' }];
      },
    } as any);
    const d2 = monaco.languages.registerDocumentFormattingEditProvider(testLang, {
      id: 'esbenp.prettier-vscode',
      extensionId: 'esbenp.prettier-vscode',
      displayName: 'Prettier - Code formatter',
      provideDocumentFormattingEdits: async () => {
        calls.push('esbenp.prettier-vscode');
        return [{ range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, text: '// prettier\n' }];
      },
    } as any);

    const applied: Array<{ text: string }> = [];
    const fakeHost: any = {
      keybindings: { add: () => ({ dispose: () => {} }) },
      commands: { registerCommand: () => ({ dispose: () => {} }) },
      getTabSize: () => 2,
      getInsertSpaces: () => true,
      isReadOnly: () => false,
      getModel: () => ({ getLanguageId: () => testLang }),
      modelAsFeatureLike: () => ({ uri: 'file:///ws/a.ts', getValue: () => 'const a = 1;' }),
      applyTextEditsAtomic: (edits: Array<{ text: string }>) => {
        applied.push(...edits);
        return true;
      },
    };

    try {
      const controller = new FormatController(fakeHost);
      const ok = await controller.runFormatDocument('esbenp.prettier-vscode');
      controller.dispose();
      expect(ok).toBe(true);
      expect(calls).toEqual(['esbenp.prettier-vscode']);
      expect(applied[0]?.text).toBe('// prettier\n');
    } finally {
      d1.dispose();
      d2.dispose();
    }
  });
});
