// tests/processes.test.ts
import { describe, expect, it, beforeEach } from 'bun:test';
import {
  computeCpuPercent,
  computeProcessUptimeSeconds,
  parseProcStat,
  parseProcStatusRssMB,
  parseProcUptimeSeconds,
  parseSmapsRollupPssMB,
} from '../src/core/processes/procStatParser';
import {
  computeTierThresholds,
  createInitialTierState,
  updateTierWithHysteresis,
} from '../src/core/processes/tierCalculator';
import { ProcessLogRingBuffer } from '../src/core/processes/logRingBuffer';
import {
  filterNonSecretEnv,
  isSecretEnvKey,
  maskEnvRecord,
  maskSecretsInText,
} from '../src/core/processes/secretMasker';
import {
  filterProcessesForKillAllMode,
  killExtensionOwnedProcess,
  sanitizeProcessCommand,
  useProcessRegistryStore,
} from '../src/core/processes/processRegistryStore';
import {
  createProcessesModule,
  sanitizeProcessInfoForCrossExtension,
} from '../src/core/extensionAPI/modules/processesModule';
import {
  registerExtensionPermissions,
  unregisterExtensionPermissions,
} from '../src/store/extensionModalStore';
import type { ProcessInfo } from '../src/core/processes/types';

function makeProc(overrides: Partial<ProcessInfo>): ProcessInfo {
  return {
    id: overrides.id ?? 'p1',
    pid: overrides.pid ?? 100,
    pgid: overrides.pgid ?? 100,
    startTime: overrides.startTime ?? 500,
    name: overrides.name ?? 'proc',
    category: overrides.category ?? 'BUILD_TASK',
    status: overrides.status ?? 'running',
    extensionId: overrides.extensionId,
    command: overrides.command ?? 'node server.js',
    args: overrides.args ?? ['--port', '3000'],
    cwd: overrides.cwd ?? '/project',
    env: overrides.env ?? {},
    envKeys: overrides.envKeys ?? ['PATH'],
    environment: overrides.environment ?? 'native',
    ramMB: overrides.ramMB ?? 20,
    ramKind: 'pss',
    cpuPercent: 1.5,
    uptimeSeconds: 10,
    startedAt: 1000,
    ports: overrides.ports ?? [],
    portsSource: 'none',
    restartable: 'generic',
    logId: overrides.id ?? 'p1',
  };
}

describe('procStatParser', () => {
  it('parses comm with spaces and nested parentheses safely via last )', () => {
    const tailFields = [
      'S', '1', '420', '420',
      '0', '0', '0', '0', '0', '0', '0',
      '150', '50',
      '0', '0', '20', '0', '4', '0',
      '98765', '1024',
    ].join(' ');
    const line = `420 (node (worker) v2) ${tailFields}`;
    const parsed = parseProcStat(line);
    expect(parsed).not.toBeNull();
    expect(parsed?.pid).toBe(420);
    expect(parsed?.comm).toBe('node (worker) v2');
    expect(parsed?.state).toBe('S');
    expect(parsed?.ppid).toBe(1);
    expect(parsed?.pgid).toBe(420);
    expect(parsed?.utime).toBe(150);
    expect(parsed?.stime).toBe(50);
    expect(parsed?.startTime).toBe(98765);
  });

  it('computes delta CPU percentage safely and rejects invalid intervals', () => {
    expect(computeCpuPercent(null, { utime: 100, stime: 0, wallMs: 1000 })).toBe(0);
    const pct = computeCpuPercent(
      { utime: 100, stime: 20, wallMs: 1000 },
      { utime: 140, stime: 30, wallMs: 2000 },
      100,
    );
    expect(pct).toBe(50);
  });

  it('parses smaps_rollup PSS, proc status VmRSS, and uptime', () => {
    expect(parseSmapsRollupPssMB('Rss: 20480 kB\nPss: 10240 kB\n')).toBe(10);
    expect(parseProcStatusRssMB('Name:\tnode\nVmRSS:\t   25600 kB\n')).toBe(25);
    expect(parseProcUptimeSeconds('12345.67 8910.11')).toBe(12345.67);
    expect(computeProcessUptimeSeconds(500, 10000, 100)).toBe(400);
  });
});

describe('tierCalculator hysteresis & thresholds', () => {
  it('computes device-aware thresholds (minimum 400 MB / 1200 MB)', () => {
    const lowEnd = computeTierThresholds(3072, 200);
    expect(lowEnd.lowThresholdMB).toBe(400);
    expect(lowEnd.highThresholdMB).toBe(1200);

    const flagship = computeTierThresholds(12288, 300);
    expect(flagship.lowThresholdMB).toBeCloseTo(12288 * 0.08);
    expect(flagship.highThresholdMB).toBeCloseTo(12288 * 0.2);
  });

  it('downgrades immediately on trim-memory or low RAM, requires +200MB and 5s to recover', () => {
    const state = createInitialTierState('HIGH');

    const down = updateTierWithHysteresis(state, {
      availableDeviceRamMB: 300,
      deviceTotalRamMB: 4096,
      now: 10_000,
    });
    expect(down.tier).toBe('LOW');
    expect(down.changed).toBe(true);
    expect(down.event?.previousTier).toBe('HIGH');

    const noMargin = updateTierWithHysteresis(state, {
      availableDeviceRamMB: 550,
      deviceTotalRamMB: 4096,
      now: 12_000,
    });
    expect(noMargin.tier).toBe('LOW');
    expect(noMargin.changed).toBe(false);

    const startRecover = updateTierWithHysteresis(state, {
      availableDeviceRamMB: 1600,
      deviceTotalRamMB: 4096,
      cpuLoadPercent: 10,
      now: 20_000,
    });
    expect(startRecover.tier).toBe('LOW');
    expect(startRecover.changed).toBe(false);

    const almostRecover = updateTierWithHysteresis(state, {
      availableDeviceRamMB: 1600,
      deviceTotalRamMB: 4096,
      cpuLoadPercent: 10,
      now: 24_999,
    });
    expect(almostRecover.tier).toBe('LOW');
    expect(almostRecover.changed).toBe(false);

    const recovered = updateTierWithHysteresis(state, {
      availableDeviceRamMB: 1600,
      deviceTotalRamMB: 4096,
      cpuLoadPercent: 10,
      now: 25_000,
    });
    expect(recovered.tier).toBe('HIGH');
    expect(recovered.changed).toBe(true);
    expect(recovered.event?.reason).toBe('recovered');
  });
});

describe('secretMasker & ProcessLogRingBuffer', () => {
  it('redacts secret env keys, inline tokens, and known values', () => {
    expect(isSecretEnvKey('GITHUB_TOKEN')).toBe(true);
    expect(isSecretEnvKey('PATH')).toBe(false);

    const filtered = filterNonSecretEnv({
      PATH: '/usr/bin',
      OPENAI_API_KEY: 'sk-supersecretvalue1234',
      MY_PASSWORD: 'hunter2password',
    });
    expect(filtered).toEqual({ PATH: '/usr/bin' });

    const maskedEnv = maskEnvRecord({
      NODE_ENV: 'production',
      AUTH_TOKEN: 'secret-token-value',
    });
    expect(maskedEnv.NODE_ENV).toBe('production');
    expect(maskedEnv.AUTH_TOKEN).toBe('••••••');

    const logText =
      'Running GH_TOKEN=ghp_1234567890abcdef and Authorization: Bearer abcdefghij123456';
    const clean = maskSecretsInText(logText, ['my-custom-secret-999']);
    expect(clean).not.toContain('ghp_1234567890abcdef');
    expect(clean).not.toContain('abcdefghij123456');
    expect(clean).toContain('••••••');
  });

  it('tracks monotonic byte offsets, wraps ring at capacity, and returns tail lines', () => {
    const buf = new ProcessLogRingBuffer(64 * 1024, 100, ['supersecret_pass']);
    const r1 = buf.append('hello supersecret_pass\n');
    expect(r1.maskedChunk).toBe('hello ••••••\n');
    const offsetAfter1 = r1.offset;

    buf.append('second line\n');
    const slice = buf.getSlice(offsetAfter1);
    expect(slice.chunk).toBe('second line\n');
    expect(slice.truncated).toBe(false);
    expect(buf.getTailLines(1)).toEqual(['second line']);

    for (let i = 0; i < 120; i++) {
      buf.append(`line-${i}\n`);
    }
    const afterWrap = buf.getSlice(0);
    expect(afterWrap.truncated).toBe(true);
    expect(buf.getTailLines(2)).toEqual(['line-118', 'line-119']);
  });
});

describe('killAll filter & extension process permissions', () => {
  beforeEach(() => {
    useProcessRegistryStore.setState({ byId: {}, history: [] });
    unregisterExtensionPermissions('ext.a');
    unregisterExtensionPermissions('ext.b');
  });

  it('filters processes correctly for each KillAllMode', () => {
    const items: ProcessInfo[] = [
      makeProc({ id: 'dev', category: 'DEV_SERVER' }),
      makeProc({ id: 'lsp', category: 'LSP' }),
      makeProc({ id: 'term', category: 'TERMINAL' }),
      makeProc({ id: 'task', category: 'BUILD_TASK' }),
    ];

    expect(filterProcessesForKillAllMode(items, 'user-tasks').map((p) => p.id)).toEqual([
      'dev',
      'task',
    ]);
    expect(filterProcessesForKillAllMode(items, 'with-terminals').map((p) => p.id)).toEqual([
      'dev',
      'term',
      'task',
    ]);
    expect(filterProcessesForKillAllMode(items, 'everything').map((p) => p.id)).toEqual([
      'dev',
      'lsp',
      'term',
      'task',
    ]);
  });

  it('enforces ownership checks and redacts cross-extension metadata', async () => {
    useProcessRegistryStore.setState({
      byId: {
        a1: makeProc({
          id: 'a1',
          name: 'ext-a-server',
          extensionId: 'ext.a',
          command: 'node secret-cmd.js --token=xyz',
          args: ['--secret', 'abc'],
          cwd: '/private/a',
          envKeys: ['API_KEY'],
        }),
        b1: makeProc({
          id: 'b1',
          name: 'ext-b-server',
          extensionId: 'ext.b',
          command: 'python3 b.py',
          cwd: '/private/b',
          envKeys: ['SECRET_PASS'],
        }),
      },
    });

    await expect(killExtensionOwnedProcess('a1', 'ext.b')).rejects.toThrow(/PermissionError/);

    registerExtensionPermissions('ext.b', ['processes.spawn']);
    const modB = createProcessesModule('ext.b');
    expect(modB.list().map((p) => p.id)).toEqual(['b1']);
    expect(() => modB.list({ ownOnly: false })).toThrow(/processes\.listAll/);

    registerExtensionPermissions('ext.b', ['processes.listAll']);
    const visibleAll = modB.list({ ownOnly: false });
    const crossProc = visibleAll.find((p) => p.id === 'a1')!;
    expect(crossProc.name).toBe('ext-a-server');
    expect(crossProc.command).toBe('ext-a-server');
    expect(crossProc.args).toEqual([]);
    expect(crossProc.cwd).toBe('');
    expect(crossProc.envKeys).toEqual([]);

    const ownProc = sanitizeProcessInfoForCrossExtension(
      useProcessRegistryStore.getState().byId['b1']!,
      'ext.b',
    );
    expect(ownProc.command).toBe('python3 b.py');
    expect(ownProc.cwd).toBe('/private/b');
  });

  it('strips internal Android background env preamble from process commands', () => {
    const raw =
      "MSCODE_BANNER_SHOWN=1; export HOME='/data/user/0/com.editor.monostudio/files/home'; runpfx() { if [ -f \"$_b\" ]; then elf \"$_b\" \"$@\"; return $?; fi; return 127; }; cd \"/storage/emulated/0/Ay/test\" && git check-ignore -z --stdin";
    expect(sanitizeProcessCommand(raw)).toBe(
      'cd "/storage/emulated/0/Ay/test" && git check-ignore -z --stdin',
    );
    expect(sanitizeProcessCommand('npm run dev -- --port 3000')).toBe(
      'npm run dev -- --port 3000',
    );
  });
});
