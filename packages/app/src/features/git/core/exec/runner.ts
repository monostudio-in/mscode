// src/features/git/core/exec/runner.ts
// Core git process runner (passive + active + visible) with typed GitError classification,
// token redaction, non-interactive env defaults, and per-repo queue integration.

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
import { gitExecMode, verifiedExecModes } from './execMode';
import { enqueueGitOperation } from './queue';
import { runShellOutput } from './shell';
import { resolveVirtualGitDirForRun, validateVirtualGitLinks } from '../virtual/pointer';
import { getMscodePointerPath, isSharedStorage } from '../virtual/state';
import {
  handleBrokenRepoRecovery,
  handleDivergentBranches,
  handlePermissionWithVirtualOffer,
} from '../virtual/recovery';

/**
 * Runs a lightweight read-only git command without triggering installation or UI panels.
 */
export async function runPassive(
  command: string,
  cwd: string,
): Promise<{ exitCode: number; output: string }> {
  if (cwd && cwd !== '/' && !isGitSupportedPath(cwd)) {
    return { exitCode: 128, output: 'Git is not available for Termux/SAF storage URIs.' };
  }
  const preferred = gitExecMode();
  const safeCwd = getSafeCwd(cwd);
  let output = '';
  try {
    const virtualGitDir = await resolveVirtualGitDirForRun(safeCwd, command);
    const gitPrefix = virtualGitDir
      ? `git --git-dir=${shellQuote(virtualGitDir)} --work-tree=${shellQuote(safeCwd)} -c safe.directory="*" --no-optional-locks`
      : `git -c safe.directory="*" --no-optional-locks`;
    const envPrefix = buildEnvPrefix({ ...READ_ONLY_GIT_ENV });
    const res = await taskManager.execute(
      `${envPrefix}${gitPrefix} ${command}`,
      safeCwd,
      (data) => { output += data; },
      false,
      preferred,
    ).result;
    const clean = output
      .split('\n')
      .filter((l) => !l.startsWith('warning:'))
      .join('\n')
      .trimEnd();
    return { exitCode: res.exitCode, output: clean };
  } catch (e: any) {
    return { exitCode: 1, output: redactSecrets(e?.message || '') };
  }
}

function stripLeadingConfigFlags(command: string): string {
  const len = command.length;
  let i = 0;

  const skipSpaces = () => {
    while (i < len && (command[i] === ' ' || command[i] === '\t' || command[i] === '\n' || command[i] === '\r')) {
      i += 1;
    }
  };

  const skipShellToken = () => {
    while (i < len) {
      const ch = command[i];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') break;
      if (ch === '"' || ch === "'") {
        const quote = ch;
        i += 1;
        while (i < len && command[i] !== quote) {
          if (quote === '"' && command[i] === '\\' && i + 1 < len) {
            i += 2;
          } else {
            i += 1;
          }
        }
        if (i < len) i += 1;
      } else if (ch === '\\' && i + 1 < len) {
        i += 2;
      } else {
        i += 1;
      }
    }
  };

  skipSpaces();
  while (i + 2 <= len && command[i] === '-' && command[i + 1] === 'c' && (i + 2 === len || command[i + 2] === ' ' || command[i + 2] === '\t')) {
    i += 2;
    skipSpaces();
    skipShellToken();
    skipSpaces();
  }
  return command.slice(i);
}

function isLikelyReadCommand(command: string): boolean {
  const cleaned = stripLeadingConfigFlags(command).trim();
  const first = cleaned.split(/\s+/)[0] || '';
  return new Set([
    'status', 'log', 'show', 'diff', 'blame', 'rev-parse', 'rev-list',
    'branch', 'tag', 'remote', 'stash', 'check-ignore', 'ls-files', 'ls-tree',
    'cat-file', 'for-each-ref', 'merge-base', 'describe', 'symbolic-ref', 'shortlog',
  ]).has(first) && !/^stash\s+(?:push|apply|pop|drop|clear)\b/.test(cleaned)
    && !/^branch\s+(?:-[dDmMc]|--delete|--move)\b/.test(cleaned)
    && !/^tag\s+(?:-[ad]|--delete)\b/.test(cleaned)
    && !/^remote\s+(?:add|remove|rm|rename|set-url)\b/.test(cleaned);
}

/**
 * Legacy string-command runner kept for backward compatibility while callers migrate to `git(argv, opts)`.
 */
export async function run(
  command: string,
  cwd: string,
  hideLog = false,
  allowVirtualRetry = true,
): Promise<string> {
  if (cwd && cwd !== '/' && !isGitSupportedPath(cwd)) {
    throw new GitError({
      code: 'NotARepo',
      message: 'Git is not available directly on Termux/SAF storage folders. Open a folder on device or app storage instead.',
      command,
    });
  }
  const myEpoch = getGitAbortEpoch();
  const execMode = await ensureGitInstalled();
  if (myEpoch !== getGitAbortEpoch()) {
    throw new GitError({ code: 'Aborted', message: 'Git operation stopped by user.', command });
  }
  const activeVirtualGitDir = await validateVirtualGitLinks(cwd);
  if (myEpoch !== getGitAbortEpoch()) {
    throw new GitError({ code: 'Aborted', message: 'Git operation stopped by user.', command });
  }

  const safeCwd = getSafeCwd(cwd);
  const subCmd = stripLeadingConfigFlags(command);
  const isInitOrClone = /^(?:init|clone)\b/.test(subCmd);
  const readonly = isLikelyReadCommand(command);
  const virtualArgs =
    activeVirtualGitDir && !isInitOrClone
      ? `--git-dir=${shellQuote(activeVirtualGitDir)} --work-tree=${shellQuote(safeCwd)} `
      : '';
  const optionalLockArg = readonly ? '--no-optional-locks ' : '';
  const envPrefix = buildEnvPrefix({ ...(readonly ? READ_ONLY_GIT_ENV : NON_INTERACTIVE_GIT_ENV) });

  return enqueueGitOperation(safeCwd, { readonly, priority: hideLog ? 'background' : 'user' }, () =>
    new Promise<string>((resolve, reject) => {
      let output = '';
      let settled = false;
      const safeCommand = `${virtualArgs}-c safe.directory="*" ${optionalLockArg}${command}`;
      const redactedCmd = redactSecrets(command);

      const execution = taskManager.execute(
        `${envPrefix}git ${safeCommand}`,
        safeCwd,
        (data) => { output += data; },
        false,
        execMode,
      );

      const finishReject = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(err);
      };

      const finishResolve = (val: string) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };

      const execId = registerActiveGitExec({
        visible: !hideLog,
        kill: execution.kill,
        abort: () => finishReject(new GitError({ code: 'Aborted', message: 'Git operation stopped by user.', command: redactedCmd })),
      });

      execution.result
        .then(async ({ exitCode }) => {
          unregisterActiveGitExec(execId);

          if (settled || myEpoch !== getGitAbortEpoch()) {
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

          if (!hideLog) logGit(redactedCmd, clean);

          if (exitCode !== 0) {
            const errMessage = clean || `git ${redactedCmd} failed (exit ${exitCode})`;
            const code = classifyGitError(errMessage, exitCode);

            if (exitCode === 127 || errMessage.toLowerCase().includes('git not installed')) {
              verifiedExecModes.delete(execMode);
              if (allowVirtualRetry) {
                ensureGitInstalled()
                  .then(() => run(command, cwd, hideLog, false))
                  .then(finishResolve)
                  .catch(finishReject);
                return;
              }
            }

            if (code === 'NotARepo') {
              const { output: existsOut } = await runShellOutput(
                `([ -e ${shellQuote(`${safeCwd}/.git`)} ] || [ -e ${shellQuote(getMscodePointerPath(safeCwd))} ]) && echo "yes" || echo "no"`,
              );
              if (myEpoch !== getGitAbortEpoch()) {
                finishReject(new GitError({ code: 'Aborted', message: 'Git operation stopped by user.', command: redactedCmd }));
                return;
              }
              if (existsOut.trim() === 'yes') {
                handleBrokenRepoRecovery(cwd, command, hideLog, run).then(finishResolve).catch(finishReject);
              } else {
                finishReject(new GitError({ code, message: errMessage, command: redactedCmd, stderr: errMessage, exitCode }));
              }
            } else if (code === 'Diverged') {
              handleDivergentBranches(cwd, command, hideLog, run).then(finishResolve).catch(finishReject);
            } else if (allowVirtualRetry && code === 'PermissionDenied' && isSharedStorage(cwd)) {
              handlePermissionWithVirtualOffer(cwd, command, hideLog, errMessage, run)
                .then(finishResolve)
                .catch(finishReject);
            } else {
              finishReject(new GitError({ code, message: errMessage, command: redactedCmd, stderr: errMessage, exitCode }));
            }
          } else {
            finishResolve(clean);
          }
        })
        .catch((err) => {
          unregisterActiveGitExec(execId);
          finishReject(err);
        });
    }),
  );
}

export async function runVisible(
  command: string,
  cwd: string,
  allowVirtualRetry = true,
): Promise<string> {
  openGitPanel();
  return run(command, cwd, false, allowVirtualRetry);
}
