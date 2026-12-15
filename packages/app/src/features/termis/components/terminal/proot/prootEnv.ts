// src/features/termis/components/terminal/proot/prootEnv.ts
//
// Alpine-via-proot environment. Rootfs is fetched from the network
// (dl-cdn.alpinelinux.org or project mirror) — not bundled in APK assets.

export const PROOT_ENV = {
  /** Relative dir under app filesDir for Alpine rootfs. */
  rootfsDirName: 'alpine',
  /**
   * Alpine minirootfs download template.
   * {arch} → aarch64 | armv7 | x86_64 | x86
   * Version is chosen by Java RootfsManager at bootstrap time.
   */
  alpineUrlTemplate:
    'https://dl-cdn.alpinelinux.org/alpine/v3.20/releases/{arch}/alpine-minirootfs-3.20.3-{arch}.tar.gz',
  guestHome: '/root',
  guestShell: '/bin/sh',
} as const;

export type AlpineArch = 'aarch64' | 'armhf' | 'armv7' | 'x86_64' | 'x86';

export function normalizeAlpineArch(arch?: string): AlpineArch {
  const key = (arch || '').trim().toLowerCase();
  const map: Record<string, AlpineArch> = {
    aarch64: 'aarch64',
    arm64: 'aarch64',
    arm64_v8a: 'aarch64',
    'arm64-v8a': 'aarch64',
    arm: 'armhf',
    armhf: 'armhf',
    armv7: 'armv7',
    armv7l: 'armv7',
    'armeabi-v7a': 'armv7',
    x86_64: 'x86_64',
    amd64: 'x86_64',
    i686: 'x86',
    x86: 'x86',
  };
  return map[key] || 'aarch64';
}

export function alpineUrlForArch(arch: string): string {
  const a = normalizeAlpineArch(arch);
  return PROOT_ENV.alpineUrlTemplate.replace(/\{arch\}/g, a);
}

export function alpineLatestReleasesUrl(arch: string = 'aarch64'): string {
  const a = normalizeAlpineArch(arch);
  return `https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/${a}/latest-releases.yaml`;
}
