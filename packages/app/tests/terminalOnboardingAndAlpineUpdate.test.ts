import { describe, expect, it, beforeEach } from 'bun:test';
import {
  ALPINE_DISMISSED_VERSION_KEY,
  ALPINE_LAST_CHECK_KEY,
  buildAlpineUpgradeCommand,
  checkForAlpineUpdate,
  compareAlpineVersions,
  extractAlpineBranch,
  isMajorMinorUpgrade,
  parseAlpineLatestReleaseYaml,
} from '@/features/termis/components/terminal/proot/alpineUpdateService';
import {
  TERMINAL_ONBOARDING_STORAGE_KEY,
  useTerminalOnboardingStore,
} from '@/features/termis/components/terminal/onboarding/terminalOnboardingStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { TERMINAL_CONFIG } from '@/features/termis/components/terminal/common/config';

// Lightweight localStorage polyfill for Bun unit tests
const memStorage = new Map<string, string>();
if (typeof globalThis.localStorage === 'undefined') {
  (globalThis as any).localStorage = {
    getItem: (k: string) => (memStorage.has(k) ? memStorage.get(k)! : null),
    setItem: (k: string, v: string) => {
      memStorage.set(k, String(v));
    },
    removeItem: (k: string) => {
      memStorage.delete(k);
    },
    clear: () => {
      memStorage.clear();
    },
  };
}

const SAMPLE_ALPINE_YAML = `---
- arch: aarch64
  branch: v3.21
  date: 2025-02-14
  file: alpine-standard-3.21.3-aarch64.iso
  flavor: alpine-standard
  sha256: deadbeef
  title: Standard
  version: 3.21.3
- arch: aarch64
  branch: v3.21
  date: 2025-02-14
  file: alpine-minirootfs-3.21.3-aarch64.tar.gz
  flavor: alpine-minirootfs
  sha256: abcdef1234567890
  title: Mini Root Filesystem
  version: 3.21.3
`;

describe('Terminal first-run onboarding gating', () => {
  beforeEach(() => {
    memStorage.clear();
    localStorage.clear();
    useTerminalOnboardingStore.getState().reset();
    useSettingsStore.setState({
      settings: { 'terminal.defaultExecMode': 'proot' },
    });
  });

  it('blocks first-time terminal open until Go is confirmed and then invokes queued callback', () => {
    const fired: string[] = [];
    const immediate = useTerminalOnboardingStore.getState().requireOnboarding((mode) => {
      fired.push(mode);
    });

    expect(immediate).toBe(false);
    expect(useTerminalOnboardingStore.getState().isOpen).toBe(true);
    expect(useTerminalOnboardingStore.getState().completed).toBe(false);
    expect(fired).toEqual([]);

    // User selects Android Native and clicks Go
    useTerminalOnboardingStore.getState().completeOnboarding('native');

    expect(useTerminalOnboardingStore.getState().isOpen).toBe(false);
    expect(useTerminalOnboardingStore.getState().completed).toBe(true);
    expect(localStorage.getItem(TERMINAL_ONBOARDING_STORAGE_KEY)).toBe('1');
    expect(useSettingsStore.getState().settings['terminal.defaultExecMode']).toBe('native');
    expect(TERMINAL_CONFIG.DEFAULT_EXEC_MODE).toBe('native');
    expect(fired).toEqual(['native']);
  });

  it('allows subsequent terminal launches immediately without opening the modal', () => {
    useTerminalOnboardingStore.getState().completeOnboarding('proot');
    const fired: string[] = [];

    const immediate = useTerminalOnboardingStore.getState().requireOnboarding((mode) => {
      fired.push(mode);
    });

    expect(immediate).toBe(true);
    expect(useTerminalOnboardingStore.getState().isOpen).toBe(false);
    expect(fired).toEqual(['proot']);
  });
});

describe('Alpine Linux stable version update service', () => {
  beforeEach(() => {
    memStorage.clear();
    localStorage.clear();
    useNotificationStore.getState().clearAll();
    useSettingsStore.setState({
      settings: { 'terminal.alpine.autoCheckUpdates': true },
    });
  });

  it('parses latest-releases.yaml for alpine-minirootfs and compares versions accurately', () => {
    const parsed = parseAlpineLatestReleaseYaml(SAMPLE_ALPINE_YAML, 'arm64');
    expect(parsed).not.toBeNull();
    expect(parsed!.version).toBe('3.21.3');
    expect(parsed!.branch).toBe('v3.21');
    expect(parsed!.arch).toBe('aarch64');
    expect(parsed!.url).toBe(
      'https://dl-cdn.alpinelinux.org/alpine/v3.21/releases/aarch64/alpine-minirootfs-3.21.3-aarch64.tar.gz',
    );
    expect(compareAlpineVersions('3.20.3', '3.21.3')).toBe(-1);
    expect(compareAlpineVersions('3.21.3', '3.21.3')).toBe(0);
    expect(compareAlpineVersions('3.22.0', '3.21.3')).toBe(1);
    expect(extractAlpineBranch('3.21.3')).toBe('v3.21');
    expect(isMajorMinorUpgrade('3.20.3', '3.21.3')).toBe(true);
    expect(isMajorMinorUpgrade('3.21.2', '3.21.3')).toBe(false);
  });

  it('builds safe branch-upgrade and point-upgrade apk commands', () => {
    const parsed = parseAlpineLatestReleaseYaml(SAMPLE_ALPINE_YAML, 'aarch64')!;
    const branchCmd = buildAlpineUpgradeCommand('3.20.3', parsed);
    expect(branchCmd).toContain('/etc/apk/repositories.bak');
    expect(branchCmd).toContain('alpine/v3.21/main');
    expect(branchCmd).toContain('apk upgrade --available --no-cache');

    const pointCmd = buildAlpineUpgradeCommand('3.21.2', parsed);
    expect(pointCmd).not.toContain('/etc/apk/repositories.bak');
    expect(pointCmd).toContain('apk upgrade --no-cache');
  });

  it('notifies user with Update Now and Later actions when a newer stable version exists', async () => {
    const parsed = parseAlpineLatestReleaseYaml(SAMPLE_ALPINE_YAML, 'aarch64')!;
    const res = await checkForAlpineUpdate({
      force: true,
      getInstalled: async () => ({ installed: true, version: '3.20.3', arch: 'aarch64' }),
      fetchLatest: async () => parsed,
    });

    expect(res.status).toBe('update-available');
    expect(res.isBranchUpgrade).toBe(true);

    const notifs = useNotificationStore.getState().notifications;
    expect(notifs.length).toBe(1);
    expect(notifs[0]!.title).toBe('Alpine Linux Update Available');
    expect(notifs[0]!.actions?.map((a) => a.label)).toEqual(['Update Now', 'Later']);

    // Clicking "Later" dismisses and remembers the skipped version
    notifs[0]!.actions![1]!.onClick();
    expect(localStorage.getItem(ALPINE_DISMISSED_VERSION_KEY)).toBe('3.21.3');
    expect(useNotificationStore.getState().notifications.length).toBe(0);

    // Non-forced auto-check skips dismissed version
    localStorage.removeItem(ALPINE_LAST_CHECK_KEY);
    const second = await checkForAlpineUpdate({
      force: false,
      getInstalled: async () => ({ installed: true, version: '3.20.3', arch: 'aarch64' }),
      fetchLatest: async () => parsed,
    });
    expect(second.status).toBe('skipped');
  });

  it('reports up-to-date when installed version matches latest stable', async () => {
    const parsed = parseAlpineLatestReleaseYaml(SAMPLE_ALPINE_YAML, 'aarch64')!;
    const res = await checkForAlpineUpdate({
      force: true,
      getInstalled: async () => ({ installed: true, version: '3.21.3', arch: 'aarch64' }),
      fetchLatest: async () => parsed,
    });
    expect(res.status).toBe('up-to-date');
    expect(useNotificationStore.getState().notifications[0]?.title).toBe('Alpine Linux is Up to Date');
  });
});
