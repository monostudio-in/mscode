// src/features/git/core/ops/sshKeys.ts
// P4: SSH ed25519 key generation & listing helper (app-private ~/.ssh).

import { shellQuote } from '../exec/env';
import { runShellOutput } from '../exec/shell';

export interface SshKeyInfo {
  name: string;
  path: string;
  publicKey: string;
  type: 'ed25519' | 'rsa' | 'ecdsa' | 'unknown';
}

export async function listSshKeys(): Promise<SshKeyInfo[]> {
  const script = [
    'mkdir -p "$HOME/.ssh" 2>/dev/null || true',
    'for f in "$HOME/.ssh/"*.pub; do',
    '  [ -f "$f" ] || continue',
    '  echo "KEY:$f"',
    '  cat "$f"',
    'done',
  ].join('\n');
  const { exitCode, output } = await runShellOutput(script, '/');
  if (exitCode !== 0 || !output.trim()) return [];
  const keys: SshKeyInfo[] = [];
  const chunks = output.split(/^KEY:/m).filter(Boolean);
  for (const chunk of chunks) {
    const lines = chunk.split(/\r?\n/);
    const pubPath = (lines[0] || '').trim();
    const publicKey = lines.slice(1).join('\n').trim();
    if (!pubPath || !publicKey) continue;
    const name = pubPath.split('/').pop()?.replace(/\.pub$/, '') || pubPath;
    const type: SshKeyInfo['type'] =
      publicKey.startsWith('ssh-ed25519') ? 'ed25519'
      : publicKey.startsWith('ssh-rsa') ? 'rsa'
      : publicKey.startsWith('ecdsa-') ? 'ecdsa'
      : 'unknown';
    keys.push({ name, path: pubPath.replace(/\.pub$/, ''), publicKey, type });
  }
  return keys;
}

export async function generateEd25519Key(comment: string, name = 'id_ed25519'): Promise<SshKeyInfo> {
  const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '') || 'id_ed25519';
  const safeComment = comment.trim() || 'mscode@android';
  const keyPath = `$HOME/.ssh/${safeName}`;
  const script = [
    'mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"',
    `ssh-keygen -t ed25519 -N "" -C ${shellQuote(safeComment)} -f "${keyPath}"`,
    `cat "${keyPath}.pub"`,
  ].join('\n');
  const { exitCode, output } = await runShellOutput(script, '/');
  if (exitCode !== 0) {
    throw new Error(output.trim() || 'ssh-keygen is not available in this terminal environment.');
  }
  const pubLine = output.split(/\r?\n/).find((l) => l.startsWith('ssh-ed25519')) || output.trim();
  return {
    name: safeName,
    path: `~/.ssh/${safeName}`,
    publicKey: pubLine,
    type: 'ed25519',
  };
}
