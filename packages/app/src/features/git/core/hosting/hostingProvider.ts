// src/features/git/core/hosting/hostingProvider.ts
// P4: Extensible Git hosting provider interface (GitHub built-in, ready for GitLab/Bitbucket).

export interface ParsedRemoteRepo {
  provider: 'github' | 'gitlab' | 'bitbucket' | 'generic';
  host: string;
  owner: string;
  repo: string;
  webUrl: string;
}

export interface GitHostingProvider {
  id: string;
  name: string;
  matchesHost: (host: string) => boolean;
  getCommitUrl: (repo: ParsedRemoteRepo, hash: string) => string;
  getBranchUrl: (repo: ParsedRemoteRepo, branch: string) => string;
}

export function parseRemoteRepoUrl(rawUrl: string): ParsedRemoteRepo | null {
  const url = (rawUrl || '').trim();
  if (!url) return null;

  // Support git@host:owner/repo.git and https://host/owner/repo.git
  const sshMatch = url.match(/^git@([^:]+):([^/]+)\/(.+?)(?:\.git)?$/i);
  const httpMatch = url.match(/^https?:\/\/(?:[^@]+@)?([^/]+)\/([^/]+)\/(.+?)(?:\.git)?\/?$/i);
  const m = sshMatch || httpMatch;
  if (!m) return null;

  const [, host = '', owner = '', repo = ''] = m;
  const lowerHost = host.toLowerCase();
  const provider: ParsedRemoteRepo['provider'] =
    lowerHost.includes('github') ? 'github'
    : lowerHost.includes('gitlab') ? 'gitlab'
    : lowerHost.includes('bitbucket') ? 'bitbucket'
    : 'generic';

  return {
    provider,
    host,
    owner,
    repo,
    webUrl: `https://${host}/${owner}/${repo}`,
  };
}

export const githubHostingProvider: GitHostingProvider = {
  id: 'github',
  name: 'GitHub',
  matchesHost: (host) => host.toLowerCase().includes('github'),
  getCommitUrl: (repo, hash) => `${repo.webUrl}/commit/${encodeURIComponent(hash)}`,
  getBranchUrl: (repo, branch) => `${repo.webUrl}/tree/${encodeURIComponent(branch)}`,
};

export const gitlabHostingProvider: GitHostingProvider = {
  id: 'gitlab',
  name: 'GitLab',
  matchesHost: (host) => host.toLowerCase().includes('gitlab'),
  getCommitUrl: (repo, hash) => `${repo.webUrl}/-/commit/${encodeURIComponent(hash)}`,
  getBranchUrl: (repo, branch) => `${repo.webUrl}/-/tree/${encodeURIComponent(branch)}`,
};

const providers: GitHostingProvider[] = [githubHostingProvider, gitlabHostingProvider];

export function getCommitRemoteUrl(remoteUrl: string, hash: string): string | null {
  const parsed = parseRemoteRepoUrl(remoteUrl);
  if (!parsed) return null;
  const provider = providers.find((p) => p.matchesHost(parsed.host));
  return provider ? provider.getCommitUrl(parsed, hash) : `${parsed.webUrl}/commit/${encodeURIComponent(hash)}`;
}
