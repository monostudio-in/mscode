import { describe, expect, test, beforeEach } from 'bun:test';
import {
  isAllowedLoopbackUrl,
  isValidModalMessageOrigin,
  registerExtensionPermissions,
  unregisterExtensionPermissions,
  useExtensionModalStore,
} from '@/store/extensionModalStore';
import { createModalAPI } from '@/core/extensionAPI/modules/window/modalAPI';
import { buildEnvExportPrefix, posixShellQuote } from '@/core/extensionAPI/tasks/envUtils';
import { findTracebackLinksInLine } from '@/features/termis/components/terminal/core/tracebackLinkProvider';

describe('Custom Modal loopback URL & origin security', () => {
  test('accepts strict loopback HTTP URLs with explicit port', () => {
    expect(isAllowedLoopbackUrl('http://127.0.0.1:43210/?t=secret')).toEqual({
      allowed: true,
      origin: 'http://127.0.0.1:43210',
    });
    expect(isAllowedLoopbackUrl('http://localhost:8080/')).toEqual({
      allowed: true,
      origin: 'http://localhost:8080',
    });
  });

  test('rejects non-loopback, non-http, missing-port, or credentialed URLs', () => {
    expect(isAllowedLoopbackUrl('https://127.0.0.1:8080/').allowed).toBe(false);
    expect(isAllowedLoopbackUrl('http://127.0.0.1/').allowed).toBe(false);
    expect(isAllowedLoopbackUrl('http://0.0.0.0:8080/').allowed).toBe(false);
    expect(isAllowedLoopbackUrl('http://192.168.1.5:8080/').allowed).toBe(false);
    expect(isAllowedLoopbackUrl('https://example.com:443/').allowed).toBe(false);
    expect(isAllowedLoopbackUrl('http://user:pass@127.0.0.1:8080/').allowed).toBe(false);
    expect(isAllowedLoopbackUrl('javascript:alert(1)').allowed).toBe(false);
    expect(isAllowedLoopbackUrl('file:///etc/passwd').allowed).toBe(false);
  });

  test('validates postMessage origin and per-modal nonce', () => {
    expect(
      isValidModalMessageOrigin('http://127.0.0.1:5000', 'http://127.0.0.1:5000', 'n123', 'n123'),
    ).toBe(true);
    expect(
      isValidModalMessageOrigin('http://127.0.0.1:5001', 'http://127.0.0.1:5000', 'n123', 'n123'),
    ).toBe(false);
    expect(
      isValidModalMessageOrigin('http://127.0.0.1:5000', 'http://127.0.0.1:5000', 'wrong', 'n123'),
    ).toBe(false);
    expect(isValidModalMessageOrigin('null', null, 'n123', 'n123')).toBe(true);
    expect(isValidModalMessageOrigin('https://evil.example', null, 'n123', 'n123')).toBe(false);
  });
});

describe('useExtensionModalStore limits, permissions, and cleanup', () => {
  beforeEach(() => {
    useExtensionModalStore.getState().resetAll();
    unregisterExtensionPermissions('ext.a');
    unregisterExtensionPermissions('ext.b');
    unregisterExtensionPermissions('ext.c');
    unregisterExtensionPermissions('ext.d');
  });

  test('enforces max 1 modal per extension and max 3 total', () => {
    const closedReasons: string[] = [];
    const h1 = useExtensionModalStore.getState().openModal('ext.a', {
      title: 'A1',
      url: 'http://127.0.0.1:5100/?t=1',
    });
    h1.onDidClose((e) => closedReasons.push(`A1:${e.reason}`));
    expect(useExtensionModalStore.getState().modals[0]?.options.closeOnBackdrop).toBe(false);

    // Second modal from same extension replaces the first
    const h2 = useExtensionModalStore.getState().openModal('ext.a', {
      title: 'A2',
      url: 'http://127.0.0.1:5101/?t=2',
    });
    h2.onDidClose((e) => closedReasons.push(`A2:${e.reason}`));
    expect(useExtensionModalStore.getState().modals.length).toBe(1);
    expect(closedReasons).toContain('A1:api');

    // Open from 3 more extensions -> max 3 total evicts oldest (ext.a / A2)
    useExtensionModalStore.getState().openModal('ext.b', { title: 'B', html: '<p>B</p>' });
    useExtensionModalStore.getState().openModal('ext.c', { title: 'C', html: '<p>C</p>' });
    expect(useExtensionModalStore.getState().modals.length).toBe(3);

    useExtensionModalStore.getState().openModal('ext.d', { title: 'D', html: '<p>D</p>' });
    expect(useExtensionModalStore.getState().modals.length).toBe(3);
    expect(closedReasons).toContain('A2:api');
    expect(useExtensionModalStore.getState().modals.map((m) => m.extId)).toEqual([
      'ext.b',
      'ext.c',
      'ext.d',
    ]);
  });

  test('cleans up extension modals on extension deactivation and Back button', () => {
    const reasons: string[] = [];
    const hb = useExtensionModalStore.getState().openModal('ext.b', { title: 'B', html: '<div/>' });
    const hc = useExtensionModalStore.getState().openModal('ext.c', { title: 'C', html: '<div/>' });
    hb.onDidClose((e) => reasons.push(`B:${e.reason}`));
    hc.onDidClose((e) => reasons.push(`C:${e.reason}`));

    // Back closes topmost (C)
    expect(useExtensionModalStore.getState().closeTopmost('back')).toBe(true);
    expect(reasons).toEqual(['C:back']);

    // Deactivation closes remaining (B)
    useExtensionModalStore.getState().closeByExtension('ext.b');
    expect(reasons).toEqual(['C:back', 'B:extension-disposed']);
    expect(useExtensionModalStore.getState().modals.length).toBe(0);
  });

  test('enforces ui.customModal permission via modalAPI while preserving showModalDialog', () => {
    registerExtensionPermissions('ext.a', []);
    const apiNoPerm = createModalAPI('ext.a');
    expect(typeof apiNoPerm.showModalDialog).toBe('function');
    expect(() => apiNoPerm.showCustomModal({ title: 'Blocked', html: '<p>x</p>' })).toThrow(
      /ui\.customModal/,
    );

    registerExtensionPermissions('ext.b', ['ui.customModal']);
    const apiWithPerm = createModalAPI('ext.b');
    const handle = apiWithPerm.showCustomModal({
      title: 'Allowed',
      url: 'http://127.0.0.1:5200/?t=ok',
    });
    expect(handle.id).toBeTruthy();
    handle.close();
  });
});

describe('Task env injection & traceback link parsing', () => {
  test('serializes safe env variables and rejects shell-injecting keys', () => {
    expect(posixShellQuote("a'b")).toBe(`'a'\\''b'`);
    const prefix = buildEnvExportPrefix({
      PYTHONPATH: '/home/user/.mscode/pylib',
      MPLBACKEND: 'module://mscode_display.mpl_backend',
      NOTE: "it's ok",
    });
    expect(prefix).toContain(`export PYTHONPATH='/home/user/.mscode/pylib';`);
    expect(prefix).toContain(`export MPLBACKEND='module://mscode_display.mpl_backend';`);
    expect(prefix).toContain(`export NOTE='it'\\''s ok';`);

    expect(() => buildEnvExportPrefix({ 'BAD;rm -rf /': '1' })).toThrow(/Invalid environment variable/);
    expect(() => buildEnvExportPrefix({ '123INVALID': '1' })).toThrow(/Invalid environment variable/);
  });

  test('parses Python tracebacks and generic file:line references', () => {
    const pyLine = '  File "/storage/emulated/0/Ay/app.py", line 42, in main';
    const pyMatches = findTracebackLinksInLine(pyLine);
    expect(pyMatches.length).toBe(1);
    expect(pyMatches[0]?.filePath).toBe('/storage/emulated/0/Ay/app.py');
    expect(pyMatches[0]?.line).toBe(42);

    expect(findTracebackLinksInLine('  File "<stdin>", line 1')).toEqual([]);

    const generic = findTracebackLinksInLine('Error at ./src/calc.py:18:5 failed');
    expect(generic.length).toBe(1);
    expect(generic[0]?.filePath).toBe('./src/calc.py');
    expect(generic[0]?.line).toBe(18);
    expect(generic[0]?.column).toBe(5);
  });
});

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  detectDisplayUsage,
  detectPipNativeCompileFailure,
  parseMissingModule,
  resolveMissingModule,
  shouldEnableDisplay,
} from '../../external/python/src/displayDetector.js';
import {
  PACKAGE_PROFILES,
  buildVenvEnsureCommand,
  resolvePythonBackend,
  resolveVenvDirExpr,
} from '../../external/python/src/packageProfiles.js';
import {
  DOCTOR_CODES,
  classifyInterpreterResult,
} from '../../external/python/src/doctor.js';
import { resolveRunContext } from '../../external/python/src/runner.js';
import { buildPylibSyncCommand, buildPylibSyncSteps } from '../../external/python/src/pylibMaterializer.js';

describe('Python extension display detection, package profiles, and Doctor', () => {
  test('detects turtle, matplotlib, PIL, and tkinter while ignoring comments', () => {
    expect(detectDisplayUsage('# import turtle\nprint("hi")').needsDisplay).toBe(false);
    expect(detectDisplayUsage('import turtle\nt = turtle.Turtle()').turtle).toBe(true);
    expect(detectDisplayUsage('from matplotlib import pyplot as plt').matplotlib).toBe(true);
    expect(detectDisplayUsage('from PIL import Image').pillow).toBe(true);
    expect(detectDisplayUsage('import tkinter as tk').tkinter).toBe(true);

    expect(shouldEnableDisplay('print(1)', 'auto', false)).toBe(false);
    expect(shouldEnableDisplay('print(1)', 'always', false)).toBe(true);
    expect(shouldEnableDisplay('import turtle', 'off', false)).toBe(false);
    expect(shouldEnableDisplay('print(1)', 'off', true)).toBe(true);
  });

  test('parses ModuleNotFoundError and maps imports to profiles or pip packages', () => {
    expect(parseMissingModule("ModuleNotFoundError: No module named 'PIL.Image'")).toBe('PIL');
    expect(resolveMissingModule('PIL')).toMatchObject({ profileId: 'image', kind: 'system' });
    expect(resolveMissingModule('numpy')).toMatchObject({ profileId: 'data-science', kind: 'system' });
    expect(resolveMissingModule('yaml')).toMatchObject({ pipName: 'pyyaml', kind: 'pip' });
    expect(resolveMissingModule('bs4')).toMatchObject({ pipName: 'beautifulsoup4', kind: 'pip' });
    expect(resolveMissingModule('cv2')).toMatchObject({ kind: 'native-unsupported' });

    expect(
      detectPipNativeCompileFailure('ERROR: Failed building wheel for cryptography\nCargo, the Rust package manager'),
    ).toBe('crypto-web');
  });

  test('classifies Python Doctor interpreter/linker failures and builds PEP 668 venv', () => {
    expect(classifyInterpreterResult(0, 'Python 3.12.3')).toMatchObject({ ok: true, code: DOCTOR_CODES.OK });
    expect(classifyInterpreterResult(1, 'CANNOT LINK EXECUTABLE "python": library "libc++_shared.so" not found')).toMatchObject({
      ok: false,
      code: DOCTOR_CODES.LINKER_FAIL,
    });
    expect(classifyInterpreterResult(127, 'sh: python3: not found')).toMatchObject({
      ok: false,
      code: DOCTOR_CODES.PYTHON_MISSING,
    });

    const venvCmd = buildVenvEnsureCommand('/storage/emulated/0/app');
    expect(venvCmd).toContain('--system-site-packages');
    expect(venvCmd).toContain('.mscode/venvs/');
    // Must NEVER create venv on Android noexec/no-symlink shared storage
    expect(venvCmd).not.toContain('/storage/emulated/0/app/.mscode/venv');
    expect(resolveVenvDirExpr('/storage/emulated/0/Ay/game9')).toContain('.mscode/venvs/game9_');
    expect(resolveMissingModule('turtle')).toMatchObject({ kind: 'display-builtin' });
    expect(resolveMissingModule('tkinter')).toMatchObject({ kind: 'native-unsupported' });
    expect(PACKAGE_PROFILES.length).toBe(4);
    expect(resolvePythonBackend((_k, d) => d)).toBe('proot');
  });

  test('resolves run cwd, pylib sync script, and manifest/settings contracts', () => {
    const ctx = resolveRunContext(
      'file:///storage/emulated/0/proj/sub/main.py',
      '/storage/emulated/0/proj',
      (k, d) => (k === 'python.run.cwd' ? 'workspace' : d),
    );
    expect(ctx.cwd).toBe('/storage/emulated/0/proj');
    expect(ctx.fileName).toBe('main.py');
    expect(ctx.addWorkspaceToPath).toBe(true);

    const syncCmd = buildPylibSyncCommand();
    expect(syncCmd).toContain('mscode_display/__init__.py');
    expect(syncCmd).toContain('mscode_display/builtin_turtle.py');
    expect(syncCmd).toContain('mscode_display/viewer.html');

    // Every chunked step must stay well below Android's 128 KB MAX_ARG_STRLEN E2BIG limit
    const steps = buildPylibSyncSteps();
    expect(steps.length).toBeGreaterThan(5);
    for (const step of steps) {
      expect(step.length).toBeLessThan(32768);
    }

    const pyRoot = join(import.meta.dir, '../../external/python');
    const manifest = JSON.parse(readFileSync(join(pyRoot, 'manifest.json'), 'utf-8'));
    expect(manifest.permissions).toContain('ui.customModal');
    expect(manifest.permissions).toContain('terminal.exec');
    // Python runner pushes into shared Play button via menus API, not duplicate three-dot menu
    expect(manifest.contributes.menus).toBeUndefined();

    const settings = JSON.parse(readFileSync(join(pyRoot, 'settings.json'), 'utf-8'));
    const requiredSettings = [
      'python.display.mode',
      'python.display.turtle',
      'python.display.matplotlib',
      'python.display.pillow',
      'python.display.presentation',
      'python.display.keepOpenAfterExit',
      'python.display.autoClose',
      'python.display.maxFps',
      'python.display.maxDpr',
      'python.display.saveFolder',
      'python.packages.backend',
      'python.venv.mode',
      'python.packages.confirmInstall',
      'python.run.restartBehavior',
      'python.run.interactiveAfterRun',
      'python.run.cwd',
      'python.run.addWorkspaceToPath',
    ];
    for (const key of requiredSettings) {
      expect(settings[key]).toBeDefined();
      expect(typeof settings[key].description).toBe('string');
      expect(settings[key].description.length).toBeGreaterThan(5);
    }
  });

  test('resolves Python backend from terminal.defaultExecMode and session override, and builds safe selector', async () => {
    const { buildPythonSelector } = await import('../../external/python/src/runner.js');

    // Respects terminal.defaultExecMode when python.packages.backend is auto
    expect(
      resolvePythonBackend((k, d) => (k === 'terminal.defaultExecMode' ? 'native' : d)),
    ).toBe('native');

    // Session override for .py wins over global default without changing settings
    const fakeSwitch = {
      getSessionOverride: (ext: string) => (ext === '.py' ? 'proot' : null),
      getDefaultBackend: () => 'native',
    };
    expect(
      resolvePythonBackend((k, d) => (k === 'terminal.defaultExecMode' ? 'native' : d), fakeSwitch),
    ).toBe('proot');

    const selector = buildPythonSelector('${HOME}/.mscode/venvs/proj/bin/python', 'auto');
    expect(selector).toContain('MSCODE_VENV_PY');
    expect(selector).toContain('command -v python3');
    expect(selector).toContain('exit 127');
  });

  test('buildShellPathExpr expands shell variables and createDisplayController opens modal from ${HOME} handshake', async () => {
    const { buildShellPathExpr, createDisplayController } = await import(
      '../../external/python/src/displayController.js'
    );

    const hsExpr = '${HOME:-${TMPDIR:-/tmp}}/.mscode/run/hs_123.json';
    expect(buildShellPathExpr(hsExpr)).toBe(`"${hsExpr}"`);
    expect(buildShellPathExpr("/tmp/my folder/it's.json")).toBe(`'/tmp/my folder/it'\\''s.json'`);

    const polledCommands: string[] = [];
    const openedModals: Array<{ id?: string; url?: string; title?: string }> = [];
    const openedHandshakes: Array<{ url?: string }> = [];

    const fakeTasks = {
      execute(cmd: string, onData: (chunk: string) => void) {
        polledCommands.push(cmd);
        onData(
          'banner line\n' +
            JSON.stringify({
              v: 1,
              mode: 'turtle',
              url: 'http://127.0.0.1:45678/?t=abc',
              title: 'Mono Studio Turtle Test',
            }) +
            '\n',
        );
        return {
          result: Promise.resolve({ exitCode: 0 }),
          kill: () => {},
        };
      },
    };

    const fakeWindow = {
      showCustomModal(opts: { id?: string; url?: string; title?: string }) {
        openedModals.push(opts);
        return {
          onDidClickFooterAction: () => {},
          onDidReceiveMessage: () => {},
          onDidClose: () => {},
          postMessage: () => {},
          update: () => {},
          close: () => {},
        };
      },
      showErrorMessage: () => {},
      showInformationMessage: () => {},
    };

    const ctrl = createDisplayController({
      window: fakeWindow,
      tasks: fakeTasks,
      workspacePath: '/storage/emulated/0/proj',
      getSetting: (_k: string, d: unknown) => d,
      title: 'test.py',
      handshakePath: hsExpr,
      execType: 'native',
      onStopRequested: () => {},
      onDisplayOpened: (hs: { url?: string }) => openedHandshakes.push(hs),
    });

    ctrl.startWatching();
    await new Promise((r) => setTimeout(r, 200));
    ctrl.dispose();

    expect(polledCommands.length).toBe(1);
    expect(polledCommands[0]).toContain(`HS_PATH="${hsExpr}"`);
    expect(openedModals.length).toBe(1);
    expect(openedModals[0]).toMatchObject({
      id: 'ms-python.display',
      url: 'http://127.0.0.1:45678/?t=abc',
      title: 'Mono Studio Turtle Test',
    });
    expect(openedHandshakes.length).toBe(1);
  });
});

import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useModalStore } from '@/store/modalStore';
import {
  clearSessionOverrides,
  getSessionOverride,
  normalizeFileExtension,
  offerFallbackOnError,
  resolveExecBackend,
} from '@/core/extensionAPI/modules/terminalSwitch';

describe('terminalSwitch per-extension Use/Try policy & session checkbox', () => {
  beforeEach(() => {
    clearSessionOverrides();
    useSettingsStore.setState((s) => ({
      ...s,
      settings: {
        ...s.settings,
        'terminal.defaultExecMode': 'proot',
      },
    }));
  });

  test('normalizes extensions from filenames and bare extensions', () => {
    expect(normalizeFileExtension('.KT')).toBe('.kt');
    expect(normalizeFileExtension('main.dart')).toBe('.dart');
    expect(normalizeFileExtension('/storage/emulated/0/app.py')).toBe('.py');
    expect(normalizeFileExtension('rs')).toBe('.rs');
  });

  test('runs non-preRunOffer languages silently on current terminal without mutating global settings', async () => {
    let modalCalls = 0;
    const origShow = useModalStore.getState().showModalWithCheckbox;
    useModalStore.setState({
      showModalWithCheckbox: async () => {
        modalCalls++;
        return { button: null, checked: false };
      },
    });
    try {
      const res = await resolveExecBackend({
        backends: ['proot', 'native'],
        preferred: undefined,
        preRunOffer: false,
        fileExtension: '.py',
      });
      expect(res.backend).toBe('proot');
      expect(res.switched).toBe(false);
      expect(modalCalls).toBe(0);
      expect(useSettingsStore.getState().settings['terminal.defaultExecMode']).toBe('proot');
    } finally {
      useModalStore.setState({ showModalWithCheckbox: origShow });
    }
  });

  test('preRunOffer offers preferred backend with default-checked session checkbox and never flips global default', async () => {
    const capturedModals: Array<{ buttons?: string[]; checkbox?: { label: string; defaultChecked?: boolean } }> = [];
    const origShow = useModalStore.getState().showModalWithCheckbox;
    useModalStore.setState({
      showModalWithCheckbox: async (opts) => {
        capturedModals.push({ buttons: opts.buttons, checkbox: opts.checkbox });
        return { button: 'Use Android (Native)', checked: true };
      },
    });
    try {
      const first = await resolveExecBackend({
        backends: ['native', 'proot'],
        preferred: 'native',
        preRunOffer: true,
        fileExtension: '.kt',
        title: 'Code Runner',
      });
      expect(first.backend).toBe('native');
      expect(first.switched).toBe(false);
      expect(first.usedAlternateBackend).toBe(true);
      // Global setting MUST remain proot!
      expect(useSettingsStore.getState().settings['terminal.defaultExecMode']).toBe('proot');
      // Checkbox was ticked by default
      expect(capturedModals[0]?.checkbox?.defaultChecked).toBe(true);
      expect(capturedModals[0]?.checkbox?.label).toContain('.kt');
      expect(getSessionOverride('.kt')).toBe('native');

      // Second .kt run uses session override silently (no second modal)
      const second = await resolveExecBackend({
        backends: ['native', 'proot'],
        preferred: 'native',
        preRunOffer: true,
        fileExtension: '.kt',
      });
      expect(second.backend).toBe('native');
      expect(second.fromSessionOverride).toBe(true);
      expect(capturedModals.length).toBe(1);
    } finally {
      useModalStore.setState({ showModalWithCheckbox: origShow });
    }
  });

  test('offerFallbackOnError saves session override on Try without changing global terminal', async () => {
    const origShow = useModalStore.getState().showModalWithCheckbox;
    useModalStore.setState({
      showModalWithCheckbox: async (opts) => {
        expect(opts.checkbox?.defaultChecked).toBe(true);
        expect(opts.checkbox?.label).toContain('.dart');
        return { button: 'Try on Android (Native)', checked: true };
      },
    });
    try {
      const res = await offerFallbackOnError({
        currentBackend: 'proot',
        fileExtension: '.dart',
        title: 'Code Runner (Dart)',
        errorSummary: 'dart: not found',
      });
      expect(res).toEqual({ retry: true, backend: 'native', savedForSession: true });
      expect(getSessionOverride('.dart')).toBe('native');
      expect(useSettingsStore.getState().settings['terminal.defaultExecMode']).toBe('proot');
    } finally {
      useModalStore.setState({ showModalWithCheckbox: origShow });
    }
  });

  test('Code Runner policy only pre-offers for kotlin, rust, and dart and does not delegate Python', () => {
    const crPath = join(import.meta.dir, '../../external/coderunner/main.js');
    if (!existsSync(crPath)) return;
    const crSource = readFileSync(crPath, 'utf-8');
    expect(crSource).toMatch(/python:\s*\{\s*backends:\s*\['proot',\s*'native'\],\s*preferred:\s*undefined,\s*preRunOffer:\s*false/);
    expect(crSource).toMatch(/kotlin:\s*\{\s*backends:\s*\['native',\s*'proot'\],\s*preferred:\s*'native',\s*preRunOffer:\s*true/);
    expect(crSource).toMatch(/rust:\s*\{\s*backends:\s*\['proot',\s*'native'\],\s*preferred:\s*'proot',\s*preRunOffer:\s*true/);
    expect(crSource).toMatch(/dart:\s*\{\s*backends:\s*\['native',\s*'proot'\],\s*preferred:\s*'native',\s*preRunOffer:\s*true/);
    expect(crSource).toMatch(/java:\s*\{\s*backends:\s*\['native',\s*'proot'\],\s*preferred:\s*undefined,\s*preRunOffer:\s*false/);
    expect(crSource).not.toContain("commands.executeCommand('python.runFile'");
  });

  test('Shared Play menu merges Code Runner + Python runners and isolates disposal', async () => {
    const { getResolvedMenu, useMenuStore } = await import('@/store/menuStore');
    const { createMenusModule } = await import('@/core/extensionAPI/modules/menusModule');
    const { contextKeyService } = await import('@/core/keybindings/contextKeyService');

    useMenuStore.setState({ registeredMenus: {} });
    const crMenus = createMenusModule('coderunner');
    const pyMenus = createMenusModule('ms-python.python');

    const d1 = crMenus.registerItem('editor/title', {
      id: 'run',
      label: 'Run Code',
      icon: 'play',
      order: -1000,
      showOnlyWhenSubOptionAvailable: true,
      children: [
        {
          id: 'coderunner.run-action',
          label: 'Run with Code Runner',
          icon: 'play',
          order: 1,
          when: 'editorLangId == python || editorLangId == c',
          onClick: () => {},
        },
      ],
    });

    const d2 = pyMenus.registerItem('editor/title', {
      id: 'run',
      label: 'Run Code',
      icon: 'play',
      order: -1000,
      showOnlyWhenSubOptionAvailable: true,
      children: [
        {
          id: 'python.run-file',
          label: 'Run Python File',
          icon: 'play',
          order: 10,
          when: 'editorLangId == python',
          onClick: () => {},
        },
      ],
    });

    // Python file: dropdown with BOTH Code Runner and Python File
    contextKeyService.setContext('editorLangId', 'python');
    const pyItems = getResolvedMenu('editor/title', []);
    expect(pyItems.length).toBe(1);
    expect(pyItems[0]?.id).toBe('run');
    expect(pyItems[0]?.children?.map((c) => c.label)).toEqual([
      'Run with Code Runner',
      'Run Python File',
    ]);

    // C file: auto-flattens to Code Runner directly
    contextKeyService.setContext('editorLangId', 'c');
    const cItems = getResolvedMenu('editor/title', []);
    expect(cItems.length).toBe(1);
    expect(cItems[0]?.label).toBe('Run with Code Runner');

    // Markdown file: hides Play button completely
    contextKeyService.setContext('editorLangId', 'markdown');
    expect(getResolvedMenu('editor/title', [])).toEqual([]);

    // Disposing Python leaves Code Runner intact!
    d2.dispose();
    contextKeyService.setContext('editorLangId', 'python');
    const afterDispose = getResolvedMenu('editor/title', []);
    expect(afterDispose.length).toBe(1);
    expect(afterDispose[0]?.label).toBe('Run with Code Runner');

    d1.dispose();
    expect(getResolvedMenu('editor/title', [])).toEqual([]);
  });

  test('Extension modal defaults to popup (not fullscreen), persists user mode, and viewer uses borderless SVG buttons', async () => {
    const {
      loadSavedModalPresentation,
      saveModalPresentation,
      MODAL_PRESENTATION_STORAGE_KEY,
    } = await import('@/store/extensionModalStore');

    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
      },
    };
    try {
      store.delete(MODAL_PRESENTATION_STORAGE_KEY);
      expect(loadSavedModalPresentation()).toBe('modal');

      saveModalPresentation('page');
      expect(loadSavedModalPresentation()).toBe('page');

      saveModalPresentation('modal');
      expect(loadSavedModalPresentation()).toBe('modal');
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }

    const viewerHtml = readFileSync(
      join(import.meta.dir, '../../external/python/pylib/mscode_display/viewer.html'),
      'utf-8',
    );
    expect(viewerHtml).toContain('gap: 10px');
    expect(viewerHtml).toContain('border: none');
    expect(viewerHtml).toContain('background: transparent');
    expect(viewerHtml).toContain('<svg');
    expect(viewerHtml).toContain("type: 'haptic'");
    expect(viewerHtml).toContain('ResizeObserver');
  });

  test('Native Termux installs python-numpy + matplotlib and pure-Python wheel deps without forcing Alpine fallback', async () => {
    const { installPackageProfile } = await import('../../external/python/src/packageProfiles.js');
    const { resolveMissingModule } = await import('../../external/python/src/displayDetector.js');
    expect(
      detectPipNativeCompileFailure('CMake Error: Problem while running initial CMake\niconv is required, but was not found\nmatplotlib-3.11.2.tar.gz'),
    ).toBe('data-science');

    // Pure-Python runtime deps of Termux matplotlib map directly to PyPI pip packages
    expect(resolveMissingModule('packaging')).toMatchObject({ pipName: 'packaging', kind: 'pip' });
    expect(resolveMissingModule('pyparsing')).toMatchObject({ pipName: 'pyparsing', kind: 'pip' });
    expect(resolveMissingModule('cycler')).toMatchObject({ pipName: 'cycler', kind: 'pip' });
    expect(resolveMissingModule('fontTools')).toMatchObject({ pipName: 'fonttools', kind: 'pip' });
    expect(resolveMissingModule('dateutil')).toMatchObject({ pipName: 'python-dateutil', kind: 'pip' });
    expect(resolveMissingModule('six')).toMatchObject({ pipName: 'six', kind: 'pip' });

    const executed: Array<{ cmd: string; execType?: string }> = [];
    let modalShown = false;
    let failPipDeps = false;
    const infos: string[] = [];
    const errors: string[] = [];

    const fakeTasks = {
      execute(cmd: string, onData: (d: string) => void, opts: { execType?: string }) {
        executed.push({ cmd, execType: opts?.execType });
        if (cmd.startsWith('df -Pm')) onData('2048\n');
        if (failPipDeps && cmd.includes('pip install')) {
          return { result: Promise.resolve({ exitCode: 1 }), kill: () => {} };
        }
        return { result: Promise.resolve({ exitCode: 0 }), kill: () => {} };
      },
    };
    const fakeWindow = {
      showModalDialog: async () => {
        modalShown = true;
        return 'Cancel';
      },
      showInformationMessage: (msg: string) => { infos.push(msg); },
      showWarningMessage: () => {},
      showErrorMessage: (msg: string) => { errors.push(msg); },
    };

    // matplotlib / numpy on Native -> installs via pkg + pure-Python wheels, then verifies import numpy, matplotlib
    const nativeRes = await installPackageProfile({
      profileId: 'data-science',
      requestedModule: 'matplotlib',
      window: fakeWindow,
      tasks: fakeTasks,
      settingsApi: { update: () => {} },
      terminalSwitch: { getDefaultBackend: () => 'native', getSessionOverride: () => null },
      workspacePath: '/storage/emulated/0/proj',
      getSetting: (k: string, d: unknown) => (k === 'terminal.defaultExecMode' ? 'native' : d),
      setProgress: () => {},
    });
    expect(modalShown).toBe(false);
    expect(nativeRes).toMatchObject({ ok: true, backend: 'native', available: ['python-numpy', 'matplotlib'] });
    expect(executed.some((e) => e.cmd === 'pkg install -y python-numpy matplotlib' && e.execType === 'native')).toBe(true);
    const pipStep = executed.find((e) => e.cmd.includes('pip install') && e.execType === 'native');
    expect(pipStep?.cmd).toContain('--only-binary=:all:');
    expect(pipStep?.cmd).toContain('packaging pyparsing cycler python-dateutil fonttools');
    expect(pipStep?.cmd).toContain('PIP_CERT');
    expect(pipStep?.cmd).toContain('import packaging, pyparsing, cycler, dateutil, fontTools');
    expect(executed.some((e) => e.cmd.includes('import numpy, matplotlib') && e.execType === 'native')).toBe(true);
    expect(infos[0]).toContain('Android (Native)');

    // Failing the pure-Python wheel step surfaces PIP_DEPS_FAILED cleanly
    failPipDeps = true;
    const pipFailRes = await installPackageProfile({
      profileId: 'data-science',
      requestedModule: 'matplotlib',
      window: fakeWindow,
      tasks: fakeTasks,
      settingsApi: { update: () => {} },
      terminalSwitch: { getDefaultBackend: () => 'native', getSessionOverride: () => null },
      workspacePath: '/storage/emulated/0/proj',
      getSetting: (k: string, d: unknown) => (k === 'terminal.defaultExecMode' ? 'native' : d),
      setProgress: () => {},
    });
    expect(pipFailRes).toMatchObject({ ok: false, code: 'PIP_DEPS_FAILED', backend: 'native' });
    expect(errors.some((e) => e.includes('Python dependencies'))).toBe(true);
    failPipDeps = false;

    // PkgShellFragment runs _pkg_post_install for manual `pkg install matplotlib` AND heals already-installed matplotlib
    const pkgShell = readFileSync(
      join(import.meta.dir, '../android/app/src/main/java/com/editor/monostudio/terminal/initenv/PkgShellFragment.java'),
      'utf-8',
    );
    expect(pkgShell).toContain('_pkg_post_install()');
    expect(pkgShell).toContain('[ \\"$_p\\" = \\"matplotlib\\" ] && _pkg_post_install \\"$_p\\"');
    expect(pkgShell).toContain('packaging pyparsing cycler python-dateutil fonttools');
    expect(pkgShell).toContain('elf \\"$_pkg_py\\" -m pip install --no-input --only-binary=:all:');

    // pandas on Native -> offers Alpine fallback because pandas is not in termux-main
    const pandasRes = await installPackageProfile({
      profileId: 'data-science',
      requestedModule: 'pandas',
      window: fakeWindow,
      tasks: fakeTasks,
      settingsApi: { update: () => {} },
      terminalSwitch: { getDefaultBackend: () => 'native', getSessionOverride: () => null },
      workspacePath: '/storage/emulated/0/proj',
      getSetting: (k: string, d: unknown) => (k === 'terminal.defaultExecMode' ? 'native' : d),
      setProgress: () => {},
    });
    expect(modalShown).toBe(true);
    expect(pandasRes).toMatchObject({ ok: false, code: 'NATIVE_GATED' });
  });

  test('listSessionOverrides and clearSessionOverride selectively clear per-extension pins', async () => {
    const {
      setSessionOverride,
      listSessionOverrides,
      clearSessionOverride,
    } = await import('@/core/extensionAPI/modules/terminalSwitch');

    clearSessionOverrides();
    expect(listSessionOverrides()).toEqual([]);

    setSessionOverride('.py', 'proot');
    setSessionOverride('.kt', 'native');
    expect(listSessionOverrides()).toEqual([
      { extension: '.py', backend: 'proot' },
      { extension: '.kt', backend: 'native' },
    ]);

    expect(clearSessionOverride('py')).toBe(true);
    expect(clearSessionOverride('.rs')).toBe(false);
    expect(getSessionOverride('.py')).toBeNull();
    expect(getSessionOverride('.kt')).toBe('native');
    expect(listSessionOverrides()).toEqual([{ extension: '.kt', backend: 'native' }]);
    clearSessionOverrides();
  });
});

