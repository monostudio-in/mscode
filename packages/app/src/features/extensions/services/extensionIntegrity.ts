// Pure cryptographic integrity & compatibility guards for Mono Studio extension installs.
// Zero browser/filesystem dependencies so this module can be tested and reused everywhere.

export interface VersionInstallabilityMeta {
  version: string;
  status: string;
  yankedReason?: string | null;
  minAppVersion?: string | null;
}

/**
 * Compares two semantic version strings (`a < b => -1`, `a === b => 0`, `a > b => 1`).
 */
export function compareAppSemver(a: string, b: string): number {
  const parse = (v: string) => {
    const clean = String(v || '').trim().replace(/^[^\d]*/, '');
    const [core] = clean.split(/[-+]/);
    const [maj = '0', min = '0', pat = '0'] = core.split('.');
    return [Number(maj) || 0, Number(min) || 0, Number(pat) || 0];
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

/**
 * Computes lowercase hex SHA-256 digest of a downloaded package buffer via Web Crypto.
 */
export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Web Crypto SHA-256 is unavailable in this environment.');
  }
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Validates that a registry version is installable on the current Mono Studio build.
 * Blocks yanked, removed, or incompatible (`minAppVersion > currentAppVersion`) packages.
 */
export function assertVersionInstallable(
  meta: VersionInstallabilityMeta,
  currentAppVersion: string = '1.0.0',
): void {
  if (meta.status === 'yanked') {
    throw new Error(
      meta.yankedReason
        ? `Version ${meta.version} has been yanked: ${meta.yankedReason}`
        : `Version ${meta.version} has been yanked and cannot be installed.`,
    );
  }
  if (meta.status !== 'published') {
    throw new Error(
      `Version ${meta.version} is not available for installation (status: ${meta.status}).`,
    );
  }
  if (meta.minAppVersion && compareAppSemver(currentAppVersion, meta.minAppVersion) < 0) {
    throw new Error(
      `This extension requires Mono Studio v${meta.minAppVersion} or newer (current: v${currentAppVersion}).`,
    );
  }
}

/**
 * Verifies downloaded `.msxt` bytes against authoritative metadata SHA-256 (and optional byte length)
 * BEFORE extracting any files. Refuses installation on any mismatch or missing digest.
 */
export async function verifyPackageIntegrity(
  buffer: ArrayBuffer,
  expectedSha256?: string | null,
  expectedSizeBytes?: number | null,
  options: { requireSha256?: boolean } = {},
): Promise<string> {
  const { requireSha256 = true } = options;

  if (expectedSizeBytes && expectedSizeBytes > 0 && buffer.byteLength !== expectedSizeBytes) {
    throw new Error(
      `Package size mismatch: expected ${expectedSizeBytes} bytes, received ${buffer.byteLength} bytes. Installation aborted.`,
    );
  }

  const normalizedExpected = String(expectedSha256 || '').trim().toLowerCase();
  if (requireSha256 && !/^[0-9a-f]{64}$/.test(normalizedExpected)) {
    throw new Error(
      'Authoritative SHA-256 hash is missing or malformed. Installation aborted for your security.',
    );
  }

  const actualSha256 = await computeSha256Hex(buffer);
  if (normalizedExpected && actualSha256 !== normalizedExpected) {
    throw new Error(
      'Package integrity check failed (SHA-256 mismatch). Installation aborted for your security.',
    );
  }

  return actualSha256;
}
