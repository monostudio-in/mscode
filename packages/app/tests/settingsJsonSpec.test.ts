// packages/app/tests/settingsJsonSpec.test.ts
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let fsReadOverride: ((opts: any) => Promise<{ data: string }>) | null = null;
let fsWriteOverride: ((opts: any) => Promise<{ uri: string }>) | null = null;
const memoryCapDisk = new Map<string, string>();

mock.module('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA', Documents: 'DOCUMENTS', Cache: 'CACHE', External: 'EXTERNAL' },
  Encoding: { UTF8: 'utf8', ASCII: 'ascii', UTF16: 'utf16' },
  Filesystem: {
    readFile: async (opts: any) => {
      if (fsReadOverride) return fsReadOverride(opts);
      const key = `${opts?.directory ?? 'DATA'}:${opts?.path ?? ''}`;
      if (memoryCapDisk.has(key)) return { data: memoryCapDisk.get(key)! };
      throw new Error('File does not exist');
    },
    writeFile: async (opts: any) => {
      if (fsWriteOverride) return fsWriteOverride(opts);
      const key = `${opts?.directory ?? 'DATA'}:${opts?.path ?? ''}`;
      memoryCapDisk.set(key, String(opts?.data ?? ''));
      return { uri: `mock://${opts?.path ?? ''}` };
    },
    deleteFile: async (opts: any) => {
      const key = `${opts?.directory ?? 'DATA'}:${opts?.path ?? ''}`;
      memoryCapDisk.delete(key);
    },
    readdir: async () => ({ files: [] }),
  },
}));
import {
  EMPTY_SETTINGS_JSONC_TEMPLATE,
  generateDefaultSettingsJSONC,
  generateSettingsJsonSchema,
  modifyJsoncText,
  parseSettingsText,
} from '@/utils/jsoncUtils';
import {
  DEFAULT_SETTINGS_VIRTUAL_URI,
  onDidChangeSettingsText,
  SETTINGS_SCHEMA_VIRTUAL_URI,
  useSettingsStore,
  USER_SETTINGS_VIRTUAL_URI,
} from '@/features/settings/store/settingsStore';
import {
  getVirtualDocument,
  isReadOnlyVirtualDocument,
} from '@/core/services/virtualDocumentRegistry';
import { KEYBINDINGS_VIRTUAL_URI } from '@/core/keybindings/userKeybindingStore';
import { fs as appFs } from '@/core/fileSystem';
import { useToastStore } from '@/store/toastStore';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { registerSettingsActions } from '@/core/bootstrap/actions/settingsActions';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useTabStore } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { saveTabById } from '@/core/services/fileSaveService';
import {
  isVirtualOrInternalPath,
  resolveExplorerTargetParentPath,
} from '@/features/explorer/utils/explorerTargetPath';
import { isTrackableFilePath } from '@/core/services/fileMetadataService';

const PACKAGE_ROOT = join(import.meta.dirname, '..');

describe('Settings JSON Spec (User / Workspace / Default)', () => {
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    useToastStore.getState().clear();
    useEditorViewStateStore.setState({ viewStates: {} });
    useSettingsStore.setState({
      userOverrides: {},
      workspaceOverrides: {},
      userRawText: null,
      workspaceRawText: null,
      parseError: { user: null, workspace: null },
      workspacePath: null,
      activeScope: 'user',
    });
  });

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  test('parseSettingsText distinguishes empty, trailing-comma, non-object root, and syntax errors', () => {
    const emptyRes = parseSettingsText('');
    expect(emptyRes.ok).toBe(true);
    if (emptyRes.ok) {
      expect(emptyRes.isEmpty).toBe(true);
      expect(emptyRes.value).toEqual({});
    }

    const commentsOnly = parseSettingsText('// header comment\n/* block */\n');
    expect(commentsOnly.ok).toBe(true);
    if (commentsOnly.ok) {
      expect(commentsOnly.isEmpty).toBe(true);
    }

    const validJsonc = parseSettingsText(`{
      // keep me
      "editor.fontSize": 16,
    }`);
    expect(validJsonc.ok).toBe(true);
    if (validJsonc.ok) {
      expect(validJsonc.value).toEqual({ 'editor.fontSize': 16 });
    }

    const broken = parseSettingsText('{\n  "editor.fontSize": 16\n  "editor.tabSize": 2\n}');
    expect(broken.ok).toBe(false);
    if (!broken.ok) {
      expect(broken.errors.length).toBeGreaterThan(0);
    }

    const nonObject = parseSettingsText('[1, 2, 3]');
    expect(nonObject.ok).toBe(false);
  });

  test('broken workspace JSON preserves last-good overrides and blocks UI overwrites', async () => {
    const ws = '/test/ws-broken';
    const settingsPath = `${ws}/.mscode/settings.json`;
    const disk = new Map<string, string>([
      [
        settingsPath,
        `// workspace settings\n{\n  "editor.fontSize": 19,\n  "editor.tabSize": 4\n}\n`,
      ],
    ]);
    let writeCount = 0;

    const readSpy = spyOn(appFs, 'readFile').mockImplementation(async (p: string) => {
      if (disk.has(p)) return disk.get(p)!;
      throw new Error('ENOENT');
    });
    const writeSpy = spyOn(appFs, 'writeFile').mockImplementation(async (p: string, content: string) => {
      writeCount++;
      disk.set(p, content);
    });
    const mkdirSpy = spyOn(appFs, 'mkdir').mockImplementation(async () => {});
    cleanups.push(() => {
      readSpy.mockRestore();
      writeSpy.mockRestore();
      mkdirSpy.mockRestore();
    });

    await useSettingsStore.getState().loadWorkspaceSettings(ws);
    expect(useSettingsStore.getState().workspaceOverrides).toEqual({
      'editor.fontSize': 19,
      'editor.tabSize': 4,
    });
    expect(useSettingsStore.getState().parseError.workspace).toBeNull();

    // Break syntax on disk (missing comma & stray token)
    const brokenRaw = '{\n  "editor.fontSize": 19\n  broken_token\n}\n';
    disk.set(settingsPath, brokenRaw);
    await useSettingsStore.getState().loadWorkspaceSettings(ws);

    const stateAfterBroken = useSettingsStore.getState();
    expect(stateAfterBroken.parseError.workspace).not.toBeNull();
    expect(stateAfterBroken.workspaceOverrides).toEqual({
      'editor.fontSize': 19,
      'editor.tabSize': 4,
    });

    // Attempt UI edit while workspace JSON is broken
    useSettingsStore.getState().updateSetting('editor.wordWrap', 'on', 'workspace');
    await new Promise((r) => setTimeout(r, 300));

    expect(writeCount).toBe(0);
    expect(disk.get(settingsPath)).toBe(brokenRaw);
    expect(useSettingsStore.getState().workspaceOverrides['editor.wordWrap']).toBeUndefined();
    expect(
      useToastStore.getState().toasts.some((t) => /syntax errors/i.test(t.message)),
    ).toBe(true);
  });

  test('broken user JSON at boot keeps in-memory overrides intact without overwriting disk', async () => {
    const brokenDiskUser = '{\n  "editor.tabSize": 8\n  "invalid"\n}';
    let writeCalls = 0;

    useSettingsStore.setState({
      userOverrides: { 'editor.tabSize': 8 },
      userRawText: '{\n  "editor.tabSize": 8\n}\n',
    });

    fsReadOverride = async () => ({ data: brokenDiskUser });
    fsWriteOverride = async () => {
      writeCalls++;
      return { uri: 'mock://written' };
    };
    cleanups.push(() => {
      fsReadOverride = null;
      fsWriteOverride = null;
    });

    await useSettingsStore.getState().initSettings();

    expect(useSettingsStore.getState().parseError.user).not.toBeNull();
    expect(useSettingsStore.getState().userOverrides).toEqual({ 'editor.tabSize': 8 });
    expect(useSettingsStore.getState().userRawText).toBe(brokenDiskUser);

    useSettingsStore.getState().updateSetting('editor.fontSize', 20, 'user');
    await useSettingsStore.getState().saveSettingsToDisk();
    expect(writeCalls).toBe(0);
  });

  test('modifyJsoncText + updateSetting + [markdown] edit + reset preserve comments, order, and unknown keys', () => {
    const initial = [
      '// Top user comment',
      '{',
      '  // Custom ordering: unknown key first',
      '  "my.customExtension.flag": true,',
      '  "editor.tabSize": 2,',
      '  /* keep inline comment */',
      '  "editor.fontSize": 15',
      '}',
      '',
    ].join('\n');

    useSettingsStore.setState({
      userRawText: initial,
      userOverrides: {
        'my.customExtension.flag': true,
        'editor.tabSize': 2,
        'editor.fontSize': 15,
      },
      parseError: { user: null, workspace: null },
      activeScope: 'user',
    });

    // Update a single setting
    useSettingsStore.getState().updateSetting('editor.tabSize', 4, 'user');
    let raw = useSettingsStore.getState().userRawText!;
    expect(raw).toContain('// Top user comment');
    expect(raw).toContain('// Custom ordering: unknown key first');
    expect(raw).toContain('"my.customExtension.flag": true');
    expect(raw).toContain('/* keep inline comment */');
    expect(raw).toContain('"editor.tabSize": 4');
    expect(raw.indexOf('"my.customExtension.flag"')).toBeLessThan(
      raw.indexOf('"editor.tabSize"'),
    );
    expect(raw.indexOf('"editor.tabSize"')).toBeLessThan(raw.indexOf('"editor.fontSize"'));

    // Edit `[markdown]` language override
    useSettingsStore.getState().updateLanguageSetting('markdown', 'editor.wordWrap', 'on', 'user');
    raw = useSettingsStore.getState().userRawText!;
    const parsedWithLang = parseSettingsText(raw);
    expect(parsedWithLang.ok).toBe(true);
    if (parsedWithLang.ok) {
      expect(parsedWithLang.value['[markdown]']).toEqual({ 'editor.wordWrap': 'on' });
    }

    // Reset `editor.tabSize` removes only that key and keeps others
    useSettingsStore.getState().resetSetting('editor.tabSize', 'user');
    raw = useSettingsStore.getState().userRawText!;
    expect(raw).not.toContain('"editor.tabSize": 4');
    expect(raw).toContain('"my.customExtension.flag": true');
    expect(raw).toContain('"editor.fontSize": 15');

    // Resetting `[markdown]` property removes empty `[markdown]` block too
    useSettingsStore.getState().updateLanguageSetting('markdown', 'editor.wordWrap', undefined, 'user');
    raw = useSettingsStore.getState().userRawText!;
    const parsedAfterReset = parseSettingsText(raw);
    expect(parsedAfterReset.ok).toBe(true);
    if (parsedAfterReset.ok) {
      expect(parsedAfterReset.value['[markdown]']).toBeUndefined();
    }

    // Direct modifyJsoncText nested check
    const nested = modifyJsoncText('{\n  "a": 1\n}\n', ['[typescript]', 'editor.tabSize'], 2);
    expect(parseSettingsText(nested)).toMatchObject({
      ok: true,
      value: { a: 1, '[typescript]': { 'editor.tabSize': 2 } },
    });
  });

  test('opening missing workspace settings does NOT write disk or touch .gitignore; first real write creates them once', async () => {
    const ws = '/test/ws-lazy';
    const settingsPath = `${ws}/.mscode/settings.json`;
    const gitignorePath = `${ws}/.gitignore`;
    const disk = new Map<string, string>();
    let mkdirCalls = 0;
    let writeCalls = 0;

    const readSpy = spyOn(appFs, 'readFile').mockImplementation(async (p: string) => {
      if (disk.has(p)) return disk.get(p)!;
      throw new Error('ENOENT');
    });
    const writeSpy = spyOn(appFs, 'writeFile').mockImplementation(async (p: string, content: string) => {
      writeCalls++;
      disk.set(p, content);
    });
    const mkdirSpy = spyOn(appFs, 'mkdir').mockImplementation(async () => {
      mkdirCalls++;
    });
    cleanups.push(() => {
      readSpy.mockRestore();
      writeSpy.mockRestore();
      mkdirSpy.mockRestore();
    });

    registerSettingsActions();
    useExplorerStore.setState({ workspacePath: ws });
    useSettingsStore.setState({ workspacePath: ws });

    await commands.executeCommand('workbench.action.openWorkspaceSettingsFile');

    // Opening must be completely side-effect free on disk
    expect(mkdirCalls).toBe(0);
    expect(writeCalls).toBe(0);
    expect(disk.has(settingsPath)).toBe(false);
    expect(disk.has(gitignorePath)).toBe(false);
    expect(useEditorViewStateStore.getState().viewStates[settingsPath]?.content).toBe(
      EMPTY_SETTINGS_JSONC_TEMPLATE,
    );

    // First real UI change + flush creates .mscode/settings.json and adds .gitignore entry once
    useSettingsStore.getState().updateSetting('editor.tabSize', 4, 'workspace');
    await useSettingsStore.getState().saveWorkspaceSettingsToDisk();

    expect(disk.has(settingsPath)).toBe(true);
    expect(disk.get(settingsPath)).toContain('"editor.tabSize": 4');
    expect(disk.get(gitignorePath)).toContain('.mscode/.local/');

    const afterFirst = disk.get(gitignorePath)!;
    // Saving a second setting does NOT duplicate the .gitignore entry
    useSettingsStore.getState().updateSetting('editor.fontSize', 16, 'workspace');
    await useSettingsStore.getState().saveWorkspaceSettingsToDisk();
    expect(disk.get(gitignorePath)).toBe(afterFirst);
  });

  test('VirtualDocumentRegistry handles user settings save + events, keybindings, RO default settings, and dirty conflict banner', async () => {
    fsWriteOverride = async () => ({ uri: 'mock://user-settings' });
    cleanups.push(() => {
      fsWriteOverride = null;
    });

    const userDoc = getVirtualDocument(USER_SETTINGS_VIRTUAL_URI);
    const defaultDoc = getVirtualDocument(DEFAULT_SETTINGS_VIRTUAL_URI);
    const schemaDoc = getVirtualDocument(SETTINGS_SCHEMA_VIRTUAL_URI);
    const kbDoc = getVirtualDocument(KEYBINDINGS_VIRTUAL_URI);

    expect(userDoc).toBeDefined();
    expect(userDoc?.readOnly).toBe(false);
    expect(defaultDoc?.readOnly).toBe(true);
    expect(schemaDoc?.readOnly).toBe(true);
    expect(kbDoc).toBeDefined();
    expect(isReadOnlyVirtualDocument(DEFAULT_SETTINGS_VIRTUAL_URI)).toBe(true);

    // Default settings + schema generation
    const defaultText = await defaultDoc!.read();
    expect(defaultText).toContain('"editor.fontSize"');
    const schemaObj = JSON.parse(await schemaDoc!.read());
    expect(schemaObj.$schema).toContain('json-schema.org');
    expect(schemaObj.properties['editor.fontSize']).toBeDefined();
    expect(generateDefaultSettingsJSONC().length).toBeGreaterThan(100);
    expect(generateSettingsJsonSchema().type).toBe('object');

    // Saving User Settings virtual document updates store + fires configurationChanged + text event
    let configChanged = false;
    let textEventSource = '';
    const subCfg = msEvents.on('onDidChangeConfiguration', (ev: any) => {
      if (ev?.affectsConfiguration?.('editor.tabSize')) configChanged = true;
    });
    const unsubText = onDidChangeSettingsText((ev) => {
      if (ev.scope === 'user') textEventSource = ev.source;
    });
    cleanups.push(() => {
      subCfg();
      unsubText();
    });

    await userDoc!.write?.('{\n  "editor.tabSize": 6\n}\n');
    expect(useSettingsStore.getState().settings['editor.tabSize']).toBe(6);
    expect(configChanged).toBe(true);
    expect(textEventSource).toBe('editor');

    // Default Settings read-only tab cannot be saved
    useTabStore.getState().addTab({
      id: DEFAULT_SETTINGS_VIRTUAL_URI,
      type: 'code',
      title: 'Default Settings',
      filePath: DEFAULT_SETTINGS_VIRTUAL_URI,
      readOnly: true,
    });
    const savedRo = await saveTabById(DEFAULT_SETTINGS_VIRTUAL_URI);
    expect(savedRo).toBe(false);

    // Verify CodeEditor.tsx contains dirty conflict banner guard (Settings changed from UI — Load latest / Keep mine)
    const codeEditorSrc = readFileSync(
      join(PACKAGE_ROOT, 'src/features/editor/CodeEditor.tsx'),
      'utf8',
    );
    expect(codeEditorSrc).toContain('settingsSyncConflict');
    expect(codeEditorSrc).toContain('Load latest');
    expect(codeEditorSrc).toContain('Keep mine');
  });

  test('legacy mscode://user/settings.json migration, command palette visibility + when, and virtual URI exclusion', () => {
    const editorPartSrc = readFileSync(
      join(PACKAGE_ROOT, 'src/features/workbench/editorPartStore.ts'),
      'utf8',
    );
    expect(editorPartSrc).toContain("id === 'mscode://user/settings.json' ? 'mscode://internal/settings.json' : id");

    registerSettingsActions();
    contextKeyService.setContext('workspacePath', null);
    let paletteIds = commands.getCommandsForPalette().map((c) => c.id);
    expect(paletteIds).toContain('workbench.action.openSettings');
    expect(paletteIds).toContain('workbench.action.openSettingsJson');
    expect(paletteIds).toContain('workbench.action.openRawDefaultSettings');
    expect(paletteIds).not.toContain('workbench.action.openWorkspaceSettingsFile');
    // Strictly NO Folder Settings JSON command
    expect(paletteIds.some((id) => /folderSettings/i.test(id))).toBe(false);

    contextKeyService.setContext('workspacePath', '/test/ws');
    paletteIds = commands.getCommandsForPalette().map((c) => c.id);
    expect(paletteIds).toContain('workbench.action.openWorkspaceSettingsFile');

    // Explorer & recent files exclude mscode://internal/*
    expect(isVirtualOrInternalPath(USER_SETTINGS_VIRTUAL_URI)).toBe(true);
    expect(isVirtualOrInternalPath(DEFAULT_SETTINGS_VIRTUAL_URI)).toBe(true);
    expect(isTrackableFilePath(USER_SETTINGS_VIRTUAL_URI)).toBe(false);
    expect(isTrackableFilePath('/test/ws/src/index.ts')).toBe(true);
    expect(
      resolveExplorerTargetParentPath(
        { path: USER_SETTINGS_VIRTUAL_URI, isDirectory: false },
        '/test/ws',
      ),
    ).toBe('/test/ws');
  });
});
