import assert from 'node:assert/strict';
import { TextModel } from '../src/common/model/TextModel';
import { ModelController } from '../src/browser/editor/modelController';
import { CodeActionController } from '../src/contrib/codeAction/CodeActionController';
import { ReferencesController } from '../src/contrib/referencesPeek/ReferencesController';
import { SemanticTokensController } from '../src/contrib/semanticTokens/SemanticTokensController';
import { languageFeatures } from '../src/common/languages/languageFeaturesService';
import { Uri } from '../src/common/core/uri';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

function makeCommandService() {
  const map = new Map<string, (...args: any[]) => any>();
  return {
    registerCommand(id: string, handler: (...args: any[]) => any) {
      map.set(id, handler);
      return { dispose: () => { map.delete(id); } };
    },
    async executeCommand(id: string, ...args: any[]) {
      const fn = map.get(id);
      if (!fn) return undefined;
      return await Promise.resolve(fn(...args));
    },
    has(id: string) {
      return map.has(id);
    },
  };
}

function makeFakeHost(model: TextModel, langId = 'typescript') {
  const cmds = makeCommandService();
  const executedExternal: Array<{ id: string; args: any[] }> = [];
  let undoStops = 0;
  let applyWorkspaceEditCalls = 0;
  let lastShownViewZone: any = null;

  const ctrl = new ModelController({
    externalModel: {
      uri: Uri.file('/workspace/test.ts'),
      uriString: 'file:///workspace/test.ts',
      getValue: () => model.getValue(),
      setValue: (v: string) => model.setValue(v),
      getValueInRange: (r) => model.getValueInRange(r),
      getLineCount: () => model.getLineCount(),
      getLineContent: (ln) => model.getLineContent(ln),
      getLineLength: (ln) => model.getLineLength(ln),
      getLineMinColumn: (ln) => model.getLineMinColumn(ln),
      getLineMaxColumn: (ln) => model.getLineMaxColumn(ln),
      getLineFirstNonWhitespaceColumn: (ln) => model.getLineFirstNonWhitespaceColumn(ln),
      getLineLastNonWhitespaceColumn: (ln) => model.getLineLastNonWhitespaceColumn(ln),
      getLinesContent: () => model.getLinesContent(),
      getFullModelRange: () => model.getFullModelRange(),
      getOffsetAt: (p) => model.getOffsetAt(p.lineNumber, p.column),
      getPositionAt: (o) => model.getPositionAt(o),
      validatePosition: (p) => model.validatePosition(p),
      validateRange: (r) => model.validateRange(r),
      modifyPosition: (p, off) => model.modifyPosition(p, off),
      getWordAtPosition: (p) => model.getWordAtPosition(p),
      getWordUntilPosition: (p) => model.getWordUntilPosition(p),
      findMatches: (s, r, re, mc, ws, cm, lim) => model.findMatches(s, r, re, mc, ws, cm, lim),
      findNextMatch: (s, st, re, mc, ws, cm) => model.findNextMatch(s, st, re, mc, ws, cm),
      findPreviousMatch: (s, st, re, mc, ws, cm) => model.findPreviousMatch(s, st, re, mc, ws, cm),
      getVersionId: () => model.getVersionId(),
      getAlternativeVersionId: () => model.getVersionId(),
      getLanguageId: () => langId,
      getEOL: () => model.getEOL(),
      setEOL: (eol) => model.setEOL(eol),
      getOptions: () => model.getOptions(),
      updateOptions: (opts) => model.updateOptions(opts),
      detectIndentation: (s, t) => model.detectIndentation(s, t),
      pushStackElement: () => model.pushStackElement(),
      applyEdits: (ops) => model.applyEdits(ops),
      pushEditOperations: (b, ops, c) => {
        const res = model.applyEdits(ops);
        return c ? c(res) : b;
      },
      isDisposed: () => false,
      isAttachedToEditor: () => true,
      onDidChangeContent: () => ({ dispose: () => {} }),
      onDidChangeLanguage: () => ({ dispose: () => {} }),
      onDidChangeOptions: () => ({ dispose: () => {} }),
    },
  });

  const host: any = {
    root: {},
    initialOptions: {
      fontSize: 14,
      lineHeight: 20,
      fontFamily: 'monospace',
      tabSize: 2,
      lightbulb: { enabled: 'off' },
      colorDecorators: false,
    },
    selection: { anchor: { lineNumber: 1, column: 1 }, active: { lineNumber: 1, column: 1 } },
    view: {
      contentLeft: 40,
      cssHeight: 400,
      getTopInset: () => 0,
      screenPosOf: () => ({ x: 40, y: 10, h: 20 }),
      caretScreenPos: () => ({ x: 40, y: 10, h: 20 }),
      setViewZone: (z: any) => { lastShownViewZone = z; },
      getViewZoneScreenRect: () => ({ top: 30, height: 232 }),
      paint: () => {},
      setLineSemanticTokensProvider: () => {},
    },
    commands: {
      registerCommand: (id: string, handler: (...args: any[]) => any) => cmds.registerCommand(id, handler),
    },
    keybindings: { add: () => {} },
    isDisposed: () => false,
    isPeekEditor: false,
    getModel: () => model,
    getModelUriKey: () => ctrl.modelUriKey,
    modelAsFeatureLike: () => ({ ...ctrl.asFeatureLike(), getLanguageId: () => langId }),
    getSelection: () => ({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }),
    getPosition: () => ({ lineNumber: 1, column: 1 }),
    getLanguageIdAtPosition: () => langId,
    getMarkers: () => [],
    getFontSize: () => 14,
    getLineHeight: () => 20,
    getFontFamily: () => 'monospace',
    getTabSize: () => 2,
    getMinimapWidth: () => 0,
    getTheme: () => ({}),
    wordAtPosition: (ln: number, col: number) => model.getWordAtPosition({ lineNumber: ln, column: col }),
    focus: () => {},
    pushUndoStop: () => { undoStops++; model.pushStackElement(); return true; },
    applyWorkspaceEdit: (edit: any) => {
      applyWorkspaceEditCalls++;
      return ctrl.applyWorkspaceEdit(edit, (edits) => {
        model.applyEdits(edits.map((te: any) => ({ range: te.range, text: te.text })));
        return true;
      });
    },
    executeCommand: async (id: string, ...args: any[]) => {
      executedExternal.push({ id, args });
      if (cmds.has(id)) return await cmds.executeCommand(id, ...args);
      return id === 'mscode.applyWorkspaceEdit' ? true : undefined;
    },
    createNestedEditor: () => ({
      setTheme: () => {},
      dispose: () => {},
      deltaDecorations: () => [],
      setSelection: () => {},
      revealLineInCenter: () => {},
      layout: () => {},
      focus: () => {},
      getPosition: () => ({ lineNumber: 1, column: 1 }),
      onDidChangeCursorSelection: () => ({ dispose: () => {} }),
      onDidChangeMarkers: () => ({ dispose: () => {} }),
    }),
    jumpToLocation: () => {},
  };

  return {
    host,
    cmds,
    ctrl,
    getUndoStops: () => undoStops,
    getApplyCalls: () => applyWorkspaceEditCalls,
    getExecuted: () => executedExternal,
    getViewZone: () => lastShownViewZone,
  };
}

await test('ModelController.applyWorkspaceEdit skips edits with stale versionId and applies matching versionId', () => {
  const ctrl = new ModelController({ uri: 'file:///workspace/a.ts', value: 'const x = 1;' });
  const initialVersion = ctrl.model.getVersionId();

  const staleApplied = ctrl.applyWorkspaceEdit(
    {
      edits: [
        {
          resource: Uri.parse('file:///workspace/a.ts'),
          versionId: initialVersion + 999,
          textEdit: { range: { startLineNumber: 1, startColumn: 7, endLineNumber: 1, endColumn: 8 }, text: 'y' },
        },
      ],
    },
    (edits) => {
      ctrl.model.applyEdits(edits.map((e) => ({ range: e.range, text: e.text })));
      return true;
    },
  );
  assert.equal(staleApplied, false);
  assert.equal(ctrl.model.getValue(), 'const x = 1;');

  const validApplied = ctrl.applyWorkspaceEdit(
    {
      edits: [
        {
          resource: Uri.parse('file:///workspace/a.ts'),
          versionId: initialVersion,
          textEdit: { range: { startLineNumber: 1, startColumn: 7, endLineNumber: 1, endColumn: 8 }, text: 'y' },
        },
      ],
    },
    (edits) => {
      ctrl.model.applyEdits(edits.map((e) => ({ range: e.range, text: e.text })));
      return true;
    },
  );
  assert.equal(validApplied, true);
  assert.equal(ctrl.model.getValue(), 'const y = 1;');
  ctrl.dispose();
});

await test('CodeActionController registers refactor/source commands, resolves before apply, wraps undo stops, and delegates cross-file edits', async () => {
  const model = new TextModel('import { b, a } from "./x";\nconst v = 1;');
  const env = makeFakeHost(model, 'typescript');
  const controller = new CodeActionController(env.host);

  assert.ok(env.cmds.has('editor.action.refactor'));
  assert.ok(env.cmds.has('editor.action.sourceAction'));
  assert.ok(env.cmds.has('editor.action.organizeImports'));
  assert.ok(env.cmds.has('editor.action.fixAll'));

  const callOrder: string[] = [];
  const sub = languageFeatures.registerCodeActionProvider('typescript', {
    provideCodeActions: () => [
      {
        title: 'Disabled Action',
        kind: 'quickfix',
        disabled: { reason: 'No fix available' },
        edit: { edits: [{ resource: Uri.file('/workspace/test.ts'), textEdit: { range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, text: 'BAD' } }] },
      },
      {
        title: 'Organize Imports',
        kind: 'source.organizeImports',
        isPreferred: true,
      },
    ],
    resolveCodeAction: (action: any) => {
      callOrder.push('resolve');
      return {
        ...action,
        edit: {
          edits: [
            {
              resource: Uri.file('/workspace/other.ts'),
              textEdit: { range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, text: '// cross-file\n' },
            },
          ],
        },
        command: { id: '_typescript.postApply', title: 'Post Apply', arguments: ['arg1'] },
      };
    },
  });

  // 1. Running organizeImports with applySingle executes single enabled resolved action
  const ok = await env.cmds.executeCommand('editor.action.organizeImports');
  assert.equal(ok, true);
  assert.deepEqual(callOrder, ['resolve']);
  assert.equal(env.getUndoStops(), 2); // push before + push after
  assert.deepEqual(
    env.getExecuted().map((e) => e.id),
    ['mscode.applyWorkspaceEdit', '_typescript.postApply'],
  );
  assert.deepEqual(env.getExecuted()[1]!.args, ['arg1']);
  assert.equal(model.getValue(), 'import { b, a } from "./x";\nconst v = 1;'); // disabled action did NOT run

  sub.dispose();
  controller.dispose();
});

await test('ReferencesController handles editor.action.showReferences and java.show.references with 0-based LSP args', async () => {
  const model = new TextModel('function greet() {}\ngreet();');
  const env = makeFakeHost(model, 'java');
  const refs = new ReferencesController(env.host);

  assert.ok(env.cmds.has('editor.action.showReferences'));
  assert.ok(env.cmds.has('java.show.references'));

  // Minimal DOM global shim for ReferencesPeekView
  const origDoc = (globalThis as any).document;
  const makeEl = () => ({
    style: { setProperty() {} } as any,
    className: '',
    textContent: '',
    children: [],
    scrollTop: 0,
    appendChild() {},
    addEventListener() {},
    removeEventListener() {},
    remove() {},
    focus() {},
    scrollIntoView() {},
    contains: () => false,
    querySelector: () => null,
    querySelectorAll: () => [],
    setAttribute() {},
    replaceChildren() {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  });
  (globalThis as any).document = {
    createElement: makeEl,
    createTextNode: (t: string) => ({ textContent: t }),
    querySelector: () => makeEl(),
    head: makeEl(),
    body: makeEl(),
  };
  Object.assign(env.host.root, makeEl());
  try {
    const shown = await env.cmds.executeCommand(
      'java.show.references',
      'file:///workspace/test.ts',
      { line: 0, character: 9 },
      [
        {
          uri: 'file:///workspace/test.ts',
          range: { start: { line: 1, character: 0 }, end: { line: 1, character: 5 } },
        },
      ],
    );
    assert.equal(shown, true);
    assert.equal(env.getViewZone()?.id, 'references-peek');
    assert.equal(env.getViewZone()?.afterLineNumber, 1);
  } finally {
    (globalThis as any).document = origDoc;
    refs.dispose();
  }
});

await test('SemanticTokensController subscribes to onDidChangeSemanticTokens provider event', () => {
  const model = new TextModel('const a = 1;', 'typescript');
  const env = makeFakeHost(model, 'typescript');
  let listenerCount = 0;
  let registeredListener: (() => void) | null = null;

  const sub = languageFeatures.registerDocumentSemanticTokensProvider('typescript', {
    getLegend: () => ({ tokenTypes: ['variable'], tokenModifiers: [] }),
    onDidChangeSemanticTokens: (cb: () => void) => {
      listenerCount++;
      registeredListener = cb;
      return { dispose: () => { listenerCount--; } };
    },
    provideDocumentSemanticTokens: () => ({ data: new Uint32Array() }),
  });

  const sem = new SemanticTokensController(env.host);
  sem.onModelChange(model);
  assert.ok(listenerCount >= 1);
  assert.equal(typeof registeredListener, 'function');

  sem.dispose();
  sub.dispose();
});

console.log(`\nAll ${passed} code-action-upgrade tests passed.`);
