// src/features/git/core/exec/gitCommand.ts
// Safe argv-based Git command builder & executor (single place of POSIX shell quoting).
// Enforces non-interactive env, optional locks for reads, timeout, AbortSignal,
// per-repo queueing, output size caps, and secret redaction.

import { taskManager } from '@/core/extensionAPI/tasks/taskManager';
import { isGitSupportedPath } from '@/features/workspace/workspacePathResolver';
import { logGit, openGitPanel } from '../modules/gitLogger';
import {
  buildEnvPrefix,
  getSafeCwd,
  NON_INTERACTIVE_GIT_ENV,
  READ_ONLY_GIT_ENV,
  redactSecrets,
  shellQuote,
} from './env';
import { classifyGitError, GitError } from './errors';
import { getGitAbortEpoch, registerActiveGitExec, unregisterActiveGitExec } from './abort';
import { ensureGitInstalled } from './ensureGit';
import { enqueueGitOperation } from './queue';
import { validateVirtualGitLinks } from '../virtual/pointer';

export type GitArgs = readonly (string | false | null | undefined)[];

export interface GitRunOptions {
  cwd: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  maxOutputBytes?: number;
  visible?: boolean;
  signal?: AbortSignal;
  priority?: 'user' | 'background';
  readonly?: boolean;
  allowNonZero?: boolean;
}

export interface GitResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

/** Flattens conditional argv entries into a clean `string[]`. */
export function compactGitArgs(args: GitArgs): string[] {
  const out: string[] = [];
  for (const a of args) {
    if (a === false || a === null || a === undefined) continue;
    out.push(String(a));
  }
  return out;
}

/** Single centralized shell-string builder for `git` argv arrays. */
export function buildGitShellCommand(
  args: GitArgs,
  opts?: {
    virtualGitDir?: string | null;
    safeCwd?: string;
    readonly?: boolean;
    env?: Record<string, string>;
  },
): string {
  const argv = compactGitArgs(args);
  const envMap: Record<string, string> = {
    ...(opts?.readonly ? READ_ONLY_GIT_ENV : NON_INTERACTIVE_GIT_ENV),
    ...(opts?.env ?? {}),
  };
  const prefixArgs: string[] = [];
  if (opts?.virtualGitDir && opts?.safeCwd) {
    prefixArgs.push(`--git-dir=${opts.virtualGitDir}`, `--work-tree=${opts.safeCwd}`);
  }
  prefixArgs.push('-c', 'safe.directory=*');
  if (opts?.readonly) {
    prefixArgs.push('--no-optional-locks');
  }
  const fullArgv = ['git', ...prefixArgs, ...argv];
  return `${buildEnvPrefix(envMap)}${fullArgv.map(shellQuote).join(' ')}`;
}

/**
 * Executes a `git` command from a typed argv array safely through the per-repo queue.
 */
export async function git(args: GitArgs, opts: GitRunOptions): Promise<GitResult> {
  const cwd = opts.cwd;
  if (cwd && cwd !== '/' && !isGitSupportedPath(cwd)) {
    throw new GitError({
      code: 'NotARepo',
      message: 'Git is not available directly on Termux/SAF storage folders.',
      command: compactGitArgs(args).join(' '),
    });
  }

  const myEpoch = getGitAbortEpoch();
  const execMode = await ensureGitInstalled();
  if (myEpoch !== getGitAbortEpoch() || opts.signal?.aborted) {
    throw new GitError({ code: 'Aborted', message: 'Git operation stopped by user.' });
  }

  const safeCwd = getSafeCwd(cwd);
  const argv = compactGitArgs(args);
  const firstSub = argv.find((a) => !a.startsWith('-')) ?? '';
  const isInitOrClone = firstSub === 'init' || firstSub === 'clone';
  const virtualGitDir = isInitOrClone ? null : await validateVirtualGitLinks(cwd);

  if (opts.visible) openGitPanel();
  const cmdStr = buildGitShellCommand(argv, {
    virtualGitDir,
    safeCwd,
    readonly: opts.readonly,
    env: opts.env,
  });
  const redactedCmd = redactSecrets(argv.join(' '));
  const maxBytes = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return enqueueGitOperation(
    safeCwd,
    {
      readonly: Boolean(opts.readonly),
      priority: opts.priority ?? (opts.visible ? 'user' : 'background'),
      signal: opts.signal,
    },
    () =>
      new Promise<GitResult>((resolve, reject) => {
        let output = '';
        let byteLen = 0;
        let truncated = false;
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;

        const execution = taskManager.execute(
          cmdStr,
          safeCwd,
          (chunk) => {
            if (truncated) return;
            byteLen += chunk.length;
            if (byteLen > maxBytes) {
              truncated = true;
              output += chunk.slice(0, Math.max(0, chunk.length - (byteLen - maxBytes)));
              try { execution.kill(); } catch { /* ignore */ }
              return;
            }
            output += chunk;
          },
          false,
          execMode,
        );

        const cleanup = () => {
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          if (opts.signal && onAbort) {
            opts.signal.removeEventListener('abort', onAbort);
          }
        };

        const finishReject = (err: unknown) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        };

        const finishResolve = (res: GitResult) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(res);
        };

        const onAbort = () => {
          try { execution.kill(); } catch { /* ignore */ }
          finishReject(new GitError({ code: 'Aborted', message: 'Git operation stopped by user.', command: redactedCmd }));
        };
        if (opts.signal) {
          opts.signal.addEventListener('abort', onAbort, { once: true });
        }

        if (timeoutMs > 0) {
          timer = setTimeout(() => {
            try { execution.kill(); } catch { /* ignore */ }
            finishReject(
              new GitError({
                code: 'Timeout',
                message: `Git command timed out after ${Math.round(timeoutMs / 1000)}s.`,
                command: redactedCmd,
              }),
            );
          }, timeoutMs);
        }

        const execId = registerActiveGitExec({
          visible: Boolean(opts.visible),
          kill: execution.kill,
          abort: onAbort,
        });

        execution.result
          .then(({ exitCode }) => {
            unregisterActiveGitExec(execId);
            if (settled) return;

            if (truncated) {
              finishReject(
                new GitError({
                  code: 'Unknown',
                  message: `Git output truncated (exceeded ${Math.round(maxBytes / (1024 * 1024))} MB limit).`,
                  command: redactedCmd,
                }),
              );
              return;
            }

            if (myEpoch !== getGitAbortEpoch()) {
              finishReject(new GitError({ code: 'Aborted', message: 'Git operation stopped by user.', command: redactedCmd }));
              return;
            }

            const clean = redactSecrets(
              output
                .split('\n')
                .filter((l) => !l.startsWith('warning:'))
                .join('\n')
                .trimEnd(),
            );
            if (opts.visible) logGit(redactedCmd, clean);

            if (exitCode !== 0 && !opts.allowNonZero) {
              const errMsg = clean || `git ${redactedCmd} failed (exit ${exitCode})`;
              const code = classifyGitError(errMsg, exitCode);
              finishReject(new GitError({ code, message: errMsg, command: redactedCmd, stderr: errMsg, exitCode }));
              return;
            }

            finishResolve({ stdout: exitCode === 0 ? clean : '', stderr: exitCode !== 0 ? clean : '', exitCode });
          })
          .catch((err) => {
            unregisterActiveGitExec(execId);
            finishReject(err);
          });
      }),
  );
}
