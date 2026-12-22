// src/features/git/core/exec/queue.ts
// Per-repo FIFO write queue and bounded parallel read lane (limit 4)
// plus stale `.git/index.lock` inspection and removal helper.

import { shellQuote } from './env';

const MAX_CONCURRENT_READS = 4;

type QueuedTask<T> = {
  priority: 'user' | 'background';
  execute: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
};

interface RepoQueueState {
  writeRunning: boolean;
  writeQueue: QueuedTask<any>[];
  activeReads: number;
  readQueue: QueuedTask<any>[];
}

const repoQueues = new Map<string, RepoQueueState>();

function normalizeRepoKey(cwd: string): string {
  return (cwd || '/').replace(/\\/g, '/').replace(/\/+$/, '') || '/';
}

function getRepoQueue(repoKey: string): RepoQueueState {
  let state = repoQueues.get(repoKey);
  if (!state) {
    state = { writeRunning: false, writeQueue: [], activeReads: 0, readQueue: [] };
    repoQueues.set(repoKey, state);
  }
  return state;
}

function insertByPriority<T>(queue: QueuedTask<T>[], task: QueuedTask<T>): void {
  if (task.priority === 'user') {
    const firstBgIdx = queue.findIndex((t) => t.priority === 'background');
    if (firstBgIdx === -1) queue.push(task);
    else queue.splice(firstBgIdx, 0, task);
  } else {
    queue.push(task);
  }
}

function cleanupIfIdle(repoKey: string, state: RepoQueueState): void {
  if (!state.writeRunning && state.writeQueue.length === 0 && state.activeReads === 0 && state.readQueue.length === 0) {
    repoQueues.delete(repoKey);
  }
}

function pumpWrites(repoKey: string, state: RepoQueueState): void {
  if (state.writeRunning) return;
  const next = state.writeQueue.shift();
  if (!next) {
    cleanupIfIdle(repoKey, state);
    return;
  }
  if (next.signal && next.onAbort) {
    next.signal.removeEventListener('abort', next.onAbort);
  }
  if (next.signal?.aborted) {
    next.reject(new Error('Git operation stopped by user.'));
    pumpWrites(repoKey, state);
    return;
  }
  state.writeRunning = true;
  Promise.resolve()
    .then(next.execute)
    .then(next.resolve, next.reject)
    .finally(() => {
      state.writeRunning = false;
      pumpWrites(repoKey, state);
    });
}

function pumpReads(repoKey: string, state: RepoQueueState): void {
  while (state.activeReads < MAX_CONCURRENT_READS && state.readQueue.length > 0) {
    const next = state.readQueue.shift()!;
    if (next.signal && next.onAbort) {
      next.signal.removeEventListener('abort', next.onAbort);
    }
    if (next.signal?.aborted) {
      next.reject(new Error('Git operation stopped by user.'));
      continue;
    }
    state.activeReads += 1;
    Promise.resolve()
      .then(next.execute)
      .then(next.resolve, next.reject)
      .finally(() => {
        state.activeReads -= 1;
        pumpReads(repoKey, state);
        cleanupIfIdle(repoKey, state);
      });
  }
}

export function enqueueGitOperation<T>(
  cwd: string,
  opts: {
    readonly?: boolean;
    priority?: 'user' | 'background';
    signal?: AbortSignal;
  },
  fn: () => Promise<T>,
): Promise<T> {
  if (opts.signal?.aborted) {
    return Promise.reject(new Error('Git operation stopped by user.'));
  }
  const key = normalizeRepoKey(cwd);
  const state = getRepoQueue(key);
  const lane = opts.readonly ? state.readQueue : state.writeQueue;

  return new Promise<T>((resolve, reject) => {
    const task: QueuedTask<T> = {
      priority: opts.priority ?? 'user',
      execute: fn,
      resolve,
      reject,
      signal: opts.signal,
    };

    if (opts.signal) {
      const onAbort = () => {
        const idx = lane.indexOf(task);
        if (idx >= 0) {
          lane.splice(idx, 1);
          reject(new Error('Git operation stopped by user.'));
          cleanupIfIdle(key, state);
        }
      };
      task.onAbort = onAbort;
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    insertByPriority(lane, task);
    if (opts.readonly) pumpReads(key, state);
    else pumpWrites(key, state);
  });
}

export interface StaleIndexLockInfo {
  exists: boolean;
  lockPath: string;
  ageSeconds: number;
  isStale: boolean;
  hasRunningGitProcess: boolean;
}

/**
 * Inspects `.git/index.lock` (resolved via git-path so virtual git-dir is supported)
 * and checks whether any git process appears to be holding it.
 */
export async function inspectIndexLock(
  lockPath: string,
  runShell: (cmd: string) => Promise<{ exitCode: number; output: string }>,
  staleAfterSeconds = 10,
): Promise<StaleIndexLockInfo> {
  if (!lockPath) {
    return { exists: false, lockPath: '', ageSeconds: 0, isStale: false, hasRunningGitProcess: false };
  }
  const qLock = shellQuote(lockPath);
  const script = [
    `if [ -e ${qLock} ]; then`,
    `  now=$(date +%s 2>/dev/null || echo 0)`,
    `  mtime=$(stat -c %Y ${qLock} 2>/dev/null || stat -f %m ${qLock} 2>/dev/null || echo 0)`,
    `  age=$((now - mtime))`,
    `  echo "EXISTS:$age"`,
    `else`,
    `  echo "NONE"`,
    `fi`,
    `(pgrep -x git >/dev/null 2>&1 || ps 2>/dev/null | grep -E '[[:space:]]git([[:space:]]|$)' >/dev/null 2>&1) && echo "PROC:1" || echo "PROC:0"`,
  ].join('\n');

  const res = await runShell(script).catch(() => ({ exitCode: 1, output: '' }));
  const out = res.output || '';
  const existsMatch = /EXISTS:(-?\d+)/.exec(out);
  const exists = Boolean(existsMatch);
  const ageSeconds = existsMatch ? Math.max(0, parseInt(existsMatch[1]!, 10) || 0) : 0;
  const hasRunningGitProcess = out.includes('PROC:1');
  return {
    exists,
    lockPath,
    ageSeconds,
    isStale: exists && !hasRunningGitProcess && ageSeconds >= staleAfterSeconds,
    hasRunningGitProcess,
  };
}

export async function removeIndexLockFile(
  lockPath: string,
  runShell: (cmd: string) => Promise<{ exitCode: number; output: string }>,
): Promise<boolean> {
  if (!lockPath || !lockPath.endsWith('index.lock')) return false;
  const res = await runShell(`rm -f ${shellQuote(lockPath)}`).catch(() => ({ exitCode: 1, output: '' }));
  return res.exitCode === 0;
}
