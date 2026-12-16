// src/core/processes/procStatParser.ts
// Pure TypeScript parsers for Linux /proc/<pid>/stat, smaps_rollup, status, and /proc/uptime.
// Anchors on the LAST ')' in /proc/<pid>/stat so comm containing spaces or nested parentheses parses safely.

export interface ParsedProcStat {
  pid: number;
  comm: string;
  state: string;
  ppid: number;
  pgid: number;
  session: number;
  utime: number; // ticks (field 14, 1-indexed)
  stime: number; // ticks (field 15, 1-indexed)
  startTime: number; // ticks (field 22, 1-indexed)
}

export interface CpuSamplePoint {
  utime: number;
  stime: number;
  wallMs: number;
}

/**
 * Parse `/proc/<pid>/stat` content safely by finding the last `)` before reading fields 3..52.
 * Spec rule (§3.2): `comm` may contain spaces and parentheses like `1234 (node (worker) v2) S ...`.
 */
export function parseProcStat(raw: string): ParsedProcStat | null {
  if (!raw || typeof raw !== 'string') return null;
  const firstParen = raw.indexOf('(');
  const lastParen = raw.lastIndexOf(')');
  if (firstParen < 0 || lastParen <= firstParen) return null;

  const pidStr = raw.slice(0, firstParen).trim();
  const pid = Number.parseInt(pidStr, 10);
  if (!Number.isFinite(pid) || pid <= 0) return null;

  const comm = raw.slice(firstParen + 1, lastParen);
  const tail = raw.slice(lastParen + 1).trim();
  if (!tail) return null;

  const fields = tail.split(/\s+/);
  // tail[0] is field 3 (state).
  // field N (1-indexed) is at index (N - 3).
  if (fields.length < 20) return null;

  const state = fields[0] ?? '?';
  const ppid = Number.parseInt(fields[1] ?? '', 10); // field 4
  const pgid = Number.parseInt(fields[2] ?? '', 10); // field 5
  const session = Number.parseInt(fields[3] ?? '', 10); // field 6
  const utime = Number.parseInt(fields[11] ?? '', 10); // field 14 -> 14 - 3 = 11
  const stime = Number.parseInt(fields[12] ?? '', 10); // field 15 -> 15 - 3 = 12
  const startTime = Number.parseInt(fields[19] ?? '', 10); // field 22 -> 22 - 3 = 19

  if (
    !Number.isFinite(ppid) ||
    !Number.isFinite(pgid) ||
    !Number.isFinite(utime) ||
    !Number.isFinite(stime) ||
    !Number.isFinite(startTime)
  ) {
    return null;
  }

  return {
    pid,
    comm,
    state,
    ppid,
    pgid,
    session: Number.isFinite(session) ? session : pgid,
    utime,
    stime,
    startTime,
  };
}

/**
 * Compute delta-based CPU percentage between two samples.
 * Returns 0 on first sample or invalid interval.
 */
export function computeCpuPercent(
  prev: CpuSamplePoint | null | undefined,
  curr: CpuSamplePoint,
  clkTck: number = 100,
): number {
  if (!prev || clkTck <= 0) return 0;
  const deltaWallMs = curr.wallMs - prev.wallMs;
  if (deltaWallMs <= 0) return 0;

  const prevTicks = prev.utime + prev.stime;
  const currTicks = curr.utime + curr.stime;
  const deltaTicks = currTicks - prevTicks;
  if (deltaTicks < 0) return 0;

  const cpuSeconds = deltaTicks / clkTck;
  const wallSeconds = deltaWallMs / 1000;
  const pct = (cpuSeconds / wallSeconds) * 100;
  if (!Number.isFinite(pct) || pct < 0) return 0;
  return Math.round(pct * 10) / 10;
}

/**
 * Parse `Pss:` from `/proc/<pid>/smaps_rollup` in MB.
 */
export function parseSmapsRollupPssMB(raw: string): number | null {
  if (!raw) return null;
  const match = /^Pss:\s+(\d+)\s+kB/im.exec(raw);
  if (!match) return null;
  const kb = Number.parseInt(match[1] ?? '', 10);
  if (!Number.isFinite(kb) || kb < 0) return null;
  return Math.round((kb / 1024) * 10) / 10;
}

/**
 * Parse `VmRSS:` from `/proc/<pid>/status` in MB.
 */
export function parseProcStatusRssMB(raw: string): number | null {
  if (!raw) return null;
  const match = /^VmRSS:\s+(\d+)\s+kB/im.exec(raw);
  if (!match) return null;
  const kb = Number.parseInt(match[1] ?? '', 10);
  if (!Number.isFinite(kb) || kb < 0) return null;
  return Math.round((kb / 1024) * 10) / 10;
}

/**
 * Parse `/proc/uptime` monotonic system uptime in seconds.
 */
export function parseProcUptimeSeconds(raw: string): number | null {
  if (!raw) return null;
  const first = raw.trim().split(/\s+/)[0];
  if (!first) return null;
  const secs = Number.parseFloat(first);
  return Number.isFinite(secs) && secs >= 0 ? secs : null;
}

/**
 * Compute process uptime in seconds using monotonic system uptime & startTime ticks.
 */
export function computeProcessUptimeSeconds(
  systemUptimeSeconds: number,
  startTimeTicks: number,
  clkTck: number = 100,
): number {
  if (
    !Number.isFinite(systemUptimeSeconds) ||
    !Number.isFinite(startTimeTicks) ||
    clkTck <= 0
  ) {
    return 0;
  }
  const uptime = systemUptimeSeconds - startTimeTicks / clkTck;
  return uptime > 0 ? Math.floor(uptime) : 0;
}
