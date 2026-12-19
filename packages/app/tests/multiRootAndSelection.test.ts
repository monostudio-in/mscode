import { describe, expect, test, beforeEach } from 'bun:test';
import {
  clearWorkspaceResolverCache,
  computeFolderId,
  computeWorkspaceIdSync,
  computeWorkspaceStorageKey,
  detectFolderOverlap,
  getFolderSubtitle,
  isBroadRootPath,
  migrateLegacyLastWorkspace,
  normalizeFolderList,
  normalizeWorkspaceUri,
  resolveFolderForPath,
  serializeLastWorkspace,
} from '../src/features/workspace/workspacePathResolver';
import { useWorkspaceFoldersStore } from '../src/features/workspace/workspaceFoldersStore';
import { contextKeyService } from '../src/core/keybindings/contextKeyService';
import { msEvents } from '../src/core/extensionAPI/events/EventManager';
import { tokenizeOutputLogLine } from '../src/features/termis/components/output/utils/logTokensProvider';

async function sha1Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-1', bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

describe('workspacePathResolver', () => {
  beforeEach(() => {
    clearWorkspaceResolverCache();
  });

  test('normalizes /sdcard, file://, and trailing slashes consistently', () => {
    expect(normalizeWorkspaceUri('/sdcard/Code/')).toBe('/storage/emulated/0/Code');
    expect(normalizeWorkspaceUri('file:///sdcard/Code///')).toBe('/storage/emulated/0/Code');
    expect(normalizeWorkspaceUri('/storage/emulated/0/Code')).toBe('/storage/emulated/0/Code');
    expect(normalizeWorkspaceUri('/')).toBe('/');
  });

  test('decodes primary SAF URIs and preserves foreign app-private SAF URIs', () => {
    const primarySaf = 'content://com.android.externalstorage.documents/tree/primary%3ACode%2FApp';
    expect(normalizeWorkspaceUri(primarySaf)).toBe('/storage/emulated/0/Code/App');

    const foreignSaf = 'content://com.termux.documents/tree/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome';
    expect(normalizeWorkspaceUri(foreignSaf)).toBe(foreignSaf);
  });

  test('resolves owning folder via longest-prefix matching', () => {
    const folders = normalizeFolderList([
      { uri: '/storage/emulated/0/Workspace', name: 'Workspace' },
      { uri: '/storage/emulated/0/Workspace/SubApp', name: 'SubApp' },
      { uri: '/storage/emulated/0/Shared', name: 'Shared' },
    ]);

    const subHit = resolveFolderForPath(folders, '/sdcard/Workspace/SubApp/src/index.ts');
    expect(subHit?.folder.name).toBe('SubApp');
    expect(subHit?.relativePath).toBe('src/index.ts');

    const rootHit = resolveFolderForPath(folders, '/storage/emulated/0/Workspace/README.md');
    expect(rootHit?.folder.name).toBe('Workspace');
    expect(rootHit?.relativePath).toBe('README.md');

    expect(resolveFolderForPath(folders, '/storage/emulated/0/Other/file.ts')).toBeNull();
  });

  test('detects duplicate, parent-of-existing, child-of-existing, and none overlaps', () => {
    const existing = normalizeFolderList([
      { uri: '/storage/emulated/0/Projects/Web' },
    ]);

    expect(detectFolderOverlap(existing, '/sdcard/Projects/Web/').kind).toBe('duplicate');
    expect(detectFolderOverlap(existing, '/storage/emulated/0/Projects').kind).toBe('parent-of-existing');
    expect(detectFolderOverlap(existing, '/storage/emulated/0/Projects/Web/frontend').kind).toBe('child-of-existing');
    expect(detectFolderOverlap(existing, '/storage/emulated/0/Projects/Api').kind).toBe('none');
  });

  test('flags overly broad roots', () => {
    expect(isBroadRootPath('/')).toBe(true);
    expect(isBroadRootPath('/sdcard')).toBe(true);
    expect(isBroadRootPath('/storage/emulated/0')).toBe(true);
    expect(isBroadRootPath('/storage/1234-ABCD')).toBe(true);
    expect(isBroadRootPath('/storage/emulated/0/Projects/App')).toBe(false);
  });

  test('keeps single-folder SHA-1 storage key identical to legacy and multi-root order-independent', async () => {
    const singlePath = '/storage/emulated/0/MyApp';
    const singleKey = await computeWorkspaceStorageKey([{ uri: singlePath }]);
    expect(singleKey).toBe(await sha1Hex(singlePath));

    const multiA = await computeWorkspaceStorageKey([
      { uri: '/storage/emulated/0/AppA' },
      { uri: '/sdcard/AppB' },
    ]);
    const multiB = await computeWorkspaceStorageKey([
      { uri: '/storage/emulated/0/AppB/' },
      { uri: '/storage/emulated/0/AppA' },
    ]);
    expect(multiA).toBe(multiB);
    expect(computeWorkspaceIdSync([{ uri: '/sdcard/A' }, { uri: '/storage/emulated/0/B' }])).toBe(
      computeWorkspaceIdSync([{ uri: '/storage/emulated/0/B' }, { uri: '/storage/emulated/0/A' }]),
    );
  });

  test('migrates legacy lastWorkspace and preserves backward-compatible fields on serialize', () => {
    const legacy = migrateLegacyLastWorkspace({ name: 'Legacy', path: '/sdcard/Legacy/' });
    expect(legacy.folders).toEqual([{ uri: '/storage/emulated/0/Legacy', name: 'Legacy' }]);
    expect(legacy.activeFolderId).toBe(computeFolderId('/storage/emulated/0/Legacy'));

    const folders = normalizeFolderList(legacy.folders);
    const serialized = serializeLastWorkspace(folders, folders[0]!.id);
    expect(serialized?.name).toBe('Legacy');
    expect(serialized?.path).toBe('/storage/emulated/0/Legacy');
    expect(serialized?.folders?.length).toBe(1);
  });

  test('disambiguates duplicate folder names in subtitle', () => {
    const folders = normalizeFolderList([
      { uri: '/storage/emulated/0/Client/app', name: 'app' },
      { uri: '/storage/emulated/0/Server/app', name: 'app' },
    ]);
    expect(getFolderSubtitle(folders[0]!, folders)).toContain('Client');
    expect(getFolderSubtitle(folders[1]!, folders)).toContain('Server');
  });
});

describe('workspaceFoldersStore', () => {
  beforeEach(() => {
    useWorkspaceFoldersStore.getState().replaceAll([], { persist: false });
  });

  test('addFolders, removeFolder, reorderFolders, renameFolder, and context keys', () => {
    const emitted: Array<{ added: number; removed: number }> = [];
    const sub = msEvents.on('onDidChangeWorkspaceFolders', (ev: any) => {
      emitted.push({ added: ev.added.length, removed: ev.removed.length });
    });

    const store = useWorkspaceFoldersStore.getState();
    const res1 = store.addFolders(
      [
        { uri: '/sdcard/Alpha' },
        { uri: '/storage/emulated/0/Beta' },
        { uri: '/storage/emulated/0/Alpha/' }, // duplicate
      ],
      { persist: false },
    );

    expect(res1.added.length).toBe(2);
    expect(res1.skippedDuplicates.length).toBe(1);
    expect(res1.added[0]?.color).toBeTruthy();
    expect(res1.added[1]?.color).toBeTruthy();
    expect(contextKeyService.getContext('workspaceFolderCount')).toBe(2);
    expect(contextKeyService.getContext('workbenchState')).toBe('workspace');

    const [alpha, beta] = useWorkspaceFoldersStore.getState().folders;
    useWorkspaceFoldersStore.getState().renameFolder(alpha!.id, 'Frontend', { persist: false });
    expect(useWorkspaceFoldersStore.getState().folders[0]?.name).toBe('Frontend');

    useWorkspaceFoldersStore.getState().reorderFolders([beta!.id, alpha!.id], { persist: false });
    expect(useWorkspaceFoldersStore.getState().folders.map((f) => f.id)).toEqual([beta!.id, alpha!.id]);

    useWorkspaceFoldersStore.getState().setActiveFolder(beta!.id, { persist: false });
    useWorkspaceFoldersStore.getState().removeFolder(beta!.id, { persist: false });
    expect(useWorkspaceFoldersStore.getState().folders.length).toBe(1);
    expect(useWorkspaceFoldersStore.getState().activeFolderId).toBe(alpha!.id);
    expect(contextKeyService.getContext('workspaceFolderCount')).toBe(1);
    expect(contextKeyService.getContext('workbenchState')).toBe('folder');

    expect(emitted).toEqual([
      { added: 2, removed: 0 },
      { added: 0, removed: 1 },
    ]);
    sub.dispose?.();
  });
});

describe('Code Runner logTokensProvider', () => {
  test('colors [Terminal] + [PM], [Killed], [Java], [Hint] and leaves plain stdout uncolored', () => {
    const termTokens = tokenizeOutputLogLine('[Terminal] [PM] Running node dbg.js');
    expect(termTokens.some((t) => t.type === 'keyword')).toBe(true);
    expect(termTokens.some((t) => t.type === 'type')).toBe(true);

    const killedTokens = tokenizeOutputLogLine('[Killed] Process terminated');
    expect(killedTokens.some((t) => t.type === 'invalid')).toBe(true);

    const javaTokens = tokenizeOutputLogLine('[Java] Compiling Main.java');
    expect(javaTokens.some((t) => t.type === 'keyword')).toBe(true);

    const hintTokens = tokenizeOutputLogLine('[Hint] Try enabling external terminal mode');
    expect(hintTokens.some((t) => t.type === 'comment')).toBe(true);

    const stdoutTokens = tokenizeOutputLogLine('Final Customer State: { name: "Sourav", cartTotal: 1350 }');
    expect(stdoutTokens.length).toBe(0);
  });
});
