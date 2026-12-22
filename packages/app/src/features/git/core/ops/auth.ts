// src/features/git/core/ops/auth.ts
// GitHub OAuth / PAT header builder for authenticated remote Git calls.

import { gitAccess } from '../../gitAccess';

export async function getAuthPrefix(): Promise<string> {
  const token = await gitAccess.requestToken();
  if (!token) {
    throw new Error('GitHub Authentication required or access denied. Please grant permission.');
  }
  return `-c http.extraHeader="Authorization: Basic ${window.btoa(`${token}:x-oauth-basic`)}"`;
}

export async function getAuthArgs(): Promise<string[]> {
  const token = await gitAccess.requestToken();
  if (!token) {
    throw new Error('GitHub Authentication required or access denied. Please grant permission.');
  }
  return ['-c', `http.extraHeader=Authorization: Basic ${window.btoa(`${token}:x-oauth-basic`)}`];
}
