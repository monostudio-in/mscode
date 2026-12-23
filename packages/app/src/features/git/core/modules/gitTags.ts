// src/features/git/core/modules/gitTags.ts
// Converted to M2 argv API (`git([...])`).

import { validateGitRef } from '../exec/env';
import { git } from '../exec/gitCommand';
import { getAuthArgs, getExistingAuthArgs, isGitAuthErrorMessage } from '../ops/auth';
import { gitAccess } from '../../gitAccess';

/** Returns all tag names in the repo (silent, for polling). */
export async function getTags(cwd: string): Promise<string[]> {
  try {
    const { stdout } = await git(['tag'], { cwd, readonly: true, priority: 'background' });
    return stdout.split('\n').map((t) => t.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Creates a new tag.
 * If `message` is provided, creates an annotated tag; otherwise creates a lightweight tag.
 */
export async function createTag(cwd: string, name: string, message?: string): Promise<void> {
  const safeName = validateGitRef(name);
  if (message?.trim()) {
    await git(['tag', '-a', safeName, '-m', message], { cwd, visible: true });
  } else {
    await git(['tag', safeName], { cwd, visible: true });
  }
}

/** Deletes a local tag. */
export async function deleteTag(cwd: string, name: string): Promise<void> {
  const safeName = validateGitRef(name);
  await git(['tag', '-d', safeName], { cwd, visible: true });
}

/** Pushes all local tags to the remote, using OAuth auth when available. */
export async function pushTags(cwd: string): Promise<void> {
  const cachedAuth = getExistingAuthArgs();
  if (cachedAuth) {
    try {
      await git([...cachedAuth, 'push', '--tags'], { cwd, visible: true });
      return;
    } catch (e: any) {
      if (isGitAuthErrorMessage(e?.message || '')) throw e;
      try {
        await git(['push', '--tags'], { cwd, visible: true });
        return;
      } catch {
        throw e;
      }
    }
  }
  try {
    await git(['push', '--tags'], { cwd, visible: true });
  } catch (e: any) {
    if (!isGitAuthErrorMessage(e?.message || '') || !gitAccess.isGloballyAuthenticated()) {
      throw e;
    }
    const authArgs = await getAuthArgs();
    await git([...authArgs, 'push', '--tags'], { cwd, visible: true });
  }
}
