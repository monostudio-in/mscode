// packages/app/tests/lspCodeActionUpgrade.test.ts
import { describe, expect, it, beforeEach } from 'bun:test';
import * as ts from 'typescript';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { TsLspEngine } from '@/features/lsp/workers/tsLspEngine';
import { useNotificationStore } from '@/store/notificationStore';
import { fs } from '@/core/fileSystem';
import { workspaceEditToMonaco } from '@/core/services/lsp/providers/helpers';
import {
  applyLspWorkspaceEdit,
  applyTextEditsToString,
  resolveSafeWorkspacePath,
} from '@/core/services/lsp/workspaceEditApplier';
import {
  bindLspCommandBridge,
  registerBuiltinLspClientCommands,
  unbindLspCommandBridge,
} from '@/core/services/lsp/lspCommandBridge';
import { handleServerRequest } from '@/core/services/lsp/lspRequestHandler';
import { createInitialState } from '@/core/services/lsp/types';
import { createBuiltinTheme } from '@/core/theme/themes/createBuiltinTheme';

describe('WorkspaceEdit Applier & Path Security', () => {
  it('blocks path traversal and virtual URI schemes', () => {
    expect(resolveSafeWorkspacePath('file:///workspace/../etc/passwd')).toBeNull();
    expect(resolveSafeWorkspacePath('untitled:Untitled-1')).toBeNull();
    expect(resolveSafeWorkspacePath('mscode://settings')).toBeNull();
    expect(resolveSafeWorkspacePath('javascript:alert(1)')).toBeNull();
    expect(resolveSafeWorkspacePath('file:///workspace/src/app.ts')?.fsPath).toBe('/workspace/src/app.ts');
  });

  it('applies multi-line and same-position edits cleanly in reverse order', () => {
    const src = 'const a = 1;\nconst b = 2;\n';
    const next = applyTextEditsToString(src, [
      { range: { startLineNumber: 1, startColumn: 7, endLineNumber: 1, endColumn: 8 }, text: 'alpha' },
      { range: { startLineNumber: 2, startColumn: 7, endLineNumber: 2, endColumn: 8 }, text: 'beta' },
    ]);
    expect(next).toBe('const alpha = 1;\nconst beta = 2;\n');
  });

  it('converts LSP documentChanges resourceOperations and changeAnnotations in workspaceEditToMonaco', () => {
    const converted: any = workspaceEditToMonaco({
      documentChanges: [
        { kind: 'create', uri: 'file:///workspace/new.ts', options: { overwrite: true } },
        {
          textDocument: { uri: 'file:///workspace/new.ts', version: 3 },
          edits: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: 'export const x = 1;', annotationId: 'ann1' }],
        },
      ],
      changeAnnotations: { ann1: { label: 'Add export', needsConfirmation: false } },
    });
    expect(converted.resourceOperations?.length).toBe(1);
    expect(converted.resourceOperations?.[0]?.kind).toBe('create');
    expect(converted.edits[0]?.versionId).toBe(3);
    expect(converted.edits[0]?.annotationId).toBe('ann1');
    expect(converted.changeAnnotations?.ann1?.label).toBe('Add export');
  });

  it('applies LSP WorkspaceEdit onto disk files via fs adapter and handles java.apply.workspaceEdit', async () => {
    const written: Record<string, string> = {};
    const origRead = fs.readFile;
    const origWrite = fs.writeFile;
    (fs as any).readFile = async (p: string) => written[p] ?? 'let x = 1;\n';
    (fs as any).writeFile = async (p: string, content: string) => {
      written[p] = content;
    };

    try {
      registerBuiltinLspClientCommands();
      const applied = await commands.executeCommand('java.apply.workspaceEdit', {
        changes: {
          'file:///workspace/Main.java': [
            {
              range: { start: { line: 0, character: 4 }, end: { line: 0, character: 5 } },
              newText: 'renamedVar',
            },
          ],
        },
      });
      expect(applied).toBe(true);
      expect(written['/workspace/Main.java']).toBe('let renamedVar = 1;\n');

      const rejected = await applyLspWorkspaceEdit({
        changes: {
          'file:///workspace/../../secret.txt': [
            { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: 'bad' },
          ],
        },
      });
      expect(rejected.applied).toBe(false);
    } finally {
      (fs as any).readFile = origRead;
      (fs as any).writeFile = origWrite;
    }
  });
});

describe('LSP Command Bridge & CommandRegistry Arg Forwarding', () => {
  it('registers executeCommandProvider commands, sends workspace/executeCommand with args, and cleans up on unbind', async () => {
    const sent: any[] = [];
    const state = createInitialState();
    state.initialized = true;
    state.serverCapabilities = {
      executeCommandProvider: { commands: ['_typescript.applyRefactoring'] },
    };
    state.transport = {
      kind: 'websocket',
      isOpen: true,
      send(msg: any) {
        sent.push(msg);
        if (msg.method === 'workspace/executeCommand') {
          const pending = state.pendingRequests.get(msg.id);
          if (pending) {
            state.pendingRequests.delete(msg.id);
            pending.resolve({ ok: true });
          }
        }
      },
      close() {},
    };

    bindLspCommandBridge(state);
    expect(commands.hasCommand('_typescript.applyRefactoring')).toBe(true);

    const res = await commands.executeCommand('_typescript.applyRefactoring', { file: 'a.ts' }, 42);
    expect(res).toEqual({ ok: true });
    const execMsg = sent.find((m) => m.method === 'workspace/executeCommand');
    expect(execMsg?.params).toEqual({
      command: '_typescript.applyRefactoring',
      arguments: [{ file: 'a.ts' }, 42],
    });

    unbindLspCommandBridge(state);
    expect(commands.hasCommand('_typescript.applyRefactoring')).toBe(false);
  });

  it('forwards parameterized editor command arguments instead of dropping them via 0-arg action.run()', async () => {
    const prevEditor = commands.getActiveEditor();
    let capturedArgs: any[] = [];
    commands.setActiveEditor({
      getAction: (id: string) => ({ id, run: () => 'zero-arg-ran' }),
      focus: () => {},
      executeCommand: async (id: string, ...args: any[]) => {
        capturedArgs = [id, ...args];
        return 'with-args';
      },
    });
    try {
      const res = await commands.executeCommand('custom.editor.cmd', 'u', { line: 2, character: 4 });
      expect(res).toBe('with-args');
      expect(capturedArgs).toEqual(['custom.editor.cmd', 'u', { line: 2, character: 4 }]);
    } finally {
      commands.setActiveEditor(prevEditor);
    }
  });
});

describe('Server -> Client LSP Request Handler', () => {
  beforeEach(() => {
    useNotificationStore.getState().clearAll();
  });

  it('handles window/showMessageRequest interactively and resolves user choice', async () => {
    const sentResponses: any[] = [];
    const state = createInitialState();
    state.languageId = 'java';
    state.transport = {
      kind: 'websocket',
      isOpen: true,
      send(msg: any) { sentResponses.push(msg); },
      close() {},
    };

    const reqPromise = handleServerRequest(
      state,
      77,
      'window/showMessageRequest',
      { type: 2, message: 'Import project?', actions: [{ title: 'Always' }, { title: 'Never' }] },
      () => [],
    );

    const notifs = useNotificationStore.getState().notifications;
    expect(notifs.length).toBe(1);
    const alwaysAction = notifs[0]!.actions?.find((a) => a.label === 'Always');
    expect(alwaysAction).toBeDefined();
    alwaysAction!.onClick();

    await reqPromise;
    expect(sentResponses).toEqual([{ jsonrpc: '2.0', id: 77, result: { title: 'Always' } }]);
  });

  it('returns workspaceFolders and rejects external showDocument without window.open', async () => {
    const sentResponses: any[] = [];
    const state = createInitialState();
    state.rootUri = 'file:///workspace/demo';
    state.transport = {
      kind: 'websocket',
      isOpen: true,
      send(msg: any) { sentResponses.push(msg); },
      close() {},
    };

    await handleServerRequest(state, 10, 'workspace/workspaceFolders', null, () => []);
    await handleServerRequest(state, 11, 'window/showDocument', { uri: 'https://example.com', external: true }, () => []);

    expect(sentResponses[0]).toEqual({
      jsonrpc: '2.0',
      id: 10,
      result: [{ uri: 'file:///workspace/demo', name: 'demo' }],
    });
    expect(sentResponses[1]).toEqual({ jsonrpc: '2.0', id: 11, result: { success: false } });
  });
});

describe('TsLspEngine Refactors, FixAll & Context Filtering', () => {
  it('filters codeAction by context.only and resolves refactors lazily via codeAction/resolve', () => {
    const messages: any[] = [];
    const engine = new TsLspEngine({ ts, send: (m) => messages.push(m) });
    engine.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { rootUri: 'file:///workspace' } });
    const initCaps = messages.find((m) => m.id === 1)?.result?.capabilities;
    expect(initCaps.codeActionProvider.codeActionKinds).toContain('source.fixAll');
    expect(initCaps.codeActionProvider.codeActionKinds).toContain('refactor.extract');

    engine.handleMessage({ jsonrpc: '2.0', method: 'initialized', params: {} });
    engine.handleMessage({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: {
          uri: 'file:///workspace/test.ts',
          languageId: 'typescript',
          version: 1,
          text: "import { b } from './mod';\nconst x = 1 + 2;\n",
        },
      },
    });

    messages.length = 0;
    engine.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'textDocument/codeAction',
      params: {
        textDocument: { uri: 'file:///workspace/test.ts' },
        range: { start: { line: 1, character: 10 }, end: { line: 1, character: 15 } },
        context: { diagnostics: [], only: ['refactor'] },
      },
    });

    const actions = messages.find((m) => m.id === 2)?.result ?? [];
    expect(actions.every((a: any) => String(a.kind).startsWith('refactor'))).toBe(true);
    expect(actions.length).toBeGreaterThan(0);

    const extractable = actions.find((a: any) => !a.disabled && a.data?.refactorName);
    expect(extractable).toBeDefined();

    engine.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'codeAction/resolve',
      params: extractable,
    });
    const resolved = messages.find((m) => m.id === 3)?.result;
    expect(resolved?.edit?.changes?.['file:///workspace/test.ts']?.length).toBeGreaterThan(0);

    engine.dispose();
  });
});

describe('Theme Activity Bar Translucent Opacity Verification', () => {
  it('ensures builtin themes configure translucent rgba alpha within [0.33, 0.66]', () => {
    const theme = createBuiltinTheme({
      id: 'test-dark',
      name: 'Test Dark',
      type: 'dark',
      bg: '#1e1e1e',
      bgSide: '#252526',
      bgActivity: '#252526',
      bgHover: '#2d2d30',
      bgSelect: '#094771',
      bgLineHighlight: '#2a2d2e',
      fg: '#cccccc',
      fgBright: '#ffffff',
      fgMuted: '#6a6a6a',
      border: '#3c3c3c',
      borderSubtle: '#2b2b2b',
      accent: '#007acc',
      cursor: '#aeafad',
      error: '#f14c4c',
      warning: '#cca700',
      info: '#3794ff',
      syntax: {
        comment: '#6a9955',
        keyword: '#569cd6',
        control: '#c586c0',
        operator: '#d4d4d4',
        string: '#ce9178',
        number: '#b5cea8',
        constant: '#4fc1ff',
        variable: '#9cdcfe',
        property: '#9cdcfe',
        fn: '#dcdcaa',
        type: '#4ec9b0',
        tag: '#569cd6',
        attribute: '#9cdcfe',
        regexp: '#d16969',
        punctuation: '#d4d4d4',
        cssClass: '#d7ba7d',
      },
    });
    const bg = theme.uiColors['ms-bg-activity']!;
    const match = bg.match(/^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*([0-9.]+)\s*\)$/i);
    expect(match).not.toBeNull();
    const alpha = parseFloat(match![1]!);
    expect(alpha).toBeGreaterThanOrEqual(0.33);
    expect(alpha).toBeLessThanOrEqual(0.66);
  });
});
