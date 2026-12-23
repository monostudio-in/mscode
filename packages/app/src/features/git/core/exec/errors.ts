// src/features/git/core/exec/errors.ts
// Typed GitError and deterministic error classifier (LC_ALL=C output matching).

import { redactSecrets } from './env';

export type GitErrorCode =
  | 'NotARepo'
  | 'Auth'
  | 'Network'
  | 'PushRejectedNonFastForward'
  | 'PushRejectedFetchFirst'
  | 'Conflict'
  | 'DirtyTree'
  | 'Diverged'
  | 'IndexLock'
  | 'DubiousOwnership'
  | 'NoUpstream'
  | 'DetachedHead'
  | 'Aborted'
  | 'Timeout'
  | 'PermissionDenied'
  | 'Unknown';

export class GitError extends Error {
  readonly code: GitErrorCode;
  readonly command: string;
  readonly stderr: string;
  readonly exitCode: number;

  constructor(opts: {
    code: GitErrorCode;
    message: string;
    command?: string;
    stderr?: string;
    exitCode?: number;
  }) {
    const safeMsg = redactSecrets(opts.message);
    super(safeMsg);
    this.name = 'GitError';
    this.code = opts.code;
    this.command = redactSecrets(opts.command ?? '');
    this.stderr = redactSecrets(opts.stderr ?? '');
    this.exitCode = opts.exitCode ?? 1;
  }
}

export function isPushRejectedCode(code: GitErrorCode | undefined): boolean {
  return code === 'PushRejectedNonFastForward' || code === 'PushRejectedFetchFirst';
}

export function classifyGitError(message: string, exitCode = 1): GitErrorCode {
  const m = (message || '').toLowerCase();

  if (m.includes('stopped by user') || m.includes('process killed') || m.includes('aborted')) {
    return 'Aborted';
  }
  if (m.includes('timed out') || m.includes('timeout')) {
    return 'Timeout';
  }
  if (m.includes('fatal: not a git repository')) {
    return 'NotARepo';
  }
  if (m.includes('dubious ownership')) {
    return 'DubiousOwnership';
  }
  if (m.includes('index.lock') || (m.includes('unable to create') && m.includes('.lock'))) {
    return 'IndexLock';
  }
  if (
    m.includes('non-fast-forward') ||
    (m.includes('! [rejected]') && m.includes('tip of your current branch is behind'))
  ) {
    return 'PushRejectedNonFastForward';
  }
  if (
    m.includes('fetch first') ||
    (m.includes('! [rejected]') && m.includes('remote contains work that you do not have')) ||
    m.includes('updates were rejected because the remote contains work')
  ) {
    return 'PushRejectedFetchFirst';
  }
  if (m.includes('divergent branches') || m.includes('need to specify how to reconcile')) {
    return 'Diverged';
  }
  if (
    m.includes('authentication failed') ||
    m.includes('authentication required') ||
    m.includes('could not read username') ||
    m.includes('invalid credentials') ||
    m.includes('terminal prompts disabled') ||
    /(?:\b(?:returned error|error|http|status)[:\s]+(?:401|403)\b|\b(?:401|403)\s+(?:unauthorized|forbidden)\b)/i.test(m) ||
    m.includes('publickey')
  ) {
    return 'Auth';
  }
  if (
    m.includes('could not resolve host') ||
    m.includes('failed to connect') ||
    m.includes('network is unreachable') ||
    m.includes('connection reset') ||
    m.includes('connection refused') ||
    m.includes('ssl certificate problem')
  ) {
    return 'Network';
  }
  if (
    m.includes('merge conflict') ||
    m.includes('fix conflicts') ||
    m.includes('unmerged files') ||
    m.includes('could not apply')
  ) {
    return 'Conflict';
  }
  if (
    m.includes('would be overwritten') ||
    m.includes('please commit your changes or stash them') ||
    m.includes('local changes to the following files')
  ) {
    return 'DirtyTree';
  }
  if (m.includes('has no upstream branch') || m.includes('no upstream configured')) {
    return 'NoUpstream';
  }
  if (m.includes('detached head') || m.includes('not currently on a branch')) {
    return 'DetachedHead';
  }
  if (
    !m.includes('cannot exec') &&
    !m.includes('cannot spawn') &&
    !m.includes('remote-https') &&
    !m.includes('remote-http') &&
    !m.includes('permission to ') &&
    (
      m.includes('permission denied') ||
      m.includes('operation not permitted') ||
      m.includes('read-only file system') ||
      m.includes('read only file system') ||
      m.includes('could not lock config file') ||
      m.includes('failed to create') ||
      (m.includes('unable to create') && !m.includes('file exists') && m.includes('.git')) ||
      (m.includes('unable to write') && m.includes('.git')) ||
      (m.includes('cannot mkdir') && m.includes('.git'))
    )
  ) {
    return 'PermissionDenied';
  }

  return exitCode === 0 ? 'Unknown' : 'Unknown';
}

export function toGitError(err: unknown, command = '', exitCode = 1): GitError {
  if (err instanceof GitError) return err;
  const msg = err instanceof Error ? err.message : String(err ?? 'Git error');
  const code = classifyGitError(msg, exitCode);
  return new GitError({ code, message: msg, command, stderr: msg, exitCode });
}
