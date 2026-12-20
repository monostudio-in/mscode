import { describe, expect, test } from 'bun:test';
import {
  ROOT_PARENT_KEY,
  getActiveBranch,
  getAncestorsBeforeMessage,
} from '../../external/monoai/session/messageTree';
import {
  cleanTerminalText,
  clipOutput,
  inferToolsetsForPrompt,
  toShellPath,
} from '../../external/monoai/tools/toolRegistry';
import {
  getMentionSuggestions,
  getMentionToken,
  getSlashSuggestions,
} from '../../external/monoai/ui/suggestHelpers';
import { sidebarRegistry } from '../src/core/extensionAPI/registry/sidebarRegistry';
import type { NeutralMessage } from '../../external/monoai/types';

function makeMsg(id: string, role: 'user' | 'assistant', text: string, parentId?: string | null): NeutralMessage {
  return {
    id,
    role,
    parentId,
    parts: [{ type: 'text', text }],
    meta: { ts: 1700000000000 },
  };
}

describe('messageTree branching', () => {
  test('chains legacy linear messages when parentId is omitted', () => {
    const msgs = [
      makeMsg('u1', 'user', 'hello'),
      makeMsg('a1', 'assistant', 'hi'),
      makeMsg('u2', 'user', 'bye'),
    ];
    const { activeMessages, branchInfoById } = getActiveBranch(msgs);
    expect(activeMessages.map((m) => m.id)).toEqual(['u1', 'a1', 'u2']);
    expect(branchInfoById.get('u1')?.total).toBe(1);
    expect(branchInfoById.get('a1')?.parentKey).toBe('u1');
  });

  test('navigates sibling edit branches and resolves ancestors cleanly', () => {
    const msgs = [
      makeMsg('u1', 'user', 'v1', null),
      makeMsg('a1', 'assistant', 'r1', 'u1'),
      makeMsg('u2', 'user', 'v2', null),
      makeMsg('a2', 'assistant', 'r2', 'u2'),
    ];

    // Defaults to newest branch (u2 -> a2)
    const def = getActiveBranch(msgs);
    expect(def.activeMessages.map((m) => m.id)).toEqual(['u2', 'a2']);
    expect(def.branchInfoById.get('u2')).toEqual({
      parentKey: ROOT_PARENT_KEY,
      siblingIds: ['u1', 'u2'],
      index: 1,
      total: 2,
    });

    // Switch back to branch 1 (u1 -> a1)
    const switched = getActiveBranch(msgs, { [ROOT_PARENT_KEY]: 'u1' });
    expect(switched.activeMessages.map((m) => m.id)).toEqual(['u1', 'a1']);
    expect(switched.branchInfoById.get('u1')?.index).toBe(0);

    // Ancestors before a2 should be [u2]
    const anc = getAncestorsBeforeMessage(msgs, 'a2');
    expect(anc.ancestors.map((m) => m.id)).toEqual(['u2']);
    expect(anc.parentId).toBe('u2');
    expect(anc.parentKey).toBe('u2');
  });
});

describe('toolRegistry run_command fixes & smart tool discovery', () => {
  test('toShellPath strips file:// URIs and rejects content:// URIs', () => {
    expect(toShellPath('file:///storage/emulated/0/My%20App')).toBe('/storage/emulated/0/My App');
    expect(toShellPath('/data/user/0/app')).toBe('/data/user/0/app');
    expect(toShellPath('content://com.android.externalstorage.documents/tree/primary')).toBeNull();
    expect(toShellPath('')).toBeNull();
  });

  test('cleanTerminalText strips ANSI codes and clipOutput truncates long logs', () => {
    expect(cleanTerminalText('\u001b[32mOK\u001b[0m\nDone')).toBe('OK\nDone');
    const long = Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n');
    const clipped = clipOutput(long, 100, 10000);
    expect(clipped.truncated).toBe(true);
    expect(clipped.text).toContain('200 lines omitted');
  });

  test('inferToolsetsForPrompt auto-enables commands for Mono Browser and IDE actions', () => {
    expect(inferToolsetsForPrompt('Open mono browser')).toContain('commands');
    expect(inferToolsetsForPrompt('Check git status')).toContain('git');
    expect(inferToolsetsForPrompt('Update font size setting')).toContain('settings');
    expect(inferToolsetsForPrompt('Search the web for React 19 docs')).toContain('web');
  });
});

describe('SlashSuggestPopup fuzzy suggestions', () => {
  test('suggests /browser and /mode subcommands', () => {
    const browserHits = getSlashSuggestions('/br');
    expect(browserHits[0]?.label).toBe('/browser');
    const modeHits = getSlashSuggestions('/mode p');
    expect(modeHits[0]?.label).toBe('/mode plan');
    expect(getSlashSuggestions('hello world')).toEqual([]);
  });

  test('detects and suggests @ workspace file mentions', () => {
    expect(getMentionToken('check @ap')).toEqual({ query: 'ap', start: 6 });
    const hits = getMentionSuggestions('ap', [
      { name: 'App.tsx', path: '/src/App.tsx', isDirectory: false },
      { name: 'index.ts', path: '/src/index.ts', isDirectory: false },
    ]);
    expect(hits[0]?.label).toBe('App.tsx');
    expect(hits[0]?.insertText).toBe('@App.tsx ');
  });
});

describe('sidebarRegistry header visibility API', () => {
  test('supports hideHeader and runtime setHeaderVisible/getHeaderVisible', () => {
    const id = 'test.monoai.panel';
    const unregister = sidebarRegistry.registerPanel({
      activityBarId: id,
      header: { title: 'Test AI' },
      hideHeader: true,
      sections: [],
    });
    expect(sidebarRegistry.getHeaderVisible(id)).toBe(false);
    sidebarRegistry.setHeaderVisible(id, true);
    expect(sidebarRegistry.getHeaderVisible(id)).toBe(true);
    sidebarRegistry.setHeaderVisible(id, false);
    expect(sidebarRegistry.getHeaderVisible(id)).toBe(false);
    unregister();
  });
});
