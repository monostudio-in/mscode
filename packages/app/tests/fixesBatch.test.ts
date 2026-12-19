import { beforeEach, describe, expect, test } from 'bun:test';
import { stripAnsi } from '../src/core/debug/DebugModels';
import {
  clearSessionPermissions,
  clearTrustedSources,
  isSourceAlwaysTrusted,
  useCommandPermissionStore,
  type PendingCommandPrompt,
} from '../src/core/security/terminalCommandPermissionStore';
import { ProotCommandBuilder } from '../src/features/termis/components/terminal/proot/ProotCommandBuilder';

function makePrompt(
  id: string,
  overrides: Partial<PendingCommandPrompt> = {},
): PendingCommandPrompt {
  return {
    id,
    command: 'python3 -m http.server 8080',
    source: 'extension',
    sourceLabel: 'Live Server',
    parsed: {
      raw: 'python3 -m http.server 8080',
      signature: 'ext:live-server:http-server',
      overallRisk: 'moderate',
      riskReasons: ['Starts local server'],
      segments: [],
      groupKey: 'http-server',
    } as any,
    resolve: () => {},
    ...overrides,
  };
}

describe('stripAnsi', () => {
  test('strips CSI bracketed paste, SGR colors, OSC titles, erase line, and CR', () => {
    const raw = '\x1b]0;term title\x07\x1b[?2004h\x1b[1;32m[Done]\x1b[0m\x1b[K line\r\nnext';
    expect(stripAnsi(raw)).toBe('[Done] line\nnext');
  });
});

describe('terminalCommandPermissionStore', () => {
  beforeEach(() => {
    clearSessionPermissions();
    clearTrustedSources();
    useCommandPermissionStore.setState({ activePrompt: null, queue: [], sessionCount: 0 });
  });

  test('allow-session drains matching queued moderate prompts and clears on clearSessionPermissions', () => {
    const decisions: Record<string, boolean> = {};
    const p1 = makePrompt('p1', { resolve: (ok) => (decisions.p1 = ok) });
    const p2 = makePrompt('p2', { resolve: (ok) => (decisions.p2 = ok) });
    const pOther = makePrompt('p3', {
      sourceLabel: 'Other Ext',
      parsed: {
        raw: 'rm -rf /tmp/x',
        signature: 'ext:other:rm',
        overallRisk: 'critical',
        riskReasons: ['Deletes files'],
        segments: [],
        groupKey: 'rm',
      } as any,
      resolve: (ok) => (decisions.p3 = ok),
    });

    const store = useCommandPermissionStore.getState();
    store.enqueuePrompt(p1);
    store.enqueuePrompt(p2);
    store.enqueuePrompt(pOther);

    useCommandPermissionStore.getState().respondActive('allow-session');

    expect(decisions.p1).toBe(true);
    expect(decisions.p2).toBe(true);
    // Critical prompt from another source must remain active and require approval
    expect(useCommandPermissionStore.getState().activePrompt?.id).toBe('p3');
    expect(clearSessionPermissions()).toBeGreaterThan(0);
    expect(isSourceAlwaysTrusted('extension', 'Live Server')).toBe(false);
  });

  test('allow-always persists across clearSessionPermissions and drains queued prompts', () => {
    const decisions: Record<string, boolean> = {};
    const p1 = makePrompt('a1', { resolve: (ok) => (decisions.a1 = ok) });
    const p2 = makePrompt('a2', {
      parsed: {
        raw: 'node server.js',
        signature: 'ext:live-server:node',
        overallRisk: 'moderate',
        riskReasons: ['Starts server'],
        segments: [],
        groupKey: 'node-server',
      } as any,
      resolve: (ok) => (decisions.a2 = ok),
    });

    const store = useCommandPermissionStore.getState();
    store.enqueuePrompt(p1);
    store.enqueuePrompt(p2);
    useCommandPermissionStore.getState().respondActive('allow-always');

    expect(decisions.a1).toBe(true);
    expect(decisions.a2).toBe(true);
    expect(useCommandPermissionStore.getState().activePrompt).toBeNull();
    expect(isSourceAlwaysTrusted('extension', 'Live Server')).toBe(true);

    clearSessionPermissions();
    expect(isSourceAlwaysTrusted('extension', 'Live Server')).toBe(true);
  });
});

describe('ProotCommandBuilder shared-storage npm env', () => {
  test('sets npm_config_bin_links=false on /sdcard and /storage/emulated/0', () => {
    const builder = new ProotCommandBuilder('/data/proot', '/data/rootfs');

    const sdEnv = builder.buildSessionEnv({
      cwd: '/sdcard/Ay/React Test',
      initScriptPath: '/tmp/init.sh',
    } as any);
    expect(sdEnv.npm_config_bin_links).toBe('false');

    const emEnv = builder.buildBackgroundEnv({
      cwd: '/storage/emulated/0/Ay/app',
      shellCommand: 'npm i',
    } as any);
    expect(emEnv.npm_config_bin_links).toBe('false');

    const rootEnv = builder.buildSessionEnv({
      cwd: '/root/project',
      initScriptPath: '/tmp/init.sh',
    } as any);
    expect(rootEnv.npm_config_bin_links).toBeUndefined();
  });
});
