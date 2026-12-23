// src/features/git/core/ops/auth.ts
// GitHub OAuth / PAT header builder for authenticated remote Git calls.

import { useGithubAuthStore } from '@/store/githubAuthStore';
import { gitAccess } from '../../gitAccess';

const GITHUB_HOST_PREFIX = 'https://github.com/';

/** True when a Git remote URL targets GitHub over HTTPS/HTTP. */
export function isGithubHttpsUrl(rawUrl: string): boolean {
  const url = String(rawUrl || '').trim();
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    return (protocol === 'https:' || protocol === 'http:') && (host === 'github.com' || host.endsWith('.github.com'));
  } catch {
    return /^https?:\/\/([^/]+\.)?github\.com(\/|$)/i.test(url);
  }
}

/** Strict auth failure detection (avoids false positives on hashes/counts containing 401/403). */
export function isGitAuthErrorMessage(rawMessage: string): boolean {
  const m = String(rawMessage || '');
  if (!m) return false;
  return (
    /authentication failed/i.test(m) ||
    /authentication required/i.test(m) ||
    /could not read username/i.test(m) ||
    /invalid credentials/i.test(m) ||
    /terminal prompts disabled/i.test(m) ||
    /publickey/i.test(m) ||
    /(?:\b(?:returned error|error|http|status)[:\s]+(?:401|403)\b|\b(?:401|403)\s+(?:unauthorized|forbidden)\b)/i.test(m)
  );
}

function buildExtraHeaderValue(token: string): string {
  // x-access-token works uniformly across classic PATs, fine-grained PATs, and GitHub OAuth tokens.
  return `Authorization: Basic ${window.btoa(`x-access-token:${token}`)}`;
}

function resolveConfigKey(targetUrl?: string): string {
  if (!targetUrl || isGithubHttpsUrl(targetUrl)) {
    return `http.${GITHUB_HOST_PREFIX}.extraHeader`;
  }
  return 'http.extraHeader';
}

/**
 * Silent helper: returns Git auth prefix if the user is already authenticated,
 * has already granted Git access, and a token is available — without prompting.
 */
export function getExistingAuthPrefix(targetUrl?: string): string | null {
  if (targetUrl && !isGithubHttpsUrl(targetUrl)) return null;
  if (!gitAccess.isGranted()) return null;
  const token = useGithubAuthStore.getState().token;
  if (!token) return null;
  const key = resolveConfigKey(targetUrl);
  return `-c ${key}="${buildExtraHeaderValue(token)}"`;
}

/**
 * Silent helper: returns Git argv auth flags if access is already granted and a token is cached.
 */
export function getExistingAuthArgs(targetUrl?: string): string[] | null {
  if (targetUrl && !isGithubHttpsUrl(targetUrl)) return null;
  if (!gitAccess.isGranted()) return null;
  const token = useGithubAuthStore.getState().token;
  if (!token) return null;
  const key = resolveConfigKey(targetUrl);
  return ['-c', `${key}=${buildExtraHeaderValue(token)}`];
}

export async function getAuthPrefix(targetUrl?: string): Promise<string> {
  const token = await gitAccess.requestToken();
  if (!token) {
    throw new Error('GitHub Authentication required or access denied. Please grant permission.');
  }
  const key = resolveConfigKey(targetUrl);
  return `-c ${key}="${buildExtraHeaderValue(token)}"`;
}

export async function getAuthArgs(targetUrl?: string): Promise<string[]> {
  const token = await gitAccess.requestToken();
  if (!token) {
    throw new Error('GitHub Authentication required or access denied. Please grant permission.');
  }
  const key = resolveConfigKey(targetUrl);
  return ['-c', `${key}=${buildExtraHeaderValue(token)}`];
}
