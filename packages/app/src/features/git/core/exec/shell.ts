// src/features/git/core/exec/shell.ts
// Low-level shell execution helper and temporary patch file wrapper.

import { taskManager } from '@/core/extensionAPI/tasks/taskManager';
import { isGitSupportedPath } from '@/features/workspace/workspacePathResolver';
import { getSafeCwd, shellQuote } from './env';
import { getActiveGitExecMode } from './execMode';

export async function runShellOutput(
  command: string,
  cwd = '/',
): Promise<{ exitCode: number; output: string }> {
  if (cwd && cwd !== '/' && !isGitSupportedPath(cwd)) {
    return { exitCode: 128, output: 'Shell commands are not available for Termux/SAF storage URIs.' };
  }
  let output = '';
  const safeCwd = cwd === '/' ? '/' : getSafeCwd(cwd);
  const execMode = getActiveGitExecMode();
  const res = await taskManager.execute(
    command,
    safeCwd,
    (data) => { output += data; },
    false,
    execMode,
  ).result;
  return { exitCode: res.exitCode, output };
}

/**
 * Runs an operation with a patch payload written safely into a temporary file,
 * guaranteeing removal in `finally`. Avoids inline CLI string injection & length limits.
 */
export async function withTempPatchFile<T>(
  patchContent: string,
  fn: (tempFilePath: string) => Promise<T>,
): Promise<T> {
  const execMode = getActiveGitExecMode();
  const tmpDir = execMode === 'native' ? '/data/data/com.editor.monostudio/files/tmp' : '/tmp';
  const tmpPath = `${tmpDir}/.mscode_git_${Date.now()}_${Math.random().toString(36).slice(2, 10)}.patch`;
  const writeCmd = `mkdir -p ${shellQuote(tmpDir)} && printf '%s' ${shellQuote(patchContent)} > ${shellQuote(tmpPath)}`;
  const { exitCode, output } = await runShellOutput(writeCmd, '/');
  if (exitCode !== 0) {
    throw new Error(output.trim() || `Failed to create temporary patch file (exit ${exitCode})`);
  }
  try {
    return await fn(tmpPath);
  } finally {
    await runShellOutput(`rm -f ${shellQuote(tmpPath)}`, '/').catch(() => {});
  }
}
