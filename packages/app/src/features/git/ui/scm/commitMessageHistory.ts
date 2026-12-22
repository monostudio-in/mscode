// src/features/git/ui/scm/commitMessageHistory.ts
// Per-repo commit message history stored in localStorage (default last 20 messages).

const STORAGE_PREFIX = 'mscode.git.commitHistory:';

function storageKey(repoPath: string): string {
  const norm = (repoPath || 'default').replace(/\\/g, '/').replace(/\/+$/, '');
  return `${STORAGE_PREFIX}${norm}`;
}

export function getCommitMessageHistory(repoPath: string): string[] {
  try {
    const raw = localStorage.getItem(storageKey(repoPath));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string' && Boolean(v.trim())) : [];
  } catch {
    return [];
  }
}

export function pushCommitMessageHistory(repoPath: string, message: string, maxSize = 20): void {
  const clean = (message || '').trim();
  if (!clean) return;
  const limit = Math.max(5, Math.min(100, Math.floor(maxSize || 20)));
  try {
    const existing = getCommitMessageHistory(repoPath).filter((m) => m !== clean);
    const next = [clean, ...existing].slice(0, limit);
    localStorage.setItem(storageKey(repoPath), JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}
